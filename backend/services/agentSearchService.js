// backend/services/agentSearchService.js
const { pool } = require('../config/db');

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
    return { provider: 'anthropic', label: 'Anthropic Claude', model: 'claude-sonnet-5-5' };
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

function resolveEnvApiKey(explicitKey = '') {
  return String(
    explicitKey ||
    process.env.AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.OPENAI_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    ''
  ).trim();
}

// =====================================================================
// GSM (05XX) + SABİT HAT + E-POSTA DOĞRULAMA & WEB KAZIMA
// =====================================================================

const EMAIL_BLACKLIST = [
  'example.com', 'sentry.io', 'wixpress.com', 'schema.org', 'w3.org',
  'googleapis.com', 'googleusercontent.com', 'cloudflare.com', 'wordpress.org',
  'noreply', 'no-reply', 'donotreply', 'mailer-daemon', 'yourname@', 'email@'
];

function extractTurkishMobileDigits(raw) {
  const str = String(raw || '').trim();
  if (!str || /doğrulan|belirtilmedi|bulunamadı|yok|unknown/i.test(str)) return '';
  let digits = str.replace(/\D/g, '');

  if (digits.startsWith('0090') && digits.length === 14) digits = digits.slice(4);
  else if (digits.startsWith('90') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);

  if (!/^5\d{9}$/.test(digits)) return '';
  if (/^(\d)\1{6,}$/.test(digits) || /000000/.test(digits)) return '';
  return digits;
}

function isValidMobilePhone(raw) {
  return Boolean(extractTurkishMobileDigits(raw));
}

function formatMobilePhone(raw) {
  const digits = extractTurkishMobileDigits(raw);
  if (!digits) return '';
  return `0${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`;
}

function formatLandlinePhone(raw) {
  const str = String(raw || '').trim();
  if (!str || /doğrulan|belirtilmedi|bulunamadı|yok|unknown/i.test(str)) return '';
  let digits = str.replace(/\D/g, '');

  if (digits.startsWith('0090') && digits.length === 14) digits = digits.slice(4);
  else if (digits.startsWith('90') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);

  if (/^(\d)\1{6,}$/.test(digits) || /000000/.test(digits)) return '';

  if (/^444\d{4}$/.test(digits)) {
    return `444 ${digits.slice(3, 4)} ${digits.slice(4, 7)}`;
  }
  if (/^[2348]\d{9}$/.test(digits)) {
    return `0${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`;
  }
  return '';
}

function isValidScrapedEmail(raw) {
  const str = String(raw || '').trim().toLowerCase();
  if (!str || /doğrulan|belirtilmedi|bulunamadı|yok|unknown/i.test(str)) return false;
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(str)) return false;
  if (/\.(png|jpg|jpeg|gif|svg|webp|css|js|ico|woff2?)$/i.test(str)) return false;
  return !EMAIL_BLACKLIST.some((bad) => str.includes(bad));
}

function cleanOptionalEmail(raw) {
  const str = String(raw || '').trim().toLowerCase();
  return isValidScrapedEmail(str) ? str : '';
}

