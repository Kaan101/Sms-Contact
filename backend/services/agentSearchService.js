// backend/services/agentSearchService.js
const { pool } = require('../config/db');

// Railway ENV üzerinden API key okuma pasif; yalnızca Admin ekranından girilen anahtar kullanılır.
const ALLOW_RAILWAY_ENV_AI_KEY = false;

// Tekrar sorgularda anında yanıt için 10 dakikalık bellek önbelleği
const searchResultCache = new Map();
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

const DEFAULT_OUTREACH_TEMPLATES = {
  outreach_sms_template:
    'Merhaba! Mobool, ihtiyaç sahipleriyle ürün ve hizmet sağlayıcılarını hızlı, kolay ve doğrudan buluşturan yeni nesil bir platformdur. {lokasyon} bölgesinde size uygun bir {talep_konusu} talebi bulunmaktadır. {description}\nhttps://www.mobool.com',
  outreach_whatsapp_template:
    'Merhaba {providerName}, *{lokasyon}* bölgesinde size uygun bir *{talep_konusu}* talebi bulunmaktadır. {description} (Mobool)\nhttps://www.mobool.com',
  outreach_email_template:
    'Sayın {providerName},\n\nMobool platformu üzerinden {lokasyon} bölgesinde "{talep_konusu}" (#REQ-{requestId}) ile ilgili yeni bir kayıt oluşturulmuştur.\n\n{description}\n\nMobool Operasyon\nhttps://www.mobool.com',
  outreach_description_template:
    'Hizmet verebilirseniz uygunluk ve teklif/dönüş bilginizi paylaşmanızı rica ederiz.'
};

function ensureMoboolFooterUrl(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 'https://www.mobool.com';
  if (/https?:\/\/(www\.)?mobool\.com\/?/i.test(trimmed)) return trimmed;
  return `${trimmed}\nhttps://www.mobool.com`;
}

function trLower(str) {
  return String(str || '').toLocaleLowerCase('tr-TR').trim();
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return tags.filter(Boolean).map((t) => String(t).replace(/^#/, '').trim());
  }
  if (typeof tags === 'string') {
    return tags.split(',').map((t) => t.replace(/^#/, '').trim()).filter(Boolean);
  }
  return [];
}

function resolveAdminApiKey(explicitKey = '') {
  const fromUi = String(explicitKey || '').trim();
  if (fromUi) return fromUi;

  if (ALLOW_RAILWAY_ENV_AI_KEY) {
    return String(
      process.env.AI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.OPENAI_API_KEY ||
      process.env.ANTHROPIC_API_KEY ||
      ''
    ).trim();
  }
  return '';
}

function detectProviderFromKey(rawKey = '') {
  const key = String(rawKey || '').trim();
  if (!key) {
    return { provider: 'none', label: 'API Anahtarı Tanımlı Değil', model: '-' };
  }
  if (key.startsWith('AIza')) {
    return { provider: 'gemini', label: 'Google Gemini (Web Arama)', model: 'gemini-2.5-flash' };
  }
  if (key.startsWith('sk-ant-')) {
    return { provider: 'anthropic', label: 'Anthropic Claude', model: 'claude-sonnet-5-5' };
  }
  if (key.startsWith('sk-or-')) {
    return { provider: 'openrouter', label: 'OpenRouter', model: 'google/gemini-2.5-flash' };
  }
  if (key.startsWith('sk-')) {
    return { provider: 'openai', label: 'OpenAI (Hızlı Web Arama)', model: 'gpt-4.1-mini' };
  }
  if (key.startsWith('gsk_')) {
    return { provider: 'groq', label: 'Groq (Llama 3.3)', model: 'llama-3.3-70b-versatile' };
  }
  throw new Error('Desteklenmeyen API key formatı. Geçerli önekler: AIza..., sk-..., sk-ant-..., sk-or-..., gsk_...');
}

// =====================================================================
// İLETİŞİM BİLGİLERİNİ AYRIŞTIRMA (CEP / SABİT / KISA HAT / E-POSTA)
// =====================================================================

function cleanContactText(raw) {
  const str = String(raw || '').trim();
  if (!str || /^(yok|bilinmiyor|belirtilmedi|bulunamadı|unknown|none|n\/a|-|webden doğrulanmalı)$/i.test(str)) {
    return '';
  }
  return str;
}

function cleanEmailText(raw) {
  const str = cleanContactText(raw).toLowerCase();
  if (!str || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(str)) return '';
  return str;
}

function normalizeWebsiteUrl(raw) {
  const str = cleanContactText(raw);
  if (!str) return '';
  if (/^https?:\/\//i.test(str)) return str;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(str)) return `https://${str}`;
  return '';
}

function formatStandardTurkishNumber(raw) {
  const str = cleanContactText(raw);
  if (!str) return { type: 'none', formatted: '' };

  let digits = str.replace(/\D/g, '');
  if (!digits) return { type: 'none', formatted: '' };

  if (digits.startsWith('0090') && digits.length === 14) digits = digits.slice(4);
  else if (digits.startsWith('90') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);

  if (/^5\d{9}$/.test(digits)) {
    return {
      type: 'mobile',
      formatted: `0${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`
    };
  }

  if (/^[2348]\d{9}$/.test(digits)) {
    return {
      type: 'landline',
      formatted: `0${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`
    };
  }

  if (/^444\d{4}$/.test(digits)) {
    return {
      type: 'landline',
      formatted: `444 ${digits.slice(3, 4)} ${digits.slice(4, 7)}`
    };
  }

  if (/^1\d{2}$/.test(digits)) {
    return { type: 'short', formatted: digits };
  }

  return { type: 'other', formatted: str };
}

function normalizeContactFields(item = {}) {
  const candidates = [item.mobile, item.landline, item.phone]
    .flatMap((v) => String(v || '').split(/[,;/|]+/))
    .map((v) => v.trim())
    .filter(Boolean);

  let mobile = '';
  let landline = '';
  let phone = '';

  for (const raw of candidates) {
    const parsed = formatStandardTurkishNumber(raw);
    if (parsed.type === 'mobile' && !mobile) {
      mobile = parsed.formatted;
    } else if (parsed.type === 'landline' && !landline) {
      landline = parsed.formatted;
    } else if ((parsed.type === 'short' || parsed.type === 'other') && !phone) {
      phone = parsed.formatted;
    }
  }

  return {
    mobile,
    landline,
    phone,
    email: cleanEmailText(item.email),
    website: normalizeWebsiteUrl(item.website)
  };
}

function parseJsonSafely(rawText) {
  let cleaned = String(rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  cleaned = cleaned
    .replace(/([}\]])\s*\[\d+(?:\s*,\s*\d+)*\]/g, '$1')
    .replace(/,\s*([}\]])/g, '$1');

  return JSON.parse(cleaned);
}

// =====================================================================
// HIZLI TEK ÇAĞRI WOZ ARAMASI (KAMU/BELEDİYE + ÖZEL SEKTÖR -> İLK 5)
// =====================================================================

function buildDirectTop5Prompt({ keywords, location, cleanTags, requireGsm = false, requireEmail = false }) {
  const locText = location.trim() || 'İstanbul, Türkiye';
  const kwText = keywords.trim() || cleanTags.join(', ') || 'Genel talep';
  const tagLine = cleanTags.length ? `Mevcut Etiketler: ${cleanTags.join(', ')}` : '';
  const contactFilterLines = [];

  if (requireGsm && requireEmail) {
    contactFilterLines.push('- ZORUNLU İLETİŞİM KRİTERİ: Listelenen HER muhatapta HEM geçerli Türkiye GSM/cep telefonu (05xx / +90 5xx) HEM DE geçerli e-posta adresi ("email") bulunmalıdır. İkisinden biri eksik olanı listeye alma.');
  } else if (requireGsm) {
    contactFilterLines.push('- ZORUNLU İLETİŞİM KRİTERİ: Listelenen HER muhatapta geçerli Türkiye GSM/cep telefonu (05xx / +90 5xx) bulunmalıdır; GSM numarası olmayanı listeye alma.');
  } else if (requireEmail) {
    contactFilterLines.push('- ZORUNLU İLETİŞİM KRİTERİ: Listelenen HER muhatapta geçerli e-posta adresi ("email") bulunmalıdır; e-posta adresi olmayanı listeye alma.');
  }

  return [
    `Lokasyon: ${locText}`,
    `Talep/Bildirim: "${kwText}"`,
    tagLine,
    '',
    'Görev: Web aramasıyla bu talebin muhatabı olan EN UYGUN İLK 5 kurum veya yerel işletmeyi, tüm iletişim bilgilerini (cep, sabit tel, kısa hat, e-posta, web) ve bu muhataplara karşılık gelen BÜYÜK HARF kurumsal/sektörel etiketleri ("autoTags") SADECE geçerli JSON olarak döndür.',
    ...contactFilterLines,
    '- Etiket ("autoTags" ve "matchedTag") Kuralları (BÜYÜK HARF, kısa ve net):',
    '  * Yol, kaldırım, tabela, çöp, park, altyapı gibi belediye işlerinde belediyeler bulunuyorsa -> ["BELEDİYE"]',
    '  * Pazar yeri sorunu, meyve/sebze denetimi, seyyar satıcı, işgaliye gibi durumlarda -> ["BELEDİYE", "ZABITA"]',
    '  * Kiralık veya satılık ev/daire/dükkan için emlakçılar listeleniyorsa -> ["EMLAK"]',
    '  * Güvenlik, asayiş, şüpheli durum, kavga, huzur bozma gibi konularda -> ["EMNİYET", "ASAYİŞ"] (gerekirse "VALİLİK" ekle)',
    '  * Şehirlerarası yol / otoyol ise -> ["KARAYOLLARI", "BELEDİYE"]',
    '  * Özel sektör tamir/hizmetlerinde -> ilgili meslek etiketi (örn: ["KOMBİ SERVİSİ"], ["SU TESİSATI"], ["ELEKTRİK"])',
    '- İlan portallarını (sahibinden, hepsiemlak, armut) değil doğrudan muhatap kurum/işletmeleri getir.',
    '- Can/mal güvenliği riski varsa "isEmergency": true yap.',
    '- Bulamadığın iletişim alanı için "" yaz, asla uydurma.',
    '',
    'JSON Şeması:',
    '{"analysis":{"scope":"KAMU|OZEL_SEKTOR|KARMA","mainCategory":"Ana Kategori","subCategory":"Alt Kategori","suggestedTag":"ANA ETİKET","autoTags":["ETİKET1","ETİKET2"],"isEmergency":false,"emergencyNote":""},"results":[{"name":"Kurum/Firma Adı","entityType":"KAMU|OZEL","mobile":"05xx... veya boş","landline":"02xx/03xx/04xx/0850/444... veya boş","phone":"153/112 kısa hat veya diğer tel","email":"... veya boş","website":"https://... veya boş","location":"İlçe, İl","matchedTag":"ETİKET1","reason":"Kısa gerekçe"}]}'
  ].filter(Boolean).join('\n');
}

function buildCompactFormatterPrompt(rawText, location) {
  return [
    'Metinden en uygun İLK 5 kurum/işletmeyi ve BÜYÜK HARF etiketli analizi SADECE JSON döndür.',
    'Şema: {"analysis":{"scope":"KAMU|OZEL_SEKTOR|KARMA","mainCategory":"","subCategory":"","suggestedTag":"","autoTags":["ETİKET1"],"isEmergency":false,"emergencyNote":""},"results":[{"name":"","entityType":"KAMU|OZEL","mobile":"","landline":"","phone":"","email":"","website":"","location":"","matchedTag":"","reason":""}]}',
    `Lokasyon: ${location || 'Türkiye'}`,
    '',
    String(rawText || '').slice(0, 4500)
  ].join('\n');
}

async function fetchOpenAIWithRetry(url, apiKey, payload, maxRetries = 1) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (res.status === 429 && attempt < maxRetries) {
      const msg = String(data?.error?.message || '');
      const waitMatch = msg.match(/try again in\s+([\d.]+)s/i);
      const waitMs = waitMatch ? Math.min(Math.ceil(parseFloat(waitMatch[1]) * 1000) + 300, 8000) : 5000;
      console.warn(`[OPENAI 429] ${waitMs}ms beklenip tekrar deneniyor...`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    if (!res.ok) {
      throw new Error(data.error?.message || `OpenAI hatası (${res.status})`);
    }
    return data;
  }
}

async function callProviderJson({ provider, apiKey, model, prompt }) {
  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingBudget: 0 }
        }
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Gemini JSON hatası (${res.status})`);
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n');
  }

  if (provider === 'openai') {
    const data = await fetchOpenAIWithRetry('https://api.openai.com/v1/chat/completions', apiKey, {
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }]
    });
    return data.choices?.[0]?.message?.content || '';
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model,
        max_tokens: 1500,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Anthropic API hatası (${res.status})`);
    return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  }

  const endpoint = provider === 'groq'
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';

  const extraHeaders = provider === 'openrouter'
    ? { 'HTTP-Referer': 'https://www.mobool.com', 'X-Title': 'Mobool Admin Agent' }
    : {};

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...extraHeaders },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }]
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `API hatası (${res.status})`);
  return data.choices?.[0]?.message?.content || '';
}

