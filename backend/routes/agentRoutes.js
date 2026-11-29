// backend/routes/agentRoutes.js
const express = require('express');
const router = express.Router();
const { searchProvidersByRequest, suggestOrMatchTags } = require('../services/agentSearchService');

// Salt okunur: DB'ye hiçbir şey yazmaz, API key'e göre modeli algılayıp 4 aday döner
router.post('/search', async (req, res) => {
  try {
    const { keywords = '', location = '', tags = [], apiKey: bodyKey = '' } = req.body || {};
    const headerKey = req.headers['x-ai-api-key'] || '';
    const apiKey = String(headerKey || bodyKey || '').trim();

    const data = await searchProvidersByRequest({
      keywords,
      location,
      tags,
      apiKey
    });

    return res.status(200).json(data);
  } catch (error) {
    console.error('[AGENT SEARCH ERROR]:', error.message);
    return res.status(500).json({
      error: error.message || 'Ajan araması sırasında hata oluştu.'
    });
  }
});

// Salt okunur: Mevcut etiketlerle eşleştirir, eşleşmezse yeni etiket önerileri döner
router.post('/suggest-tags', async (req, res) => {
  try {
    const { keywords = '', location = '', existingTags = [], apiKey: bodyKey = '' } = req.body || {};
    const headerKey = req.headers['x-ai-api-key'] || '';
    const apiKey = String(headerKey || bodyKey || '').trim();

    const data = await suggestOrMatchTags({
      keywords,
      location,
      existingTags,
      apiKey
    });

    return res.status(200).json(data);
  } catch (error) {
    console.error('[AGENT TAG SUGGEST ERROR]:', error.message);
    return res.status(500).json({
      error: error.message || 'Etiket analizi sırasında hata oluştu.'
    });
  }
});

module.exports = router;