function normalizeWebsiteUrl(raw) {
  const str = String(raw || '').trim();
  if (!str || /doğrulan|belirtilmedi|bulunamadı|yok/i.test(str)) return '';
  if (/^https?:\/\//i.test(str)) return str;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(str)) return `https://${str}`;
  return '';
}

function hasAnyContact(item) {
  return Boolean(
    isValidMobilePhone(item?.phone) ||
    formatLandlinePhone(item?.landline) ||
    cleanOptionalEmail(item?.email)
  );
}

function extractContactsFromHtml(html) {
  const result = { phone: '', landline: '', email: '' };
  if (!html) return result;

  const mailtoMatches = [...html.matchAll(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi)];
  for (const m of mailtoMatches) {
    const candidate = decodeURIComponent(m[1] || '').trim().toLowerCase();
    if (isValidScrapedEmail(candidate)) {
      result.email = candidate;
      break;
    }
  }

  if (!result.email) {
    const textOnly = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
    const emailMatches = [...textOnly.matchAll(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g)];
    for (const m of emailMatches) {
      const candidate = (m[1] || '').trim().toLowerCase();
      if (isValidScrapedEmail(candidate)) {
        result.email = candidate;
        break;
      }
    }
  }

  const waMatches = [
    ...html.matchAll(/(?:wa\.me\/|whatsapp\.com\/send\?[^"']*?phone=)(\+?[\d\s()-]{10,16})/gi)
  ];
  for (const m of waMatches) {
    const formatted = formatMobilePhone(m[1]);
    if (formatted) {
      result.phone = formatted;
      break;
    }
  }

  const telMatches = [...html.matchAll(/href=["']tel:([^"']+)["']/gi)];
  for (const m of telMatches) {
    const candidate = decodeURIComponent(m[1] || '').replace(/[^\d+\s()-]/g, '').trim();
    if (!result.phone) {
      const mob = formatMobilePhone(candidate);
      if (mob) result.phone = mob;
    }
    if (!result.landline) {
      const fix = formatLandlinePhone(candidate);
      if (fix) result.landline = fix;
    }
    if (result.phone && result.landline) break;
  }

  if (!result.phone || !result.landline) {
    const plainText = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');

    if (!result.phone) {
      const gsmMatches = [
        ...plainText.matchAll(/(?:\+90|0090|0)?\s*\(?\s*5\d{2}\s*\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/g)
      ];
      for (const m of gsmMatches) {
        const formatted = formatMobilePhone(m[0]);
        if (formatted) {
          result.phone = formatted;
          break;
        }
      }
    }

    if (!result.landline) {
      const landlinePatterns = [
        /(?:\+90|0090|0)\s*\(?\s*[2348]\d{2}\s*\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/g,
        /\b444[\s.-]*\d[\s.-]*\d{3}\b/g
      ];
      for (const pattern of landlinePatterns) {
        const matches = [...plainText.matchAll(pattern)];
        for (const m of matches) {
          const formatted = formatLandlinePhone(m[0]);
          if (formatted) {
            result.landline = formatted;
            break;
          }
        }
        if (result.landline) break;
      }
    }
  }

  return result;
}

function findContactPageUrl(html, baseUrl) {
  if (!html || !baseUrl) return '';
  const linkMatches = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>/gi)];
  for (const m of linkMatches) {
    const href = (m[1] || '').trim();
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
      continue;
    }
    if (/iletisim|iletişim|contact|bize-ulasin|hakkimizda/i.test(href)) {
      try {
        return new URL(href, baseUrl).href;
      } catch {
        continue;
      }
    }
  }
  try {
    return new URL('/iletisim', baseUrl).href;
  } catch {
    return '';
  }
}

async function fetchHtmlWithTimeout(url, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MoboolBot/1.0; +https://www.mobool.com)',
        Accept: 'text/html,application/xhtml+xml'
      }
    });
    if (!res.ok) return '';
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) return '';
    const text = await res.text();
    return text.slice(0, 250000);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function enrichCandidateContacts(item) {
  const validMobile = formatMobilePhone(item.phone);
  const validLandline = formatLandlinePhone(item.landline) || (!validMobile ? formatLandlinePhone(item.phone) : '');
  const validEmail = cleanOptionalEmail(item.email);
  const website = normalizeWebsiteUrl(item.website || item.source);

  if (!website || (validMobile && validLandline && validEmail)) {
    return {
      ...item,
      phone: validMobile,
      landline: validLandline,
      email: validEmail,
      website: website || item.website || ''
    };
  }

  let phone = validMobile;
  let landline = validLandline;
  let email = validEmail;

  const homeHtml = await fetchHtmlWithTimeout(website, 3000);
  if (homeHtml) {
    const homeContacts = extractContactsFromHtml(homeHtml);
    if (!phone && homeContacts.phone) phone = homeContacts.phone;
    if (!landline && homeContacts.landline) landline = homeContacts.landline;
    if (!email && homeContacts.email) email = homeContacts.email;

    if (!phone || !landline || !email) {
      const contactUrl = findContactPageUrl(homeHtml, website);
      if (contactUrl && contactUrl !== website) {
        const contactHtml = await fetchHtmlWithTimeout(contactUrl, 3000);
        if (contactHtml) {
          const contactPageData = extractContactsFromHtml(contactHtml);
          if (!phone && contactPageData.phone) phone = contactPageData.phone;
          if (!landline && contactPageData.landline) landline = contactPageData.landline;
          if (!email && contactPageData.email) email = contactPageData.email;
        }
      }
    }
  }

  return {
    ...item,
    phone: formatMobilePhone(phone),
    landline: formatLandlinePhone(landline),
    email: cleanOptionalEmail(email),
    website
  };
}