async function runFastProviderSearch({ provider, apiKey, model, prompt, location }) {
  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 1200,
          thinkingConfig: { thinkingBudget: 0 }
        }
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Gemini arama hatası (${res.status})`);

    const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n').trim();
    if (!rawText) throw new Error('Gemini yanıt döndürmedi.');

    try {
      return parseJsonSafely(rawText);
    } catch {
      const jsonText = await callProviderJson({ provider, apiKey, model, prompt: buildCompactFormatterPrompt(rawText, location) });
      return parseJsonSafely(jsonText);
    }
  }

  if (provider === 'openai') {
    const data = await fetchOpenAIWithRetry('https://api.openai.com/v1/responses', apiKey, {
      model,
      temperature: 0.1,
      tools: [{ type: 'web_search', search_context_size: 'low' }],
      max_output_tokens: 900,
      input: prompt
    });

    let rawText = data.output_text || '';
    if (!rawText) {
      const chunks = [];
      for (const item of data.output || []) {
        for (const part of item.content || []) {
          if (part.text) chunks.push(part.text);
        }
      }
      rawText = chunks.join('\n').trim();
    }
    if (!rawText) throw new Error('OpenAI yanıt döndürmedi.');

    try {
      return parseJsonSafely(rawText);
    } catch {
      const jsonText = await callProviderJson({ provider, apiKey, model, prompt: buildCompactFormatterPrompt(rawText, location) });
      return parseJsonSafely(jsonText);
    }
  }

  const jsonText = await callProviderJson({ provider, apiKey, model, prompt });
  return parseJsonSafely(jsonText);
}

// =====================================================================
// VERİTABANI YARDIMCILARI, TAKSONOMİ & OTOMATİK ETİKET ATAMA
// =====================================================================

const tableSchemaCache = new Map();
let resolvedTagsTableName = null;
let resolvedNotificationsTableName = null;

async function getTableSchema(tableName) {
  if (tableSchemaCache.has(tableName)) return tableSchemaCache.get(tableName);
  const res = await pool.query(
    `SELECT column_name, data_type, udt_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`,
    [tableName]
  );
  const schema = new Map();
  for (const row of res.rows) {
    schema.set(row.column_name, {
      data_type: String(row.data_type || '').toLowerCase(),
      udt_name: String(row.udt_name || '').toLowerCase()
    });
  }
  tableSchemaCache.set(tableName, schema);
  return schema;
}

function formatArrayForColumn(colMeta, arr) {
  const list = Array.isArray(arr) ? arr : [];
  if (!colMeta) return list;
  if (colMeta.data_type === 'array' || colMeta.udt_name.startsWith('_')) return list;
  if (colMeta.data_type === 'jsonb' || colMeta.data_type === 'json') return JSON.stringify(list);
  return list.join(', ');
}

function toSafeArray(val) {
  if (Array.isArray(val)) return val.map((v) => String(v || '').trim()).filter(Boolean);
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v || '').trim()).filter(Boolean);
    } catch {}
    return val.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function cleanStringArray(arr) {
  return Array.from(
    new Set(
      (Array.isArray(arr) ? arr : [])
        .map((v) => String(v || '').replace(/^#/, '').trim().toLocaleLowerCase('tr-TR'))
        .filter(Boolean)
    )
  );
}

async function resolveTagsTable() {
  if (resolvedTagsTableName) return resolvedTagsTableName;
  const res = await pool.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN ('lookup_tags', 'tags')
     ORDER BY CASE WHEN table_name = 'lookup_tags' THEN 0 ELSE 1 END
     LIMIT 1`
  );
  resolvedTagsTableName = res.rows[0]?.table_name || 'lookup_tags';
  return resolvedTagsTableName;
}

