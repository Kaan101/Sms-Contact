// backend/services/agentSearchService.js

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.filter(Boolean).map((t) => String(t).replace(/^#/, '').trim());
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

function buildSearchPrompt({ keywords, location, cleanTags }) {
  const tagText = cleanTags.length ? cleanTags.join(', ') : 'Genel Hizmet';
  const locText = location.trim() || 'Türkiye';
  const kwText = keywords.trim() || tagText;

  return [
    'Sen Türkiye hizmet sektörü için çalışan bir tedarikçi keşif ajanısın.',
    `Müşteri Talebi / Anahtar Kelimeler: "${kwText}"`,
    `Lokasyon: "${locText}"`,
    `Etiketler: "${tagText}"`,
    '',
    'GÖREV: Bu lokasyona ve hizmet etiketlerine en uygun TAM 4 adet gerçek hizmet sağlayıcı/firma öner.',
    'KURALLAR:',
    '- Sadece geçerli bir JSON nesnesi döndür; başka açıklama veya markdown metni ekleme.',
    '- Telefon numarasını bulamıyorsan uydurma, "Webden doğrulanmalı" yaz.',
    '- Çıktı şeması birebir şöyle olmalı:',
    '{"results":[{"name":"Firma Adı","phone":"0216 ...","location":"İlçe, İl","matchedTag":"İlgili Etiket","source":"Kaynak/Web","reason":"Neden uygun (1 kısa cümle)"}]}'
  ].join('\n');
}

function extractJsonResults(rawText, fallbackLocation, fallbackTag) {
  const cleaned = String(rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  const jsonSlice = firstBrace !== -1 && lastBrace !== -1
    ? cleaned.slice(firstBrace, lastBrace + 1)
    : cleaned;

  const parsed = JSON.parse(jsonSlice);
  const list = Array.isArray(parsed) ? parsed : parsed.results;

  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('Model geçerli aday listesi döndürmedi.');
  }

  return list.slice(0, 4).map((item, idx) => ({
    name: String(item.name || `Önerilen Firma ${idx + 1}`).trim(),
    phone: String(item.phone || 'Webden doğrulanmalı').trim(),
    location: String(item.location || fallbackLocation || 'Belirtilen Bölge').trim(),
    matchedTag: String(item.matchedTag || fallbackTag || 'Genel').trim(),
    source: String(item.source || 'AI_AGENT').trim(),
    reason: String(item.reason || 'Talep ve lokasyon eşleşmesi').trim()
  }));
}

async function callGemini({ apiKey, model, prompt }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.2 }
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error?.message || `Gemini API hatası (${res.status})`);
  }

  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join('\n');
}

async function callOpenAI({ apiKey, model, prompt }) {
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      tools: [{ type: 'web_search' }],
      input: prompt
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error?.message || `OpenAI API hatası (${res.status})`);
  }

  if (data.output_text) return data.output_text;

  const chunks = [];
  for (const item of data.output || []) {
    for (const part of item.content || []) {
      if (part.text) chunks.push(part.text);
    }
  }
  return chunks.join('\n');
}

async function callAnthropic({ apiKey, model, prompt }) {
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

async function callOpenAICompatible({ endpoint, apiKey, model, prompt, extraHeaders = {} }) {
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
  const resolvedKey = String(
    apiKey ||
    process.env.AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();

  const detected = detectProviderFromKey(resolvedKey);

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

  const prompt = buildSearchPrompt({ keywords, location, cleanTags });
  let rawText = '';

  if (detected.provider === 'gemini') {
    rawText = await callGemini({ apiKey: resolvedKey, model: detected.model, prompt });
  } else if (detected.provider === 'openai') {
    rawText = await callOpenAI({ apiKey: resolvedKey, model: detected.model, prompt });
  } else if (detected.provider === 'anthropic') {
    rawText = await callAnthropic({ apiKey: resolvedKey, model: detected.model, prompt });
  } else if (detected.provider === 'groq') {
    rawText = await callOpenAICompatible({
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: resolvedKey,
      model: detected.model,
      prompt
    });
  } else if (detected.provider === 'openrouter') {
    rawText = await callOpenAICompatible({
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: resolvedKey,
      model: detected.model,
      prompt,
      extraHeaders: { 'HTTP-Referer': 'https://www.mobool.com', 'X-Title': 'Mobool Admin Agent' }
    });
  }

  const results = extractJsonResults(rawText, location, cleanTags[0]);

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