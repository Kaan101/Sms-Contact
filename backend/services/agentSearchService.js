// backend/services/agentSearchService.js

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

  // Olası grounding atıflarını ([1], [1, 2]) ve sondaki fazlalık virgülleri temizle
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

// --- GEMINI (2 AŞAMALI: SEARCH GROUNDING -> NATIVE JSON) ---
async function runGeminiTwoStep({ apiKey, model, researchPrompt, location, primaryTag }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  // 1. Aşama: Serbest web araması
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

  // 2. Aşama: Native JSON modu ile hatasız yapılandırma
  const formatterPrompt = buildFormatterPrompt({
    researchText,
    groundingSources,
    location,
    primaryTag
  });

  const formatRes = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: formatterPrompt }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json'
      }
    })
  });

  const formatData = await formatRes.json();
  if (!formatRes.ok) {
    throw new Error(formatData.error?.message || `Gemini JSON biçimlendirme hatası (${formatRes.status})`);
  }

  return (formatData.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n');
}

// --- OPENAI (2 AŞAMALI: WEB SEARCH -> JSON_OBJECT) ---
async function runOpenAITwoStep({ apiKey, model, researchPrompt, location, primaryTag }) {
  // 1. Aşama: Web araması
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

  // 2. Aşama: JSON nesnesi garantisi
  const formatterPrompt = buildFormatterPrompt({
    researchText,
    groundingSources: [],
    location,
    primaryTag
  });

  const formatRes = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: formatterPrompt }]
    })
  });

  const formatData = await formatRes.json();
  if (!formatRes.ok) {
    throw new Error(formatData.error?.message || `OpenAI JSON biçimlendirme hatası (${formatRes.status})`);
  }

  return formatData.choices?.[0]?.message?.content || '';
}

async function callAnthropic({ apiKey, model, researchPrompt, location, primaryTag }) {
  const prompt = buildFormatterPrompt({
    researchText: researchPrompt,
    groundingSources: [],
    location,
    primaryTag
  });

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
  if (!res.ok) {
    throw new Error(data.error?.message || `Anthropic API hatası (${res.status})`);
  }

  return (data.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

async function callOpenAICompatible({ endpoint, apiKey, model, researchPrompt, location, primaryTag, extraHeaders = {} }) {
  const prompt = buildFormatterPrompt({
    researchText: researchPrompt,
    groundingSources: [],
    location,
    primaryTag
  });

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }]
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error?.message || `API hatası (${res.status})`);
  }

  return data.choices?.[0]?.message?.content || '';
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
  } else if (detected.provider === 'anthropic') {
    jsonText = await callAnthropic({
      apiKey: resolvedKey,
      model: detected.model,
      researchPrompt,
      location,
      primaryTag
    });
  } else if (detected.provider === 'groq') {
    jsonText = await callOpenAICompatible({
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: resolvedKey,
      model: detected.model,
      researchPrompt,
      location,
      primaryTag
    });
  } else if (detected.provider === 'openrouter') {
    jsonText = await callOpenAICompatible({
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: resolvedKey,
      model: detected.model,
      researchPrompt,
      location,
      primaryTag,
      extraHeaders: { 'HTTP-Referer': 'https://www.mobool.com', 'X-Title': 'Mobool Admin Agent' }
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

module.exports = { searchProvidersByRequest, detectProviderFromKey };