async function resolveOutboundNotificationsTable() {
  if (resolvedNotificationsTableName) return resolvedNotificationsTableName;
  const res = await pool.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN ('outbound_notifications', 'notifications')
     ORDER BY CASE WHEN table_name = 'outbound_notifications' THEN 0 ELSE 1 END
     LIMIT 1`
  );
  resolvedNotificationsTableName = res.rows[0]?.table_name || 'outbound_notifications';
  return resolvedNotificationsTableName;
}

async function confirmAndSaveTag({ tag_name, keywords = [] }) {
  const cleanName = String(tag_name || '').replace(/^#/, '').trim();
  if (!cleanName || /^genel[_\s-]*bildirim$/i.test(cleanName)) {
    const err = new Error('Geçerli bir etiket adı gerekli.');
    err.statusCode = 400;
    throw err;
  }

  const tableName = await resolveTagsTable();
  const schema = await getTableSchema(tableName);
  if (schema.size === 0) throw new Error(`${tableName} tablosu bulunamadı.`);

  const nameCol = schema.has('tag_name') ? 'tag_name' : 'name';
  const cleanKws = cleanStringArray([
    cleanName,
    ...(Array.isArray(keywords) ? keywords : String(keywords || '').split(','))
  ]).slice(0, 25);

  const existingRes = await pool.query(
    `SELECT * FROM ${tableName} WHERE LOWER(${nameCol}) = LOWER($1) LIMIT 1`,
    [cleanName]
  );

  if (existingRes.rows.length > 0) {
    const existing = existingRes.rows[0];
    if (schema.has('keywords')) {
      const mergedKws = cleanStringArray([...toSafeArray(existing.keywords), ...cleanKws]).slice(0, 30);
      const updRes = await pool.query(
        `UPDATE ${tableName} SET keywords = $1 WHERE id = $2 RETURNING *`,
        [formatArrayForColumn(schema.get('keywords'), mergedKws), existing.id]
      );
      return { status: 'UPDATED', tag: updRes.rows[0] };
    }
    return { status: 'EXISTING', tag: existing };
  }

  const record = { [nameCol]: cleanName };
  if (schema.has('keywords')) record.keywords = formatArrayForColumn(schema.get('keywords'), cleanKws);
  if (schema.has('is_active')) record.is_active = true;

  const cols = Object.keys(record);
  const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
  const insRes = await pool.query(
    `INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`,
    cols.map((c) => record[c])
  );

  return { status: 'CREATED', tag: insRes.rows[0] };
}

function toTrUpperTag(raw) {
  return String(raw || '')
    .replace(/^#/, '')
    .trim()
    .toLocaleUpperCase('tr-TR');
}

function deriveDomainAutoTags({ rawAutoTags = [], suggestedTag = '', results = [], keywords = '' }) {
  const tagSet = new Set();

  for (const t of Array.isArray(rawAutoTags) ? rawAutoTags : []) {
    const clean = toTrUpperTag(t);
    if (clean && !/^GENEL[_\s-]*BİLDİRİM$/i.test(clean)) tagSet.add(clean);
  }
  if (suggestedTag) {
    const clean = toTrUpperTag(suggestedTag);
    if (clean && !/^GENEL[_\s-]*BİLDİRİM$/i.test(clean)) tagSet.add(clean);
  }

  const combinedCorpus = trLower(
    [keywords, ...results.map((r) => `${r.name || ''} ${r.matchedTag || ''} ${r.reason || ''}`)].join(' ')
  );

  if (/\b(belediye|belediyesi|ibb|beyaz masa|fen işleri|park ve bahçeler)\b/i.test(combinedCorpus)) {
    tagSet.add('BELEDİYE');
  }
  if (/\b(zabıta|pazar yeri|semt pazarı|meyve|sebze|seyyar|işgaliye)\b/i.test(combinedCorpus)) {
    tagSet.add('BELEDİYE');
    tagSet.add('ZABITA');
  }
  if (/\b(emlak|gayrimenkul|kiralık|satılık daire|konut kiralama)\b/i.test(combinedCorpus)) {
    tagSet.add('EMLAK');
  }
  if (/\b(emniyet|polis|karakol|asayiş|güvenlik|hırsızlık|kavga|şüpheli)\b/i.test(combinedCorpus)) {
    tagSet.add('EMNİYET');
    tagSet.add('ASAYİŞ');
  }
  if (/\b(valilik|kaymakamlık)\b/i.test(combinedCorpus)) {
    tagSet.add('VALİLİK');
  }
  if (/\b(karayolları|otoyol)\b/i.test(combinedCorpus)) {
    tagSet.add('KARAYOLLARI');
  }

  return Array.from(tagSet).slice(0, 4);
}

async function autoAssignTagsToRequest({ requestId, tags = [], keywords = '' }) {
  const reqId = Number(requestId);
  const cleanTags = Array.from(new Set(tags.map(toTrUpperTag).filter(Boolean)));
  if (cleanTags.length === 0) return [];

  const kwTokens = cleanStringArray(
    String(keywords || '')
      .split(/[^a-zçğıöşüA-ZÇĞIÖŞÜ0-9]+/)
      .filter((w) => w.length >= 3)
  ).slice(0, 6);

  for (const tag of cleanTags) {
    try {
      await confirmAndSaveTag({ tag_name: tag, keywords: [trLower(tag), ...kwTokens] });
    } catch (err) {
      console.warn(`[AUTO TAG LOOKUP] #${tag} kayıt uyarısı:`, err.message);
    }
  }

  if (reqId) {
    try {
      const upd = await pool.query(
        `UPDATE requests
         SET tags = ARRAY(
           SELECT DISTINCT UNNEST(COALESCE(tags, '{}'::text[]) || $1::text[])
         )
         WHERE id = $2
         RETURNING tags`,
        [cleanTags, reqId]
      );
      return Array.isArray(upd.rows[0]?.tags) ? upd.rows[0].tags : cleanTags;
    } catch (err) {
      console.warn(`[AUTO TAG REQUEST] #REQ-${reqId} etiket güncelleme uyarısı:`, err.message);
    }
  }

  return cleanTags;
}

function hasValidGsm(r = {}) {
  const mobileDigits = String(r.mobile || '').replace(/\D/g, '');
  if (/^0?5\d{9}$/.test(mobileDigits)) return true;
  const phoneDigits = String(r.phone || '').replace(/\D/g, '');
  return /^0?5\d{9}$/.test(phoneDigits);
}

function extractGsmPhoneForLog(item = {}) {
  const candidates = [item.mobile, item.phone, item.landline];
  for (const raw of candidates) {
    const parsed = formatStandardTurkishNumber(raw);
    if (parsed.type === 'mobile' && parsed.formatted) {
      return parsed.formatted;
    }
  }
  return '';
}

async function insertSimulatedNotificationLog({ requestId, recipient, recipientType, body, status }) {
  const tableName = await resolveOutboundNotificationsTable();
  const schema = await getTableSchema(tableName);
  if (schema.size === 0) return null;

  const record = {};
  if (schema.has('request_id') && requestId) {
    const numId = Number(requestId);
    if (!Number.isNaN(numId)) record.request_id = numId;
  }
  if (schema.has('recipient_phone')) record.recipient_phone = String(recipient || '').trim();
  else if (schema.has('recipient')) record.recipient = String(recipient || '').trim();

  if (schema.has('recipient_type')) record.recipient_type = recipientType || 'PROVIDER';
  if (schema.has('channel')) record.channel = recipientType || 'SMS';

  if (schema.has('message_body')) record.message_body = String(body || '').trim();
  else if (schema.has('body')) record.body = String(body || '').trim();

  if (schema.has('sent_status')) record.sent_status = status || 'SIMULATED_SENT';
  else if (schema.has('status')) record.status = status || 'SIMULATED_SENT';

  const keys = Object.keys(record);
  if (keys.length === 0) return null;

  const placeholders = keys.map((_, idx) => `$${idx + 1}`).join(', ');
  const res = await pool.query(
    `INSERT INTO ${tableName} (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`,
    keys.map((k) => record[k])
  );
  return res.rows[0] || null;
}

