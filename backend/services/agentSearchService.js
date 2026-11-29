// backend/services/agentSearchService.js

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

function detectProviderFromKey(rawKey = '') {
  const key = String(rawKey || '').trim();
  if (!key) {
    return { provider: 'mock', label: 'Test / Mock Modu', model: 'mock-v1' };
  }
  if (key.startsWith('AIza')) {
    return { provider: 'gemini', label: 'Google Gemini (Web Arama)', model: 'gemini-2.5-flash' };
  }
  if (key.startsWith('sk-ant-')) {
    return { provider: 'anthropic', label: 'Anthropic Claude', model: 'claude-sonnet-4-5' };
  }
  if (key.startsWith('sk-or-')) {
    return { provider: 'openrouter', label: 'OpenRouter', model: 'google/gemini-2.5-flash' };
  }
  if (key.startsWith('sk-')) {
    return { provider: 'openai', label: 'OpenAI (Web Arama)', model: 'gpt-5-mini' };
  }
  if (key.startsWith('gsk_')) {
    return { provider: 'groq', label: 'Groq (Llama 3.3)', model: 'llama-3.3-70b-versatile' };
  }
  throw new Error('Desteklenmeyen API key formatı. Geçerli önekler: AIza..., sk-..., sk-ant-..., sk-or-..., gsk_...');
}

// 1. AŞAMA PROMPT: JSON zorlamadan, chat ekranındaki gibi derin yerel web araması yap
function buildResearchPrompt({ keywords, location, cleanTags }) {
  const tagText = cleanTags.length ? cleanTags.join(', ') : '';
  const locText = location.trim() || 'İstanbul, Türkiye';
  const kwText = keywords.trim() || tagText || 'Teknik servis';

  return [
    'Türkiye yerel hizmet piyasası için Google/web araması yaparak gerçek hizmet sağlayıcı bul.',
    `Aranacak Lokasyon: ${locText}`,
    `Müşteri Talebi / Anahtar Kelimeler: ${kwText}`,
    tagText ? `Hizmet Etiketleri: ${tagText}` : '',
    '',
    'Arama Kuralları:',
    `- "${locText}" bölgesinde (veya hemen yakın çevresinde) bu işi fiilen yapan TAM 4 adet gerçek ve aktif işletme/usta bul.`,
    '- Gerçek işletme adı, mümkünse web sitesinde veya Google işletme kayıtlarında yer alan gerçek telefon numarası, açık ilçe/semt bilgisi ve kaynak bilgisini (web sitesi veya rehber adı) çıkar.',
    '- Telefon numarasını arama sonuçlarında net göremiyorsan asla uydurma; "Webden doğrulanmalı" diye belirt.',
    '- 4 işletmeyi madde madde, net bilgilerle yaz.'
  ].filter(Boolean).join('\n');
}

// 2. AŞAMA PROMPT: Araştırma metnini bozulmayacak saf JSON'a çevir
function buildFormatterPrompt({ researchText, groundingSources, location, primaryTag }) {
  const sourcesBlock = groundingSources.length
    ? `\nDoğrulanmış Web Kaynakları:\n${groundingSources.slice(0, 8).join('\n')}`
    : '';

  return [
    'Aşağıdaki araştırma notlarından TAM 4 adet hizmet sağlayıcıyı geçerli JSON nesnesine dönüştür.',
    'Sadece JSON döndür. Metin içinde çift tırnak kullanman gerekirse tek tırnak kullan.',
    'Şema:',
    '{"results":[{"name":"Firma Adı","phone":"Telefon veya Webden doğrulanmalı","location":"İlçe, İl","matchedTag":"İlgili Etiket","source":"Web sitesi veya kaynak adı","reason":"Neden uygun (maksimum 1 kısa cümle)"}]}',
    '',
    `Varsayılan Lokasyon: ${location || 'Belirtilen Bölge'}`,
    `Varsayılan Etiket: ${primaryTag || 'Genel'}`,
    '',
    'Araştırma Notları:',
    researchText,
    sourcesBlock
  ].join('\n');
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

function normalizeResults(parsed, fallbackLocation, fallbackTag) {
  const list = Array.isArray(parsed) ? parsed : parsed?.results;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('Model geçerli aday listesi döndürmedi.');
  }

  return list.slice(0, 4).map((item, idx) => ({
    name: String(item?.name || `Önerilen Firma ${idx + 1}`).trim(),
    phone: String(item?.phone || 'Webden doğrulanmalı').trim(),
    location: String(item?.location || fallbackLocation || 'Belirtilen Bölge').trim(),
    matchedTag: String(item?.matchedTag || fallbackTag || 'Genel').trim(),
    source: String(item?.source || 'Web Arama').trim(),
    reason: String(item?.reason || 'Talep ve lokasyon eşleşmesi').trim()
  }));
}

