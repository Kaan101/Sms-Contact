// backend/services/agentSearchService.js

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.filter(Boolean);
  if (typeof tags === 'string') {
    return tags.split(',').map((t) => t.trim()).filter(Boolean);
  }
  return [];
}

async function searchMockProviders({ keywords = '', location = '', tags = [] }) {
  const cleanTags = normalizeTags(tags);
  const primaryTag = cleanTags[0] || 'Genel Teknik Servis';
  const cleanLocation = location.trim() || 'Belirtilen Bölge';
  const shortKeyword = keywords.trim().slice(0, 60) || primaryTag;

  // Gerçek API yanıt süresini simüle etmek için kısa bekleme (400ms)
  await new Promise((resolve) => setTimeout(resolve, 400));

  const mockResults = [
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
      reason: `Anahtar kelime ve yüksek değerlendirme profili nedeniyle listelendi.`
    },
    {
      name: `7/24 ${cleanLocation} Uzman Servis`,
      phone: '0555 000 04 04',
      location: cleanLocation,
      matchedTag: primaryTag,
      source: 'MOCK_AGENT',
      reason: `Aynı ilçe içinde aktif hizmet kaydı bulundu.`
    }
  ];

  return mockResults.slice(0, 4);
}

async function searchProvidersByRequest(payload) {
  // Gerçek API bağlandığında buraya sadece canlı sağlayıcı çağrısı eklenecek
  if (process.env.AGENT_SEARCH_MODE === 'live') {
    throw new Error('Canlı API modu henüz aktif değil.');
  }

  const results = await searchMockProviders(payload);
  return {
    mode: 'mock',
    count: results.length,
    results
  };
}

module.exports = { searchProvidersByRequest };