async function recordAutoOutreachLogs({ requestId = null, keywords = '', location = '', results = [] }) {
  const list = Array.isArray(results) ? results : [];
  if (list.length === 0) return [];

  const dbTemplates = await getOutreachTemplatesFromDb();
  const reqIdText = requestId ? String(requestId).trim() : '-';
  const rawText = String(keywords || 'hizmet talebi').trim();

  const loggedEntries = [];

  for (const item of list) {
    const providerName = String(item.name || 'Sağlayıcı').trim();
    const regionLoc = extractRegionDistrict(location || item.location);
    const tplVars = {
      providerName,
      location: regionLoc,
      rawText,
      requestId: reqIdText,
      entityType: item.entityType || 'OZEL'
    };

    const renderedDescription = renderOutreachTemplate(
      dbTemplates.outreach_description_template,
      tplVars,
      '',
      false
    );

    const gsmPhone = extractGsmPhoneForLog(item);
    const emailAddr = cleanEmailText(item.email);

    if (gsmPhone) {
      const filledSms = renderOutreachTemplate(
        dbTemplates.outreach_sms_template,
        tplVars,
        renderedDescription
      );
      const smsLogBody = `[SMS GÖNDERİLDİ (SİMÜLASYON) | ${providerName}] ${filledSms}`;

      await sendSmsAdapter({
        to: gsmPhone,
        message: filledSms,
        requestId: reqIdText,
        providerName
      });

      const smsRow = await insertSimulatedNotificationLog({
        requestId,
        recipient: gsmPhone,
        recipientType: 'SMS',
        body: smsLogBody,
        status: 'SIMULATED_SMS'
      });

      loggedEntries.push({
        id: smsRow?.id || null,
        channel: 'SMS',
        providerName,
        recipient: gsmPhone,
        message: filledSms,
        status: 'SIMULATED_SMS'
      });

      const filledWhatsApp = renderOutreachTemplate(
        dbTemplates.outreach_whatsapp_template,
        tplVars,
        renderedDescription
      );
      const waLogBody = `[WHATSAPP GÖNDERİLDİ (SİMÜLASYON) | ${providerName}] ${filledWhatsApp}`;

      console.log(`[SIMULATED WHATSAPP] -> ${gsmPhone} (${providerName}) [REQ-${reqIdText}]: ${filledWhatsApp}`);

      const waRow = await insertSimulatedNotificationLog({
        requestId,
        recipient: gsmPhone,
        recipientType: 'WHATSAPP',
        body: waLogBody,
        status: 'SIMULATED_WHATSAPP'
      });

      loggedEntries.push({
        id: waRow?.id || null,
        channel: 'WHATSAPP',
        providerName,
        recipient: gsmPhone,
        message: filledWhatsApp,
        status: 'SIMULATED_WHATSAPP'
      });
    }

    if (emailAddr) {
      const filledEmail = renderOutreachTemplate(
        dbTemplates.outreach_email_template,
        tplVars,
        renderedDescription
      );
      const emailLogBody = `[E-POSTA GÖNDERİLDİ (SİMÜLASYON) | ${providerName}] ${filledEmail}`;

      await sendEmailAdapter({
        to: emailAddr,
        subject: `Mobool Yeni Talep / Bildirim (#REQ-${reqIdText}) - ${regionLoc}`,
        message: filledEmail,
        requestId: reqIdText,
        providerName
      });

      const emailRow = await insertSimulatedNotificationLog({
        requestId,
        recipient: emailAddr,
        recipientType: 'EMAIL',
        body: emailLogBody,
        status: 'SIMULATED_EMAIL'
      });

      loggedEntries.push({
        id: emailRow?.id || null,
        channel: 'EMAIL',
        providerName,
        recipient: emailAddr,
        message: filledEmail,
        status: 'SIMULATED_EMAIL'
      });
    }
  }

  return loggedEntries;
}

async function searchProvidersByRequest({
  requestId = null,
  keywords = '',
  location = '',
  tags = [],
  requireGsm = false,
  requireEmail = false,
  apiKey = '',
  forceRefresh = false
}) {
  const startedAt = Date.now();
  const cleanTags = normalizeTags(tags);
  const wantGsm = Boolean(requireGsm);
  const wantEmail = Boolean(requireEmail);
  const resolvedKey = resolveAdminApiKey(apiKey);
  const detected = detectProviderFromKey(resolvedKey);

  if (detected.provider === 'none') {
    throw new Error('WOZ AI araması için Admin Paneli → Ayarlar sekmesinden geçerli bir API anahtarı (Gemini AIza... veya OpenAI sk-proj-...) girip kaydedin.');
  }

  const cacheKey = `${detected.provider}:${trLower(location)}:${trLower(keywords)}:${trLower(cleanTags.join(','))}:gsm=${wantGsm}:email=${wantEmail}`;
  if (!forceRefresh && searchResultCache.has(cacheKey)) {
    const cached = searchResultCache.get(cacheKey);
    if (Date.now() - cached.savedAt < SEARCH_CACHE_TTL_MS) {
      const autoTags = cached.payload.autoTags || [];
      const updatedRequestTags = requestId
        ? await autoAssignTagsToRequest({ requestId, tags: autoTags, keywords })
        : autoTags;
      const autoOutreachLogs = await recordAutoOutreachLogs({
        requestId,
        keywords,
        location,
        results: cached.payload.results || []
      });
      const durationMs = Math.max(1, Date.now() - startedAt);
      console.log(`[AGENT SEARCH CACHE HIT] ${cached.payload.count} sonuç (${durationMs}ms)`);
      return {
        ...cached.payload,
        durationMs,
        cached: true,
        updatedRequestTags,
        autoOutreachLogs,
        autoGsmLogs: autoOutreachLogs
      };
    }
    searchResultCache.delete(cacheKey);
  }

  console.log(`[AGENT SEARCH] provider=${detected.provider} model=${detected.model} loc="${location}" kw="${String(keywords).slice(0, 60)}" gsm=${wantGsm} email=${wantEmail}`);

  const prompt = buildDirectTop5Prompt({
    keywords,
    location,
    cleanTags,
    requireGsm: wantGsm,
    requireEmail: wantEmail
  });
  const parsed = await runFastProviderSearch({
    provider: detected.provider,
    apiKey: resolvedKey,
    model: detected.model,
    prompt,
    location
  });

  const rawAnalysis = parsed?.analysis || {};
  const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.results) ? parsed.results : []);

  let provisionalResults = rawList.slice(0, 5).map((item, idx) => {
    const contacts = normalizeContactFields(item);
    return {
      name: String(item?.name || `Öneri ${idx + 1}`).trim(),
      entityType: String(item?.entityType || (String(rawAnalysis.scope || '').toUpperCase() === 'KAMU' ? 'KAMU' : 'OZEL')).toUpperCase(),
      mobile: contacts.mobile,
      landline: contacts.landline,
      phone: contacts.phone,
      email: contacts.email,
      website: contacts.website,
      location: String(item?.location || location || 'Belirtilen Bölge').trim(),
      matchedTag: toTrUpperTag(item?.matchedTag || rawAnalysis.suggestedTag || cleanTags[0] || 'GENEL'),
      reason: String(item?.reason || 'Talep ile doğrudan ilgili muhatap').trim()
    };
  });

  if (wantGsm) {
    provisionalResults = provisionalResults.filter(hasValidGsm);
  }
  if (wantEmail) {
    provisionalResults = provisionalResults.filter((r) => Boolean(cleanEmailText(r.email)));
  }
  provisionalResults = provisionalResults.slice(0, 5);

  if (provisionalResults.length === 0) {
    const filterDesc = [wantGsm ? 'GSM' : '', wantEmail ? 'E-posta' : ''].filter(Boolean).join(' ve ');
    throw new Error(
      filterDesc
        ? `Seçilen filtreye (${filterDesc}) uygun muhatap bulunamadı. Kutuları kaldırıp tekrar deneyin.`
        : 'AI bu talep için uygun bir muhatap döndürmedi. Lütfen talep metnini kontrol edip tekrar deneyin.'
    );
  }

  const autoTags = deriveDomainAutoTags({
    rawAutoTags: rawAnalysis.autoTags,
    suggestedTag: rawAnalysis.suggestedTag,
    results: provisionalResults,
    keywords
  });

  const primaryAutoTag = autoTags[0] || toTrUpperTag(rawAnalysis.suggestedTag || cleanTags[0] || 'GENEL');
  const results = provisionalResults.map((r) => ({
    ...r,
    matchedTag: r.matchedTag && r.matchedTag !== 'GENEL' ? r.matchedTag : primaryAutoTag
  }));

  const analysis = {
    scope: String(rawAnalysis.scope || 'OZEL_SEKTOR').toUpperCase(),
    mainCategory: String(rawAnalysis.mainCategory || '').trim(),
    subCategory: String(rawAnalysis.subCategory || '').trim(),
    suggestedTag: primaryAutoTag,
    autoTags,
    isEmergency: Boolean(rawAnalysis.isEmergency),
    emergencyNote: String(rawAnalysis.emergencyNote || '').trim()
  };

  const updatedRequestTags = await autoAssignTagsToRequest({
    requestId,
    tags: autoTags,
    keywords
  });

  const autoOutreachLogs = await recordAutoOutreachLogs({
    requestId,
    keywords,
    location,
    results
  });

  const durationMs = Date.now() - startedAt;
  console.log(`[AGENT SEARCH DONE] ${results.length} sonuç | autoTags=[${autoTags.join(',')}] | autoOutreachLogs=${autoOutreachLogs.length} (${durationMs}ms)`);

  const responsePayload = {
    mode: 'live',
    provider: detected.provider,
    providerLabel: detected.label,
    model: detected.model,
    durationMs,
    cached: false,
    analysis,
    autoTags,
    updatedRequestTags,
    autoOutreachLogs,
    autoGsmLogs: autoOutreachLogs,
    count: results.length,
    results
  };

  searchResultCache.set(cacheKey, { savedAt: Date.now(), payload: responsePayload });
  return responsePayload;
}

// =====================================================================
// AKILLI ETİKETLEME & YENİ ETİKET ÖNERİSİ (WOZ - YALNIZCA ADMIN KEY)
// =====================================================================