// =====================================================================
// WOZ SAĞLAYICI ARAMA (EN YAKIN 4 + CEP TELEFONLU 4)
// =====================================================================
function buildResearchPrompt({ keywords, location, cleanTags, searchMode = 'nearest', excludeNames = [] }) {
  const tagText = cleanTags.length ? cleanTags.join(', ') : '';
  const locText = location.trim() || 'İstanbul, Türkiye';
  const kwText = keywords.trim() || tagText || 'Teknik servis';
  const excludeLine = excludeNames.length
    ? `- Şu firmaları zaten listeledik, bunların DIŞINDA yeni işletmeler bul: ${excludeNames.join(', ')}`
    : '';

  const roleTranslationRule = [
    '- ÖNCE MESLEK / İŞLETME TÜRÜNÜ BELİRLE: Müşterinin yazdığı ifade bir ihtiyaçtır; arama yaparken ihtiyacı kelimesi kelimesine değil, o hizmeti veren GERÇEK İŞLETME / MESLEK TÜRÜNÜ ara.',
    '  * Örnek: "Kiralık Ev / Kiralık Daire / Satılık Arsa" -> o bölgedeki gerçek Emlak Ofisleri, Gayrimenkul Danışmanlık firmaları (Remax, Coldwell Banker ofisleri veya yerel emlakçılar).',
    '  * Örnek: "Kombi su akıtıyor" -> Kombi Teknik Servisi; "Musluk tamiri" -> Su Tesisatçısı; "Diş ağrısı" -> Diş Kliniği.',
    '- İLAN / PAZARYERİ PORTALLARINI ASLA LİSTELEME: sahibinden.com, hepsiemlak.com, emlakjet.com, zingat.com, armut.com, sikayetvar.com gibi aracı siteleri kesinlikle firma olarak önerme; sadece doğrudan ulaşılabilen gerçek yerel işletme/ofis/ustaları getir.'
  ].join('\n');

  if (searchMode === 'mobile') {
    return [
      'Türkiye hizmet piyasası için Google/web araması yaparak müşterinin ihtiyacını karşılayacak GERÇEK İŞLETME/OFİS/USTALARI ve DOĞRUDAN CEP TELEFONU (GSM) BİLGİLERİNİ bul.',
      `Hedef Lokasyon: ${locText}`,
      `Müşteri İhtiyacı / Talep: ${kwText}`,
      tagText ? `Etiketler: ${tagText}` : '',
      '',
      'Kesin Kurallar:',
      roleTranslationRule,
      `- "${locText}" lokasyonuna en yakın olacak şekilde (gerekirse komşu semt/ilçeler veya aynı il dahil) bu hizmeti veren 6 ila 8 adet gerçek işletme/ofis/usta bul.`,
      '- ZORUNLU KRİTER: SADECE gerçek Türkiye CEP TELEFONU / GSM / WhatsApp numarası (05xx veya +90 5xx) bulunan işletmeleri listele.',
      '- Cep telefonu olan işletmenin ayrıca normal/sabit telefonu (02xx, 03xx, 04xx, 0850, 444), e-posta adresi ve resmi web sitesi varsa bunları da mutlaka çıkar.',
      excludeLine,
      '- Bulamadığın hiçbir bilgiyi uydurma, sadece boş bırak.',
      '- Listeyi hedef lokasyona EN YAKINDAN EN UZAĞA doğru sırala.'
    ].filter(Boolean).join('\n');
  }

  return [
    'Türkiye hizmet piyasası için Google/web araması yaparak müşterinin ihtiyacını karşılayacak, hedef lokasyona EN YAKIN gerçek işletme/ofis/ustaları bul.',
    `Hedef Lokasyon: ${locText}`,
    `Müşteri İhtiyacı / Talep: ${kwText}`,
    tagText ? `Etiketler: ${tagText}` : '',
    '',
    'Kesin Kurallar:',
    roleTranslationRule,
    `- ÖNCELİKLE tam olarak "${locText}" içinde (yetmezse hemen komşu semt/ilçelerde) bu hizmeti fiilen veren EN YAKIN 6 ila 8 adet gerçek ve aktif işletme/ofis/usta bul.`,
    '- Her işletmenin en az bir gerçek iletişim bilgisi olmalı: cep telefonu (05xx), normal/sabit telefon (02xx, 03xx, 04xx, 0850, 444) VEYA e-posta adresi yeterlidir.',
    '- Her işletme için mevcut olan TÜM iletişim bilgilerini topla: Cep telefonu (varsa), normal/sabit telefon (varsa), e-posta adresi (varsa) ve resmi web sitesi URL (varsa).',
    '- Bulamadığın hiçbir bilgiyi uydurma, sadece boş bırak.',
    '- Listeyi hedef lokasyona EN YAKINDAN EN UZAĞA doğru sırala.'
  ].filter(Boolean).join('\n');
}

function buildFormatterPrompt({ researchText, groundingSources, location, primaryTag, searchMode = 'nearest' }) {
  const sourcesBlock = groundingSources.length
    ? `\nDoğrulanmış Web Kaynakları:\n${groundingSources.slice(0, 12).join('\n')}`
    : '';

  const modeRule = searchMode === 'mobile'
    ? 'CEP TELEFONU (05xx / +90 5xx) bulunan EN FAZLA 8 adet hizmet sağlayıcıyı hedef lokasyona en yakından en uzağa sıralı dönüştür.'
    : 'Telefonu (cep veya sabit) ya da e-posta adresi bulunan EN YAKIN 8 adet hizmet sağlayıcıyı hedef lokasyona en yakından en uzağa sıralı dönüştür.';

  return [
    `Aşağıdaki araştırma notlarından ${modeRule}`,
    'Sadece geçerli JSON döndür. Metin içinde çift tırnak kullanman gerekirse tek tırnak kullan.',
    'Cep telefonunu (05xx) "phone" alanına, normal/sabit telefonu (02xx, 03xx, 04xx, 0850, 444) "landline" alanına yaz. Bulunmayan alanlar için boş string ("") yaz; asla uyarı metni ekleme.',
    'Şema:',
    '{"results":[{"name":"Firma Adı","phone":"05xx xxx xx xx veya boş string","landline":"02xx xxx xx xx veya boş string","email":"info@... veya boş string","website":"https://... veya boş string","location":"İlçe, İl","matchedTag":"İlgili Etiket","source":"Web sitesi adı veya rehber","reason":"Yakınlık ve neden uygun (maksimum 1 kısa cümle)"}]}',
    '',
    `Hedef Lokasyon: ${location || 'Belirtilen Bölge'}`,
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

function normalizeResults(parsed, fallbackLocation, fallbackTag, maxItems = 8) {
  const list = Array.isArray(parsed) ? parsed : parsed?.results;
  if (!Array.isArray(list) || list.length === 0) return [];

  return list.slice(0, maxItems).map((item, idx) => {
    const rawPhone = String(item?.phone || '').trim();
    const validMobile = formatMobilePhone(rawPhone);
    const validLandline = formatLandlinePhone(item?.landline || '') || (!validMobile ? formatLandlinePhone(rawPhone) : '');

    return {
      name: String(item?.name || `Önerilen Firma ${idx + 1}`).trim(),
      phone: validMobile,
      landline: validLandline,
      email: cleanOptionalEmail(item?.email || ''),
      website: normalizeWebsiteUrl(item?.website || ''),
      location: String(item?.location || fallbackLocation || 'Belirtilen Bölge').trim(),
      matchedTag: String(item?.matchedTag || fallbackTag || 'Genel').trim(),
      source: String(item?.source || 'Web Arama').trim(),
      reason: String(item?.reason || 'Talep ve yakınlık eşleşmesi').trim()
    };
  });
}

async function callProviderJson({ provider, apiKey, model, prompt }) {
  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Gemini JSON hatası (${res.status})`);
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n');
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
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
        max_tokens: 4096,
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

async function runGeminiTwoStep({ apiKey, model, researchPrompt, location, primaryTag, searchMode }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const searchRes = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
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
    .map((c) => (c.web ? `${c.web.title || 'Kaynak'} (${c.web.uri || ''})` : ''))
    .filter(Boolean);

  if (!researchText) throw new Error('Gemini web aramasından metin yanıtı dönmedi.');

  const formatterPrompt = buildFormatterPrompt({ researchText, groundingSources, location, primaryTag, searchMode });
  const jsonText = await callProviderJson({ provider: 'gemini', apiKey, model, prompt: formatterPrompt });
  return { jsonText, groundingChunks: chunks };
}

async function runOpenAITwoStep({ apiKey, model, researchPrompt, location, primaryTag, searchMode }) {
  const searchRes = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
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

  const formatterPrompt = buildFormatterPrompt({ researchText, groundingSources: [], location, primaryTag, searchMode });
  const jsonText = await callProviderJson({ provider: 'openai', apiKey, model, prompt: formatterPrompt });
  return { jsonText, groundingChunks: [] };
}

function attachFallbackWebsites(results, groundingChunks = []) {
  const domains = groundingChunks
    .map((c) => {
      const title = String(c?.web?.title || '').trim();
      const uri = String(c?.web?.uri || '').trim();
      const domainUrl = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(title) ? `https://${title}` : uri;
      return { title: trLower(title), url: normalizeWebsiteUrl(domainUrl) };
    })
    .filter((d) => d.url);

  return results.map((item) => {
    if (item.website) return item;
    const nameTokens = trLower(item.name).split(/[^a-zçğıöşü0-9]+/i).filter((w) => w.length >= 4);
    const matchedDomain = domains.find((d) => nameTokens.some((tok) => d.title.includes(tok)));
    return matchedDomain ? { ...item, website: matchedDomain.url } : item;
  });
}

