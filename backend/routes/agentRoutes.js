// backend/routes/agentRoutes.js
const express = require('express');
const router = express.Router();
const {
  searchProvidersByRequest,
  suggestOrMatchTags,
  saveProviderAndSendOutreach,
  getProviderProfile,
  updateProviderProfile,
  reviseOfferAndReturnToPool
} = require('../services/agentSearchService');

// 4'lü AI sağlayıcı arama (telefon, e-posta, web sitesi dahil)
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

// Akıllı etiketleme ve yeni etiket önerisi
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

// SMS / E-posta simülasyonu gönder ve sağlayıcıyı talep anahtar kelimeleriyle service_providers tablosuna kaydet
router.post('/outreach', async (req, res) => {
  try {
    const { candidate, request, channels, customMessage } = req.body || {};
    const result = await saveProviderAndSendOutreach({
      candidate,
      request,
      channels,
      customMessage
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error('[AGENT OUTREACH ERROR]:', error.message);
    const status = error.statusCode || 500;
    return res.status(status).json({
      error: error.message || 'Mesaj gönderme ve sağlayıcı kaydetme sırasında hata oluştu.'
    });
  }
});

// Sağlayıcı profil bilgilerini getir (id veya phone ile)
router.get('/provider-profile', async (req, res) => {
  try {
    const { id, phone } = req.query || {};
    const provider = await getProviderProfile({ id, phone });
    return res.status(200).json({ provider });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({ error: error.message || 'Sağlayıcı profili alınamadı.' });
  }
});

// Sağlayıcı kendi anahtar kelimelerini ve profil ayarlarını günceller
router.put('/provider-profile/:id', async (req, res) => {
  try {
    const provider = await updateProviderProfile(req.params.id, req.body || {});
    return res.status(200).json({ success: true, provider });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({ error: error.message || 'Profil güncellenemedi.' });
  }
});

// Sağlayıcı MATCHED aşamasında yeni teklif verir ve talebi bir önceki statüye (POOL) döndürür
router.post('/requests/:id/re-bid', async (req, res) => {
  try {
    const {
      providerId,
      providerBudget,
      providerCurrency = 'TRY',
      providerTargetDate,
      providerDescription
    } = req.body || {};

    const result = await reviseOfferAndReturnToPool({
      requestId: req.params.id,
      providerId,
      providerBudget,
      providerCurrency,
      providerTargetDate,
      providerDescription
    });

    return res.status(200).json(result);
  } catch (error) {
    console.error('[AGENT RE-BID ERROR]:', error.message);
    const status = error.statusCode || 500;
    return res.status(status).json({
      error: error.message || 'Yeni teklif gönderilemedi.'
    });
  }
});

module.exports = router;