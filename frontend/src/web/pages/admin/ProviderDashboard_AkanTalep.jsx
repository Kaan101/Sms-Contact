import React, { useState, useEffect, useMemo, useCallback } from 'react';
import axios from 'axios';
import useSWR from 'swr';
import {
  Activity, Radio, CheckCircle2, Clock, MapPin, Phone,
  Send, Sparkles, AlertCircle, Timer, Star, Check, X,
  RefreshCw, DollarSign, AlignLeft, ShieldCheck,
  ChevronDown, ChevronUp, Loader2, ArrowRight,
  Edit3, Plus, Tag
} from 'lucide-react';
import { useAuth } from '../../../core/context/AuthContext';
import {
  safeArray, safeUpper, extractAddress, extractGPS,
  safeDateTime, calculateRemainingTime
} from '../../../core/utils/helpers';

const fetcher = (url) => axios.get(url).then(res => res.data);

const ALL_CHANNELS = ['PHONE', 'SMS', 'WHATSAPP', 'EMAIL'];
const MAX_KEYWORDS = 50;

function ProviderEditModal({ isOpen, onClose, providerId, sessionPhone, API_BASE, onSaved }) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [availableTags, setAvailableTags] = useState([]);
  const [newKeywordInput, setNewKeywordInput] = useState('');

  const [form, setForm] = useState({
    id: null,
    name: '',
    phone: '',
    email: '',
    service_keywords: [],
    tags: [],
    communication_channels: ['PHONE', 'SMS', 'WHATSAPP', 'EMAIL'],
    city: '',
    district: '',
    address: '',
    description: ''
  });

  const loadProfileAndTags = useCallback(async () => {
    if (!providerId && !sessionPhone) {
      setError('Sağlayıcı kimliği bulunamadı.');
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMsg('');

    try {
      const query = providerId
        ? `id=${encodeURIComponent(providerId)}`
        : `phone=${encodeURIComponent(sessionPhone)}`;

      const [profRes, tagsRes] = await Promise.all([
        axios.get(`${API_BASE}/agent/provider-profile?${query}`),
        axios.get(`${API_BASE}/tags`).catch(() => ({ data: [] }))
      ]);

      const prov = profRes.data?.provider;
      if (prov) {
        setForm({
          id: prov.id,
          name: prov.name || '',
          phone: prov.phone || '',
          email: prov.email || '',
          service_keywords: safeArray(prov.service_keywords),
          tags: safeArray(prov.tags),
          communication_channels: safeArray(prov.communication_channels).length
            ? safeArray(prov.communication_channels)
            : ['PHONE', 'SMS', 'WHATSAPP', 'EMAIL'],
          city: prov.city || '',
          district: prov.district || '',
          address: prov.address || '',
          description: prov.description || ''
        });
      }

      const rawTags = tagsRes.data?.tags || tagsRes.data || [];
      setAvailableTags(safeArray(rawTags));
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Profil bilgileri yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [API_BASE, providerId, sessionPhone]);

  useEffect(() => {
    if (isOpen) {
      loadProfileAndTags();
    }
  }, [isOpen, loadProfileAndTags]);

  if (!isOpen) return null;

  const handleAddKeywords = () => {
    const parts = newKeywordInput
      .split(',')
      .map((k) => k.trim().toLocaleLowerCase('tr-TR'))
      .filter(Boolean);
    if (parts.length === 0) return;

    setForm((prev) => ({
      ...prev,
      service_keywords: Array.from(new Set([...prev.service_keywords, ...parts])).slice(0, MAX_KEYWORDS)
    }));
    setNewKeywordInput('');
  };

  const handleRemoveKeyword = (kw) => {
    setForm((prev) => ({
      ...prev,
      service_keywords: prev.service_keywords.filter((item) => item !== kw)
    }));
  };

  const handleToggleTag = (tagStr) => {
    setForm((prev) => {
      const exists = prev.tags.includes(tagStr);
      return {
        ...prev,
        tags: exists ? prev.tags.filter((t) => t !== tagStr) : [...prev.tags, tagStr]
      };
    });
  };

  const handleToggleChannel = (ch) => {
    setForm((prev) => {
      const exists = prev.communication_channels.includes(ch);
      const next = exists
        ? prev.communication_channels.filter((c) => c !== ch)
        : [...prev.communication_channels, ch];
      return { ...prev, communication_channels: next.length ? next : [ch] };
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.id) return;

    const pendingParts = newKeywordInput
      .split(',')
      .map((k) => k.trim().toLocaleLowerCase('tr-TR'))
      .filter(Boolean);
    const finalKeywords = Array.from(new Set([...form.service_keywords, ...pendingParts])).slice(0, MAX_KEYWORDS);

    if (!form.name.trim()) {
      setError('Firma adı zorunludur.');
      return;
    }
    if (finalKeywords.length === 0) {
      setError('En az 1 adet hizmet anahtar kelimesi eklemelisiniz.');
      return;
    }

    setSaving(true);
    setError(null);
    setSuccessMsg('');

    try {
      const res = await axios.put(`${API_BASE}/agent/provider-profile/${form.id}`, {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        service_keywords: finalKeywords,
        tags: form.tags,
        communication_channels: form.communication_channels,
        city: form.city.trim(),
        district: form.district.trim(),
        address: form.address.trim(),
        description: form.description.trim()
      });

      const updated = res.data?.provider;
      setForm((prev) => ({
        ...prev,
        service_keywords: updated?.service_keywords ? safeArray(updated.service_keywords) : finalKeywords
      }));
      setNewKeywordInput('');
      setSuccessMsg('Profil bilgileriniz ve anahtar kelimeleriniz güncellendi.');

      if (typeof onSaved === 'function') {
        onSaved(updated);
      }
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Güncelleme başarısız oldu.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-neutral-950/40 backdrop-blur-xs flex items-center justify-center p-4 z-[9999]">
      <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col border border-neutral-200 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between bg-neutral-50/70">
          <div className="flex items-center gap-2">
            <Edit3 size={16} className="text-blue-900" />
            <div>
              <h3 className="font-bold text-sm text-neutral-950">Profil &amp; Anahtar Kelime Bilgilerimi Düzenle</h3>
              {form.id && <p className="text-[10px] font-mono text-neutral-500">Sağlayıcı ID: #{form.id}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-800 rounded-lg cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 overflow-y-auto space-y-4 text-xs">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-neutral-500">
              <Loader2 size={18} className="animate-spin text-blue-900" />
              <span>Bilgileriniz yükleniyor...</span>
            </div>
          ) : (
            <>
              {error && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-medium flex items-center gap-1.5">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              {successMsg && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-1.5">
                  <Check size={14} className="shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1">Firma / Usta Adı *</label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 focus:border-blue-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1">Telefon *</label>
                  <input
                    type="tel"
                    required
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full p-2.5 text-xs font-mono rounded-xl border border-neutral-200 focus:border-blue-900 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1">E-posta</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="info@firma.com"
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 focus:border-blue-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1">İl</label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    placeholder="İstanbul"
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 focus:border-blue-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1">İlçe</label>
                  <input
                    type="text"
                    value={form.district}
                    onChange={(e) => setForm({ ...form, district: e.target.value })}
                    placeholder="Kadıköy"
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 focus:border-blue-900 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1">Açık Adres / Hizmet Bölgesi</label>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="Mahalle, cadde veya hizmet verilen semtler..."
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 focus:border-blue-900 outline-none"
                />
              </div>

              {/* Hizmet Anahtar Kelimeleri */}
              <div className="p-3.5 bg-neutral-50 border border-neutral-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-mono uppercase font-bold text-neutral-700">
                    Hizmet Anahtar Kelimeleri *
                  </label>
                  <span className="text-[10px] font-mono text-neutral-500">
                    {form.service_keywords.length} / {MAX_KEYWORDS}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {form.service_keywords.length === 0 ? (
                    <span className="text-[11px] text-neutral-400 italic">Henüz anahtar kelime eklenmemiş.</span>
                  ) : (
                    form.service_keywords.map((kw, idx) => (
                      <span
                        key={`${kw}-${idx}`}
                        className="px-2 py-1 bg-white border border-blue-200 text-blue-900 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                      >
                        <span>{kw}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveKeyword(kw)}
                          className="text-neutral-400 hover:text-rose-600 cursor-pointer"
                          title="Kaldır"
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))
                  )}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newKeywordInput}
                    onChange={(e) => setNewKeywordInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddKeywords();
                      }
                    }}
                    placeholder="Yeni kelime ekle (virgülle birden fazla yazabilirsiniz)..."
                    className="flex-1 px-3 py-2 text-xs bg-white rounded-lg border border-neutral-200 focus:border-blue-900 outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddKeywords}
                    disabled={!newKeywordInput.trim()}
                    className="px-3 py-2 bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus size={13} />
                    <span>Ekle</span>
                  </button>
                </div>
              </div>

              {/* Uzmanlık Etiketleri */}
              {availableTags.length > 0 && (
                <div>
                  <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1.5">
                    Uzmanlık Etiketleri
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {availableTags.map((t) => {
                      const tagStr = String(t.tag_name || t.name || t).replace(/^#/, '');
                      const isSelected = form.tags.includes(tagStr);
                      return (
                        <button
                          key={t.id || tagStr}
                          type="button"
                          onClick={() => handleToggleTag(tagStr)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50 text-blue-800 border-blue-300'
                              : 'bg-white text-neutral-600 border-neutral-200 hover:bg-neutral-50'
                          }`}
                        >
                          <Tag size={10} />
                          <span>#{tagStr}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* İletişim Kanalları */}
              <div>
                <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1.5">
                  İletişim Kanalları
                </label>
                <div className="flex flex-wrap gap-2">
                  {ALL_CHANNELS.map((ch) => {
                    const active = form.communication_channels.includes(ch);
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => handleToggleChannel(ch)}
                        className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                          active
                            ? 'bg-blue-900 text-white border-blue-900'
                            : 'bg-white text-neutral-600 border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        {ch}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono uppercase font-semibold text-neutral-500 mb-1">Firma Açıklaması / Notlar</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Verdiğiniz hizmetler, çalışma saatleri vb..."
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 focus:border-blue-900 outline-none resize-none bg-neutral-50"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 border border-neutral-200 rounded-xl text-xs font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
                >
                  Kapat
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-blue-900 hover:bg-blue-800 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {saving && <Loader2 size={13} className="animate-spin" />}
                  <span>{saving ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}</span>
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

export default function TrackerDashboard() {
  const { session, API_BASE } = useAuth();

  // Aktif simülasyon / takip sağlayıcı kimliği
  const activeProviderId = session?.id || 113;

  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);

  // Aktif sağlayıcı profil bilgileri (anahtar kelimeler ve düzenleme için)
  const profileQuery = session?.id
    ? `id=${encodeURIComponent(session.id)}`
    : session?.phone
      ? `phone=${encodeURIComponent(session.phone)}`
      : `id=${activeProviderId}`;

  const {
    data: providerProfileData,
    mutate: mutateProviderProfile
  } = useSWR(`${API_BASE}/agent/provider-profile?${profileQuery}`, fetcher);

  const activeProvider = providerProfileData?.provider || null;
  const resolvedProviderId = activeProvider?.id || activeProviderId;
  const providerKeywords = useMemo(() => safeArray(activeProvider?.service_keywords), [activeProvider?.service_keywords]);

  // Sistem Ayarları
  const { data: rawSettings } = useSWR(`${API_BASE}/settings`, fetcher, { refreshInterval: 60000 });
  const systemSettings = rawSettings?.settings || {
    pool_lifespan_hours: 72,
    customer_selection_timeout_mins: 60,
    provider_completion_timeout_hours: 48
  };

  // 1. Havuzdaki Talepler (2.5 sn aralıkla canlı takip)
  const {
    data: poolData,
    mutate: mutatePool,
    isValidating: isValidatingPool
  } = useSWR(
    `${API_BASE}/requests/pool?providerId=${resolvedProviderId}`,
    fetcher,
    { refreshInterval: 2500, revalidateOnFocus: true }
  );

  // 2. Sağlayıcıya Atanan / Eşleşen Talepler (2 sn aralıkla canlı takip)
  const {
    data: assignedData,
    mutate: mutateAssigned,
    isValidating: isValidatingAssigned
  } = useSWR(
    `${API_BASE}/requests/provider-requests?providerId=${resolvedProviderId}&phone=${encodeURIComponent(activeProvider?.phone || session?.phone || '')}`,
    fetcher,
    { refreshInterval: 2000, revalidateOnFocus: true }
  );

  const poolRequests = useMemo(() => safeArray(poolData?.poolRequests), [poolData]);
  const assignedRequests = useMemo(() => safeArray(assignedData?.requests), [assignedData]);

  // Teklif Formları State'i: { [reqId]: { budget: '', targetDate: '', description: '', isOpen: false } }
  const [trackerBidForms, setTrackerBidForms] = useState({});
  const [actionLoadingKey, setActionLoadingKey] = useState(null);
  const [actionFeedbackMap, setActionFeedbackMap] = useState({});

  const showFeedback = (key, type, text) => {
    setActionFeedbackMap(prev => ({ ...prev, [key]: { type, text } }));
    setTimeout(() => {
      setActionFeedbackMap(prev => ({ ...prev, [key]: null }));
    }, 3500);
  };

  const toggleBidForm = (reqId) => {
    setTrackerBidForms(prev => ({
      ...prev,
      [reqId]: {
        budget: prev[reqId]?.budget || '',
        targetDate: prev[reqId]?.targetDate || '',
        description: prev[reqId]?.description || '',
        isOpen: !prev[reqId]?.isOpen
      }
    }));
  };

  const updateBidField = (reqId, field, value) => {
    setTrackerBidForms(prev => ({
      ...prev,
      [reqId]: {
        ...prev[reqId],
        [field]: value
      }
    }));
  };

  // ⭐ 1. HAVUZDAN TEKLİF VERİP SIRAYA GİRME (Paralel İstek)
  const handleJoinPoolWithBid = async (requestId) => {
    const actionKey = `join_${requestId}`;
    setActionLoadingKey(actionKey);

    const bid = trackerBidForms[requestId] || {};

    try {
      const requests = [
        axios.post(`${API_BASE}/requests/${requestId}/join-pool`, { providerId: resolvedProviderId })
      ];

      if (bid.budget || bid.targetDate || bid.description) {
        requests.push(
          axios.post(`${API_BASE}/requests/${requestId}/providers/${resolvedProviderId}/details`, {
            providerBudget: bid.budget !== '' ? parseFloat(bid.budget) : null,
            providerCurrency: 'TRY',
            providerTargetDate: bid.targetDate ? new Date(bid.targetDate).toISOString() : null,
            providerDescription: bid.description || ''
          })
        );
      }

      await Promise.all(requests);

      showFeedback(actionKey, 'success', 'Teklif iletildi ve sıraya girildi');
      toggleBidForm(requestId);

      // Ekranları beklemeden anında tazele
      mutatePool();
      mutateAssigned();
    } catch (err) {
      showFeedback(actionKey, 'error', err.response?.data?.message || 'İşlem başarısız');
    } finally {
      setActionLoadingKey(null);
    }
  };


  // MATCHED aşamasında "Yeni Teklif Ver" formları: { [reqId]: { budget, targetDate, description, isOpen } }
  const [rebidForms, setRebidForms] = useState({});

  const toggleRebidForm = (req) => {
    setRebidForms(prev => {
      const current = prev[req.id];
      if (current?.isOpen) {
        return { ...prev, [req.id]: { ...current, isOpen: false } };
      }
      let formattedDate = '';
      const rawDate = req.provider_target_date || req.matched_target_date;
      if (rawDate) {
        try {
          const d = new Date(rawDate);
          formattedDate = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        } catch {}
      }
      return {
        ...prev,
        [req.id]: {
          budget: req.provider_budget ?? req.matched_budget ?? '',
          targetDate: formattedDate,
          description: req.provider_description || '',
          isOpen: true
        }
      };
    });
  };

  const updateRebidField = (reqId, field, value) => {
    setRebidForms(prev => ({
      ...prev,
      [reqId]: { ...prev[reqId], [field]: value }
    }));
  };

  const handleSubmitRebid = async (reqId) => {
    const actionKey = `rebid_${reqId}`;
    setActionLoadingKey(actionKey);
    const form = rebidForms[reqId] || {};

    try {
      await axios.post(`${API_BASE}/agent/requests/${reqId}/re-bid`, {
        providerId: resolvedProviderId,
        providerBudget: form.budget !== '' && form.budget !== undefined ? parseFloat(form.budget) : null,
        providerCurrency: 'TRY',
        providerTargetDate: form.targetDate ? new Date(form.targetDate).toISOString() : null,
        providerDescription: form.description || ''
      });
      showFeedback(actionKey, 'success', 'Yeni teklif iletildi, havuza döndü');
      setRebidForms(prev => ({ ...prev, [reqId]: { ...prev[reqId], isOpen: false } }));
      mutateAssigned();
      mutatePool();
    } catch (err) {
      showFeedback(actionKey, 'error', err.response?.data?.error || 'Yeni teklif gönderilemedi');
    } finally {
      setActionLoadingKey(null);
    }
  };

  // ⭐ 2. SAĞLAYICI KABUL ETME & DETAYLARI KESİNLEŞTİRME
  const handleAcceptRequest = async (req, customBid) => {
    const actionKey = `accept_${req.id}`;
    setActionLoadingKey(actionKey);

    try {
      const budgetVal = customBid?.budget !== undefined ? customBid.budget : (req.provider_budget ?? req.matched_budget);
      const dateVal = customBid?.targetDate !== undefined ? customBid.targetDate : (req.provider_target_date || req.matched_target_date);
      const descVal = customBid?.description !== undefined ? customBid.description : (req.provider_description || '');

      const requests = [
        axios.post(`${API_BASE}/requests/${req.id}/status`, { newStatus: 'ACCEPTED' }),
        axios.post(`${API_BASE}/requests/${req.id}/providers/${resolvedProviderId}/details`, {
          providerBudget: budgetVal !== '' && budgetVal !== null ? parseFloat(budgetVal) : null,
          providerCurrency: 'TRY',
          providerTargetDate: dateVal ? new Date(dateVal).toISOString() : null,
          providerDescription: descVal || ''
        })
      ];

      await Promise.all(requests);

      showFeedback(actionKey, 'success', 'Şartlar onaylandı ve iş kabul edildi');
      mutateAssigned();
    } catch (err) {
      showFeedback(actionKey, 'error', err.response?.data?.message || 'Hata oluştu');
    } finally {
      setActionLoadingKey(null);
    }
  };

  // ⭐ 3. SAĞLAYICI TESLİMAT BİLDİRİMİ
  const handleCompleteRequest = async (requestId) => {
    const actionKey = `complete_${requestId}`;
    setActionLoadingKey(actionKey);
    try {
      await axios.post(`${API_BASE}/requests/${requestId}/status`, { newStatus: 'PROVIDER_COMPLETED' });
      showFeedback(actionKey, 'success', 'Teslimat bildirildi');
      mutateAssigned();
    } catch (err) {
      showFeedback(actionKey, 'error', 'Teslimat iletilemedi');
    } finally {
      setActionLoadingKey(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto w-full space-y-6 px-4 py-8">
      {/* ÜST BİLGİ PANELİ */}
      <div className="bg-white rounded-2xl border border-neutral-200/90 p-5 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="text-emerald-600" size={20} />
              <h2 className="text-lg font-black text-neutral-900 tracking-tight">Canlı Takip &amp; Simülasyon Paneli</h2>
              <span className="text-[10px] font-mono bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full font-bold">
                GERÇEK ZAMANLI
              </span>
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              {activeProvider?.name
                ? `${activeProvider.name} (${activeProvider.phone || ''}) — Havuzdaki işleri izleyin, teklif sunun ve profil bilgilerinizi yönetin.`
                : 'Havuzdaki işleri izleyin, teklif sunarak sıraya girin ve müşteri seçimini anlık takip edin.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsEditProfileOpen(true)}
              className="px-3.5 py-2 bg-blue-900 hover:bg-blue-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
              title="Firma bilgilerini ve anahtar kelimeleri düzenle"
            >
              <Edit3 size={13} />
              <span>Profili Düzenle</span>
            </button>

            <button
              type="button"
              onClick={() => { mutatePool(); mutateAssigned(); mutateProviderProfile(); }}
              className="px-3 py-2 bg-white hover:bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-bold text-neutral-700 flex items-center gap-1.5 transition shadow-xs cursor-pointer"
            >
              <RefreshCw size={13} className={(isValidatingPool || isValidatingAssigned) ? 'animate-spin' : ''} />
              <span>Yenile</span>
            </button>
          </div>
        </div>

        {providerKeywords.length > 0 && (
          <div className="pt-2.5 border-t border-neutral-100 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-mono uppercase font-semibold text-neutral-400 mr-1">Anahtar Kelimeler:</span>
            {providerKeywords.slice(0, 8).map((kw, idx) => (
              <span key={idx} className="px-2 py-0.5 bg-neutral-100 border border-neutral-200 text-neutral-700 rounded-md text-[10px] font-medium">
                {kw}
              </span>
            ))}
            {providerKeywords.length > 8 && (
              <button
                type="button"
                onClick={() => setIsEditProfileOpen(true)}
                className="px-2 py-0.5 bg-blue-50 border border-blue-200 text-blue-800 rounded-md text-[10px] font-bold cursor-pointer hover:bg-blue-100"
              >
                +{providerKeywords.length - 8} daha
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* ========================================================= */}
        {/* SOL KOLON: AÇIK HAVUZ TALEPLERİ & TEKLİF VERME          */}
        {/* ========================================================= */}
        <div className="space-y-4">
          <div className="flex items-center justify-between pb-1 border-b border-neutral-200">
            <h3 className="text-sm font-extrabold text-neutral-800 flex items-center gap-2">
              <Radio size={15} className="text-blue-500 animate-pulse" />
              <span>Açık Havuz ({poolRequests.length})</span>
            </h3>
            <span className="text-[10px] font-mono text-neutral-400">Teklif Verilebilir</span>
          </div>

          {poolRequests.length === 0 ? (
            <div className="p-8 text-center bg-white border border-dashed rounded-2xl text-xs text-neutral-400">
              Havuzda şu an açık talep bulunmuyor.
            </div>
          ) : (
            poolRequests.map(req => {
              const actionKey = `join_${req.id}`;
              const isJoining = actionLoadingKey === actionKey;
              const feedback = actionFeedbackMap[actionKey];
              const formState = trackerBidForms[req.id] || { budget: '', targetDate: '', description: '', isOpen: false };

              return (
                <div key={req.id} className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden transition-all">
                  <div className="p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono font-bold text-neutral-400">#REQ-{req.id}</span>
                        <span className="text-[10px] font-mono text-neutral-500 bg-neutral-100 px-1.5 py-0.2 rounded font-semibold">
                          {safeDateTime(req.created_at)}
                        </span>
                        {req.is_urgent && (
                          <span className="text-[9px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.2 rounded">
                            ACİL
                          </span>
                        )}
                      </div>

                      {feedback && (
                        <div className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all flex items-center gap-1 ${
                          feedback.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}>
                          {feedback.type === 'success' ? <Check size={10} /> : <AlertCircle size={10} />}
                          <span>{feedback.text}</span>
                        </div>
                      )}
                    </div>

                    <h4 className="text-xs font-bold text-neutral-900 leading-snug">"{req.raw_text}"</h4>

                    <div className="flex items-center justify-between text-[11px] text-neutral-500 font-mono pt-1">
                      <span className="flex items-center gap-1">
                        <MapPin size={11} className="text-neutral-400" />
                        <span>{extractAddress(req.location)}</span>
                      </span>

                      <button
                        type="button"
                        onClick={() => toggleBidForm(req.id)}
                        className="text-xs font-bold text-blue-600 hover:text-blue-800 transition flex items-center gap-1 cursor-pointer"
                      >
                        {formState.isOpen ? (
                          <>
                            <span>Formu Kapat</span>
                            <ChevronUp size={13} />
                          </>
                        ) : (
                          <>
                            <span>Teklif Ver &amp; Sıraya Gir</span>
                            <ChevronDown size={13} />
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* ⭐ AÇILIR TEKLİF PANELİ ⭐ */}
                  {formState.isOpen && (
                    <div className="border-t border-neutral-100 bg-neutral-50/80 p-4 space-y-3 animate-in fade-in duration-150">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="text-[9px] font-bold uppercase text-neutral-600 block mb-1">
                            Tutar (TRY) *
                          </label>
                          <input
                            type="number"
                            placeholder="Örn: 500"
                            value={formState.budget}
                            onChange={(e) => updateBidField(req.id, 'budget', e.target.value)}
                            className="w-full p-2 text-xs font-mono font-bold bg-white border border-neutral-300 rounded-lg outline-none focus:border-neutral-900"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] font-bold uppercase text-neutral-600 block mb-1">
                            Hedef Teslimat *
                          </label>
                          <input
                            type="datetime-local"
                            value={formState.targetDate}
                            onChange={(e) => updateBidField(req.id, 'targetDate', e.target.value)}
                            className="w-full p-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg outline-none focus:border-neutral-900"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-[9px] font-bold uppercase text-neutral-600 mb-1 flex items-center gap-1">
                          <AlignLeft size={10} />
                          <span>Şartlar / Teklif Notu</span>
                        </label>
                        <textarea
                          rows={2}
                          placeholder="Müşteriye özel fiyat veya malzeme şartınız..."
                          value={formState.description}
                          onChange={(e) => updateBidField(req.id, 'description', e.target.value)}
                          className="w-full p-2 text-xs bg-white border border-neutral-300 rounded-lg outline-none focus:border-neutral-900 resize-none"
                        />
                      </div>

                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          disabled={isJoining}
                          onClick={() => handleJoinPoolWithBid(req.id)}
                          className="px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {isJoining ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                          <span>Teklifi İlet &amp; Sıraya Gir</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* ========================================================= */}
        {/* SAĞ KOLON: ÜZERİME DÜŞEN İŞLER & MÜŞTERİ SEÇİMİ          */}
        {/* ========================================================= */}
        <div className="space-y-4">
          <div className="flex items-center justify-between pb-1 border-b border-neutral-200">
            <h3 className="text-sm font-extrabold text-neutral-800 flex items-center gap-2">
              <ShieldCheck size={16} className="text-emerald-600" />
              <span>Görevlerim &amp; Eşleşmeler ({assignedRequests.length})</span>
            </h3>
            <span className="text-[10px] font-mono text-neutral-400">Aktif İşlemler</span>
          </div>

          {assignedRequests.length === 0 ? (
            <div className="p-8 text-center bg-white border border-dashed rounded-2xl text-xs text-neutral-400">
              Henüz onay bekleyen veya işlemde bir göreviniz yok. Havuzdan talep seçip sıraya girin.
            </div>
          ) : (
            assignedRequests.map(req => {
              const reqStatus = safeUpper(req.status);
              const isMatched = reqStatus === 'MATCHED';
              const isAccepted = reqStatus === 'ACCEPTED';
              const acceptKey = `accept_${req.id}`;
              const completeKey = `complete_${req.id}`;

              const isAccepting = actionLoadingKey === acceptKey;
              const isCompleting = actionLoadingKey === completeKey;

              const acceptFb = actionFeedbackMap[acceptKey];
              const completeFb = actionFeedbackMap[completeKey];

              return (
                <div key={req.id} className="bg-white rounded-2xl border border-neutral-200 p-4 shadow-xs space-y-3.5">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono font-bold text-neutral-400">#REQ-{req.id}</span>
                        <span className="text-[10px] font-mono text-neutral-500 bg-neutral-100 px-1.5 py-0.2 rounded font-semibold">
                          {safeDateTime(req.created_at)}
                        </span>
                      </div>
                      <h4 className="text-xs font-bold text-neutral-900 mt-1 leading-snug">"{req.raw_text}"</h4>
                    </div>

                    <div className="flex flex-col items-end gap-1">
                      {isMatched && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold font-mono bg-amber-50 text-amber-700 border border-amber-200 animate-pulse">
                          Müşteri Sizi Seçti (Onay Bekliyor)
                        </span>
                      )}
                      {isAccepted && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold font-mono bg-emerald-50 text-emerald-800 border border-emerald-300">
                          İşlemde (Üzerinizde)
                        </span>
                      )}
                      {reqStatus === 'PROVIDER_COMPLETED' && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold font-mono bg-purple-50 text-purple-700 border border-purple-200">
                          Teslim Edildi
                        </span>
                      )}
                    </div>
                  </div>

                  {/* ⭐ MÜŞTERİ İLETİŞİM BİLGİSİ (SEÇİLDİĞİNDE DOĞRUDAN AÇILIR) ⭐ */}
                  <div className="p-2.5 bg-emerald-50/60 border border-emerald-200/80 rounded-xl flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs">
                      <Phone size={14} className="text-emerald-700" />
                      <span className="font-bold text-neutral-800">Müşteri İletişim:</span>
                      <span className="font-mono font-black text-emerald-900">
                        {req.contact_value || 'Belirtilmedi'}
                      </span>
                    </div>
                    <span className="text-[9px] font-mono text-emerald-700 font-bold uppercase">
                      İletişim Açık
                    </span>
                  </div>

                  {/* ŞARTLAR & TEKLİF BİLGİLERİ PANELİ */}
                  <div className="p-3 bg-neutral-50 rounded-xl border border-neutral-200/70 space-y-2 text-xs">
                    <div className="flex flex-wrap gap-4 font-mono">
                      <div>
                        <span className="text-neutral-500">Maliyet / Tutar: </span>
                        <strong className="text-emerald-700 font-bold">
                          {req.provider_budget !== null && req.provider_budget !== undefined
                            ? `${new Intl.NumberFormat('tr-TR').format(Number(req.provider_budget))} TRY`
                            : 'Belirtilmedi'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-neutral-500">Hedef Teslimat: </span>
                        <strong className="text-neutral-900 font-bold">
                          {req.provider_target_date ? safeDateTime(req.provider_target_date) : 'Belirtilmedi'}
                        </strong>
                      </div>
                    </div>

                    {req.provider_description && (
                      <div className="pt-1.5 text-[11px] text-neutral-700 border-t border-neutral-200/50">
                        <span className="font-bold text-neutral-500 uppercase font-mono text-[9px] block">Teklif Notu:</span>
                        <p className="italic text-neutral-800 leading-relaxed">"{req.provider_description}"</p>
                      </div>
                    )}
                  </div>

                  {/* AKSİYON BUTONLARI */}
                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-neutral-100">
                    {(acceptFb || completeFb) && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded border bg-emerald-50 text-emerald-800 border-emerald-200 flex items-center gap-1">
                        <Check size={10} />
                        <span>{(acceptFb || completeFb)?.text}</span>
                      </span>
                    )}

                    {isMatched && (
                      <button
                        type="button"
                        disabled={isAccepting}
                        onClick={() => handleAcceptRequest(req)}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-xs"
                      >
                        {isAccepting ? <Loader2 size={12} className="animate-spin" /> : <Check size={13} />}
                        <span>Şartları Onayla &amp; İşe Başla</span>
                      </button>
                    )}

                    {isAccepted && (
                      <button
                        type="button"
                        disabled={isCompleting}
                        onClick={() => handleCompleteRequest(req.id)}
                        className="px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-xs"
                      >
                        {isCompleting ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={13} />}
                        <span>İşi Teslim Et</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <ProviderEditModal
        isOpen={isEditProfileOpen}
        onClose={() => setIsEditProfileOpen(false)}
        providerId={resolvedProviderId}
        sessionPhone={session?.phone}
        API_BASE={API_BASE}
        onSaved={() => {
          mutateProviderProfile();
          mutatePool();
          mutateAssigned();
        }}
      />
    </div>
  );
}