async function searchMockProviders({ keywords = '', location = '', cleanTags = [] }) {
  const primaryTag = cleanTags[0] || 'Genel Teknik Servis';
  const cleanLocation = location.trim() || 'Belirtilen Bölge';
  const shortKeyword = keywords.trim().slice(0, 60) || primaryTag;

  await new Promise((resolve) => setTimeout(resolve, 350));

  const nearestResults = [
    {
      name: `${cleanLocation} Merkez ${primaryTag}`,
      phone: '',
      landline: '0212 000 01 01',
      email: 'info@merkezservis.example.com',
      website: 'https://merkezservis.example.com',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: `Konuma (${cleanLocation}) en yakın işletme; sabit hat ve e-posta mevcut.`,
      group: 'nearest'
    },
    {
      name: `${cleanLocation} Teknik ${primaryTag}`,
      phone: '0532 000 01 02',
      landline: '0216 000 01 02',
      email: 'iletisim@teknikservis.example.com',
      website: 'https://teknikservis.example.com',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: `"${shortKeyword}" talebine tam ilçe eşleşmesi.`,
      group: 'nearest'
    },
    {
      name: `Kurumsal ${primaryTag} Çözümleri`,
      phone: '',
      landline: '0850 000 01 03',
      email: 'destek@kurumsalc.example.com',
      website: 'https://kurumsalc.example.com',
      location: cleanLocation,
      matchedTag: cleanTags[1] || primaryTag,
      source: 'MOCK_AGENT',
      reason: 'Aynı bölgede kurumsal çağrı hattı ve e-posta kaydı var.',
      group: 'nearest'
    },
    {
      name: `${cleanLocation} Uzman Atölye`,
      phone: '',
      landline: '',
      email: 'randevu@uzmanatolye.example.com',
      website: 'https://uzmanatolye.example.com',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: 'En yakın bölgede e-posta ile ulaşılabilir işletme.',
      group: 'nearest'
    }
  ];

  const mobileResults = [
    {
      name: `Hızlı Müdahale ${primaryTag} Ekibi`,
      phone: '0533 000 02 01',
      landline: '0216 000 02 01',
      email: 'destek@hizlimudahale.example.com',
      website: 'https://hizlimudahale.example.com',
      location: `${cleanLocation} Çevresi`,
      matchedTag: cleanTags[1] || primaryTag,
      source: 'MOCK_AGENT',
      reason: 'Doğrulanmış cep telefonu ile doğrudan SMS / WhatsApp ulaşılabilir.',
      group: 'mobile'
    },
    {
      name: `ProTeknik ${primaryTag} & Onarım`,
      phone: '0542 000 02 02',
      landline: '0212 000 02 02',
      email: 'iletisim@proteknik.example.com',
      website: 'https://proteknik.example.com',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: 'GSM hattı ve web iletişim bilgileri doğrulandı.',
      group: 'mobile'
    },
    {
      name: `7/24 ${cleanLocation} Mobil Usta`,
      phone: '0555 000 02 03',
      landline: '',
      email: 'usta@mobil724.example.com',
      website: 'https://mobil724.example.com',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: 'Bölgede mobil hat üzerinden anında dönüş yapan ekip.',
      group: 'mobile'
    },
    {
      name: `Anadolu ${primaryTag} Servisi`,
      phone: '0530 000 02 04',
      landline: '0216 000 02 04',
      email: '',
      website: 'https://anadoluservis.example.com',
      location: `${cleanLocation} Yakını`,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: 'Yakın çevrede aktif cep telefonlu servis kaydı.',
      group: 'mobile'
    }
  ];

  return { nearestResults, mobileResults };
}

