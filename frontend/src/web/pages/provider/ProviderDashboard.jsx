import React, { useState, useEffect, useMemo, useCallback } from 'react';
import axios from 'axios';
import useSWR from 'swr';
import { 
  Briefcase, CheckCircle2, Clock, MapPin, Phone, MessageSquare, 
  Send, Sparkles, AlertCircle, Timer, Star, Check, X, RefreshCw,
  Folder, Calendar, DollarSign, FileText, ChevronDown, ChevronUp, Loader2,
  User, Award, ShieldCheck, Tag, ArrowRight, AlignLeft, PhoneCall, MessageCircle,
  Edit3, Plus
} from 'lucide-react';
import { useAuth } from '../../../core/context/AuthContext';
import { 
  safeArray, safeUpper, extractAddress, extractGPS, 
  safeDateTime, calculateRemainingTime, safeString, extractPhoneForWa 
} from '../../../core/utils/helpers';
import CustomListsManager from '../../components/common/CustomListsManager';

const fetcher = (url) => axios.get(url).then(res => res.data);

const ALL_CHANNELS = ['PHONE', 'SMS', 'WHATSAPP', 'EMAIL'];
const MAX_KEYWORDS = 50;

function ProviderEditModal({ isOpen, onClose, provider, sessionPhone, API_BASE, onSaved }) {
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
    const id = provider?.id;
    const phone = provider?.phone || sessionPhone || '';

    if (!id && !phone) {
      setError('Sağlayıcı kimliği bulunamadı.');
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMsg('');

    try {
      const query = id ? `id=${encodeURIComponent(id)}` : `phone=${encodeURIComponent(phone)}`;
      const [profRes, tagsRes] = await Promise.all([
        axios.get(`${API_BASE}/agent/provider-profile?${query}`),
        axios.get(`${API_BASE}/tags`).catch(() => ({ data: [] }))
      ]);

      const prov = profRes.data?.provider || provider;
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
  }, [API_BASE, provider, sessionPhone]);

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

function ProviderRequestCard({ req, providerId, API_BASE, onRefresh, systemSettings, userLists }) {
  const reqStatus = safeUpper(req.status) || 'MATCHED';

  const isReorder = Boolean(
    (req.provider_description && req.provider_description.includes('Tekrar')) ||
    (req.matched_budget && req.matched_target_date)
  );

  const initialBudget = req.provider_budget ?? req.matched_budget ?? '';
  const initialDate = useMemo(() => {
    const rawDate = req.provider_target_date || req.matched_target_date;
    if (!rawDate) return '';
    try {
      const d = new Date(rawDate);
      return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    } catch {
      return '';
    }
  }, [req.provider_target_date, req.matched_target_date]);

  const [budget, setBudget] = useState(initialBudget);
  const [targetDate, setTargetDate] = useState(initialDate);
  const [description, setDescription] = useState(req.provider_description || req.notes || '');
  const [isRebidding, setIsRebidding] = useState(false);

  const [btnLoading, setBtnLoading] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [selectedListId, setSelectedListId] = useState('');
  const [listFeedback, setListFeedback] = useState(null);

  const showFeedback = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 3500);
  };

  // SWR 2sn yenilemelerinde yeni teklif yazarken alanların sıfırlanmasını engelle
  useEffect(() => {
    if (isRebidding) return;
    setBudget(req.provider_budget ?? req.matched_budget ?? '');
    const rawDate = req.provider_target_date || req.matched_target_date;
    if (rawDate) {
      try {
        const d = new Date(rawDate);
        setTargetDate(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
      } catch {}
    } else {
      setTargetDate('');
    }
    setDescription(req.provider_description || req.notes || '');
  }, [req, isRebidding]);

  const handleAccept = async () => {
    setBtnLoading(true);
    setFeedback(null);
    try {
      const requests = [
        axios.post(`${API_BASE}/requests/${req.id}/status`, { newStatus: 'ACCEPTED' }),
        axios.post(`${API_BASE}/requests/${req.id}/providers/${providerId}/details`, {
          providerBudget: budget !== '' ? parseFloat(budget) : null,
          providerCurrency: 'TRY',
          providerTargetDate: targetDate ? new Date(targetDate).toISOString() : null,
          providerDescription: description || (isReorder ? 'Tekrarlanan Sipariş Onayı' : '')
        })
      ];
      await Promise.all(requests);
      showFeedback('success', isReorder ? 'Sipariş devam ettirildi' : 'Kabul edildi');
      onRefresh();
    } catch (err) {
      showFeedback('error', err.response?.data?.message || 'İşlem başarısız');
    } finally {
      setBtnLoading(false);
    }
  };

  const handleSubmitRebid = async () => {
    setBtnLoading(true);
    setFeedback(null);
    try {
      await axios.post(`${API_BASE}/agent/requests/${req.id}/re-bid`, {
        providerId,
        providerBudget: budget !== '' ? parseFloat(budget) : null,
        providerCurrency: 'TRY',
        providerTargetDate: targetDate ? new Date(targetDate).toISOString() : null,
        providerDescription: description
      });
      setIsRebidding(false);
      showFeedback('success', 'Yeni teklif iletildi, talep havuza döndü');
      onRefresh();
    } catch (err) {
      showFeedback('error', err.response?.data?.error || err.response?.data?.message || 'Yeni teklif gönderilemedi');
    } finally {
      setBtnLoading(false);
    }
  };

  const handleComplete = async () => {
    setBtnLoading(true);
    setFeedback(null);
    try {
      await axios.post(`${API_BASE}/requests/${req.id}/status`, { newStatus: 'PROVIDER_COMPLETED' });
      showFeedback('success', 'Teslimat bildirildi');
      onRefresh();
    } catch (err) {
      showFeedback('error', 'Tamamlama başarısız');
    } finally {
      setBtnLoading(false);
    }
  };

  const handleSkip = async () => {
    setBtnLoading(true);
    setFeedback(null);
    try {
      await axios.post(`${API_BASE}/requests/${req.id}/next-provider`);
      showFeedback('success', 'Pas geçildi');
      onRefresh();
    } catch (err) {
      showFeedback('error', 'Hata oluştu');
    } finally {
      setBtnLoading(false);
    }
  };

  const handleAddToList = async () => {
    if (!selectedListId) {
      setListFeedback({ type: 'error', text: 'Liste seçin' });
      setTimeout(() => setListFeedback(null), 2500);
      return;
    }
    try {
      await axios.post(`${API_BASE}/lists/${selectedListId}/requests`, { requestId: req.id });
      setListFeedback({ type: 'success', text: 'Kaydedildi' });
      setSelectedListId(''); 
    } catch (e) {
      setListFeedback({ type: 'error', text: 'Eklenemedi' });
    } finally {
      setTimeout(() => setListFeedback(null), 2500);
    }
  };

  let timerDisplay = null;
  const refDate = req.updated_at || req.created_at || new Date().toISOString();
  if (reqStatus === 'MATCHED') {
    const remaining = calculateRemainingTime(refDate, systemSettings?.customer_selection_timeout_mins || 60, 'mins');
    if (remaining) timerDisplay = `Kabul Süresi: ${remaining}`;
  } else if (reqStatus === 'ACCEPTED') {
    if (targetDate) {
      const diffMs = new Date(targetDate).getTime() - Date.now();
      if (diffMs > 0) {
        const totalMins = Math.floor(diffMs / 60000);
        const h = Math.floor(totalMins / 60);
        const m = totalMins % 60;
        timerDisplay = `Teslimata: ${h}sa ${m}dk`;
      } else {
        timerDisplay = 'Teslimat Süresi Doldu';
      }
    }
  }

  const forceRevealContact = ['MATCHED', 'ACCEPTED', 'PROVIDER_COMPLETED'].includes(reqStatus); 
  const rawContact = safeString(req.contact_value).replace(/\|HIDDEN/gi, '').replace(/\|SHARED/gi, '').trim();
  const displayContact = forceRevealContact ? rawContact : 'Gizli (Müşteri Seçince Açılacak)';
  const showWhatsApp = forceRevealContact && safeString(req.preferred_channel).includes('WHATSAPP');
  const fieldsLocked = !isRebidding;

  return (
    <div className="bg-white rounded-xl border border-neutral-200 p-4 shadow-xs space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono font-bold text-neutral-400">#REQ-{req.id}</span>
            <span className="text-[10px] font-mono text-neutral-500 bg-neutral-100 px-1.5 py-0.5 rounded font-semibold">
              {safeDateTime(req.created_at)}
            </span>
            {req.is_urgent && (
              <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                ACİL
              </span>
            )}
          </div>
          <h4 className="text-sm font-bold text-neutral-950 mt-1">"{req.raw_text}"</h4>

          {Array.isArray(req.tags) && req.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {req.tags.map((tagItem, tIdx) => (
                <span 
                  key={tIdx} 
                  className="px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200/80 rounded-md text-[9px] font-mono font-bold flex items-center gap-1 shadow-2xs"
                >
                  <Tag size={9} className="text-blue-500" />
                  #{String(tagItem).replace('#', '')}
                </span>
              ))}
            </div>
          )}

          <p className="text-xs text-neutral-600 mt-1.5 flex items-center gap-1">
            <MapPin size={12} className="text-neutral-400 shrink-0" />
            <span>{extractAddress(req.location)}</span>
          </p>
        </div>

        <div className="flex flex-col items-end gap-1.5">
          {reqStatus === 'MATCHED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-amber-50 text-amber-700 border border-amber-200">Onayınızı Bekliyor</span>}
          {reqStatus === 'ACCEPTED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">Üzerinizde (İşlemde)</span>}
          {reqStatus === 'PROVIDER_COMPLETED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-purple-50 text-purple-700 border border-purple-200">Teslim Edildi</span>}
          {reqStatus === 'COMPLETED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-neutral-100 text-neutral-700 border">Tamamlandı</span>}
          {timerDisplay && <span className="text-[10px] font-mono font-bold bg-neutral-50 border px-1.5 py-0.5 rounded text-neutral-600 flex items-center gap-1"><Timer size={11} /> {timerDisplay}</span>}
        </div>
      </div>

      {/* MÜŞTERİ İLETİŞİM KUTUSU */}
      <div className={`p-2.5 rounded-lg border flex items-center justify-between ${forceRevealContact ? 'bg-emerald-50 border-emerald-200' : 'bg-neutral-50 border-neutral-200'}`}>
        <div className="flex flex-col">
          <span className="text-[10px] font-mono uppercase font-semibold text-neutral-500">
            {forceRevealContact ? '✅ Müşteri İletişim (Açık)' : 'Müşteri İletişim'}
          </span>
          <span className={`text-xs font-bold mt-0.5 ${forceRevealContact ? 'text-neutral-900 font-mono text-sm' : 'text-neutral-400'}`}>{displayContact}</span>
        </div>
        {forceRevealContact && (
          <div className="flex items-center gap-2">
            <a href={`tel:${rawContact}`} onClick={(e) => e.stopPropagation()} className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded text-[10px] font-bold flex items-center space-x-1 shadow-sm transition shrink-0 cursor-pointer">
              <PhoneCall size={12} />
              <span>Ara</span>
            </a>
            {showWhatsApp && (
              <a href={`https://wa.me/${extractPhoneForWa(rawContact)}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="px-2.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded text-[10px] font-bold flex items-center space-x-1 shadow-sm transition shrink-0 cursor-pointer">
                <MessageCircle size={12} />
                <span>Yaz</span>
              </a>
            )}
          </div>
        )}
      </div>

      {/* ŞARTLAR PANELİ: NORMALDE KİLİTLİ, "YENİ TEKLİF VER" DENİNCE DÜZENLENEBİLİR */}
      <div className={`rounded-xl border p-3 space-y-3 transition ${isRebidding ? 'bg-blue-50/50 border-blue-300' : 'bg-neutral-50 border-neutral-200/80'}`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs font-bold flex items-center gap-1.5 ${isRebidding ? 'text-blue-950' : 'text-neutral-800'}`}>
            <DollarSign size={14} className={isRebidding ? 'text-blue-700' : 'text-emerald-600'} />
            <span>
              {isRebidding
                ? 'Yeni Teklif Şartlarını Girin (Talep Müşteri Seçimine Dönecek)'
                : 'Müşterinin Onayına Sunulan Şartlar (Kilitli)'}
            </span>
          </span>
        </div>

        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] font-mono uppercase text-neutral-500 block mb-1 font-bold">Tutar (TRY)</label>
              <input
                type="number"
                disabled={fieldsLocked}
                readOnly={fieldsLocked}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="Örn: 1500"
                className={`w-full p-2 text-xs font-mono font-bold rounded-lg border outline-none ${
                  fieldsLocked
                    ? 'border-neutral-200 bg-neutral-200 text-neutral-700 cursor-not-allowed select-none opacity-90'
                    : 'border-blue-300 bg-white text-neutral-950 focus:border-blue-900'
                }`}
              />
            </div>
            <div>
              <label className="text-[10px] font-mono uppercase text-neutral-500 block mb-1 font-bold">Hedef Teslimat Tarihi</label>
              <input
                type="datetime-local"
                disabled={fieldsLocked}
                readOnly={fieldsLocked}
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className={`w-full p-2 text-xs font-mono rounded-lg border outline-none ${
                  fieldsLocked
                    ? 'border-neutral-200 bg-neutral-200 text-neutral-700 cursor-not-allowed select-none opacity-90'
                    : 'border-blue-300 bg-white text-neutral-950 focus:border-blue-900'
                }`}
              />
            </div>
          </div>
          <div>
            <label className="text-[10px] font-mono uppercase text-neutral-500 mb-1 font-bold flex items-center gap-1">
              <AlignLeft size={11} /> <span>Teklif Notu / Açıklama</span>
            </label>
            <textarea
              rows={2}
              disabled={fieldsLocked}
              readOnly={fieldsLocked}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Yeni teklif gerekçeniz veya güncel şartlarınız..."
              className={`w-full p-2 text-xs rounded-lg border outline-none resize-none font-medium ${
                fieldsLocked
                  ? 'border-neutral-200 bg-neutral-200 text-neutral-700 cursor-not-allowed select-none opacity-90'
                  : 'border-blue-300 bg-white text-neutral-950 focus:border-blue-900'
              }`}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between pt-1 border-t border-neutral-100 flex-wrap gap-2">
        <div className="flex items-center gap-1.5">
          {reqStatus === 'ACCEPTED' && userLists?.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select value={selectedListId} onChange={(e) => setSelectedListId(e.target.value)} className="p-1.5 text-xs rounded-lg border border-neutral-200 bg-white outline-none text-neutral-800">
                <option value="">Listeye Kaydet...</option>
                {userLists.map(l => <option key={l.id} value={l.id}>{l.list_name}</option>)}
              </select>
              {listFeedback && <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${listFeedback.type === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>{listFeedback.text}</span>}
              <button type="button" onClick={handleAddToList} className="px-2.5 py-1.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-lg text-xs font-bold cursor-pointer">Ekle</button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {feedback && (
            <div className={`text-xs font-semibold px-2.5 py-1 rounded-lg border flex items-center gap-1 ${feedback.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}`}>
              {feedback.type === 'success' ? <Check size={12} className="text-emerald-600" /> : <AlertCircle size={12} className="text-rose-600" />}
              <span>{feedback.text}</span>
            </div>
          )}

          {reqStatus === 'MATCHED' && !isRebidding && (
            <>
              <button type="button" disabled={btnLoading} onClick={handleSkip} className="px-3 py-2 text-neutral-600 hover:bg-neutral-100 border rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50">
                Pas Geç
              </button>
              <button
                type="button"
                disabled={btnLoading}
                onClick={() => setIsRebidding(true)}
                className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
              >
                <Edit3 size={13} />
                <span>Yeni Teklif Ver</span>
              </button>
              <button type="button" disabled={btnLoading} onClick={handleAccept} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition">
                {btnLoading ? <><Loader2 size={13} className="animate-spin" /><span>İşleniyor...</span></> : <><Check size={14} /><span>Şartları Onayla &amp; İşi Kabul Et</span></>}
              </button>
            </>
          )}

          {reqStatus === 'MATCHED' && isRebidding && (
            <>
              <button
                type="button"
                disabled={btnLoading}
                onClick={() => setIsRebidding(false)}
                className="px-3 py-2 text-neutral-600 hover:bg-neutral-100 border rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={btnLoading}
                onClick={handleSubmitRebid}
                className="px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white rounded-lg text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition"
              >
                {btnLoading ? <><Loader2 size={13} className="animate-spin" /><span>Gönderiliyor...</span></> : <><Send size={13} /><span>Yeni Teklifi Gönder &amp; Havuza Dön</span></>}
              </button>
            </>
          )}

          {reqStatus === 'ACCEPTED' && (
            <button type="button" disabled={btnLoading} onClick={handleComplete} className="px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white rounded-lg text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition">
              {btnLoading ? <><Loader2 size={13} className="animate-spin" /><span>Tamamlanıyor...</span></> : <><CheckCircle2 size={14} /><span>İşi Teslim Et</span></>}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ProviderDashboard() {
  const { session, API_BASE } = useAuth();
  const { data: providerInfoData, mutate: mutateProviderInfo } = useSWR(session?.phone ? `${API_BASE}/providers/by-phone?phone=${encodeURIComponent(session.phone)}` : null, fetcher);
  const provider = useMemo(() => providerInfoData?.provider || session || {}, [providerInfoData, session]);
  const providerId = provider?.id || session?.id;

  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('ASSIGNED'); 
  const [filterStatus, setFilterStatus] = useState('ALL');

  const { data: rawSettings } = useSWR(`${API_BASE}/settings`, fetcher, { refreshInterval: 60000 });
  const systemSettings = rawSettings?.settings || { customer_selection_timeout_mins: 60, provider_completion_timeout_hours: 48 };

  const { data: assignedData, mutate: mutateAssigned, isValidating: isValidatingAssigned } = useSWR(providerId ? `${API_BASE}/requests/provider-requests?providerId=${providerId}&phone=${encodeURIComponent(session?.phone || '')}` : null, fetcher, { refreshInterval: 2000, revalidateOnFocus: true });
  const { data: poolData, mutate: mutatePool } = useSWR(providerId && activeTab === 'POOL' ? `${API_BASE}/requests/pool?providerId=${providerId}` : null, fetcher, { refreshInterval: 2500, revalidateOnFocus: true });

  const [userLists, setUserLists] = useState([]);
  useEffect(() => {
    if (!session?.phone) return;
    axios.get(`${API_BASE}/lists/PROVIDER/${encodeURIComponent(session.phone)}`).then(res => { if (res.data?.lists) setUserLists(res.data.lists); }).catch(()=>{});
  }, [session?.phone, API_BASE]);

  const assignedRequests = useMemo(() => safeArray(assignedData?.requests), [assignedData]);
  const poolRequests = useMemo(() => safeArray(poolData?.poolRequests), [poolData]);
  const providerKeywords = useMemo(() => safeArray(provider?.service_keywords), [provider?.service_keywords]);

  const filteredAssigned = useMemo(() => {
    if (filterStatus === 'ALL') return assignedRequests;
    return assignedRequests.filter(r => safeUpper(r.status) === filterStatus);
  }, [assignedRequests, filterStatus]);

  const pendingCount = useMemo(() => assignedRequests.filter(r => safeUpper(r.status) === 'MATCHED').length, [assignedRequests]);
  const activeCount = useMemo(() => assignedRequests.filter(r => safeUpper(r.status) === 'ACCEPTED').length, [assignedRequests]);

  const [poolActionId, setPoolActionId] = useState(null);
  const [poolFeedbackMap, setPoolFeedbackMap] = useState({});
  const [expandedPoolReqId, setExpandedPoolReqId] = useState(null);
  const [poolBidData, setPoolBidData] = useState({ budget: '', targetDate: '', description: '' });

  const handleJoinPoolWithBid = async (requestId) => {
    if (!providerId) {
      setPoolFeedbackMap(prev => ({ ...prev, [requestId]: { type: 'error', text: 'Kimlik doğrulanamadı' } }));
      setTimeout(() => setPoolFeedbackMap(prev => ({ ...prev, [requestId]: null })), 3000);
      return;
    }
    setPoolActionId(requestId);
    setPoolFeedbackMap(prev => ({ ...prev, [requestId]: null }));
    try {
      const requests = [ axios.post(`${API_BASE}/requests/${requestId}/join-pool`, { providerId }) ];
      if (poolBidData.budget || poolBidData.targetDate || poolBidData.description) {
        requests.push(
          axios.post(`${API_BASE}/requests/${requestId}/providers/${providerId}/details`, {
            providerBudget: poolBidData.budget !== '' ? parseFloat(poolBidData.budget) : null,
            providerCurrency: 'TRY',
            providerTargetDate: poolBidData.targetDate ? new Date(poolBidData.targetDate).toISOString() : null,
            providerDescription: poolBidData.description || ''
          })
        );
      }
      await Promise.all(requests);
      setPoolFeedbackMap(prev => ({ ...prev, [requestId]: { type: 'success', text: 'Teklif iletildi!' } }));
      setExpandedPoolReqId(null);
      mutatePool(); mutateAssigned();
    } catch (err) {
      setPoolFeedbackMap(prev => ({ ...prev, [requestId]: { type: 'error', text: err.response?.data?.message || 'Hata oluştu' } }));
    } finally {
      setPoolActionId(null);
      setTimeout(() => setPoolFeedbackMap(prev => ({ ...prev, [requestId]: null })), 3500);
    }
  };

  return (
    <div className="max-w-4xl mx-auto w-full space-y-6 px-4 py-8">
      <div className="bg-white rounded-2xl border border-neutral-200/90 p-5 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center space-x-3.5">
            <div className="w-12 h-12 rounded-2xl bg-neutral-950 text-white flex items-center justify-center font-bold text-lg shadow-sm shrink-0">
              {provider?.name ? provider.name.charAt(0).toUpperCase() : <User size={22} />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-extrabold text-neutral-900 text-base">{provider?.name || 'Hizmet Sağlayıcı'}</h3>
                <span className="text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-bold flex items-center gap-1"><ShieldCheck size={11} /> Onaylı Profil</span>
              </div>
              <p className="text-xs text-neutral-500 font-mono mt-0.5">
                {provider?.phone || session?.phone}
                {provider?.email ? ` • ${provider.email}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto justify-between md:justify-end border-t md:border-t-0 pt-3 md:pt-0">
            <div className="flex items-center gap-2.5">
              <div className="flex flex-col items-center bg-amber-50/70 border border-amber-200/80 px-3 py-1.5 rounded-xl">
                <span className="text-[9px] font-mono text-amber-700 uppercase font-bold flex items-center gap-1"><Star size={10} fill="#f59e0b" className="text-amber-500" /> Müşteri Puanı</span>
                <span className="text-sm font-extrabold text-amber-900 mt-0.5">{provider?.avg_rating ? Number(parseFloat(provider.avg_rating).toFixed(1)) : '5.0'} / 5.0</span>
              </div>
              <div className="flex flex-col items-center bg-blue-50/70 border border-blue-200/80 px-3 py-1.5 rounded-xl">
                <span className="text-[9px] font-mono text-blue-700 uppercase font-bold flex items-center gap-1"><Award size={10} className="text-blue-500" /> Sistem Skoru</span>
                <span className="text-sm font-extrabold text-blue-900 mt-0.5">{provider?.priority_score || '100'} Puan</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsEditProfileOpen(true)}
              className="px-3.5 py-2.5 bg-blue-900 hover:bg-blue-800 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer shrink-0"
              title="Firma bilgilerini ve anahtar kelimeleri düzenle"
            >
              <Edit3 size={14} />
              <span>Profili Düzenle</span>
            </button>
          </div>
        </div>

        {providerKeywords.length > 0 && (
          <div className="pt-2.5 border-t border-neutral-100 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-mono uppercase font-semibold text-neutral-400 mr-1">Anahtar Kelimeler:</span>
            {providerKeywords.slice(0, 6).map((kw, idx) => (
              <span key={idx} className="px-2 py-0.5 bg-neutral-100 border border-neutral-200 text-neutral-700 rounded-md text-[10px] font-medium">
                {kw}
              </span>
            ))}
            {providerKeywords.length > 6 && (
              <button
                type="button"
                onClick={() => setIsEditProfileOpen(true)}
                className="px-2 py-0.5 bg-blue-50 border border-blue-200 text-blue-800 rounded-md text-[10px] font-bold cursor-pointer hover:bg-blue-100"
              >
                +{providerKeywords.length - 6} daha
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-b pb-3">
        <div className="flex items-center gap-1.5 bg-neutral-100 p-1 rounded-xl border text-xs font-semibold">
          <button onClick={() => setActiveTab('ASSIGNED')} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${activeTab === 'ASSIGNED' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'}`}>
            <Briefcase size={14} /><span>Görevlerim ({assignedRequests.length})</span>
            {pendingCount > 0 && <span className="bg-amber-500 text-white text-[9px] px-1.5 py-0.2 rounded-full font-bold">{pendingCount}</span>}
          </button>
          <button onClick={() => setActiveTab('POOL')} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${activeTab === 'POOL' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'}`}>
            <Sparkles size={14} /><span>Açık Havuz</span>
          </button>
          <button onClick={() => setActiveTab('LISTS')} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${activeTab === 'LISTS' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'}`}>
            <Folder size={14} /><span>Listelerim</span>
          </button>
        </div>
        <button onClick={() => { mutateAssigned(); mutateProviderInfo(); mutatePool(); }} className="p-2 text-neutral-500 hover:text-neutral-900 bg-white border border-neutral-200 rounded-xl transition cursor-pointer shadow-xs" title="Yenile">
          <RefreshCw size={14} className={isValidatingAssigned ? 'animate-spin' : ''} />
        </button>
      </div>

      {activeTab === 'ASSIGNED' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
            {[
              { id: 'ALL', label: `Tümü (${assignedRequests.length})` },
              { id: 'MATCHED', label: `Onay Bekleyen (${pendingCount})` },
              { id: 'ACCEPTED', label: `İşlemde (${activeCount})` },
              { id: 'COMPLETED', label: 'Tamamlananlar' }
            ].map(f => (
              <button key={f.id} onClick={() => setFilterStatus(f.id)} className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${filterStatus === f.id ? 'bg-neutral-950 text-white shadow-xs' : 'bg-white text-neutral-600 border border-neutral-200 hover:bg-neutral-50'}`}>
                {f.label}
              </button>
            ))}
          </div>
          {filteredAssigned.length === 0 ? (
            <div className="text-center py-12 text-neutral-400 text-xs bg-white rounded-xl border border-dashed">Bu filtreye uygun herhangi bir görev bulunmuyor.</div>
          ) : (
            <div className="space-y-3">
              {filteredAssigned.map(req => (
                <ProviderRequestCard
                  key={req.id}
                  req={req}
                  providerId={providerId}
                  API_BASE={API_BASE}
                  onRefresh={() => { mutateAssigned(); mutatePool(); }}
                  systemSettings={systemSettings}
                  userLists={userLists}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'POOL' && (
        <div className="space-y-4">
          <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-xl text-xs text-blue-900">
            Aşağıdaki talepler uzmanlık alanlarınızla eşleşen açık havuz talepleridir. <strong>"Talip Ol &amp; Teklif Ver"</strong> diyerek sıraya girebilirsiniz.
          </div>
          {poolRequests.length === 0 ? (
            <div className="text-center py-12 text-neutral-400 text-xs bg-white rounded-xl border border-dashed">Açık havuz talebi bulunmuyor.</div>
          ) : (
            <div className="space-y-3">
              {poolRequests.map(req => {
                const isJoining = poolActionId === req.id;
                const poolFb = poolFeedbackMap[req.id];
                const isExpanded = expandedPoolReqId === req.id;

                return (
                  <div key={req.id} className="bg-white rounded-xl border border-neutral-200 shadow-xs flex flex-col transition-all overflow-hidden">
                    <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono font-bold text-neutral-400">#REQ-{req.id}</span>
                          <span className="text-[10px] font-mono text-neutral-500 bg-neutral-100 px-1.5 py-0.5 rounded font-semibold">{safeDateTime(req.created_at)}</span>
                          {req.is_urgent && <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">ACİL</span>}
                        </div>
                        <h4 className="text-sm font-bold text-neutral-950">"{req.raw_text}"</h4>

                        {Array.isArray(req.tags) && req.tags.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            {req.tags.map((tagItem, tIdx) => (
                              <span 
                                key={tIdx} 
                                className="px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200/80 rounded-md text-[9px] font-mono font-bold flex items-center gap-1 shadow-2xs"
                              >
                                <Tag size={9} className="text-blue-500" />
                                #{String(tagItem).replace('#', '')}
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="text-xs text-neutral-500 flex items-center gap-1 pt-0.5"><MapPin size={12} className="text-neutral-400 shrink-0" /><span>{extractAddress(req.location)}</span></p>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                        {poolFb && (
                          <div className={`text-xs font-semibold px-2.5 py-1 rounded-lg border flex items-center gap-1 ${poolFb.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}`}>
                            {poolFb.type === 'success' ? <Check size={12} className="text-emerald-600" /> : <AlertCircle size={12} className="text-rose-600" />}<span>{poolFb.text}</span>
                          </div>
                        )}
                        <button onClick={() => { if (isExpanded) { setExpandedPoolReqId(null); } else { setExpandedPoolReqId(req.id); setPoolBidData({ budget: '', targetDate: '', description: '' }); } }} className={`px-4 py-2 border rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs ${isExpanded ? 'bg-neutral-100 text-neutral-600 border-neutral-300 hover:bg-neutral-200' : 'bg-transparent text-neutral-800 border-neutral-300 hover:bg-neutral-50'}`}>
                          {isExpanded ? <><X size={13} /><span>Vazgeç</span></> : <><Send size={13} className="text-emerald-600" /><span>Talip Ol &amp; Teklif Ver</span></>}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-neutral-100 bg-neutral-50 p-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
                        <div className="flex items-center gap-1.5 mb-2 text-emerald-700 font-bold text-xs"><DollarSign size={14} /> Şartlarınızı Belirleyin (Opsiyonel)</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div><label className="text-[10px] font-mono uppercase text-neutral-500 block mb-1 font-bold">Tutar (TRY)</label><input type="number" value={poolBidData.budget} onChange={(e) => setPoolBidData(prev => ({ ...prev, budget: e.target.value }))} placeholder="Örn: 500" className="w-full p-2 text-xs font-mono font-bold rounded-lg border border-neutral-200 bg-white outline-none focus:border-neutral-900" /></div>
                          <div><label className="text-[10px] font-mono uppercase text-neutral-500 block mb-1 font-bold">Hedef Teslimat</label><input type="datetime-local" value={poolBidData.targetDate} onChange={(e) => setPoolBidData(prev => ({ ...prev, targetDate: e.target.value }))} className="w-full p-2 text-xs font-mono rounded-lg border border-neutral-200 bg-white outline-none focus:border-neutral-900" /></div>
                        </div>
                        <div><label className="text-[10px] font-mono uppercase text-neutral-500 mb-1 font-bold flex items-center gap-1"><AlignLeft size={11} className="text-neutral-500" /><span>Teklif Açıklaması</span></label><textarea rows={2} value={poolBidData.description} onChange={(e) => setPoolBidData(prev => ({ ...prev, description: e.target.value }))} placeholder="Müşteriye iletmek istediğiniz özel not veya şart..." className="w-full p-2 text-xs rounded-lg border border-neutral-200 bg-white outline-none focus:border-neutral-900 resize-none font-medium text-neutral-800" /></div>
                        <div className="flex justify-end pt-2"><button disabled={isJoining} onClick={() => handleJoinPoolWithBid(req.id)} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-60">{isJoining ? <Loader2 size={13} className="animate-spin" /> : <Check size={14} />}<span>Teklifi İlet &amp; Sıraya Gir</span></button></div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'LISTS' && <CustomListsManager ownerType="PROVIDER" ownerId={session?.phone} onReworkRequest={() => {}} onDirectReorder={() => {}} />}

      <ProviderEditModal
        isOpen={isEditProfileOpen}
        onClose={() => setIsEditProfileOpen(false)}
        provider={provider}
        sessionPhone={session?.phone}
        API_BASE={API_BASE}
        onSaved={() => {
          mutateProviderInfo();
          mutatePool();
          mutateAssigned();
        }}
      />
    </div>
  );
}