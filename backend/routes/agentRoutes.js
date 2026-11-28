// backend/routes/agentRoutes.js
const express = require('express');
const router = express.Router();
const { searchProvidersByRequest } = require('../services/agentSearchService');

// Salt okunur: DB'ye hiçbir şey yazmaz, doğrudan 4 aday döner
router.post('/search', async (req, res) => {
  try {
    const { keywords = '', location = '', tags = [] } = req.body || {};

    const data = await searchProvidersByRequest({
      keywords,
      location,
      tags
    });

    return res.status(200).json(data);
  } catch (error) {
    console.error('[AGENT SEARCH ERROR]:', error.message);
    return res.status(500).json({
      error: 'Ajan araması sırasında hata oluştu.',
      details: error.message
    });
  }
});

module.exports = router;