const LOC_IGNORE_TOKENS = new Set([
  'türkiye', 'turkiye', 'mah', 'mahallesi', 'cad', 'caddesi', 'sokak', 'sk',
  'no', 'kat', 'daire', 'merkez', 'ilçesi', 'ilcesi', 'bölgesi', 'bolgesi'
]);

function computeLocationScore(candidateLocation = '', requestedLocation = '') {
  const reqTokens = trLower(requestedLocation)
    .split(/[^a-zçğıöşü0-9]+/i)
    .filter((w) => w.length >= 3 && !LOC_IGNORE_TOKENS.has(w));
  if (reqTokens.length === 0) return 0;

  const candLower = trLower(candidateLocation);
  let score = 0;
  reqTokens.forEach((tok, idx) => {
    if (candLower.includes(tok)) score += idx === 0 ? 3 : 2;
  });
  return score;
}

function getCandidateDedupKeys(item = {}) {
  const mobile = extractTurkishMobileDigits(item.phone);
  const landlineDigits = String(item.landline || '').replace(/\D/g, '');
  const landline = landlineDigits.length >= 7 ? landlineDigits.slice(-10) : '';
  const email = cleanOptionalEmail(item.email);
  const name = trLower(item.name);
  return { mobile, landline, email, name };
}

function dedupeCandidates(list = [], excludedList = []) {
  const seenMobiles = new Set();
  const seenLandlines = new Set();
  const seenEmails = new Set();
  const seenNames = new Set();

  for (const ex of excludedList) {
    const k = getCandidateDedupKeys(ex);
    if (k.mobile) seenMobiles.add(k.mobile);
    if (k.landline) seenLandlines.add(k.landline);
    if (k.email) seenEmails.add(k.email);
    if (k.name) seenNames.add(k.name);
  }

  const unique = [];
  for (const item of list) {
    const k = getCandidateDedupKeys(item);
    if (k.mobile && seenMobiles.has(k.mobile)) continue;
    if (k.landline && seenLandlines.has(k.landline)) continue;
    if (k.email && seenEmails.has(k.email)) continue;
    if (k.name && seenNames.has(k.name)) continue;

    if (k.mobile) seenMobiles.add(k.mobile);
    if (k.landline) seenLandlines.add(k.landline);
    if (k.email) seenEmails.add(k.email);
    if (k.name) seenNames.add(k.name);
    unique.push(item);
  }
  return unique;
}

function sortByProximity(list = [], requestedLocation = '') {
  return list
    .map((item, idx) => ({ item, idx, locScore: computeLocationScore(item.location, requestedLocation) }))
    .sort((a, b) => (b.locScore - a.locScore) || (a.idx - b.idx))
    .map((entry) => entry.item);
}

const PORTAL_DOMAIN_BLACKLIST = [
  'sahibinden.com', 'hepsiemlak.com', 'emlakjet.com', 'zingat.com',
  'armut.com', 'sikayetvar.com', 'wikipedia.org', 'trendyol.com',
  'hepsiburada.com', 'n11.com'
];

function isAggregatorPortal(item = {}) {
  const urlAndSource = trLower(`${item.website || ''} ${item.source || ''}`);
  const nameLower = trLower(item.name || '');
  return PORTAL_DOMAIN_BLACKLIST.some((domain) => {
    const brand = domain.split('.')[0];
    return urlAndSource.includes(domain) || nameLower === brand || nameLower.includes(domain);
  });
}

async function runLiveSearchPass({
  detected,
  resolvedKey,
  keywords,
  location,
  cleanTags,
  primaryTag,
  searchMode = 'nearest',
  excludeNames = []
}) {
  const researchPrompt = buildResearchPrompt({ keywords, location, cleanTags, searchMode, excludeNames });
  let jsonText = '';
  let groundingChunks = [];

  if (detected.provider === 'gemini') {
    const out = await runGeminiTwoStep({ apiKey: resolvedKey, model: detected.model, researchPrompt, location, primaryTag, searchMode });
    jsonText = out.jsonText;
    groundingChunks = out.groundingChunks;
  } else if (detected.provider === 'openai') {
    const out = await runOpenAITwoStep({ apiKey: resolvedKey, model: detected.model, researchPrompt, location, primaryTag, searchMode });
    jsonText = out.jsonText;
    groundingChunks = out.groundingChunks;
  } else {
    const prompt = buildFormatterPrompt({ researchText: researchPrompt, groundingSources: [], location, primaryTag, searchMode });
    jsonText = await callProviderJson({ provider: detected.provider, apiKey: resolvedKey, model: detected.model, prompt });
  }

  const parsed = parseJsonSafely(jsonText);
  const baseResults = attachFallbackWebsites(normalizeResults(parsed, location, primaryTag, 8), groundingChunks);
  const enrichedSettled = await Promise.allSettled(baseResults.map((item) => enrichCandidateContacts(item)));

  return enrichedSettled
    .map((res, idx) => (res.status === 'fulfilled' ? res.value : baseResults[idx]))
    .filter((item) => !isAggregatorPortal(item))
    .map((item) => ({
      ...item,
      phone: formatMobilePhone(item.phone),
      landline: formatLandlinePhone(item.landline),
      email: cleanOptionalEmail(item.email),
      website: normalizeWebsiteUrl(item.website)
    }));
}

