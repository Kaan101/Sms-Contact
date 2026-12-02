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

router.post('/search', async (req, res) => {
  try {
    const {
      requestId = null,
      keywords = '',
      location = '',
      tags = [],
      requireGsm = false,
      requireEmail = false,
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
      requireGsm: Boolean(requireGsm),
      requireEmail: Boolean(requireEmail),
      forceRefresh: Boolean(forceRefresh),
      apiKey
    });
    return res.status(200).json(data);
  } catch (error) {
    console.error('[AGENT SEARCH ERROR]:', error.message);
    return res.status(500).json({ error: error.message || 'Ajan araması sırasında hata oluştu.' });
  }
});

router.post('/suggest-tags', async (req, res) => {
  try {
    const { keywords = '', location = '', existingTags = [], apiKey: bodyKey = '' } = req.body || {};
    const headerKey = req.headers['x-ai-api-key'] || '';
    const apiKey = String(headerKey || bodyKey || '').trim();

    const data = await suggestOrMatchTags({ keywords, location, existingTags, apiKey });
    return res.status(200).json(data);
  } catch (error) {
    console.error('[AGENT SUGGEST TAGS ERROR]:', error.message);
    return res.status(500).json({ error: error.message || 'Etiket önerisi sırasında hata oluştu.' });
  }
});

router.post('/customer-suggest-tags', async (req, res) => {
  try {
    const { rawText = '', location = '', existingTags = [], apiKey: bodyKey = '' } = req.body || {};
    const headerKey = req.headers['x-ai-api-key'] || '';
    const apiKey = String(headerKey || bodyKey || '').trim();

    const data = await suggestCustomerRequestTags({ rawText, location, existingTags, apiKey });
    return res.status(200).json(data);
  } catch (error) {
    console.error('[CUSTOMER SUGGEST TAGS ERROR]:', error.message);
    return res.status(500).json({ error: error.message || 'Müşteri etiket önerisi sırasında hata oluştu.' });
  }
});

router.post('/confirm-tag', async (req, res) => {
  try {
    const { tag_name, keywords = [] } = req.body || {};
    const data = await confirmAndSaveTag({ tag_name, keywords });
    return res.status(200).json(data);
  } catch (error) {
    const status = error.statusCode || 500;
    console.error('[CONFIRM TAG ERROR]:', error.message);
    return res.status(status).json({ error: error.message || 'Etiket kaydedilemedi.' });
  }
});

router.post('/outreach', async (req, res) => {
  try {
    const { candidate = {}, request = {}, channels = ['SMS'], customMessage = '' } = req.body || {};
    const data = await saveProviderAndSendOutreach({ candidate, request, channels, customMessage });
    return res.status(200).json(data);
  } catch (error) {
    const status = error.statusCode || 500;
    console.error('[AGENT OUTREACH ERROR]:', error.message);
    return res.status(status).json({ error: error.message || 'Mesaj gönderimi veya sağlayıcı kaydı başarısız.' });
  }
});

router.get('/provider-profile', async (req, res) => {
  try {
    const { id, phone } = req.query || {};
    const profile = await getProviderProfile({ id, phone });
    return res.status(200).json({ success: true, profile });
  } catch (error) {
    const status = error.statusCode || 500;
    console.error('[GET PROVIDER PROFILE ERROR]:', error.message);
    return res.status(status).json({ error: error.message || 'Sağlayıcı profili alınamadı.' });
  }
});

router.put('/provider-profile/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const profile = await updateProviderProfile(id, req.body || {});
    return res.status(200).json({ success: true, profile });
  } catch (error) {
    const status = error.statusCode || 500;
    console.error('[UPDATE PROVIDER PROFILE ERROR]:', error.message);
    return res.status(status).json({ error: error.message || 'Sağlayıcı profili güncellenemedi.' });
  }
});

router.post('/revise-offer', async (req, res) => {
  try {
    const {
      requestId,
      providerId,
      providerBudget,
      providerCurrency,
      providerTargetDate,
      providerDescription
    } = req.body || {};

    const result = await reviseOfferAndReturnToPool({
      requestId,
      providerId,
      providerBudget,
      providerCurrency,
      providerTargetDate,
      providerDescription
    });
    return res.status(200).json(result);
  } catch (error) {
    const status = error.statusCode || 500;
    console.error('[REVISE OFFER ERROR]:', error.message);
    return res.status(status).json({ error: error.message || 'Yeni teklif kaydedilemedi.' });
  }
});

module.exports = router;