// --- ORTAK SAF JSON LLM ÇAĞRISI (ETİKETLEME & BİÇİMLENDİRME İÇİN) ---
async function callProviderJson({ provider, apiKey, model, prompt }) {
  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Gemini JSON hatası (${res.status})`);
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n');
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `OpenAI JSON hatası (${res.status})`);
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
        max_tokens: 1200,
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
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders
    },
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

// --- GEMINI (2 AŞAMALI: SEARCH GROUNDING -> NATIVE JSON) ---
async function runGeminiTwoStep({ apiKey, model, researchPrompt, location, primaryTag }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const searchRes = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: researchPrompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.3 }
    })
  });

  const searchData = await searchRes.json();
  if (!searchRes.ok) {
    throw new Error(searchData.error?.message || `Gemini arama hatası (${searchRes.status})`);
  }

  const candidate = searchData.candidates?.[0];
  const researchText = (candidate?.content?.parts || []).map((p) => p.text || '').join('\n').trim();
  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  const groundingSources = chunks
    .map((c) => (c.web ? `${c.web.title || 'Kaynak'}: ${c.web.uri || ''}` : ''))
    .filter(Boolean);

  if (!researchText) {
    throw new Error('Gemini web aramasından metin yanıtı dönmedi.');
  }

  const formatterPrompt = buildFormatterPrompt({
    researchText,
    groundingSources,
    location,
    primaryTag
  });

  return callProviderJson({ provider: 'gemini', apiKey, model, prompt: formatterPrompt });
}

// --- OPENAI (2 AŞAMALI: WEB SEARCH -> JSON_OBJECT) ---
async function runOpenAITwoStep({ apiKey, model, researchPrompt, location, primaryTag }) {
  const searchRes = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      tools: [{ type: 'web_search' }],
      input: researchPrompt
    })
  });

  const searchData = await searchRes.json();
  if (!searchRes.ok) {
    throw new Error(searchData.error?.message || `OpenAI arama hatası (${searchRes.status})`);
  }

  let researchText = searchData.output_text || '';
  if (!researchText) {
    const chunks = [];
    for (const item of searchData.output || []) {
      for (const part of item.content || []) {
        if (part.text) chunks.push(part.text);
      }
    }
    researchText = chunks.join('\n').trim();
  }

  const formatterPrompt = buildFormatterPrompt({
    researchText,
    groundingSources: [],
    location,
    primaryTag
  });

  return callProviderJson({ provider: 'openai', apiKey, model, prompt: formatterPrompt });
}

async function searchMockProviders({ keywords = '', location = '', cleanTags = [] }) {
  const primaryTag = cleanTags[0] || 'Genel Teknik Servis';
  const cleanLocation = location.trim() || 'Belirtilen Bölge';
  const shortKeyword = keywords.trim().slice(0, 60) || primaryTag;

  await new Promise((resolve) => setTimeout(resolve, 350));

  return [
    {
      name: `${cleanLocation} Merkez ${primaryTag}`,
      phone: '0532 000 01 01',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: `Konum (${cleanLocation}) ve "${shortKeyword}" ifadesiyle doğrudan eşleşti.`
    },
    {
      name: `Hızlı Müdahale ${primaryTag} Ekibi`,
      phone: '0533 000 02 02',
      location: `${cleanLocation} Çevresi`,
      matchedTag: cleanTags[1] || primaryTag,
      source: 'MOCK_AGENT',
      reason: `Etiket eşleşmesi (${cleanTags.join(', ') || primaryTag}) ve bölge kapsamı uygun.`
    },
    {
      name: `ProTeknik ${primaryTag} & Onarım`,
      phone: '0542 000 03 03',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: 'Anahtar kelime ve yüksek değerlendirme profili nedeniyle listelendi.'
    },
    {
      name: `7/24 ${cleanLocation} Uzman Servis`,
      phone: '0555 000 04 04',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: 'Aynı ilçe içinde aktif hizmet kaydı bulundu.'
    }
  ];
}

async function searchProvidersByRequest({ keywords = '', location = '', tags = [], apiKey = '' }) {
  const cleanTags = normalizeTags(tags);
  const primaryTag = cleanTags[0] || 'Genel';
  const resolvedKey = String(
    apiKey ||
    process.env.AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();

  const detected = detectProviderFromKey(resolvedKey);
  console.log(`[AGENT SEARCH] provider=${detected.provider} loc="${location}" tags=[${cleanTags.join(',')}] kw="${String(keywords).slice(0, 50)}"`);

  if (detected.provider === 'mock') {
    const results = await searchMockProviders({ keywords, location, cleanTags });
    return {
      mode: 'mock',
      provider: detected.provider,
      providerLabel: detected.label,
      model: detected.model,
      count: results.length,
      results
    };
  }

  const researchPrompt = buildResearchPrompt({ keywords, location, cleanTags });
  let jsonText = '';

  if (detected.provider === 'gemini') {
    jsonText = await runGeminiTwoStep({
      apiKey: resolvedKey,
      model: detected.model,
      researchPrompt,
      location,
      primaryTag
    });
  } else if (detected.provider === 'openai') {
    jsonText = await runOpenAITwoStep({
      apiKey: resolvedKey,
      model: detected.model,
      researchPrompt,
      location,
      primaryTag
    });
  } else {
    const prompt = buildFormatterPrompt({
      researchText: researchPrompt,
      groundingSources: [],
      location,
      primaryTag
    });
    jsonText = await callProviderJson({
      provider: detected.provider,
      apiKey: resolvedKey,
      model: detected.model,
      prompt
    });
  }

  const parsed = parseJsonSafely(jsonText);
  const results = normalizeResults(parsed, location, primaryTag);

  return {
    mode: 'live',
    provider: detected.provider,
    providerLabel: detected.label,
    model: detected.model,
    count: results.length,
    results
  };
}

// =====================================================================
// AKILLI ETİKETLEME & YENİ ETİKET ÖNERİSİ (SALT OKUNUR)
// =====================================================================

const TR_STOP_WORDS = new Set([
  've', 'veya', 'ile', 'için', 'bir', 'bu', 'şu', 'ben', 'biz', 'var', 'yok',
  'acil', 'lazım', 'gerekiyor', 'istiyorum', 'arıyorum', 'yardım', 'lütfen',
  'hemen', 'bugün', 'yarın', 'evde', 'evim', 'evime', 'işyerim', 'ofis',
  'hizmet', 'hizmeti', 'usta', 'ustası', 'servis', 'servisi', 'firma',
  'oldu', 'oluyor', 'yapacak', 'yaptırmak', 'ettirmek', 'bakacak', 'lazim'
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

function generateMockNewTags(requestText) {
  const tokens = trLower(requestText)
    .split(/[^a-zçğıöşü0-9]+/i)
    .filter((w) => w.length >= 3 && !TR_STOP_WORDS.has(w));

  const unique = Array.from(new Set(tokens));
  const suggestions = [];

  if (unique.length >= 2) {
    suggestions.push({
      tag_name: `${capitalizeTr(unique[0])} ${capitalizeTr(unique[1])}`,
      keywords: unique.slice(0, 4),
      reason: 'Talep metnindeki ana hizmet ifadesinden türetildi'
    });
  }
  for (const w of unique.slice(0, 3)) {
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
    ? existingTags
        .map((t) => `- ${t.tag_name} (kelimeler: ${(t.keywords || []).join(', ') || '-'})`)
        .join('\n')
    : '(Sistemde henüz kayıtlı etiket yok)';

  return [
    'Sen bir hizmet pazaryeri taksonomi ve etiketleme uzmanısın.',
    `Müşteri Talebi: "${keywords}"`,
    location ? `Lokasyon: "${location}"` : '',
    '',
    'Sistemdeki MEVCUT Etiketler:',
    existingLines,
    '',
    'GÖREV:',
    '1) Önce talebi yukarıdaki MEVCUT etiketlerden biri (veya en fazla 2 tanesi) ile anlam olarak eşleştirip eşleştiremeyeceğine bak.',
    '2) Mevcut etiketlerden uygun olan varsa "matchedTags" dizisine MEVCUT listedeki birebir adını yaz ve "suggestedNewTags" dizisini boş ([]) bırak.',
    '3) Mevcut etiketlerin HİÇBİRİ bu talebi doğrudan karşılamıyorsa "matchedTags" boş ([]) bırak ve "suggestedNewTags" içine sisteme eklenebilecek 3 adet kısa, genel, Türkçe YENİ kategori etiketi öner (her biri için 3-5 adet küçük harfli eşleşme anahtar kelimesi ekle).',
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
    return {
      mode: 'rule',
      action: 'none',
      matchedTags: [],
      suggestedNewTags: []
    };
  }

  // 1. Önce hızlı yerel kural eşleşmesi (mevcut etiketlerde birebir/kelime eşleşmesi varsa anında etiketle)
  const ruleMatches = matchExistingTagsByRules(cleanText, normalizedExisting);
  if (ruleMatches.length > 0) {
    return {
      mode: 'rule',
      action: 'matched_existing',
      matchedTags: ruleMatches,
      suggestedNewTags: []
    };
  }

  // 2. Kural eşleşmediyse API key varsa yapay zeka ile semantik kontrol + yeni etiket önerisi
  const resolvedKey = String(
    apiKey ||
    process.env.AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();

  const detected = detectProviderFromKey(resolvedKey);

  if (detected.provider === 'mock') {
    return {
      mode: 'mock',
      providerLabel: detected.label,
      model: detected.model,
      action: 'suggest_new',
      matchedTags: [],
      suggestedNewTags: generateMockNewTags(cleanText)
    };
  }

  const prompt = buildTaggingPrompt({
    keywords: cleanText,
    location,
    existingTags: normalizedExisting
  });

  const rawJson = await callProviderJson({
    provider: detected.provider,
    apiKey: resolvedKey,
    model: detected.model,
    prompt
  });

  const parsed = parseJsonSafely(rawJson);

  // Mevcut etiket adlarını birebir doğrula (halüsinasyonla olmayan etiketi "mevcut" sayma)
  const existingMap = new Map(normalizedExisting.map((t) => [trLower(t.tag_name), t.tag_name]));
  const rawMatched = Array.isArray(parsed?.matchedTags) ? parsed.matchedTags : [];
  const validMatched = [];
  const extraNewFromMatched = [];

  for (const m of rawMatched) {
    const cleanName = String(m || '').replace(/^#/, '').trim();
    if (!cleanName) continue;
    const exact = existingMap.get(trLower(cleanName));
    if (exact) {
      validMatched.push(exact);
    } else {
      extraNewFromMatched.push({
        tag_name: cleanName,
        keywords: [trLower(cleanName)],
        reason: 'AI önerisi'
      });
    }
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

  // Mükerrer önerileri temizle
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
    suggestedNewTags: uniqueSuggestions.length ? uniqueSuggestions : generateMockNewTags(cleanText)
  };
}

module.exports = { searchProvidersByRequest, suggestOrMatchTags, detectProviderFromKey };