async function searchProvidersByRequest({ keywords = '', location = '', tags = [], apiKey = '' }) {
  const cleanTags = normalizeTags(tags);
  const primaryTag = cleanTags[0] || 'Genel';
  // WOZ ekranı yalnızca önyüzden gönderilen API anahtarını kullanır (Railway ENV'ye düşmez)
  const resolvedKey = String(apiKey || '').trim();
  const detected = detectProviderFromKey(resolvedKey);

  console.log(`[AGENT SEARCH] provider=${detected.provider} loc="${location}" tags=[${cleanTags.join(',')}] kw="${String(keywords).slice(0, 50)}"`);

if (detected.provider === 'mock') {
    throw new Error('WOZ canlı araması için Admin → Ayarlar sekmesinden geçerli bir API anahtarı (Gemini AIza... veya OpenAI sk-proj-...) girip kaydedin.');
  }

  const nearestRaw = await runLiveSearchPass({
    detected, resolvedKey, keywords, location, cleanTags, primaryTag, searchMode: 'nearest'
  });

  const validNearestPool = sortByProximity(dedupeCandidates(nearestRaw.filter(hasAnyContact)), location);
  const nearestResults = validNearestPool.slice(0, 4).map((item) => ({ ...item, group: 'nearest' }));

  let mobilePool = validNearestPool.slice(4).filter((item) => isValidMobilePhone(item.phone));

  if (mobilePool.length < 4) {
    try {
      const mobilePass = await runLiveSearchPass({
        detected,
        resolvedKey,
        keywords,
        location,
        cleanTags,
        primaryTag,
        searchMode: 'mobile',
        excludeNames: nearestResults.map((x) => x.name)
      });
      mobilePool = [...mobilePool, ...mobilePass.filter((item) => isValidMobilePhone(item.phone))];
    } catch (mobileErr) {
      console.warn('[AGENT SEARCH MOBILE PASS WARNING]:', mobileErr.message);
    }
  }

  const mobileResults = sortByProximity(dedupeCandidates(mobilePool, nearestResults), location)
    .slice(0, 4)
    .map((item) => ({ ...item, group: 'mobile' }));

  const combined = [...nearestResults, ...mobileResults];
  if (combined.length === 0) {
    throw new Error('İletişim bilgisi doğrulanabilen sağlayıcı bulunamadı. Lütfen anahtar kelimeyi sadeleştirip tekrar deneyin.');
  }

  return {
    mode: 'live',
    provider: detected.provider,
    providerLabel: detected.label,
    model: detected.model,
    count: combined.length,
    nearestCount: nearestResults.length,
    mobileCount: mobileResults.length,
    nearestResults,
    mobileResults,
    results: combined
  };
}

// =====================================================================
// AKILLI ETİKETLEME & YENİ ETİKET ÖNERİSİ (WOZ)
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

function generateMockNewTags(requestText) {
  const tokens = trLower(requestText)
    .split(/[^a-zçğıöşü0-9]+/i)
    .filter((w) => w.length >= 2 && !TR_STOP_WORDS.has(w) && !EXTRA_STOP_WORDS.has(w));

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
    return { mode: 'rule', action: 'none', matchedTags: [], suggestedNewTags: [] };
  }

  const ruleMatches = matchExistingTagsByRules(cleanText, normalizedExisting);
  if (ruleMatches.length > 0) {
    return { mode: 'rule', action: 'matched_existing', matchedTags: ruleMatches, suggestedNewTags: [] };
  }

  const resolvedKey = resolveEnvApiKey(apiKey);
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
    suggestedNewTags: uniqueSuggestions.length ? uniqueSuggestions : generateMockNewTags(cleanText)
  };
}

// =====================================================================
// VERİTABANI YARDIMCILARI, SMS/E-POSTA SİMÜLASYONU VE SAĞLAYICI KAYDI
// =====================================================================

const tableSchemaCache = new Map();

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

function normalizePhone10(raw) {
  const str = String(raw || '').trim();
  if (!str || /doğrulan|belirtilmedi|bulunamadı|yok|unknown/i.test(str)) return null;
  const digits = str.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function isRealEmail(raw) {
  const str = String(raw || '').trim();
  if (!str || /doğrulan|belirtilmedi|bulunamadı|yok|unknown/i.test(str)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str);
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
    const schema = await getTableSchema('notifications');
    if (schema.size === 0) return;

    const record = {};
    if (schema.has('request_id') && requestId) record.request_id = Number(requestId) || null;
    if (schema.has('recipient_phone')) record.recipient_phone = recipient;
    if (schema.has('recipient_type')) record.recipient_type = 'PROVIDER';
    if (schema.has('message_body')) record.message_body = body;
    if (schema.has('sent_status')) record.sent_status = status;

    const keys = Object.keys(record);
    if (keys.length === 0) return;
    const placeholders = keys.map((_, idx) => `$${idx + 1}`).join(', ');
    await pool.query(`INSERT INTO notifications (${keys.join(', ')}) VALUES (${placeholders})`, keys.map((k) => record[k]));
  } catch (err) {
    console.warn('[AGENT OUTREACH] notifications log yazma uyarısı:', err.message);
  }
}

