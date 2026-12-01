// backend/routes/agentRoutes.js
const express = require('express');
const router = express.Router();
const {
  searchProvidersByRequest,
  suggestOrMatchTags,
  suggestCustomerRequestTags,
  confirmAndSaveTag,
  saveProviderAndSendOutreach,
  getProviderProfile,
  updateProviderProfile,
  reviseOfferAndReturnToPool
} = require('../services/agentSearchService');

// WOZ: En yakın 4 (tel/e-posta) + cep telefonu (05xx) doğrulanmış sağlayıcı araması
router.post('/search', async (req, res) => {
  try {
    const {
      requestId = null,
      keywords = '',
      location = '',
      tags = [],
      forceRefresh = false,
      apiKey: bodyKey = ''
    } = req.body || {};
    const headerKey = req.headers['x-ai-api-key'] || '';
    const apiKey = String(headerKey || bodyKey || '').trim();

    const data = await searchProvidersByRequest({
      requestId,
      keywords,
      location,
      tags,
      forceRefresh: Boolean(forceRefresh),
      apiKey
    });
    return res.status(200).json(data);
  } catch (error) {
    console.error('[AGENT SEARCH ERROR]:', error.message);
    return res.status(500).json({ error: error.message || 'Ajan araması sırasında hata oluştu.' });
  }
});

// WOZ: Akıllı etiket eşleştirme ve yeni etiket önerisi
router.post('/suggest-tags', async (req, res) => {
  try {
    const { keywords = '', location = '', existingTags = [], apiKey: bodyKey = '' } = req.body || {};
    const headerKey = req.headers['x-ai-api-key'] || '';
    const apiKey = String(headerKey || bodyKey || '').trim();

    const data = await suggestOrMatchTags({ keywords, location, existingTags, apiKey });
    return res.status(200).json(data);
  } catch (error) {
    console.error('[AGENT TAG SUGGEST ERROR]:', error.message);
    return res.status(500).json({ error: error.message || 'Etiket analizi sırasında hata oluştu.' });
  }
});

// Müşteri ekranı: Railway AI_API_KEY ile talep metnine göre etiket + anahtar kelime önerisi
router.post('/customer-suggest-tags', async (req, res) => {
  try {
    const { rawText = '', keywords = '', location = '' } = req.body || {};
    const data = await suggestCustomerRequestTags({ rawText: rawText || keywords, location });
    return res.status(200).json(data);
  } catch (error) {
    console.error('[CUSTOMER SUGGEST TAGS ERROR]:', error.message);
    return res.status(500).json({ error: error.message || 'Etiket önerileri alınamadı.' });
  }
});

// Müşteri ekranı: Seçilen etiketi ve anahtar kelimelerini otomatik lookup_tags tablosuna kaydet
router.post('/confirm-tag', async (req, res) => {
  try {
    const { tag_name, keywords = [] } = req.body || {};
    const result = await confirmAndSaveTag({ tag_name, keywords });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error('[CONFIRM TAG ERROR]:', error.message);
    const status = error.statusCode || 500;
    return res.status(status).json({ error: error.message || 'Etiket kaydedilemedi.' });
  }
});

// WOZ: Simülasyon SMS/E-posta gönder ve sağlayıcıyı talep anahtar kelimeleriyle kaydet
router.post('/outreach', async (req, res) => {
  try {
    const { candidate, request, channels, customMessage } = req.body || {};
    const result = await saveProviderAndSendOutreach({ candidate, request, channels, customMessage });
    return res.status(200).json(result);
  } catch (error) {
    console.error('[AGENT OUTREACH ERROR]:', error.message);
    const status = error.statusCode || 500;
    return res.status(status).json({ error: error.message || 'Mesaj gönderme ve sağlayıcı kaydetme sırasında hata oluştu.' });
  }
});

// Sağlayıcı profil bilgilerini getir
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

// Sağlayıcı MATCHED aşamasında yeni teklif verir ve talebi POOL statüsüne döndürür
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
    return res.status(status).json({ error: error.message || 'Yeni teklif gönderilemedi.' });
  }
});

module.exports = router;