const TR_STOP_WORDS = new Set([
  've', 'veya', 'ile', 'için', 'bir', 'bu', 'şu', 'ben', 'biz', 'var', 'yok',
  'acil', 'lazım', 'gerekiyor', 'istiyorum', 'arıyorum', 'yardım', 'lütfen',
  'hemen', 'bugün', 'yarın', 'evde', 'evim', 'evime', 'işyerim', 'ofis',
  'hizmet', 'hizmeti', 'usta', 'ustası', 'servis', 'servisi', 'firma',
  'oldu', 'oluyor', 'yapacak', 'yaptırmak', 'ettirmek', 'bakacak', 'lazim'
]);

const EXTRA_STOP_WORDS = new Set([
  'merhaba', 'selam', 'iyi', 'günler', 'kolay', 'gelsin', 'rica', 'ederim',
  'teşekkür', 'teşekkürler', 'arkadaşlar', 'yardımcı', 'olabilecek', 'olan',
  'çok', 'daha', 'uygun', 'fiyat', 'teklif', 'gerek', 'gereken', 'istiyoruz',
  'arıyoruz', 'varmı', 'bölgesi', 'bölgesinde', 'ilgili', 'hakkında', 'konuda'
]);

function textMatchesKeyword(textLower, kwLower) {
  if (!kwLower) return false;
  if (kwLower.length <= 3) {
    const tokens = textLower.split(/[^a-zçğıöşü0-9]+/i).filter(Boolean);
    return tokens.includes(kwLower);
  }
  return textLower.includes(kwLower);
}