async function saveOrUpdateProvider({ candidate, request }) {
  const schema = await getTableSchema('service_providers');
  if (schema.size === 0) throw new Error('service_providers tablosu bulunamadı.');

  const name = String(candidate.name || 'AI Önerilen Sağlayıcı').trim();
  const mobilePhone = normalizePhone10(candidate.phone);
  const landlinePhone = normalizePhone10(candidate.landline);
  const primaryPhone = mobilePhone || landlinePhone;
  const validLandlineFormatted = formatLandlinePhone(candidate.landline);
  const validEmail = isRealEmail(candidate.email) ? String(candidate.email).trim().toLowerCase() : null;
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
  if (primaryPhone) {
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
    else if (landlinePhone) channels.push('PHONE');
    if (validEmail) channels.push('EMAIL');
    const finalChannels = channels.length ? channels : ['PHONE', 'SMS', 'EMAIL'];
    record.communication_channels = formatArrayForColumn(schema.get('communication_channels'), finalChannels);
  }
  if (schema.has('priority_score')) record.priority_score = 100;
  if (schema.has('tags')) record.tags = formatArrayForColumn(schema.get('tags'), mergedTags);
  if (schema.has('source')) record.source = 'AI_AGENT';
  if (schema.has('address')) record.address = location || null;
  if (schema.has('city') && city) record.city = city;
  if (schema.has('district') && district) record.district = district;
  if (schema.has('description')) {
    const descParts = [
      reasonText,
      validLandlineFormatted ? `Sabit Tel: ${validLandlineFormatted}` : '',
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
    const err = new Error('Sağlayıcı firma adı boş olamaz.');
    err.statusCode = 400;
    throw err;
  }

  const requestedChannels = Array.isArray(channels) && channels.length > 0
    ? channels.map((c) => String(c).toUpperCase())
    : ['SMS'];

  const wantSms = requestedChannels.includes('SMS');
  const wantEmail = requestedChannels.includes('EMAIL');
  const mobilePhone = normalizePhone10(candidate.phone);
  const landlinePhone = normalizePhone10(candidate.landline);
  const validEmail = isRealEmail(candidate.email) ? String(candidate.email).trim().toLowerCase() : null;

  if (wantSms && !wantEmail && !mobilePhone) {
    const err = new Error('SMS göndermek için cep telefonu gerekli. "Düzenle" butonundan cep telefonu girebilir veya E-posta kanalını kullanabilirsiniz.');
    err.statusCode = 400;
    throw err;
  }
  if (wantEmail && !wantSms && !validEmail) {
    const err = new Error('Geçerli e-posta adresi yok. Karttaki "Düzenle" butonundan e-posta girip tekrar deneyin.');
    err.statusCode = 400;
    throw err;
  }
  if (!mobilePhone && !landlinePhone && !validEmail) {
    const err = new Error('Sağlayıcı kaydetmek için geçerli bir telefon veya e-posta adresi gerekli.');
    err.statusCode = 400;
    throw err;
  }

  const { provider, providerStatus } = await saveOrUpdateProvider({ candidate, request });

  const reqId = request?.id || '';
  const reqLoc = String(request?.location || candidate.location || 'bölgeniz').trim();
  const reqText = String(request?.raw_text || candidate.matchedTag || 'hizmet talebi').trim();
  const finalMessage = String(customMessage || '').trim() ||
    `Merhaba ${name}, Mobool üzerinden ${reqLoc} bölgesinde "${reqText}" konulu yeni bir müşteri talebi (#REQ-${reqId}) bulunmaktadır. Hizmet verebilirseniz dönüşünüzü rica ederiz.`;

  const dispatches = [];
  const warnings = [];

  if (wantSms) {
    if (mobilePhone) {
      const smsRes = await sendSmsAdapter({ to: mobilePhone, message: finalMessage, requestId: reqId, providerName: name });
      dispatches.push(smsRes);
      await logNotificationToDb({
        requestId: reqId,
        recipient: mobilePhone,
        body: `[SIMÜLASYON SMS | AI Kayıt #${provider.id}: ${name}] ${finalMessage}`,
        status: 'SIMULATED_SMS'
      });
    } else {
      warnings.push('Cep telefonu olmadığı için SMS atlandı.');
    }
  }

  if (wantEmail) {
    if (validEmail) {
      const subject = `Mobool Yeni Hizmet Talebi (#REQ-${reqId}) - ${reqLoc}`;
      const emailRes = await sendEmailAdapter({ to: validEmail, subject, message: finalMessage, requestId: reqId, providerName: name });
      dispatches.push(emailRes);
      await logNotificationToDb({
        requestId: reqId,
        recipient: validEmail,
        body: `[SIMÜLASYON E-POSTA | AI Kayıt #${provider.id} | Konu: ${subject}] ${finalMessage}`,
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
    const norm = normalizePhone10(phone);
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
    const normPhone = normalizePhone10(payload.phone);
    if (!normPhone) {
      const err = new Error('Geçerli bir telefon numarası girin (en az 10 hane).');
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
// MÜŞTERİ TALEBİ İÇİN AI ETİKET + ANAHTAR KELİME ÖNERİSİ & OTOMATİK KAYIT
// =====================================================================

let resolvedTagsTableName = null;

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

async function fetchActiveTagsFromDb() {
  try {
    const tableName = await resolveTagsTable();
    const schema = await getTableSchema(tableName);
    if (schema.size === 0) return [];

    const whereClause = schema.has('is_active') ? 'WHERE is_active IS NOT FALSE' : '';
    const res = await pool.query(`SELECT * FROM ${tableName} ${whereClause} ORDER BY id ASC`);
    return res.rows
      .map((row) => ({
        id: row.id,
        tag_name: String(row.tag_name || row.name || '').replace(/^#/, '').trim(),
        keywords: toSafeArray(row.keywords)
      }))
      .filter((t) => t.tag_name && !/^genel[_\s-]*bildirim$/i.test(t.tag_name));
  } catch (err) {
    console.warn('[CUSTOMER TAGS] DB etiket okuma uyarısı:', err.message);
    return [];
  }
}

function buildCustomerTagPrompt({ rawText, location, existingTags }) {
  const existingLines = existingTags.length
    ? existingTags.map((t) => `- ${t.tag_name} (anahtar kelimeler: ${(t.keywords || []).join(', ') || '-'})`).join('\n')
    : '(Henüz kayıtlı etiket yok)';

  return [
    'Sen Türkiye hizmet ve ilan pazaryeri için akıllı etiket (tag) ve anahtar kelime üreticisisin.',
    `Müşteri Talep Metni: "${rawText}"`,
    location ? `Lokasyon: "${location}"` : '',
    '',
    'Sistemdeki MEVCUT Etiketler:',
    existingLines,
    '',
    'KURALLAR:',
    '1) Asla "GENEL_BILDIRIM" veya "Genel Bildirim" gibi genel/anlamsız bir etiket üretme.',
    '2) Önce talebin anlamını tam karşılayan mevcut etiket varsa onu "suggestions" içine "isExisting": true ile ekle.',
    '3) Mevcut etiketler tam karşılamıyorsa (ör. "Kiralık Ev" için emlak/kiralık etiketi yoksa), talebi en doğru tanımlayan 3 adet net Türkçe etiket ve her biri için 4-6 adet arama/eşleşme anahtar kelimesi (küçük harf) üret ("isExisting": false).',
    '4) Örnek: Talep "Kiralık Ev" ise -> tag_name: "Kiralık Ev", keywords: ["kiralık ev", "kiralık daire", "ev kiralama", "emlak", "emlakçı"].',
    '',
    'Sadece geçerli JSON döndür:',
    '{"suggestions":[{"tag_name":"Etiket Adı","keywords":["kelime1","kelime2","kelime3","kelime4"],"isExisting":false,"reason":"Kısa açıklama"}]}'
  ].filter(Boolean).join('\n');
}

async function suggestCustomerRequestTags({ rawText = '', location = '', apiKey = '' }) {
  const cleanText = String(rawText || '').trim();
  if (cleanText.length < 2) {
    return { mode: 'empty', suggestions: [] };
  }

  const existingTags = await fetchActiveTagsFromDb();
  const existingMap = new Map(existingTags.map((t) => [trLower(t.tag_name), t]));

  const ruleMatchedNames = matchExistingTagsByRules(cleanText, existingTags);
  const ruleSuggestions = ruleMatchedNames.map((name) => {
    const found = existingMap.get(trLower(name));
    return {
      tag_name: found?.tag_name || name,
      keywords: found?.keywords?.length ? found.keywords : [trLower(name)],
      isExisting: true,
      reason: 'Sistemdeki mevcut etiketle eşleşti'
    };
  });

// Müşteri ekranı yalnızca Railway ortam değişkenindeki API anahtarını kullanır
  const resolvedKey = resolveEnvApiKey('');
  const detected = detectProviderFromKey(resolvedKey);

  if (detected.provider === 'mock') {
    const mockNew = ruleSuggestions.length >= 2
      ? []
      : generateMockNewTags(cleanText).map((s) => ({ ...s, isExisting: false }));

    return {
      mode: 'mock',
      providerLabel: detected.label,
      model: detected.model,
      suggestions: [...ruleSuggestions, ...mockNew].slice(0, 4)
    };
  }

  const prompt = buildCustomerTagPrompt({ rawText: cleanText, location, existingTags });
  const rawJson = await callProviderJson({ provider: detected.provider, apiKey: resolvedKey, model: detected.model, prompt });
  const parsed = parseJsonSafely(rawJson);
  const aiRawList = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];

  const normalizedAi = aiRawList
    .map((item) => {
      const tagName = String(item?.tag_name || item?.name || '').replace(/^#/, '').trim();
      if (!tagName || /^genel[_\s-]*bildirim$/i.test(tagName)) return null;
      const existingObj = existingMap.get(trLower(tagName));
      const aiKws = cleanStringArray(item?.keywords || []);
      const mergedKws = existingObj
        ? cleanStringArray([...existingObj.keywords, ...aiKws, tagName]).slice(0, 12)
        : (aiKws.length ? cleanStringArray([tagName, ...aiKws]).slice(0, 8) : [trLower(tagName)]);

      return {
        tag_name: existingObj ? existingObj.tag_name : tagName,
        keywords: mergedKws,
        isExisting: Boolean(existingObj),
        reason: String(item?.reason || (existingObj ? 'Mevcut etiket eşleşmesi' : 'AI tarafından önerildi')).trim()
      };
    })
    .filter(Boolean);

  const seen = new Set();
  const finalSuggestions = [];
  for (const item of [...ruleSuggestions, ...normalizedAi]) {
    const key = trLower(item.tag_name);
    if (seen.has(key)) continue;
    seen.add(key);
    finalSuggestions.push(item);
    if (finalSuggestions.length >= 4) break;
  }

  return {
    mode: 'live',
    providerLabel: detected.label,
    model: detected.model,
    suggestions: finalSuggestions.length
      ? finalSuggestions
      : generateMockNewTags(cleanText).map((s) => ({ ...s, isExisting: false }))
  };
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

  console.log(`[CUSTOMER TAG SAVED] #${cleanName} -> ${tableName} (keywords: ${cleanKws.join(', ')})`);
  return { status: 'CREATED', tag: insRes.rows[0] };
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
  detectProviderFromKey
};