function matchExistingTagsByRules(requestText, existingTags) {
  const textLower = trLower(requestText);
  if (!textLower) return [];

  const matched = [];
  for (const tagObj of existingTags) {
    const name = String(tagObj.tag_name || '').replace(/^#/, '').trim();
    if (!name) continue;
    const keywords = Array.isArray(tagObj.keywords) ? tagObj.keywords : [];
    const candidates = [trLower(name), ...keywords.map(trLower)].filter(Boolean);
    if (candidates.some((kw) => textMatchesKeyword(textLower, kw))) {
      matched.push(name);
    }
  }
  return Array.from(new Set(matched)).slice(0, 3);
}

function capitalizeTr(word) {
  if (!word) return '';
  return word.charAt(0).toLocaleUpperCase('tr-TR') + word.slice(1);
}

function generateFallbackTags(requestText) {
  const tokens = trLower(requestText)
    .split(/[^a-zçğıöşü0-9]+/i)
    .filter((w) => w.length >= 2 && !TR_STOP_WORDS.has(w) && !EXTRA_STOP_WORDS.has(w));

  const unique = Array.from(new Set(tokens));
  const suggestions = [];

  if (unique.length >= 2) {
    suggestions.push({
      tag_name: `${capitalizeTr(unique[0])} ${capitalizeTr(unique[1])}`,
      keywords: unique.slice(0, 4),
      reason: 'Talep metninden türetildi'
    });
  }
  for (const w of unique.slice(0, 3)) {
    if (w.length < 3) continue;
    const label = `${capitalizeTr(w)} Hizmeti`;
    if (!suggestions.some((s) => trLower(s.tag_name) === trLower(label))) {
      suggestions.push({
        tag_name: label,
        keywords: [w, `${w} ustası`, `${w} servisi`],
        reason: `"${w}" kelimesi mevcut etiketlerde bulunmadı`
      });
    }
    if (suggestions.length >= 3) break;
  }

  if (suggestions.length === 0) {
    suggestions.push({
      tag_name: 'Genel Teknik Destek',
      keywords: ['teknik destek', 'onarım', 'bakım'],
      reason: 'Mevcut etiketlerle eşleşme bulunamadı'
    });
  }
  return suggestions.slice(0, 3);
}

function buildTaggingPrompt({ keywords, location, existingTags }) {
  const existingLines = existingTags.length
    ? existingTags.map((t) => `- ${t.tag_name} (kelimeler: ${(t.keywords || []).join(', ') || '-'})`).join('\n')
    : '(Sistemde henüz kayıtlı etiket yok)';

  return [
    'Sen bir hizmet ve kamu bildirimi taksonomi uzmanısın.',
    `Talep / Bildirim: "${keywords}"`,
    location ? `Lokasyon: "${location}"` : '',
    '',
    'Sistemdeki MEVCUT Etiketler:',
    existingLines,
    '',
    'GÖREV:',
    '1) Talebin muhatabına göre (Belediye/Kamu veya Özel Sektör) mevcut etiketlerden uygun olan varsa "matchedTags" içine birebir adını yaz, "suggestedNewTags" boş ([]) kalsın.',
    '2) Mevcut etiketlerde karşılığı yoksa "matchedTags" boş ([]) bırak ve 3 adet kısa Türkçe kategori etiketi öner.',
    '',
    'Sadece geçerli JSON döndür:',
    '{"matchedTags":["MevcutEtiketAdi"],"suggestedNewTags":[{"tag_name":"Yeni Etiket","keywords":["kelime1","kelime2","kelime3"],"reason":"Kısa gerekçe"}]}'
  ].filter(Boolean).join('\n');
}

async function suggestOrMatchTags({ keywords = '', location = '', existingTags = [], apiKey = '' }) {
  const cleanText = String(keywords || '').trim();
  const normalizedExisting = (Array.isArray(existingTags) ? existingTags : [])
    .map((t) => {
      if (typeof t === 'string') return { tag_name: t.replace(/^#/, '').trim(), keywords: [] };
      return {
        tag_name: String(t?.tag_name || t?.name || '').replace(/^#/, '').trim(),
        keywords: normalizeTags(t?.keywords || [])
      };
    })
    .filter((t) => t.tag_name);

  if (!cleanText) {
    return { mode: 'rule', action: 'none', matchedTags: [], suggestedNewTags: [] };
  }

  const ruleMatches = matchExistingTagsByRules(cleanText, normalizedExisting);
  if (ruleMatches.length > 0) {
    return { mode: 'rule', action: 'matched_existing', matchedTags: ruleMatches, suggestedNewTags: [] };
  }

  const resolvedKey = resolveAdminApiKey(apiKey);
  const detected = detectProviderFromKey(resolvedKey);

  if (detected.provider === 'none') {
    throw new Error('AI etiket önerisi için Admin Paneli → Ayarlar sekmesinden geçerli bir API anahtarı girip kaydedin.');
  }

  const prompt = buildTaggingPrompt({ keywords: cleanText, location, existingTags: normalizedExisting });
  const rawJson = await callProviderJson({ provider: detected.provider, apiKey: resolvedKey, model: detected.model, prompt });
  const parsed = parseJsonSafely(rawJson);

  const existingMap = new Map(normalizedExisting.map((t) => [trLower(t.tag_name), t.tag_name]));
  const rawMatched = Array.isArray(parsed?.matchedTags) ? parsed.matchedTags : [];
  const validMatched = [];
  const extraNewFromMatched = [];

  for (const m of rawMatched) {
    const cleanName = String(m || '').replace(/^#/, '').trim();
    if (!cleanName) continue;
    const exact = existingMap.get(trLower(cleanName));
    if (exact) validMatched.push(exact);
    else extraNewFromMatched.push({ tag_name: cleanName, keywords: [trLower(cleanName)], reason: 'AI önerisi' });
  }

  const uniqueMatched = Array.from(new Set(validMatched)).slice(0, 3);
  if (uniqueMatched.length > 0) {
    return {
      mode: 'live',
      providerLabel: detected.label,
      model: detected.model,
      action: 'matched_existing',
      matchedTags: uniqueMatched,
      suggestedNewTags: []
    };
  }

  const rawSuggestions = Array.isArray(parsed?.suggestedNewTags) ? parsed.suggestedNewTags : [];
  const mergedSuggestions = [...rawSuggestions, ...extraNewFromMatched]
    .map((item) => {
      const name = String(item?.tag_name || item?.name || '').replace(/^#/, '').trim();
      if (!name || existingMap.has(trLower(name))) return null;
      const kws = normalizeTags(item?.keywords || []).map(trLower).filter(Boolean);
      return {
        tag_name: name,
        keywords: kws.length ? Array.from(new Set(kws)).slice(0, 6) : [trLower(name)],
        reason: String(item?.reason || 'Mevcut etiketlerde karşılığı bulunamadı').trim()
      };
    })
    .filter(Boolean);

  const seen = new Set();
  const uniqueSuggestions = [];
  for (const s of mergedSuggestions) {
    const k = trLower(s.tag_name);
    if (!seen.has(k)) {
      seen.add(k);
      uniqueSuggestions.push(s);
    }
    if (uniqueSuggestions.length >= 3) break;
  }

  return {
    mode: 'live',
    providerLabel: detected.label,
    model: detected.model,
    action: 'suggest_new',
    matchedTags: [],
    suggestedNewTags: uniqueSuggestions.length ? uniqueSuggestions : generateFallbackTags(cleanText)
  };
}

// =====================================================================
// MESAJ ŞABLONU ÇÖZÜMLEYİCİ, SMS/E-POSTA SİMÜLASYONU & SAĞLAYICI KAYDI
// =====================================================================

function extractRegionDistrict(locationStr) {
  const clean = String(locationStr || '').trim();
  if (!clean) return 'bölgeniz';

  const withoutZip = clean.replace(/\b\d{5}\b/g, '').trim();
  const parts = withoutZip
    .split(/[,/|-]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const filtered = parts.filter(
    (p) => !/\b(sokak|sok\.|sk\.|cadde|caddesi|cad\.|cd\.|bulvar|bulvarı|blv\.|no:|no\b|kat:|daire:|d:|apt\.|sitesi|blok)\b/i.test(p)
  );

  const usable = filtered.length > 0 ? filtered : parts;
  if (usable.length >= 2) {
    return usable.slice(-2).join(', ');
  }
  return usable[0] || 'bölgeniz';
}

function renderOutreachTemplate(templateStr, vars = {}, descriptionText = '', appendSiteUrl = true) {
  const base = String(templateStr || '').trim() || DEFAULT_OUTREACH_TEMPLATES.outreach_sms_template;
  const resolvedDesc = String(descriptionText || DEFAULT_OUTREACH_TEMPLATES.outreach_description_template).trim();
  const regionText = extractRegionDistrict(vars.location);
  const topicText = String(vars.rawText || vars.matchedTag || 'hizmet').trim();
  const provText = String(vars.providerName || '').trim();
  const reqIdText = String(vars.requestId || '-').trim();

  const map = {
    '{providerName}': provText,
    '{saglayici_adi}': provText,
    '{location}': regionText,
    '{lokasyon}': regionText,
    '{rawText}': topicText,
    '{talep_konusu}': topicText,
    '{requestId}': reqIdText,
    '{talep_id}': reqIdText,
    '{entityType}': String(vars.entityType || 'OZEL').trim(),
    '{description}': resolvedDesc,
    '{kayit_linki}': '',
    '{kayitLinki}': ''
  };

  let rendered = Object.entries(map).reduce(
    (acc, [token, val]) => acc.split(token).join(val),
    base
  );

  rendered = rendered.replace(/[ \t]{2,}/g, ' ').replace(/\s+\n/g, '\n').trim();

  return appendSiteUrl ? ensureMoboolFooterUrl(rendered) : rendered;
}

async function getOutreachTemplatesFromDb() {
  const templates = { ...DEFAULT_OUTREACH_TEMPLATES };
  try {
    const res = await pool.query('SELECT * FROM system_settings LIMIT 100');
    if (res.rows.length > 0 && 'setting_key' in res.rows[0] && 'setting_value' in res.rows[0]) {
      for (const row of res.rows) {
        if (row.setting_key in templates && String(row.setting_value || '').trim()) {
          templates[row.setting_key] = String(row.setting_value).trim();
        }
      }
    } else if (res.rows.length > 0) {
      const firstRow = res.rows[0];
      for (const key of Object.keys(templates)) {
        if (firstRow[key] && String(firstRow[key]).trim()) {
          templates[key] = String(firstRow[key]).trim();
        }
      }
    }
  } catch (err) {
    console.warn('[OUTREACH TEMPLATES] system_settings okuma uyarısı:', err.message);
  }
  return templates;
}

function normalizePhoneForStorage(raw) {
  const str = cleanContactText(raw);
  if (!str) return null;
  const digits = str.replace(/\D/g, '');
  if (digits.length < 3) return null;
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function isRealEmail(raw) {
  return Boolean(cleanEmailText(raw));
}

function parseCityDistrict(locationStr) {
  const clean = String(locationStr || '').trim();
  if (!clean) return { city: null, district: null };
  const parts = clean.split(/[,/|-]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return { district: parts[0], city: parts[parts.length - 1] };
  return { district: null, city: parts[0] || null };
}

function extractRequestKeywords(request = {}) {
  const collected = [];
  for (const field of [request.keywords, request.ai_keywords]) {
    if (Array.isArray(field)) collected.push(...field);
    else if (typeof field === 'string' && field.trim()) collected.push(...field.split(','));
  }
  if (Array.isArray(request.tags)) collected.push(...request.tags);

  const rawText = String(request.raw_text || '').trim();
  if (rawText) {
    const tokens = trLower(rawText)
      .split(/[^a-zçğıöşü0-9]+/i)
      .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !TR_STOP_WORDS.has(w) && !EXTRA_STOP_WORDS.has(w));
    collected.push(...tokens);
  }
  return cleanStringArray(collected).slice(0, 50);
}

async function sendSmsAdapter({ to, message, requestId, providerName }) {
  console.log(`[SIMULATED SMS] -> ${to} (${providerName}) [REQ-${requestId || '-'}]: ${message}`);
  return { channel: 'SMS', status: 'SIMULATED_SENT', to, message, sentAt: new Date().toISOString() };
}

async function sendEmailAdapter({ to, subject, message, requestId, providerName }) {
  console.log(`[SIMULATED EMAIL] -> ${to} (${providerName}) [REQ-${requestId || '-'}] | Konu: ${subject}`);
  return { channel: 'EMAIL', status: 'SIMULATED_SENT', to, subject, message, sentAt: new Date().toISOString() };
}

async function logNotificationToDb({ requestId, recipient, body, status }) {
  try {
    await insertSimulatedNotificationLog({
      requestId,
      recipient,
      recipientType: 'PROVIDER',
      body,
      status
    });
  } catch (err) {
    console.warn('[AGENT OUTREACH] outbound_notifications log yazma uyarısı:', err.message);
  }
}

async function saveOrUpdateProvider({ candidate, request }) {
  const schema = await getTableSchema('service_providers');
  if (schema.size === 0) throw new Error('service_providers tablosu bulunamadı.');

  const name = String(candidate.name || 'AI Önerilen Sağlayıcı').trim();
  const mobilePhone = normalizePhoneForStorage(candidate.mobile);
  const landlinePhone = normalizePhoneForStorage(candidate.landline);
  const generalPhone = normalizePhoneForStorage(candidate.phone);
  const primaryPhone = mobilePhone || landlinePhone || generalPhone;

  const validEmail = cleanEmailText(candidate.email) || null;
  const location = String(candidate.location || request?.location || '').trim();
  const { city, district } = parseCityDistrict(location);
  const sourceText = String(candidate.source || 'AI_AGENT').trim();
  const reasonText = String(candidate.reason || '').trim();

  const requestKeywords = extractRequestKeywords(request);
  const mergedKeywords = cleanStringArray([
    candidate.matchedTag,
    ...requestKeywords,
    ...(Array.isArray(candidate.keywords) ? candidate.keywords : [])
  ]).slice(0, 50);
  const finalKeywords = mergedKeywords.length > 0 ? mergedKeywords : ['genel hizmet'];

  const mergedTags = Array.from(
    new Set(
      [candidate.matchedTag, ...(Array.isArray(request?.tags) ? request.tags : [])]
        .map((t) => String(t || '').replace(/^#/, '').trim())
        .filter(Boolean)
    )
  );

  let existing = null;
  if (primaryPhone && primaryPhone.length >= 7) {
    const r = await pool.query(
      `SELECT * FROM service_providers
       WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $1
       LIMIT 1`,
      [primaryPhone]
    );
    existing = r.rows[0] || null;
  }
  if (!existing && validEmail && schema.has('email')) {
    const r = await pool.query('SELECT * FROM service_providers WHERE LOWER(email) = LOWER($1) LIMIT 1', [validEmail]);
    existing = r.rows[0] || null;
  }
  if (!existing) {
    const r = await pool.query('SELECT * FROM service_providers WHERE LOWER(name) = LOWER($1) LIMIT 1', [name]);
    existing = r.rows[0] || null;
  }

  if (existing) {
    const updates = [];
    const values = [];

    if (validEmail && !existing.email && schema.has('email')) {
      values.push(validEmail);
      updates.push(`email = $${values.length}`);
    }
    if (primaryPhone && (!existing.phone || String(existing.phone).startsWith('EPOSTA-')) && schema.has('phone')) {
      values.push(primaryPhone);
      updates.push(`phone = $${values.length}`);
    }
    if (schema.has('service_keywords')) {
      const existingKw = toSafeArray(existing.service_keywords);
      const nextKeywords = cleanStringArray([...existingKw, ...finalKeywords]).slice(0, 50);
      values.push(formatArrayForColumn(schema.get('service_keywords'), nextKeywords));
      updates.push(`service_keywords = $${values.length}`);
    }
    if (schema.has('tags') && mergedTags.length > 0) {
      const nextTags = Array.from(new Set([...toSafeArray(existing.tags), ...mergedTags]));
      values.push(formatArrayForColumn(schema.get('tags'), nextTags));
      updates.push(`tags = $${values.length}`);
    }
    if (location && !existing.address && schema.has('address')) {
      values.push(location);
      updates.push(`address = $${values.length}`);
    }
    if (city && !existing.city && schema.has('city')) {
      values.push(city);
      updates.push(`city = $${values.length}`);
    }
    if (district && !existing.district && schema.has('district')) {
      values.push(district);
      updates.push(`district = $${values.length}`);
    }

    if (updates.length > 0) {
      values.push(existing.id);
      const updRes = await pool.query(
        `UPDATE service_providers SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
        values
      );
      return { provider: updRes.rows[0], providerStatus: 'UPDATED' };
    }
    return { provider: existing, providerStatus: 'EXISTING' };
  }

  const phoneToStore = primaryPhone || `EPOSTA-${Date.now().toString().slice(-6)}`;
  const record = { name, phone: phoneToStore };

  if (schema.has('email')) record.email = validEmail;
  if (schema.has('service_keywords')) {
    record.service_keywords = formatArrayForColumn(schema.get('service_keywords'), finalKeywords);
  }
  if (schema.has('communication_channels')) {
    const channels = [];
    if (mobilePhone) channels.push('PHONE', 'SMS', 'WHATSAPP');
    else if (primaryPhone) channels.push('PHONE');
    if (validEmail) channels.push('EMAIL');
    record.communication_channels = formatArrayForColumn(schema.get('communication_channels'), channels.length ? channels : ['PHONE', 'EMAIL']);
  }
  if (schema.has('priority_score')) record.priority_score = 100;
  if (schema.has('tags')) record.tags = formatArrayForColumn(schema.get('tags'), mergedTags);
  if (schema.has('source')) record.source = candidate.entityType === 'KAMU' ? 'PUBLIC_INSTITUTION' : 'AI_AGENT';
  if (schema.has('address')) record.address = location || null;
  if (schema.has('city') && city) record.city = city;
  if (schema.has('district') && district) record.district = district;
  if (schema.has('description')) {
    const descParts = [
      reasonText,
      cleanContactText(candidate.mobile) ? `Cep: ${cleanContactText(candidate.mobile)}` : '',
      cleanContactText(candidate.landline) ? `Sabit: ${cleanContactText(candidate.landline)}` : '',
      cleanContactText(candidate.phone) ? `Hat: ${cleanContactText(candidate.phone)}` : '',
      candidate.website ? `Web: ${candidate.website}` : '',
      sourceText ? `Kaynak: ${sourceText}` : ''
    ].filter(Boolean);
    record.description = descParts.join(' | ') || null;
  }

  const keys = Object.keys(record);
  const placeholders = keys.map((_, idx) => `$${idx + 1}`).join(', ');
  const insRes = await pool.query(
    `INSERT INTO service_providers (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`,
    keys.map((k) => record[k])
  );
  return { provider: insRes.rows[0], providerStatus: 'CREATED' };
}

async function saveProviderAndSendOutreach({ candidate = {}, request = {}, channels = ['SMS'], customMessage = '' }) {
  const name = String(candidate.name || '').trim();
  if (!name) {
    const err = new Error('Sağlayıcı veya kurum adı boş olamaz.');
    err.statusCode = 400;
    throw err;
  }

  const requestedChannels = Array.isArray(channels) && channels.length > 0
    ? channels.map((c) => String(c).toUpperCase())
    : ['SMS'];

  const wantSms = requestedChannels.includes('SMS');
  const wantEmail = requestedChannels.includes('EMAIL');
  const targetPhone =
    normalizePhoneForStorage(candidate.mobile) ||
    normalizePhoneForStorage(candidate.phone) ||
    normalizePhoneForStorage(candidate.landline);
  const validEmail = cleanEmailText(candidate.email) || null;

  if (wantSms && !wantEmail && !targetPhone) {
    const err = new Error('SMS göndermek için telefon numarası gerekli. "Düzenle" butonundan telefon girebilir veya E-posta kanalını kullanabilirsiniz.');
    err.statusCode = 400;
    throw err;
  }
  if (wantEmail && !wantSms && !validEmail) {
    const err = new Error('Geçerli e-posta adresi yok. Karttaki "Düzenle" butonundan e-posta girip tekrar deneyin.');
    err.statusCode = 400;
    throw err;
  }
  if (!targetPhone && !validEmail) {
    const err = new Error('Kaydetmek için en az bir telefon veya e-posta adresi gerekli.');
    err.statusCode = 400;
    throw err;
  }

  const { provider, providerStatus } = await saveOrUpdateProvider({ candidate, request });

  const reqId = request?.id || '';
  const regionLoc = extractRegionDistrict(request?.location || candidate.location);
  const reqText = String(request?.raw_text || candidate.matchedTag || 'hizmet').trim();
  const tplVars = {
    providerName: name,
    location: regionLoc,
    rawText: reqText,
    requestId: reqId,
    entityType: candidate.entityType || 'OZEL'
  };
  const dbTemplates = await getOutreachTemplatesFromDb();
  const renderedDescription = renderOutreachTemplate(
    dbTemplates.outreach_description_template,
    tplVars,
    '',
    false
  );

  const resolvedSmsMessage = ensureMoboolFooterUrl(
    String(customMessage || '').trim() ||
    renderOutreachTemplate(dbTemplates.outreach_sms_template, tplVars, renderedDescription)
  );

  const resolvedEmailMessage = ensureMoboolFooterUrl(
    String(customMessage || '').trim() ||
    renderOutreachTemplate(dbTemplates.outreach_email_template, tplVars, renderedDescription)
  );

  const dispatches = [];
  const warnings = [];

  if (wantSms) {
    if (targetPhone) {
      const smsRes = await sendSmsAdapter({ to: targetPhone, message: resolvedSmsMessage, requestId: reqId, providerName: name });
      dispatches.push(smsRes);
      await logNotificationToDb({
        requestId: reqId,
        recipient: targetPhone,
        body: `[SIMÜLASYON SMS | AI Kayıt #${provider.id}: ${name}] ${resolvedSmsMessage}`,
        status: 'SIMULATED_SMS'
      });
    } else {
      warnings.push('Telefon numarası olmadığı için SMS atlandı.');
    }
  }

  if (wantEmail) {
    if (validEmail) {
      const subject = `Mobool Yeni Talep / Bildirim (#REQ-${reqId}) - ${regionLoc}`;
      const emailRes = await sendEmailAdapter({ to: validEmail, subject, message: resolvedEmailMessage, requestId: reqId, providerName: name });
      dispatches.push(emailRes);
      await logNotificationToDb({
        requestId: reqId,
        recipient: validEmail,
        body: `[SIMÜLASYON E-POSTA | AI Kayıt #${provider.id} | Konu: ${subject}] ${resolvedEmailMessage}`,
        status: 'SIMULATED_EMAIL'
      });
    } else {
      warnings.push('E-posta adresi olmadığı için e-posta atlandı.');
    }
  }

  return { success: true, provider, providerStatus, dispatches, warnings };
}

// =====================================================================
// SAĞLAYICI PROFİL & AYARLAR (OKUMA / GÜNCELLEME)
// =====================================================================

function formatProviderProfileRow(row) {
  if (!row) return null;
  return {
    ...row,
    service_keywords: toSafeArray(row.service_keywords),
    tags: toSafeArray(row.tags),
    communication_channels: toSafeArray(row.communication_channels)
  };
}

async function getProviderProfile({ id, phone }) {
  let row = null;
  if (id && Number(id)) {
    const r = await pool.query('SELECT * FROM service_providers WHERE id = $1 LIMIT 1', [Number(id)]);
    row = r.rows[0] || null;
  }
  if (!row && phone) {
    const norm = normalizePhoneForStorage(phone);
    if (norm) {
      const r = await pool.query(
        `SELECT * FROM service_providers
         WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $1
         LIMIT 1`,
        [norm]
      );
      row = r.rows[0] || null;
    }
  }
  if (!row) {
    const err = new Error('Sağlayıcı kaydı bulunamadı.');
    err.statusCode = 404;
    throw err;
  }
  return formatProviderProfileRow(row);
}

async function updateProviderProfile(id, payload = {}) {
  const providerId = Number(id);
  if (!providerId) {
    const err = new Error('Geçersiz sağlayıcı ID.');
    err.statusCode = 400;
    throw err;
  }

  const schema = await getTableSchema('service_providers');
  const existingRes = await pool.query('SELECT * FROM service_providers WHERE id = $1 LIMIT 1', [providerId]);
  const existing = existingRes.rows[0];
  if (!existing) {
    const err = new Error('Güncellenecek sağlayıcı bulunamadı.');
    err.statusCode = 404;
    throw err;
  }

  const updates = [];
  const values = [];
  const pushUpdate = (col, val) => {
    if (!schema.has(col)) return;
    values.push(val);
    updates.push(`${col} = $${values.length}`);
  };

  if (payload.name !== undefined) {
    const cleanName = String(payload.name || '').trim();
    if (!cleanName) {
      const err = new Error('Firma adı boş olamaz.');
      err.statusCode = 400;
      throw err;
    }
    pushUpdate('name', cleanName);
  }

  if (payload.phone !== undefined) {
    const normPhone = normalizePhoneForStorage(payload.phone);
    if (!normPhone || normPhone.length < 7) {
      const err = new Error('Geçerli bir telefon numarası girin.');
      err.statusCode = 400;
      throw err;
    }
    const dupCheck = await pool.query(
      `SELECT id FROM service_providers
       WHERE id <> $1
         AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $2
       LIMIT 1`,
      [providerId, normPhone]
    );
    if (dupCheck.rows.length > 0) {
      const err = new Error('Bu telefon numarası başka bir sağlayıcıda kayıtlı.');
      err.statusCode = 409;
      throw err;
    }
    pushUpdate('phone', normPhone);
  }

  if (payload.email !== undefined) {
    const rawEmail = String(payload.email || '').trim().toLowerCase();
    if (rawEmail && !isRealEmail(rawEmail)) {
      const err = new Error('Geçersiz e-posta adresi formatı.');
      err.statusCode = 400;
      throw err;
    }
    pushUpdate('email', rawEmail || null);
  }

  const rawKeywords = payload.serviceKeywords ?? payload.service_keywords;
  if (rawKeywords !== undefined) {
    const kwList = Array.isArray(rawKeywords) ? rawKeywords : String(rawKeywords || '').split(',');
    const cleanKws = cleanStringArray(kwList).slice(0, 50);
    if (cleanKws.length === 0) {
      const err = new Error('En az 1 adet hizmet anahtar kelimesi girilmelidir.');
      err.statusCode = 400;
      throw err;
    }
    pushUpdate('service_keywords', formatArrayForColumn(schema.get('service_keywords'), cleanKws));
  }

  if (payload.tags !== undefined) {
    const tagList = Array.isArray(payload.tags) ? payload.tags : String(payload.tags || '').split(',');
    const cleanTags = Array.from(new Set(tagList.map((t) => String(t || '').replace(/^#/, '').trim()).filter(Boolean)));
    pushUpdate('tags', formatArrayForColumn(schema.get('tags'), cleanTags));
  }

  const rawChannels = payload.communicationChannels ?? payload.communication_channels;
  if (rawChannels !== undefined) {
    const chList = Array.from(
      new Set((Array.isArray(rawChannels) ? rawChannels : []).map((c) => String(c || '').toUpperCase()).filter(Boolean))
    );
    const finalCh = chList.length ? chList : ['PHONE', 'SMS'];
    pushUpdate('communication_channels', formatArrayForColumn(schema.get('communication_channels'), finalCh));
  }

  for (const textCol of ['address', 'city', 'district', 'neighborhood', 'postal_code', 'description']) {
    if (payload[textCol] !== undefined) {
      const cleanVal = String(payload[textCol] || '').trim();
      pushUpdate(textCol, cleanVal || null);
    }
  }

  if (updates.length === 0) return formatProviderProfileRow(existing);

  values.push(providerId);
  const updRes = await pool.query(
    `UPDATE service_providers SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
    values
  );
  return formatProviderProfileRow(updRes.rows[0]);
}

// =====================================================================
// SAĞLAYICI YENİ TEKLİF VERME & ÖNCEKİ STATÜYE (POOL) DÖNME
// =====================================================================

async function reviseOfferAndReturnToPool({
  requestId,
  providerId,
  providerBudget = null,
  providerCurrency = 'TRY',
  providerTargetDate = null,
  providerDescription = ''
}) {
  const reqId = Number(requestId);
  const provId = Number(providerId);

  if (!reqId || !provId) {
    const err = new Error('Geçersiz talep veya sağlayıcı bilgisi.');
    err.statusCode = 400;
    throw err;
  }

  const hasBudget = providerBudget !== '' && providerBudget !== null && providerBudget !== undefined;
  const parsedBudget = hasBudget ? Number(providerBudget) : null;
  if (hasBudget && Number.isNaN(parsedBudget)) {
    const err = new Error('Geçerli bir tutar giriniz.');
    err.statusCode = 400;
    throw err;
  }

  const cleanDesc = String(providerDescription || '').trim();
  const cleanTargetDate = providerTargetDate ? new Date(providerTargetDate).toISOString() : null;

  if (!hasBudget && !cleanTargetDate && !cleanDesc) {
    const err = new Error('Yeni teklif için en az tutar, tarih veya açıklama girmelisiniz.');
    err.statusCode = 400;
    throw err;
  }

  const requestsSchema = await getTableSchema('requests');
  const interestsSchema = await getTableSchema('request_interests');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const reqRes = await client.query('SELECT * FROM requests WHERE id = $1 FOR UPDATE', [reqId]);
    const reqRow = reqRes.rows[0];
    if (!reqRow) {
      const err = new Error('Talep bulunamadı.');
      err.statusCode = 404;
      throw err;
    }

    const currentStatus = String(reqRow.status || '').toUpperCase();
    if (currentStatus !== 'MATCHED') {
      const err = new Error(`Yeni teklif yalnızca onay bekleyen (MATCHED) taleplerde verilebilir (Mevcut: ${currentStatus}).`);
      err.statusCode = 400;
      throw err;
    }

    const assignedProvId = reqRow.matched_provider_id ?? reqRow.provider_id ?? null;
    if (assignedProvId && Number(assignedProvId) !== provId) {
      const err = new Error('Bu talep şu an başka bir sağlayıcıya atanmış durumda.');
      err.statusCode = 403;
      throw err;
    }

    await client.query(
      `INSERT INTO request_provider_details (
         request_id, provider_id, provider_budget, provider_currency,
         provider_target_date, provider_description, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
       ON CONFLICT (request_id, provider_id)
       DO UPDATE SET
         provider_budget = EXCLUDED.provider_budget,
         provider_currency = EXCLUDED.provider_currency,
         provider_target_date = EXCLUDED.provider_target_date,
         provider_description = EXCLUDED.provider_description,
         updated_at = CURRENT_TIMESTAMP`,
      [reqId, provId, parsedBudget, providerCurrency || 'TRY', cleanTargetDate, cleanDesc || null]
    );

    if (interestsSchema.size > 0) {
      const existingInterest = await client.query(
        'SELECT id FROM request_interests WHERE request_id = $1 AND provider_id = $2 LIMIT 1',
        [reqId, provId]
      );

      if (existingInterest.rows.length > 0) {
        const interestSet = ["status = 'WAITING'"];
        if (interestsSchema.has('updated_at')) interestSet.push('updated_at = CURRENT_TIMESTAMP');
        await client.query(
          `UPDATE request_interests SET ${interestSet.join(', ')} WHERE request_id = $1 AND provider_id = $2`,
          [reqId, provId]
        );
      } else {
        await client.query(
          `INSERT INTO request_interests (request_id, provider_id, status) VALUES ($1, $2, 'WAITING')`,
          [reqId, provId]
        );
      }
    }

    const reqSet = ["status = 'POOL'"];
    if (requestsSchema.has('matched_provider_id')) reqSet.push('matched_provider_id = NULL');
    if (requestsSchema.has('provider_id')) reqSet.push('provider_id = NULL');
    if (requestsSchema.has('updated_at')) reqSet.push('updated_at = CURRENT_TIMESTAMP');

    const updatedReqRes = await client.query(
      `UPDATE requests SET ${reqSet.join(', ')} WHERE id = $1 RETURNING *`,
      [reqId]
    );

    await client.query('COMMIT');

    if (reqRow.contact_value) {
      const budgetText = parsedBudget !== null ? `${parsedBudget} ${providerCurrency || 'TRY'}` : 'Belirtilmedi';
      await logNotificationToDb({
        requestId: reqId,
        recipient: reqRow.contact_value,
        body: `[YENİ TEKLİF | Sağlayıcı #${provId}] #REQ-${reqId} için yeni teklif iletildi (Tutar: ${budgetText}). Talep müşteri seçimi için havuza (POOL) döndü.`,
        status: 'REVISED_OFFER'
      });
    }

    return {
      success: true,
      previousStatus: currentStatus,
      newStatus: 'POOL',
      request: updatedReqRes.rows[0]
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================================
// MÜŞTERİ ETİKET ÖNERİSİ (PASİF) & TAG KAYDI
// =====================================================================

async function suggestCustomerRequestTags() {
  return {
    mode: 'disabled',
    suggestions: [],
    message: 'Müşteri tarafı AI etiket önerisi pasif durumda.'
  };
}

module.exports = {
  searchProvidersByRequest,
  suggestOrMatchTags,
  suggestCustomerRequestTags,
  confirmAndSaveTag,
  saveProviderAndSendOutreach,
  getProviderProfile,
  updateProviderProfile,
  reviseOfferAndReturnToPool,
  detectProviderFromKey,
  renderOutreachTemplate,
  DEFAULT_OUTREACH_TEMPLATES
};