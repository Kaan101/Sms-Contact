import React, { useState, useEffect, useRef, useMemo, Component } from 'react';
import axios from 'axios';
import { MapContainer, TileLayer, ZoomControl } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import useSWR from 'swr';
import { 
  Phone, MessageSquare, Mail, MessageCircle, MapPin, Clock, Shield, Tag, 
  Flame, ChevronDown, ChevronUp, Search, Navigation, Building2, AlertTriangle, 
  ShieldCheck, PhoneCall, SkipForward, Ban, Sparkles, Star, History, Radio, 
  ArrowRight, X, Check, Calendar, Loader2, Timer, AlertCircle,
  FileText, Bell, Folder, CheckCircle2, MessageSquarePlus, Copy, RefreshCw, FolderPlus,
  DollarSign, AlignLeft
} from 'lucide-react';
import { useAuth } from '../../../core/context/AuthContext';
import { 
  safeArray, safeString, safeLower, safeUpper, extractAddress, extractGPS, 
  extractCode, isCodeHiddenReq, cleanContact, extractPhoneForWa, safeDateTime, calculateRemainingTime 
} from '../../../core/utils/helpers';
import { UniversalMapController, SharedMapClickHandler } from '../../components/maps/MapComponents';
import CustomListsManager from '../../components/common/CustomListsManager';
import CustomerTagSuggester from '../../components/common/CustomerTagSuggester';

// --- ÖZELLİK ANAHTARLARI (FEATURE FLAGS) ---
// Yapı korunur; ileride açmak için ilgili alanı true yapmanız yeterlidir.
const CUSTOMER_FEATURES = {
  ENABLE_AI_SUGGESTER: false,   // Talep yazarken AI etiket/anahtar kelime önerisi
  ENABLE_DISAMBIGUATION: false, // Gönderim öncesi netleştirme (disambiguate) adımı
  ENABLE_TAGS_UI: false,        // Form, başarı ekranı ve talep kartlarında etiket gösterimi
  ENABLE_REVIEWS_UI: false      // Yıldız puanları, geçmiş yorumlar ve tamamlanan iş değerlendirmesi
};

class SafeDashboardBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('CustomerDashboard Render Hatası:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 max-w-xl mx-auto my-12 bg-rose-50 border border-rose-200 rounded-2xl text-rose-900 space-y-3 shadow-sm">
          <div className="flex items-center gap-2 font-bold text-base text-rose-800">
            <AlertTriangle size={20} />
            <span>Arayüz Yüklenirken Bir Hata Oluştu</span>
          </div>
          <p className="text-xs font-mono bg-white p-3 rounded-lg border border-rose-100 overflow-x-auto text-rose-700">
            {String(this.state.error?.message || this.state.error)}
          </p>
          <button 
            onClick={() => window.location.reload()} 
            className="px-4 py-2 bg-rose-900 text-white text-xs font-bold rounded-xl cursor-pointer hover:bg-rose-950 transition"
          >
            Sayfayı Yenile
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const fetcher = (url) => axios.get(url).then(res => res.data);

function CustomerDashboardContent() {
  const { session, API_BASE } = useAuth();
  
  const { data: rawSettings } = useSWR(`${API_BASE}/settings`, fetcher, { refreshInterval: 60000 });
  const systemSettings = rawSettings?.settings || { 
    pool_lifespan_hours: 72, 
    customer_selection_timeout_mins: 60, 
    provider_completion_timeout_hours: 48, 
    customer_approval_timeout_hours: 24 
  };

  const mapIcons = useMemo(() => ({
    custom: new L.DivIcon({ 
      html: `<div style="margin-top: -32px; margin-left: -16px; filter: drop-shadow(0px 4px 2px rgba(0,0,0,0.3));"><svg width="32" height="32" viewBox="0 0 24 24" fill="#171717" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path><circle cx="12" cy="10" r="3" fill="white"></circle></svg></div>`, 
      className: '', 
      iconSize: [0, 0], 
      iconAnchor: [0, 0] 
    })
  }), []);

  const [step, setStep] = useState('INPUT');
  const [queryText, setQueryText] = useState('');
  const [selectedTags, setSelectedTags] = useState([]);
  const [selectedKeywords, setSelectedKeywords] = useState([]);
  const [disambiguationData, setDisambiguationData] = useState(null);
  
  const [requestType, setRequestType] = useState('TALEP');
  const [activeTab, setActiveTab] = useState('REQUESTS'); 
  
  const [preferredChannels, setPreferredChannels] = useState(['PHONE', 'SMS', 'WHATSAPP']);
  const [contactEmail, setContactEmail] = useState('');
  const [locationValue, setLocationValue] = useState('');
  const [coordinates, setCoordinates] = useState(''); 
  const [isUrgent, setIsUrgent] = useState(false);
  const [deadlineDate, setDeadlineDate] = useState('');
  const [deadlineTime, setDeadlineTime] = useState('23:59'); 
  const [isLocating, setIsLocating] = useState(false);
  const [isDetailsCollapsed, setIsDetailsCollapsed] = useState(true);
  const [isContactShared, setIsContactShared] = useState(false); 
  
  const [companyCode, setCompanyCode] = useState(() => { try { return localStorage.getItem('sc_company_code') || ''; } catch { return ''; }}); 
  const [isCodeHidden, setIsCodeHidden] = useState(() => { try { return localStorage.getItem('sc_is_code_hidden') === 'true'; } catch { return false; }}); 

  const [userLists, setUserLists] = useState([]);
  
  const [successMessage, setSuccessMessage] = useState('');
  const [successTags, setSuccessTags] = useState([]);

  useEffect(() => {
    if (session?.phone) {
      axios.get(`${API_BASE}/lists/CUSTOMER/${encodeURIComponent(session.phone)}`)
        .then(res => { if(res?.data?.lists) setUserLists(res.data.lists); })
        .catch(() => {});
    }
  }, [API_BASE, session?.phone]);

  useEffect(() => { localStorage.setItem('sc_company_code', companyCode); }, [companyCode]);
  useEffect(() => { localStorage.setItem('sc_is_code_hidden', isCodeHidden); }, [isCodeHidden]);

  const defaultPosition = useMemo(() => ({ lat: 41.0082, lng: 28.9784 }), []);
  const [mapPosition, setMapPosition] = useState(defaultPosition);
  const [mapSearchText, setMapSearchText] = useState('');
  const [mapSuggestions, setMapSuggestions] = useState([]);
  const [isSuggestionsVisible, setIsSuggestionsVisible] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [actionLoadingKey, setActionLoadingKey] = useState(null);
  const [actionFeedbackMap, setActionFeedbackMap] = useState({});
  const [reviewFlowMap, setReviewFlowMap] = useState({});

  const [selectedListIds, setSelectedListIds] = useState({});

  const showActionFeedback = (key, type, text) => {
    setActionFeedbackMap(prev => ({ ...(prev || {}), [key]: { type, text } }));
    setTimeout(() => {
      setActionFeedbackMap(prev => ({ ...(prev || {}), [key]: null }));
    }, 3500);
  };
  
  const [isActiveCustomerRequestsOpen, setIsActiveCustomerRequestsOpen] = useState(true);
  const [isPendingReviewsOpen, setIsPendingReviewsOpen] = useState(true);
  const [isCustomerHistoryOpen, setIsCustomerHistoryOpen] = useState(false);
  
  const [searchCustomerHistoryText, setSearchCustomerHistoryText] = useState(''); 
  const [expandedCustomerQueueReqId, setExpandedCustomerQueueReqId] = useState(null);
  const [expandedProviderReviewId, setExpandedProviderReviewId] = useState(null); 

  const [reviewRatingsMap, setReviewRatingsMap] = useState({});
  const [reviewCommentMap, setReviewCommentMap] = useState({});
  
  const [reviewedRequestsMap, setReviewedRequestsMap] = useState(() => {
    try { return JSON.parse(localStorage.getItem('sc_reviewed_requests') || '{}'); } catch { return {}; }
  });

  const emailInputRef = useRef(null);
  const mapSearchInputRef = useRef(null);

  const customerPhoneQuery = session?.phone ? `phone=${encodeURIComponent(session.phone)}` : null;
  
  const { data: customerRequestsRes, mutate: mutateCustomerReqs } = useSWR(
     customerPhoneQuery ? `${API_BASE}/requests/my-requests?${customerPhoneQuery}` : null, 
     fetcher, 
     { refreshInterval: 3000 }
  );
  
  const myCustomerRequests = useMemo(() => safeArray(customerRequestsRes?.requests), [customerRequestsRes]);

  const populateFormWithPastRequest = (pastReq) => {
    if (!pastReq) return;
    const actionKey = `copy_${pastReq.id}`;
    setActionLoadingKey(actionKey);

    setQueryText(pastReq.raw_text || '');
    if (CUSTOMER_FEATURES.ENABLE_TAGS_UI) {
      const pastTags = safeArray(pastReq.tags)
        .map(t => String(t || '').replace(/^#/, '').trim())
        .filter(t => t && !/^genel[_\s-]*bildirim$/i.test(t));
      setSelectedTags(pastTags);
    } else {
      setSelectedTags([]);
    }
    setSelectedKeywords([]);

    if (pastReq.request_type) setRequestType(pastReq.request_type);

    if (pastReq.deadline_datetime && pastReq.created_at) {
      try {
        const oldCreated = new Date(pastReq.created_at).getTime();
        const oldDeadline = new Date(pastReq.deadline_datetime).getTime();
        const diffMs = oldDeadline - oldCreated;

        if (diffMs > 0 && !isNaN(diffMs)) {
          const newTargetDateObj = new Date(Date.now() + diffMs);
          const yyyy = newTargetDateObj.getFullYear();
          const mm = String(newTargetDateObj.getMonth() + 1).padStart(2, '0');
          const dd = String(newTargetDateObj.getDate()).padStart(2, '0');
          const hours = String(newTargetDateObj.getHours()).padStart(2, '0');
          const mins = String(newTargetDateObj.getMinutes()).padStart(2, '0');

          setDeadlineDate(`${yyyy}-${mm}-${dd}`);
          setDeadlineTime(`${hours}:${mins}`);
        }
      } catch (e) {
        setDeadlineDate('');
        setDeadlineTime('23:59');
      }
    } else {
      setDeadlineDate('');
      setDeadlineTime('23:59');
    }

    if (pastReq.location) {
      const extractedAddr = extractAddress(pastReq.location);
      if (extractedAddr) setLocationValue(extractedAddr);

      const coords = extractGPS(pastReq.location);
      if (coords && coords.length === 2 && !isNaN(coords[0]) && !isNaN(coords[1])) {
        setMapPosition({ lat: coords[0], lng: coords[1] });
        setCoordinates(`${coords[0].toFixed(6)}, ${coords[1].toFixed(6)}`);
      }

      const code = extractCode(pastReq.location);
      if (code) {
        setCompanyCode(code);
        setIsCodeHidden(isCodeHiddenReq(pastReq.location));
      }
    }

    setIsUrgent(Boolean(pastReq.is_urgent));

    if (pastReq.preferred_channel) {
      const channels = pastReq.preferred_channel
        .split(',')
        .map(c => c.trim().toUpperCase())
        .filter(c => ['PHONE', 'SMS', 'EMAIL', 'WHATSAPP'].includes(c));
      if (channels.length > 0) {
        setPreferredChannels(channels);
      }
    }

    setActiveTab('REQUESTS');
    setStep('INPUT');
    setIsDetailsCollapsed(false);
    showActionFeedback(actionKey, 'success', 'Aktarıldı');
    setActionLoadingKey(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDirectReorderAction = async (origReq) => {
    if (!origReq) return;
    const targetProviderId = origReq.matched_provider_id || origReq.provider_id;
    if (!targetProviderId) return;

    const actionKey = `reorder_${origReq.id}`;
    setActionLoadingKey(actionKey);

    try {
      let finalBudget = origReq.matched_budget || origReq.provider_budget || 0;
      let newTargetDate = null;

      if (origReq.matched_target_date && origReq.created_at) {
        const oldCreated = new Date(origReq.created_at).getTime();
        const oldTarget = new Date(origReq.matched_target_date).getTime();
        const diffMs = oldTarget - oldCreated; 
        if (diffMs > 0 && !isNaN(diffMs)) {
          newTargetDate = new Date(Date.now() + diffMs).toISOString();
        }
      }
      if (!newTargetDate) {
        newTargetDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      }

      const payload = {
        rawText: origReq.raw_text,
        contactValue: origReq.contact_value || session?.phone,
        preferredChannel: origReq.preferred_channel || 'PHONE, SMS, WHATSAPP',
        location: origReq.location || 'İstanbul, Türkiye',
        isUrgent: origReq.is_urgent || false,
        requestType: origReq.request_type || 'TALEP',
        targetProviderId: targetProviderId,
        suggestedBudget: finalBudget,
        suggestedTargetDate: newTargetDate,
        suggestedDescription: 'Tekrarlanan Sipariş',
        oldRequestId: origReq.id
      };

      await axios.post(`${API_BASE}/requests/direct-reorder`, payload);
      mutateCustomerReqs(); 
      showActionFeedback(actionKey, 'success', 'Tekrarlandı');
    } catch (err) {
      showActionFeedback(actionKey, 'error', 'Hata oluştu');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const applyFallbackLocation = (pastRequests) => {
    const validReq = safeArray(pastRequests).find(r => r?.location && !r.location.includes('Bilinmiyor') && !r.location.includes('Belirtilmedi'));
    if (validReq) {
      setLocationValue(extractAddress(validReq.location) || 'İstanbul, Türkiye');
      const coords = extractGPS(validReq.location);
      if (coords && coords.length === 2 && !isNaN(coords[0]) && !isNaN(coords[1])) {
        setMapPosition({ lat: coords[0], lng: coords[1] });
        setCoordinates(`${coords[0].toFixed(6)}, ${coords[1].toFixed(6)}`);
      } else {
        setMapPosition(defaultPosition);
        setCoordinates('41.008200, 28.978400');
      }
    } else {
      setLocationValue('İstanbul, Türkiye');
      setMapPosition(defaultPosition);
      setCoordinates('41.008200, 28.978400');
    }
    setIsLocating(false);
  };

  const fetchCurrentLocation = () => {
    if (!navigator.geolocation) { applyFallbackLocation(myCustomerRequests); return; }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          if (!isNaN(latitude) && !isNaN(longitude)) {
            setMapPosition({ lat: latitude, lng: longitude });
            setCoordinates(`${latitude.toFixed(6)}, ${longitude.toFixed(6)}`);
            const geoRes = await axios.get(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=14&addressdetails=1`);
            const addr = geoRes?.data?.address || {};
            const district = addr.suburb || addr.district || addr.town || addr.city_district || '';
            const city = addr.city || addr.province || '';
            setLocationValue(`${district}, ${city}`.replace(/^,\s*/, ''));
          }
        } catch { setLocationValue(`Haritadan İşaretlendi`); } finally { setIsLocating(false); }
      },
      () => { applyFallbackLocation(myCustomerRequests); },
      { timeout: 6000 }
    );
  };

  useEffect(() => {
    if (step === 'INPUT' && !isLocating) fetchCurrentLocation();
  }, [step]);

  useEffect(() => {
    const delayDebounceFn = setTimeout(async () => {
      if (mapSearchText.length > 2) {
        try {
          const res = await axios.get(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(mapSearchText)}&limit=5&countrycodes=tr`);
          setMapSuggestions(safeArray(res?.data));
          if (mapSearchInputRef.current === document.activeElement) setIsSuggestionsVisible(true);
        } catch (err) {}
      } else {
        setMapSuggestions([]); setIsSuggestionsVisible(false);
      }
    }, 400);
    return () => clearTimeout(delayDebounceFn);
  }, [mapSearchText]);

  const togglePreferredChannel = (channel) => {
    setPreferredChannels((prev) => {
      if (prev.includes(channel)) return prev.length === 1 ? prev : prev.filter((c) => c !== channel);
      return [...prev, channel];
    });
    setErrorMessage('');
  };

  const submitFinalRequest = async (disambiguationChoice) => {
    setLoading(true);
    setSuccessMessage('');
    setSuccessTags([]);

    const deadlineDatetimeISO = deadlineDate ? `${deadlineDate}T${deadlineTime || '23:59'}:00` : null;
    const finalContactValue = preferredChannels.includes('EMAIL') ? `${contactEmail.trim()} (Tel: ${session?.phone || ''})` : (session?.phone || '');
    const flaggedContactValue = `${finalContactValue}|${isContactShared ? 'SHARED' : 'HIDDEN'}`;
    const channelString = preferredChannels.join(', ');

    let fallbackLoc = 'İstanbul, Türkiye';
    let fallbackCoords = '41.008200, 28.978400';
    
    if (!locationValue) {
       const lastReq = safeArray(myCustomerRequests).find(r => r?.location && !r.location.includes('Bilinmiyor') && !r.location.includes('Belirtilmedi'));
       if (lastReq) {
         fallbackLoc = extractAddress(lastReq.location) || fallbackLoc;
         const coords = extractGPS(lastReq.location);
         if (coords) fallbackCoords = `${coords[0].toFixed(6)}, ${coords[1].toFixed(6)}`;
       }
    }

    let backendLocation = locationValue || fallbackLoc;
    if (coordinates) backendLocation += ` [GPS: ${coordinates}]`;
    else backendLocation += ` [GPS: ${fallbackCoords}]`;
    if (companyCode.trim()) backendLocation += isCodeHidden ? ` [HIDDENCODE: ${companyCode.trim()}]` : ` [CODE: ${companyCode.trim()}]`;

    try {
      const response = await axios.post(`${API_BASE}/requests`, { 
        rawText: queryText, 
        disambiguationChoice: CUSTOMER_FEATURES.ENABLE_DISAMBIGUATION ? disambiguationChoice : null, 
        contactValue: flaggedContactValue, 
        preferredChannel: channelString, 
        location: backendLocation, 
        isUrgent, 
        deadlineDatetime: deadlineDatetimeISO, 
        requestType,
        tags: CUSTOMER_FEATURES.ENABLE_TAGS_UI ? selectedTags : [],
        keywords: CUSTOMER_FEATURES.ENABLE_TAGS_UI ? selectedKeywords : []
      });
      
      if (response.data && response.data.status === 'success') {
        setSuccessMessage('Talebiniz başarıyla alındı! Eşleştirme başlıyor...');
        if (CUSTOMER_FEATURES.ENABLE_TAGS_UI) {
          setSuccessTags(response.data.detectedTags?.length ? response.data.detectedTags : selectedTags);
        } else {
          setSuccessTags([]);
        }
        setIsActiveCustomerRequestsOpen(true);

        setQueryText(''); 
        setSelectedTags([]);
        setSelectedKeywords([]);
        setDeadlineDate(''); 
        setDeadlineTime('23:59'); 
        setContactEmail(''); 
        setLocationValue(''); 
        setCoordinates(''); 
        setPreferredChannels(['PHONE', 'SMS', 'WHATSAPP']); 
        setStep('INPUT'); 
        setIsDetailsCollapsed(true); 
        setMapPosition(defaultPosition); 
        setMapSearchText(''); 
        setIsUrgent(false); 
        setErrorMessage(''); 
        setIsContactShared(false); 
        setRequestType('TALEP');
        
        mutateCustomerReqs();

        setTimeout(() => {
          setSuccessMessage('');
          setSuccessTags([]);
        }, 7000);
      }
    } catch (err) { 
      setErrorMessage(err?.response?.data?.message || 'Talep oluşturulamadı.'); 
    } finally { 
      setLoading(false); 
    }
  };

  const handleCustomerCombinedSubmit = async (e) => {
    e.preventDefault();
    if (!queryText.trim()) return;
    if (preferredChannels.includes('EMAIL') && !contactEmail.trim()) {
      setIsDetailsCollapsed(false);
      setTimeout(() => emailInputRef.current?.focus(), 100);
      return;
    }

    setLoading(true);
    setErrorMessage('');

    // Netleştirme (disambiguation) pasifse serbest metin doğrudan gönderilir
    if (!CUSTOMER_FEATURES.ENABLE_DISAMBIGUATION) {
      await submitFinalRequest(null);
      return;
    }

    try {
      const response = await axios.post(`${API_BASE}/disambiguate`, { queryText: queryText.trim() });
      if (response?.data?.status === 'ambiguous') {
        setDisambiguationData(response.data);
        setStep('DISAMBIGUATE');
        setLoading(false);
      } else {
        await submitFinalRequest(null);
      }
    } catch {
      await submitFinalRequest(null);
    }
  };

  const handleStatusChange = async (requestId, newStatus, key) => { 
    const actionKey = key || `status_${requestId}_${newStatus}`;
    setActionLoadingKey(actionKey);
    try { 
      await axios.post(`${API_BASE}/requests/${Number(requestId)}/status`, { newStatus }); 
      showActionFeedback(actionKey, 'success', newStatus === 'ACCEPTED' ? 'Onaylandı' : 'Tamamlandı');
      
      if (newStatus === 'COMPLETED' && CUSTOMER_FEATURES.ENABLE_REVIEWS_UI) {
        setReviewFlowMap(prev => ({ ...prev, [requestId]: 'QUESTION' }));
      }
      
      mutateCustomerReqs(); 
    } catch (err) {
      showActionFeedback(actionKey, 'error', 'İşlem yapılamadı');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const handleCustomerNextProvider = async (requestId) => { 
    const actionKey = `skip_${requestId}`;
    setActionLoadingKey(actionKey);
    try { 
      await axios.post(`${API_BASE}/requests/${Number(requestId)}/next-provider`); 
      showActionFeedback(actionKey, 'success', 'Sıradakine geçildi');
      mutateCustomerReqs(); 
    } catch (err) {
      showActionFeedback(actionKey, 'error', 'Hata oluştu');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const handleCustomerSelectCandidate = async (requestId, providerId) => { 
    const rId = Number(requestId);
    const pId = Number(providerId);

    if (!rId || !pId) {
      showActionFeedback(`select_${requestId}_${providerId}`, 'error', 'Eksik ID bilgisi');
      return;
    }

    const actionKey = `select_${rId}_${pId}`;
    setActionLoadingKey(actionKey);

    try { 
      await axios.post(`${API_BASE}/requests/${rId}/select-candidate`, { providerId: pId }); 
      setExpandedCustomerQueueReqId(null); 
      showActionFeedback(actionKey, 'success', 'Sağlayıcı seçildi');
      mutateCustomerReqs(); 
    } catch (err) {
      const serverMsg = err.response?.data?.message || 'Seçim yapılamadı';
      showActionFeedback(actionKey, 'error', serverMsg);
      console.error('Seçim hatası:', err.response?.data || err.message);
    } finally {
      setActionLoadingKey(null);
    }
  };

  const handleDeleteRequest = async (requestId) => { 
    const actionKey = `cancel_${requestId}`;
    setActionLoadingKey(actionKey);
    try { 
      await axios.post(`${API_BASE}/requests/${Number(requestId)}/status`, { newStatus: 'CANCELLED' }); 
      showActionFeedback(actionKey, 'success', 'Talep iptal edildi');
      mutateCustomerReqs(); 
    } catch (err) {
      showActionFeedback(actionKey, 'error', 'İptal edilemedi');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const handleSendReview = async (requestId, reviewerType, isSkip = false) => { 
    if (!CUSTOMER_FEATURES.ENABLE_REVIEWS_UI) return;
    const actionKey = `review_${requestId}`;
    setActionLoadingKey(actionKey);
    try { 
      const currentRatings = isSkip ? null : (reviewRatingsMap[requestId] || { knowledge: 5, communication: 5, timing: 5, cost: 5 }); 
      const comment = isSkip ? null : (reviewCommentMap[requestId] || ''); 
      
      await axios.post(`${API_BASE}/reviews`, { 
        requestId: Number(requestId), 
        reviewerType, 
        ratings: currentRatings, 
        comment: isSkip ? 'Değerlendirilmeden geçildi' : comment 
      }); 

      const nextReviewed = { ...reviewedRequestsMap, [`${requestId}_${reviewerType}`]: true };
      setReviewedRequestsMap(nextReviewed);
      try { localStorage.setItem('sc_reviewed_requests', JSON.stringify(nextReviewed)); } catch (e) {}

      showActionFeedback(actionKey, 'success', isSkip ? 'Geçildi' : 'Değerlendirme iletildi');
      mutateCustomerReqs(); 
    } catch (err) {
      showActionFeedback(actionKey, 'error', 'İşlem kaydedilemedi');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const handleAddRequestToList = async (requestId) => {
    const listId = selectedListIds[requestId];
    const actionKey = `list_add_${requestId}`;
    
    if (!listId) {
      showActionFeedback(actionKey, 'error', 'Lütfen liste seçin');
      return;
    }
    
    setActionLoadingKey(actionKey);
    try {
      await axios.post(`${API_BASE}/lists/${listId}/requests`, { requestId });
      showActionFeedback(actionKey, 'success', 'Listeye Eklendi');
      setSelectedListIds(prev => ({ ...prev, [requestId]: '' }));
    } catch (err) {
      showActionFeedback(actionKey, 'error', err?.response?.data?.message || 'Eklenemedi');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const getRatingsForReq = (id) => reviewRatingsMap[id] || { knowledge: 5, communication: 5, timing: 5, cost: 5 };
  const updateSpecificRating = (id, field, value) => {
      setReviewRatingsMap(prev => ({ ...(prev || {}), [id]: { ...getRatingsForReq(id), [field]: value } }));
  };

  const activeCustomerRequests = useMemo(() => safeArray(myCustomerRequests).filter(r => r && ['POOL', 'MATCHED', 'ACCEPTED', 'PROVIDER_COMPLETED', 'MANUAL_INTERVENTION', 'PENDING', 'PROVIDER_SKIPPED'].includes(safeUpper(r?.status))), [myCustomerRequests]);

  const pendingReviewCustomerRequests = useMemo(() => {
    if (!CUSTOMER_FEATURES.ENABLE_REVIEWS_UI) return [];
    return safeArray(myCustomerRequests).filter(r => {
      if (!r || safeUpper(r?.status) !== 'COMPLETED') return false;
      const isReviewedInDb = r.has_customer_review === true || r.customer_rating !== null;
      const isReviewedInLocal = Boolean(reviewedRequestsMap[`${r.id}_CUSTOMER`]);
      return !isReviewedInDb && !isReviewedInLocal;
    });
  }, [myCustomerRequests, reviewedRequestsMap]);

  const pastCustomerRequests = useMemo(() => safeArray(myCustomerRequests).filter(r => {
    if (!r) return false;
    const status = safeUpper(r?.status);
    if (status === 'CANCELLED') return true;
    if (status === 'COMPLETED') {
      if (!CUSTOMER_FEATURES.ENABLE_REVIEWS_UI) return true;
      const isReviewed = r.has_customer_review === true || r.customer_rating !== null || Boolean(reviewedRequestsMap[`${r.id}_CUSTOMER`]);
      return isReviewed;
    }
    return false;
  }), [myCustomerRequests, reviewedRequestsMap]);

  const filteredPastCustomerRequests = useMemo(() => safeArray(pastCustomerRequests).filter(req => { const q = safeLower(searchCustomerHistoryText).trim(); if (!q) return true; return safeLower(req?.raw_text).includes(q) || safeLower(req?.provider_name).includes(q) || safeLower(req?.status).includes(q); }), [pastCustomerRequests, searchCustomerHistoryText]);

  const autoSkipTimersRef = useRef({});

  useEffect(() => {
    if (!CUSTOMER_FEATURES.ENABLE_REVIEWS_UI) return;

    pendingReviewCustomerRequests.forEach((req) => {
      const flowState = reviewFlowMap[req.id] || 'QUESTION';
      if (flowState === 'QUESTION' && !autoSkipTimersRef.current[req.id]) {
        autoSkipTimersRef.current[req.id] = setTimeout(() => {
          handleSendReview(req.id, 'CUSTOMER', true);
          delete autoSkipTimersRef.current[req.id];
        }, 3000);
      }
      if (flowState !== 'QUESTION' && autoSkipTimersRef.current[req.id]) {
        clearTimeout(autoSkipTimersRef.current[req.id]);
        delete autoSkipTimersRef.current[req.id];
      }
    });

    Object.keys(autoSkipTimersRef.current).forEach(reqId => {
      const stillPending = pendingReviewCustomerRequests.find(r => r.id === Number(reqId));
      if (!stillPending) {
        clearTimeout(autoSkipTimersRef.current[reqId]);
        delete autoSkipTimersRef.current[reqId];
      }
    });
  }, [pendingReviewCustomerRequests, reviewFlowMap]);

  return (
    <div className="max-w-3xl mx-auto w-full space-y-6 px-6 py-8">
      
      <div className="flex items-center justify-between border-b pb-4">
        <h2 className="text-xl font-extrabold text-neutral-950 flex items-center gap-2">
          <span>Müşteri Paneli</span>
          <span className="text-[10px] font-mono bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">
            v2.9.4-FREE-TEXT
          </span>
        </h2>
        <div className="flex items-center gap-1 bg-neutral-100 p-1 rounded-xl border text-xs font-semibold">
          <button onClick={() => setActiveTab('REQUESTS')} className={`px-3 py-1.5 rounded-lg transition ${activeTab === 'REQUESTS' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'}`}>Taleplerim</button>
          <button onClick={() => setActiveTab('LISTS')} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 ${activeTab === 'LISTS' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'}`}><Folder size={13} /><span>Listelerim</span></button>
        </div>
      </div>

      {errorMessage && <div className="w-full p-3 bg-rose-50/80 border border-rose-200 rounded-xl text-rose-800 text-xs font-medium flex items-center justify-between"><span>{errorMessage}</span><button onClick={() => setErrorMessage('')} className="cursor-pointer"><X size={14} /></button></div>}

      {successMessage && (
        <div className="w-full p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3 animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="flex items-center gap-2 text-emerald-800">
            <CheckCircle2 size={18} />
            <p className="text-sm font-bold">{successMessage}</p>
          </div>
          
          {CUSTOMER_FEATURES.ENABLE_TAGS_UI && successTags && successTags.length > 0 && (
            <div className="pt-3 border-t border-emerald-100">
              <span className="text-[11px] font-bold text-emerald-600/80 uppercase tracking-wider mb-2 block">
                Sistemin Yakaladığı Etiketler:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {successTags.map((t, idx) => (
                  <span 
                    key={idx} 
                    className="flex items-center gap-1 px-2.5 py-1 bg-white text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-mono font-bold shadow-xs"
                  >
                    <Tag size={12} className="text-emerald-500" />
                    #{String(t).replace('#', '')}
                  </span>
                ))}
              </div>
            </div>
          )}
      </div>
      )}

      {activeTab === 'LISTS' ? (
        <CustomListsManager 
          ownerType="CUSTOMER" 
          ownerId={session?.phone} 
          onReworkRequest={(origReq) => populateFormWithPastRequest(origReq)}
          onDirectReorder={(origReq) => handleDirectReorderAction(origReq)}
        />
      ) : (
        <>
          {step === 'INPUT' && (
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-3">
              <div className="text-center space-y-1 mb-2">
                <h2 className="text-xl font-extrabold tracking-tight text-neutral-950">Hangi Hizmete İhtiyacınız Var?</h2>
                <p className="text-xs text-neutral-500">Doğal dil ile talebinizi yazın; açık havuzda en uygun sağlayıcılar sıraya girsin.</p>
              </div>
              <form onSubmit={handleCustomerCombinedSubmit} className="space-y-4">
                <div className="bg-[#FAFBFD] rounded-xl border border-neutral-200 p-3 focus-within:ring-2 focus-within:ring-neutral-950 transition-all">
                   
                  <div className="flex gap-2">
                    <textarea 
                      rows={2} 
                      value={queryText} 
                      onChange={(e) => setQueryText(e.target.value)} 
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) handleCustomerCombinedSubmit(e); }} 
                      placeholder="Örn: Tarabya'da 2+1 kiralık daire arıyorum..." 
                      className="w-full p-2 text-lg font-bold text-neutral-900 placeholder:text-neutral-400 bg-transparent border-none outline-none resize-none" 
                      required 
                    />
                    <button 
                      type="button" 
                      onClick={() => setIsDetailsCollapsed(!isDetailsCollapsed)} 
                      className="p-1.5 mt-1 text-neutral-500 hover:text-neutral-900 bg-neutral-100 hover:bg-neutral-200 rounded-lg h-fit cursor-pointer"
                    >
                      <ChevronDown size={16} />
                    </button>
                  </div>

                  {/* AI Kategori & Etiket Önerisi (Yapı korunur, şu an pasif) */}
                  {CUSTOMER_FEATURES.ENABLE_AI_SUGGESTER && (
                    <CustomerTagSuggester
                      rawText={queryText}
                      location={locationValue}
                      selectedTags={selectedTags}
                      onChangeSelectedTags={setSelectedTags}
                      onChangeSelectedKeywords={setSelectedKeywords}
                    />
                  )}
                   
                  <div className="flex flex-wrap items-start gap-4 px-2 pb-3 pt-2 text-[11px] font-mono text-neutral-500">
                    <div className="flex flex-col leading-tight">
                      <span className="flex items-center space-x-1">
                        <MapPin size={12} className="text-neutral-700"/>
                        <span className="truncate max-w-[250px] sm:max-w-[300px] font-semibold text-neutral-800">
                          {locationValue || 'Konum Seçilmedi'}
                        </span>
                      </span>
                      {coordinates && <span className="pl-4 text-[9.5px] mt-0.5 text-neutral-400 tracking-wide">{coordinates}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
                       
                      <span className="font-bold px-2 py-0.5 rounded border flex items-center gap-1 bg-white shadow-sm text-neutral-800 border-neutral-200">
                        {requestType === 'TALEP' ? <FileText size={11} className="text-blue-600" /> : <Bell size={11} className="text-amber-500" />}
                        {requestType === 'TALEP' ? 'Talep' : 'Bildirim'}
                      </span>

                      {CUSTOMER_FEATURES.ENABLE_TAGS_UI && selectedTags.map((t) => (
                        <span key={t} className="font-bold px-2 py-0.5 rounded border flex items-center gap-1 bg-blue-50 text-blue-800 border-blue-200">
                          <Tag size={10} />
                          <span>#{t}</span>
                        </span>
                      ))}
                       
                      {isUrgent && <span className="text-rose-700 font-bold bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">ACİL</span>}
                      {deadlineDate && <span className="flex items-center space-x-1"><Clock size={12}/><span>{deadlineDate} {deadlineTime}</span></span>}
                      {companyCode && (
                        <span className={`font-bold px-1.5 py-0.5 rounded border flex items-center gap-1 ${
                          isCodeHidden ? 'bg-neutral-100 text-neutral-600 border-neutral-200' : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                        }`}>
                          {isCodeHidden ? <Shield size={10}/> : <Tag size={10}/>} KOD: {companyCode} {isCodeHidden ? '(Gizli)' : ''}
                        </span>
                      )}
                      <div className="flex items-center space-x-2 border-l border-neutral-200 pl-2">
                        {preferredChannels.map((c, idx) => (
                          <React.Fragment key={c}>
                            <span className="flex items-center space-x-1">
                              {c === 'PHONE' && <Phone size={11} />}
                              {c === 'SMS' && <MessageSquare size={11} />}
                              {c === 'EMAIL' && <Mail size={11} />}
                              {c === 'WHATSAPP' && <MessageCircle size={11} />}
                              <span>{c === 'PHONE' ? 'Telefon' : c === 'SMS' ? 'SMS' : c === 'EMAIL' ? 'E-posta' : 'WhatsApp'}</span>
                            </span>
                            {idx < preferredChannels.length - 1 && <span className="text-neutral-300">•</span>}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
                 
                <div className="flex items-center justify-end pt-1 pb-1 px-1 relative z-10">
                  <button 
                    type="submit" 
                    disabled={loading || !queryText.trim()} 
                    className="px-6 py-2 bg-neutral-950 hover:bg-neutral-800 text-white rounded-xl text-xs font-bold shadow-sm flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {loading ? (
                      <>
                        <span>Gönderiliyor...</span>
                        <Loader2 size={14} className="animate-spin" />
                      </>
                    ) : (
                      <>
                        <span>Talebi Gönder</span>
                        <ArrowRight size={14} />
                      </>
                    )}
                  </button>
                </div>

                {!isDetailsCollapsed && (
                    <div className="mt-3 pt-5 border-t border-neutral-200/70 flex flex-col md:flex-row gap-6">
                       <div className="w-full md:w-5/12 space-y-5">
                           
                          <div className="space-y-2">
                           <label className="text-[11px] font-mono uppercase font-semibold text-neutral-500 block mb-1.5">Kayıt Türü</label>
                           <div className="flex bg-neutral-100/80 p-1 rounded-xl border border-neutral-200/60">
                             {[
                               { id: 'TALEP', label: 'Talep', icon: FileText },
                               { id: 'BILDIRIM', label: 'Bildirim', icon: Bell }
                             ].map(item => (
                               <button
                                 key={item.id}
                                 type="button"
                                 onClick={() => setRequestType(item.id)}
                                 className={`flex-1 flex items-center justify-center space-x-1.5 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                                   requestType === item.id 
                                     ? 'bg-white text-neutral-950 shadow-sm border border-neutral-200/50' 
                                     : 'text-neutral-500 hover:text-neutral-700'
                                 }`}
                               >
                                 <item.icon size={14} className={requestType === item.id ? (item.id === 'TALEP' ? 'text-blue-600' : 'text-amber-500') : ''} />
                                 <span>{item.label}</span>
                               </button>
                             ))}
                           </div>
                          </div>

                          <div>
                            <label className="text-[11px] font-mono uppercase font-semibold text-neutral-500 mb-1.5 flex items-center justify-between">
                              <span className="flex items-center space-x-1">
                                <Calendar size={12} className="text-neutral-700"/>
                                <span>Zamanlama</span>
                              </span>
                              {deadlineDate && (
                                <button type="button" onClick={() => {setDeadlineDate(''); setDeadlineTime('23:59');}} className="text-[10px] text-rose-500 hover:underline lowercase cursor-pointer">
                                  temizle
                                </button>
                              )}
                            </label>
                            <div className="flex items-center gap-2">
                              <input 
                                type="date" 
                                value={deadlineDate} 
                                onChange={(e) => setDeadlineDate(e.target.value)} 
                                className="flex-1 min-w-0 p-2 text-xs font-mono rounded-lg border outline-none focus:border-neutral-950 transition" 
                              />
                              <input 
                                type="time" 
                                value={deadlineTime} 
                                onChange={(e) => setDeadlineTime(e.target.value)} 
                                className="w-20 p-2 text-xs font-mono rounded-lg border outline-none focus:border-neutral-950 text-center shrink-0 transition" 
                                title="En Son Saat" 
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                           <label className="text-[11px] font-mono uppercase font-semibold text-neutral-500 block mb-1.5">İletişim Tercihi</label>
                           <div className="grid grid-cols-2 gap-2">
                             <button type="button" onClick={() => togglePreferredChannel('PHONE')} className={`p-2 rounded-lg border text-xs flex items-center justify-center space-x-1.5 transition cursor-pointer ${preferredChannels.includes('PHONE') ? 'border-neutral-950 bg-neutral-950 text-white' : 'bg-white hover:bg-neutral-50 text-neutral-700'}`}><Phone size={13} /><span>Telefon</span></button>
                             <button type="button" onClick={() => togglePreferredChannel('SMS')} className={`p-2 rounded-lg border text-xs flex items-center justify-center space-x-1.5 transition cursor-pointer ${preferredChannels.includes('SMS') ? 'border-neutral-950 bg-neutral-950 text-white' : 'bg-white hover:bg-neutral-50 text-neutral-700'}`}><MessageSquare size={13} /><span>SMS</span></button>
                             <button type="button" onClick={() => togglePreferredChannel('EMAIL')} className={`p-2 rounded-lg border text-xs flex items-center justify-center space-x-1.5 transition cursor-pointer ${preferredChannels.includes('EMAIL') ? 'border-neutral-950 bg-neutral-950 text-white' : 'bg-white hover:bg-neutral-50 text-neutral-700'}`}><Mail size={13} /><span>E-posta</span></button>
                             <button type="button" onClick={() => togglePreferredChannel('WHATSAPP')} className={`p-2 rounded-lg border text-xs flex items-center justify-center space-x-1.5 transition cursor-pointer ${preferredChannels.includes('WHATSAPP') ? 'border-emerald-700 bg-emerald-700 text-white' : 'bg-white hover:bg-neutral-50 text-neutral-700'}`}><MessageCircle size={13} /><span>WhatsApp</span></button>
                           </div>
                           {preferredChannels.includes('EMAIL') && (
                             <div className="animate-in fade-in duration-150 pt-1">
                               <input 
                                 ref={emailInputRef} 
                                 type="email" 
                                 required 
                                 value={contactEmail} 
                                 onChange={(e) => { setContactEmail(e.target.value); if (errorMessage) setErrorMessage(''); }} 
                                 placeholder="E-posta Adresiniz..." 
                                 className="w-full p-2 text-xs rounded-lg border border-neutral-200 outline-none bg-white focus:border-neutral-950 font-medium" 
                               />
                             </div>
                           )}
                          </div>

                          <div className="grid grid-cols-2 gap-3 pt-2">
                           <label className={`flex items-center p-2.5 rounded-xl border cursor-pointer select-none transition ${isContactShared ? 'bg-blue-50 border-blue-300 shadow-sm' : 'bg-neutral-50 border-neutral-200 hover:bg-neutral-100'}`}>
                             <input type="checkbox" checked={isContactShared} onChange={(e) => setIsContactShared(e.target.checked)} className="hidden" />
                             <div className="flex items-center space-x-2">
                               <Shield size={16} className={`shrink-0 ${isContactShared ? 'text-blue-600' : 'text-neutral-400'}`} />
                               <div className="flex flex-col">
                                 <span className={`text-[10px] font-bold leading-tight ${isContactShared ? 'text-blue-800' : 'text-neutral-700'}`}>Hemen Paylaş</span>
                                 <span className="text-[8px] text-neutral-500 font-mono mt-0.5 leading-tight">Gizli Mod Kapalı</span>
                               </div>
                             </div>
                           </label>

                           <label className={`flex items-center p-2.5 rounded-xl border cursor-pointer select-none transition ${isUrgent ? 'bg-rose-50 border-rose-300 shadow-sm' : 'bg-white border-neutral-200 hover:bg-neutral-50'}`}>
                             <input type="checkbox" checked={isUrgent} onChange={(e) => setIsUrgent(e.target.checked)} className="hidden" />
                             <div className="flex items-center space-x-2 w-full justify-center">
                               <Flame size={18} className={isUrgent ? 'text-rose-600 animate-bounce shrink-0' : 'text-neutral-400 shrink-0'} />
                               <div className="flex flex-col text-center">
                                 <span className={`text-[10px] font-bold leading-tight ${isUrgent ? 'text-rose-700' : 'text-neutral-700'}`}>ACİL DURUM</span>
                                 <span className={`text-[8px] font-mono mt-0.5 leading-tight ${isUrgent ? 'text-rose-600 font-semibold' : 'text-neutral-500'}`}>Kırmızı Kod</span>
                               </div>
                             </div>
                           </label>
                          </div>

                          <div className="pt-1">
                           <label className="text-[11px] font-mono uppercase font-semibold text-neutral-500 mb-1.5 flex items-center justify-between">
                             <span>Grup / Kurum Kodu (Opsiyonel)</span>
                             <label className="flex items-center space-x-1 cursor-pointer">
                               <input type="checkbox" checked={isCodeHidden} onChange={e => setIsCodeHidden(e.target.checked)} className="rounded text-neutral-900" />
                               <span className="text-[10px] font-bold text-neutral-700 normal-case">Gizli Tut</span>
                             </label>
                           </label>
                           <div className="relative">
                             <Tag size={14} className="absolute left-3 top-2.5 text-neutral-400" />
                             <input 
                               type="text" 
                               value={companyCode} 
                               onChange={e => setCompanyCode(e.target.value.toUpperCase())} 
                               placeholder="Örn: MOB-2026" 
                               className="w-full pl-9 pr-3 py-2.5 text-xs rounded-xl border border-neutral-200 outline-none bg-white focus:border-neutral-950 font-medium transition uppercase" 
                             />
                           </div>
                          </div>
                       </div>
                        
                       <div className="w-full md:w-7/12 flex flex-col pt-4 md:pt-0 border-t md:border-t-0 md:border-l border-neutral-100 md:pl-6 min-h-[350px]">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-[11px] font-mono uppercase font-semibold text-neutral-500 flex items-center space-x-1">
                              <MapPin size={12} className="text-neutral-700" />
                              <span>Haritadan Konum Seçin</span>
                            </span>
                            <button 
                              type="button" 
                              onClick={fetchCurrentLocation} 
                              disabled={isLocating} 
                              className="text-[10px] font-mono text-blue-600 hover:text-blue-800 font-semibold flex items-center space-x-1 transition cursor-pointer"
                            >
                              <Navigation size={10} className={isLocating ? 'animate-spin' : ''} /> 
                              <span>Mevcut Konuma Git</span>
                            </button>
                          </div>
                           
                          <div className="relative w-full h-[350px] md:h-full md:min-h-[350px] rounded-xl overflow-hidden border border-neutral-300 z-0 bg-neutral-50 shadow-inner mt-1">
                            <div className="absolute top-2 left-2 right-2 z-[1000]">
                               <div className="relative">
                                 <Search size={14} className="absolute left-3 top-2.5 text-neutral-400" />
                                 <input 
                                   ref={mapSearchInputRef} 
                                   type="text" 
                                   value={mapSearchText} 
                                   onChange={(e) => setMapSearchText(e.target.value)} 
                                   onFocus={() => { if(mapSuggestions.length > 0) setIsSuggestionsVisible(true); }} 
                                   onBlur={() => setTimeout(() => setIsSuggestionsVisible(false), 200)} 
                                   placeholder="Haritada mekan veya adres ara..." 
                                   className="w-full pl-8 pr-8 py-2 text-xs rounded-lg border-none outline-none focus:ring-2 focus:ring-neutral-900 shadow-md bg-white/90 backdrop-blur-sm transition" 
                                 />
                               </div>
                               {mapSuggestions.length > 0 && (
                                 <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-neutral-200 rounded-lg shadow-xl max-h-48 overflow-y-auto z-[9999]">
                                    {mapSuggestions.map((sug, idx) => (
                                      <div 
                                        key={idx} 
                                        className="p-2.5 text-xs text-neutral-700 hover:bg-blue-50 cursor-pointer flex items-start space-x-2 transition" 
                                        onMouseDown={(e) => { 
                                          e.preventDefault(); 
                                          const newPos = { lat: parseFloat(sug.lat), lng: parseFloat(sug.lon) }; 
                                          setMapPosition(newPos); 
                                          setCoordinates(`${newPos.lat.toFixed(6)}, ${newPos.lng.toFixed(6)}`); 
                                          setLocationValue(sug.display_name); 
                                          setMapSearchText(''); 
                                        }}
                                      >
                                        <MapPin size={12} className="text-neutral-400 mt-0.5 shrink-0" />
                                        <span>{sug.display_name}</span>
                                      </div>
                                    ))}
                                 </div>
                               )}
                            </div>
                             
                            <div className="absolute inset-0 z-0">
                              <MapContainer center={[mapPosition.lat, mapPosition.lng]} zoom={15} style={{ height: '100%', width: '100%' }} zoomControl={false}>
                                <ZoomControl position="bottomleft" />
                                <TileLayer url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png" />
                                <UniversalMapController center={[mapPosition.lat, mapPosition.lng]} />
                                <SharedMapClickHandler position={mapPosition} setPosition={setMapPosition} setLocationValue={setLocationValue} setCoordinates={setCoordinates} icon={mapIcons?.custom} />
                              </MapContainer>
                            </div>
                          </div>
                       </div>
                    </div>
                )}
              </form>
            </div>
          )}

          {CUSTOMER_FEATURES.ENABLE_DISAMBIGUATION && step === 'DISAMBIGUATE' && disambiguationData && (
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
              <div className="text-center"><h3 className="font-extrabold text-lg text-neutral-950">Hizmet Amacını Netleştirelim</h3></div>
              <div className="space-y-2">
                {safeArray(disambiguationData?.options).map((option) => (
                  <button key={option?.id} onClick={() => submitFinalRequest(option?.text)} className="w-full text-left p-3.5 rounded-xl border hover:bg-neutral-50 text-xs font-semibold cursor-pointer">
                    {option?.text}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeCustomerRequests.length > 0 && (
              <div className="mt-8 space-y-3 transition-all duration-300">
                <div onClick={() => setIsActiveCustomerRequestsOpen(!isActiveCustomerRequestsOpen)} className="flex items-center justify-between cursor-pointer select-none">
                   <h3 className="text-sm font-bold text-neutral-700 flex items-center space-x-1.5">
                     <Radio size={16} className="text-emerald-500 animate-pulse" />
                     <span>Aktif Talepleriniz ({activeCustomerRequests.length})</span>
                   </h3>
                   <div className="text-neutral-400">{isActiveCustomerRequestsOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</div>
                </div>
                {isActiveCustomerRequestsOpen && (
                 <div className="space-y-3">
                   {activeCustomerRequests.map((req) => {
                      if (!req) return null;
                      const reqStatus = safeUpper(req.status) || 'POOL';
                      const reqCode = extractCode(req.location);
                      const isHidden = isCodeHiddenReq(req.location);
                       
                      let timerDisplay = null;
                      let isTimerCritical = false;
                      const refDate = req.updated_at || req.created_at || new Date().toISOString();

                      if (reqStatus === 'POOL' || reqStatus === 'PENDING') {
                           const poolLimit = Number(systemSettings?.pool_lifespan_hours) || 72;
                           const remaining = calculateRemainingTime(req.created_at, poolLimit, 'hours');
                           if (remaining) {
                             timerDisplay = `Havuz: ${remaining}`;
                             isTimerCritical = remaining === "Süresi Doldu" || (remaining.includes("dk") && !remaining.includes("saat"));
                           }
                      } else if (reqStatus === 'MATCHED') {
                           const selectLimit = Number(systemSettings?.customer_selection_timeout_mins) || 60;
                           const remaining = calculateRemainingTime(refDate, selectLimit, 'mins');
                           if (remaining) {
                             timerDisplay = `Onay Süreniz: ${remaining}`;
                             isTimerCritical = remaining === "Süresi Doldu" || (parseInt(remaining) < 15 && remaining.includes("dk") && !remaining.includes("saat"));
                           }
                      } else if (reqStatus === 'ACCEPTED') {
                           if (req.matched_target_date) {
                               const targetMs = new Date(req.matched_target_date).getTime();
                               const nowMs = new Date().getTime();
                               const diffMs = targetMs - nowMs;
                               
                               if (diffMs <= 0) {
                                   timerDisplay = "Süresi Doldu";
                                   isTimerCritical = true;
                               } else {
                                   const totalMins = Math.floor(diffMs / 60000);
                                   const h = Math.floor(totalMins / 60);
                                   const m = totalMins % 60;
                                   const d = Math.floor(h / 24);
                                   
                                   if (d > 0) timerDisplay = `Teslimata: ${d}g ${h%24}sa`;
                                   else if (h > 0) timerDisplay = `Teslimata: ${h}sa ${m}dk`;
                                   else { timerDisplay = `Teslimata: ${m}dk`; isTimerCritical = m < 15; }
                               }
                           } else {
                               const completionLimit = Number(systemSettings?.provider_completion_timeout_hours) || 48;
                               const remaining = calculateRemainingTime(refDate, completionLimit, 'hours');
                               if (remaining) {
                                   timerDisplay = `Teslimat: ${remaining}`;
                                   isTimerCritical = remaining === "Süresi Doldu" || (remaining.includes("dk") && !remaining.includes("saat"));
                               }
                           }
                      } else if (reqStatus === 'PROVIDER_COMPLETED') {
                           const approvalLimit = Number(systemSettings?.customer_approval_timeout_hours) || 24;
                           const remaining = calculateRemainingTime(refDate, approvalLimit, 'hours');
                           if (remaining) {
                             timerDisplay = `Kalan Onay: ${remaining}`;
                             isTimerCritical = remaining === "Süresi Doldu" || (remaining.includes("dk") && !remaining.includes("saat"));
                           }
                      }

                      return (
                        <div key={req.id} id={`req-card-${req.id}`} className="bg-[#FAFBFD] rounded-xl border border-neutral-200/90 p-4 shadow-sm space-y-3">
                          <div className="flex items-start justify-between gap-2 flex-wrap">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[10px] font-mono text-neutral-400 font-bold">#REQ-{req.id}</span>
                                {req.created_at && (
                                  <span className="text-[10px] font-mono text-blue-600 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold flex items-center gap-1">
                                    <Clock size={10} /> {safeDateTime(req.created_at)}
                                  </span>
                                )}
                                {reqCode && (
                                  <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold border flex items-center gap-1 ${
                                    isHidden ? 'bg-neutral-100 text-neutral-600 border-neutral-200' : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                  }`}>
                                    <Tag size={10}/> KOD: {reqCode} {isHidden ? '(Gizli)' : ''}
                                  </span>
                                )}
                                {req.is_urgent && <span className="text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded font-bold border border-rose-200 text-[10px]">ACİL</span>}
                              </div>
                              <h4 className="text-sm font-bold text-neutral-950 leading-snug mt-1.5">"{req.raw_text}"</h4>
                              
                              {CUSTOMER_FEATURES.ENABLE_TAGS_UI && Array.isArray(req.tags) && req.tags.length > 0 && (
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

                              {req.matched_budget !== null && req.matched_budget !== undefined && req.matched_target_date && ['ACCEPTED', 'PROVIDER_COMPLETED'].includes(reqStatus) && (
                                <div className="mt-2.5 flex flex-wrap gap-2">
                                  <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-1 rounded-lg font-bold text-[10px] flex items-center shadow-sm">
                                      💰 Maliyet: {new Intl.NumberFormat('tr-TR').format(Number(req.matched_budget))} {req.matched_currency || 'TRY'}
                                  </span>
                                  <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-1 rounded-lg font-bold text-[10px] flex items-center shadow-sm">
                                      🎯 Hedef: {safeDateTime(req.matched_target_date)}
                                  </span>
                                </div>
                              )}
                            </div>
                            
                            <div className="flex flex-col items-end gap-1.5">
                              {reqStatus === 'POOL' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-blue-50 text-blue-700 border border-blue-200 animate-pulse">Açık Havuzda</span>}
                              {reqStatus === 'MATCHED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-amber-50 text-amber-700 border border-amber-200">Teklif / Sağlayıcı Seçimi Bekliyor</span>}
                              {reqStatus === 'PROVIDER_SKIPPED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-rose-50 text-rose-700 border border-rose-200 animate-pulse">Pas Geçti</span>}
                              {reqStatus === 'ACCEPTED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-emerald-100 text-emerald-800 border border-emerald-300">Kabul Edildi</span>}
                              {reqStatus === 'PROVIDER_COMPLETED' && <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-purple-50 text-purple-700 border border-purple-200">Teslim Etti</span>}
                              
                              {timerDisplay && (
                                   <div className={`flex items-center space-x-1 px-1.5 py-0.5 rounded text-[9px] font-bold border ${isTimerCritical ? 'bg-rose-50 text-rose-700 border-rose-200 animate-pulse' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                                       {isTimerCritical ? <AlertCircle size={10} /> : <Timer size={10} />}
                                       <span>{timerDisplay}</span>
                                   </div>
                              )}
                            </div>
                          </div>

                          {['ACCEPTED', 'PROVIDER_COMPLETED'].includes(reqStatus) && userLists.length > 0 && (
                            <div className="mt-2.5 p-3 bg-neutral-100 border border-neutral-200 rounded-xl flex flex-wrap items-center justify-between gap-2 shadow-xs">
                              <span className="text-[11px] font-bold text-neutral-700 flex items-center gap-1">
                                <FolderPlus size={13} className="text-neutral-500" />
                                <span>Bu işi listenize kaydedin:</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                <select 
                                  value={selectedListIds[req.id] || ''}
                                  onChange={(e) => setSelectedListIds(prev => ({ ...prev, [req.id]: e.target.value }))}
                                  className="p-1.5 text-xs rounded-lg border border-neutral-200 bg-white outline-none font-medium text-neutral-800"
                                >
                                  <option value="">Liste Seçin...</option>
                                  {userLists.map(lst => (
                                    <option key={lst?.id} value={lst?.id}>{lst?.list_name}</option>
                                  ))}
                                </select>

                                {actionFeedbackMap?.[`list_add_${req.id}`] && (
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all ${
                                    actionFeedbackMap[`list_add_${req.id}`].type === 'success' 
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                                      : 'bg-rose-50 text-rose-700 border-rose-200'
                                  }`}>
                                    {actionFeedbackMap[`list_add_${req.id}`].text}
                                  </span>
                                )}

                                <button 
                                  disabled={actionLoadingKey === `list_add_${req.id}`}
                                  onClick={() => handleAddRequestToList(req.id)}
                                  className="px-3 py-1.5 bg-neutral-950 hover:bg-neutral-800 text-white rounded-lg text-xs font-bold transition cursor-pointer shadow-sm disabled:opacity-60 flex items-center gap-1"
                                >
                                  {actionLoadingKey === `list_add_${req.id}` && <Loader2 size={11} className="animate-spin" />}
                                  <span>Ekle</span>
                                </button>
                              </div>
                            </div>
                          )}

                          {(req.provider_name || safeArray(req.queuedProviders).length > 0) && (
                            <div className="mt-3 bg-white border border-neutral-200 rounded-xl shadow-xs overflow-hidden transition-all duration-300">
                              <div className="p-3 bg-neutral-50 border-b border-neutral-100 flex items-center justify-between">
                                <span className="text-xs font-bold font-mono uppercase text-neutral-700 tracking-wider">
                                  Gelen Sağlayıcı Teklifleri ({safeArray(req.queuedProviders).length})
                                </span>
                              </div>

                              <div className="divide-y divide-neutral-100">
                                {safeArray(req.queuedProviders).map((qProv) => {
                                  if (!qProv) return null;
                                  const isCurrent = String(req.matched_provider_id) === String(qProv.id);
                                  const isSkippedByThis = isCurrent && reqStatus === 'PROVIDER_SKIPPED';
                                  const isProvExpanded = expandedProviderReviewId === `${req.id}_${qProv.id}`;
                                  const selectKey = `select_${req.id}_${qProv.id}`;
                                  const acceptKey = `status_${req.id}_ACCEPTED`;
                                  
                                  const formattedBudget = qProv.provider_budget != null 
                                    ? `${new Intl.NumberFormat('tr-TR').format(Number(qProv.provider_budget))} TRY` 
                                    : 'Belirtilmedi';
                                  
                                  const formattedDate = qProv.provider_target_date 
                                    ? safeDateTime(qProv.provider_target_date) 
                                    : 'Belirtilmedi';

                                  const rating = qProv.avg_rating ? Number(parseFloat(qProv.avg_rating).toFixed(1)) : '5.0';

                                  return (
                                    <div key={qProv.id} className={`transition-colors ${isCurrent && !isSkippedByThis ? 'bg-emerald-50/40' : 'hover:bg-neutral-50/60'}`}>
                                      <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        
                                        <div className="flex items-center space-x-3 flex-1 min-w-[200px]">
                                          <div className="w-8 h-8 rounded-lg bg-neutral-900 text-white flex items-center justify-center font-bold text-xs shadow-2xs shrink-0">
                                            {qProv.name ? qProv.name.charAt(0).toUpperCase() : <Building2 size={14} />}
                                          </div>
                                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                            <div className="flex items-center space-x-1.5">
                                              <span className="font-bold text-neutral-900 text-xs">{qProv.name || 'Hizmet Sağlayıcı'}</span>
                                              {isCurrent && !isSkippedByThis && <span className="text-[9px] bg-emerald-200 text-emerald-900 px-1 py-0.2 rounded font-mono font-bold">AKTİF</span>}
                                            </div>
                                            
                                            {CUSTOMER_FEATURES.ENABLE_REVIEWS_UI && (
                                              <div className="flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                                                <Star size={9} fill="#f59e0b" className="text-amber-500" /> {rating} ({qProv.review_count || 0})
                                              </div>
                                            )}

                                            <div className="flex items-center gap-4 ml-auto sm:ml-2 text-xs font-mono">
                                              <span className="font-extrabold text-emerald-700 flex items-center gap-0.5">
                                                <DollarSign size={12} /> {formattedBudget}
                                              </span>
                                              <span className="text-neutral-600 flex items-center gap-1">
                                                <Calendar size={11} className="text-neutral-400" /> {formattedDate}
                                              </span>
                                            </div>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-2 justify-end shrink-0">
                                          {actionFeedbackMap?.[isCurrent && reqStatus === 'MATCHED' ? acceptKey : selectKey] && (
                                            <div className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all flex items-center gap-1 ${
                                              actionFeedbackMap[isCurrent && reqStatus === 'MATCHED' ? acceptKey : selectKey].type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
                                            }`}>
                                              <span>{actionFeedbackMap[isCurrent && reqStatus === 'MATCHED' ? acceptKey : selectKey].text}</span>
                                            </div>
                                          )}

                                          <button
                                            type="button"
                                            onClick={() => setExpandedProviderReviewId(isProvExpanded ? null : `${req.id}_${qProv.id}`)}
                                            className="px-2.5 py-1.5 text-neutral-600 hover:bg-neutral-100 border border-neutral-200 rounded-lg text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                                          >
                                            <span>{isProvExpanded ? 'Gizle' : 'Detay'}</span>
                                            {isProvExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                          </button>

                                          {isCurrent && !isSkippedByThis && reqStatus === 'MATCHED' ? (
                                            <button
                                              type="button"
                                              disabled={actionLoadingKey === acceptKey}
                                              onClick={() => handleStatusChange(req.id, 'ACCEPTED', acceptKey)}
                                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-xs disabled:opacity-60"
                                            >
                                              {actionLoadingKey === acceptKey ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
                                              <span>Onayla</span>
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={actionLoadingKey === selectKey || (isCurrent && !isSkippedByThis)}
                                              onClick={() => handleCustomerSelectCandidate(req.id, qProv.id)}
                                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-xs ${
                                                isCurrent && !isSkippedByThis 
                                                  ? 'bg-emerald-600 text-white cursor-default' 
                                                  : 'bg-neutral-950 hover:bg-neutral-800 text-white disabled:opacity-50'
                                              }`}
                                            >
                                              {actionLoadingKey === selectKey ? <Loader2 size={12} className="animate-spin" /> : (isCurrent && !isSkippedByThis ? <Check size={12} /> : null)}
                                              <span>{isCurrent && !isSkippedByThis ? 'Seçildi' : 'Seç'}</span>
                                            </button>
                                          )}
                                        </div>

                                      </div>

                                      {isProvExpanded && (
                                        <div className="px-4 pb-3 pt-1 bg-neutral-50/90 border-t border-neutral-100 space-y-2.5 animate-in fade-in duration-200">
                                          {qProv.provider_description ? (
                                            <div className="space-y-0.5">
                                              <span className="text-[9px] font-mono uppercase font-bold text-neutral-400 block">Sağlayıcı Açıklaması</span>
                                              <p className="text-xs text-neutral-700 bg-white p-2.5 rounded-lg border border-neutral-200/60 leading-relaxed font-medium">
                                                "{qProv.provider_description}"
                                              </p>
                                            </div>
                                          ) : (
                                            !CUSTOMER_FEATURES.ENABLE_REVIEWS_UI && (
                                              <div className="text-center text-[10px] text-neutral-400 py-2 italic bg-white border border-neutral-200/60 rounded-lg">
                                                Sağlayıcı ek açıklama belirtmedi.
                                              </div>
                                            )
                                          )}

                                          {CUSTOMER_FEATURES.ENABLE_REVIEWS_UI && (
                                            <div className="space-y-1.5">
                                              <span className="text-[9px] font-mono uppercase font-bold text-neutral-400 block">Geçmiş Müşteri Değerlendirmeleri</span>
                                              {safeArray(qProv.reviews).length > 0 ? (
                                                <div className="space-y-2">
                                                  {qProv.reviews.map((rev, revIdx) => (
                                                    <div key={revIdx} className="bg-white p-2.5 rounded-lg border border-neutral-200/70 shadow-2xs space-y-1">
                                                      <div className="flex justify-between items-center">
                                                        <div className="flex items-center gap-1 text-amber-500">
                                                          <Star size={10} fill="#f59e0b" /> <span className="font-bold text-[11px]">{Number(parseFloat(rev?.rating || 0).toFixed(1))} / 5.0</span>
                                                        </div>
                                                        <span className="text-[9px] text-neutral-400 font-mono">{safeDateTime(rev?.rating_date)}</span>
                                                      </div>
                                                      {rev?.comment && rev.comment.trim() !== '' && (
                                                        <p className="text-[11px] text-neutral-700 italic bg-neutral-50 p-1.5 rounded">
                                                          "{rev.comment}"
                                                        </p>
                                                      )}
                                                    </div>
                                                  ))}
                                                </div>
                                              ) : (
                                                <div className="text-center text-[10px] text-neutral-400 py-2 italic bg-white border border-neutral-200/60 rounded-lg">
                                                  Bu sağlayıcı için henüz geçmiş değerlendirme bulunmuyor.
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      )}

                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-neutral-500 pt-1 border-t border-neutral-100 mt-2">
                            <span>📍 {extractAddress(req.location)}</span>
                            {req.deadline_datetime && <span>⏰ En Son: {safeDateTime(req.deadline_datetime)}</span>}
                          </div>
                           
                          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 text-xs">
                            <div className="flex items-center space-x-1.5">
                              {(['MATCHED', 'PROVIDER_COMPLETED', 'ACCEPTED', 'PROVIDER_SKIPPED'].includes(reqStatus)) && safeArray(req.queuedProviders).length > 1 && (
                                <div className="flex items-center gap-1.5">
                                  {actionFeedbackMap?.[`skip_${req.id}`] && (
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all ${actionFeedbackMap[`skip_${req.id}`].type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}`}>
                                      {actionFeedbackMap[`skip_${req.id}`].text}
                                    </span>
                                  )}
                                  <button disabled={actionLoadingKey === `skip_${req.id}`} onClick={() => handleCustomerNextProvider(req.id)} className="px-2.5 py-1 border hover:bg-neutral-100 rounded text-[11px] font-semibold flex items-center space-x-1 text-neutral-700 cursor-pointer disabled:opacity-50">
                                    {actionLoadingKey === `skip_${req.id}` ? <Loader2 size={11} className="animate-spin" /> : <SkipForward size={11} />}
                                    <span>Sıradakine Geç</span>
                                  </button>
                                </div>
                              )}
                            </div>
                             
                            <div className="flex items-center space-x-2 ml-auto">
                              {(actionFeedbackMap?.[`status_${req.id}_COMPLETED`] || actionFeedbackMap?.[`cancel_${req.id}`]) && (
                                <div className={`text-[10px] font-bold px-2.5 py-1 rounded-lg border transition-all animate-in fade-in flex items-center gap-1 ${
                                  (actionFeedbackMap?.[`status_${req.id}_COMPLETED`] || actionFeedbackMap?.[`cancel_${req.id}`])?.type === 'success'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-rose-50 text-rose-800 border-rose-200'
                                }`}>
                                  {(actionFeedbackMap?.[`status_${req.id}_COMPLETED`] || actionFeedbackMap?.[`cancel_${req.id}`])?.type === 'success' ? <Check size={11} /> : <AlertCircle size={11} />}
                                  <span>{(actionFeedbackMap?.[`status_${req.id}_COMPLETED`] || actionFeedbackMap?.[`cancel_${req.id}`])?.text}</span>
                                </div>
                              )}

                              {(reqStatus === 'MATCHED' || reqStatus === 'PROVIDER_COMPLETED') && (
                                <button disabled={actionLoadingKey === `status_${req.id}_COMPLETED`} onClick={() => handleStatusChange(req.id, 'COMPLETED', `status_${req.id}_COMPLETED`)} className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-semibold flex items-center space-x-1 shadow-sm cursor-pointer disabled:opacity-60">
                                  {actionLoadingKey === `status_${req.id}_COMPLETED` ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={12} />}
                                  <span>{reqStatus === 'PROVIDER_COMPLETED' ? 'Onayla & Tamamla' : 'Hizmeti Tamamla'}</span>
                                </button>
                              )}

                              <button disabled={actionLoadingKey === `cancel_${req.id}`} onClick={() => handleDeleteRequest(req.id)} className="px-2 py-1 border hover:bg-neutral-100 text-neutral-600 rounded text-[11px] cursor-pointer disabled:opacity-50 flex items-center gap-1" title="Talebi İptal Et">
                                {actionLoadingKey === `cancel_${req.id}` ? <Loader2 size={11} className="animate-spin" /> : <Ban size={12} />}
                                <span>İptal</span>
                              </button>
                            </div>
                          </div>
                        </div>
                     );
                    })}
                 </div>
                )}
             </div>
          )}

          {pastCustomerRequests.length > 0 && (
              <div className="mt-8 space-y-3 transition-all duration-300">
                <div onClick={() => setIsCustomerHistoryOpen(!isCustomerHistoryOpen)} className="flex items-center justify-between cursor-pointer select-none">
                   <h3 className="text-sm font-bold text-neutral-700 flex items-center space-x-1.5">
                     <History size={16} className="text-neutral-500" />
                     <span>Geçmiş Talepler ({pastCustomerRequests.length})</span>
                   </h3>
                   <div className="text-neutral-400">{isCustomerHistoryOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</div>
                </div>
                {isCustomerHistoryOpen && (
                 <div className="space-y-3">
                   <div className="relative mb-3">
                     <Search size={14} className="absolute left-3 top-2.5 text-neutral-400" />
                     <input 
                       type="text" 
                       value={searchCustomerHistoryText} 
                       onChange={(e) => setSearchCustomerHistoryText(e.target.value)} 
                       placeholder="Geçmiş taleplerde ara..." 
                       className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border outline-none bg-white focus:border-neutral-950 font-medium shadow-sm" 
                     />
                   </div>
                   <div className="space-y-3 max-h-[350px] overflow-y-auto pr-1">
                     {filteredPastCustomerRequests.map((req) => {
                       const copyKey = `copy_${req?.id}`;
                       const reorderKey = `reorder_${req?.id}`;

                       const isCopying = actionLoadingKey === copyKey;
                       const isReordering = actionLoadingKey === reorderKey;

                       const copyFb = actionFeedbackMap?.[copyKey];
                       const reorderFb = actionFeedbackMap?.[reorderKey];
                       const listFb = actionFeedbackMap?.[`list_add_${req.id}`];

                       return (
                         <div 
                           key={req?.id} 
                           className="p-3.5 bg-white rounded-xl border border-neutral-200 shadow-2xs space-y-2 text-xs hover:border-neutral-300 transition-all duration-200"
                         >
                           <div className="flex items-start justify-between gap-3 flex-wrap">
                             <div className="space-y-1 flex-1 min-w-[200px]">
                               <p className="font-semibold text-neutral-900 leading-snug">"{req?.raw_text}"</p>
                               <div className="flex flex-wrap items-center gap-2 text-[10px] text-neutral-500 font-mono">
                                 <span>{safeDateTime(req?.created_at)}</span>
                                 {req?.provider_name && (
                                   <span>
                                     - Sağlayıcı: <strong className="text-neutral-800 font-semibold">{req.provider_name}</strong>
                                   </span>
                                 )}
                                 <span className="px-1.5 py-0.2 rounded text-[9px] font-mono font-bold bg-neutral-100 border text-neutral-700">
                                   {req?.status}
                                 </span>
                               </div>
                             </div>
                              
                             <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center ml-auto">
                               {(copyFb || reorderFb || listFb) && (
                                 <div className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all animate-in fade-in flex items-center gap-1 ${
                                   (copyFb || reorderFb || listFb)?.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
                                 }`}>
                                   {(copyFb || reorderFb || listFb)?.type === 'success' ? <Check size={10} /> : <AlertCircle size={10} />}
                                   <span>{(copyFb || reorderFb || listFb)?.text}</span>
                                 </div>
                               )}

                               {userLists.length > 0 && (
                                 <div className="flex items-center gap-1 bg-neutral-50 p-1 rounded-lg border border-neutral-200">
                                    <select
                                      value={selectedListIds[req.id] || ''}
                                      onChange={(e) => setSelectedListIds(prev => ({ ...prev, [req.id]: e.target.value }))}
                                      className="w-16 p-1 text-[9px] rounded border border-neutral-200 bg-white outline-none"
                                      title="Liste Seçin"
                                    >
                                      <option value="">Liste</option>
                                      {userLists.map(l => <option key={l.id} value={l.id}>{l.list_name}</option>)}
                                    </select>
                                    <button
                                      type="button"
                                      disabled={actionLoadingKey === `list_add_${req.id}`}
                                      onClick={() => handleAddRequestToList(req.id)}
                                      className="p-1.5 text-neutral-600 hover:text-emerald-700 bg-white hover:bg-emerald-50 border border-neutral-200 rounded-md transition cursor-pointer shadow-2xs disabled:opacity-50"
                                      title="Seçili Listeye Ekle"
                                    >
                                      {actionLoadingKey === `list_add_${req.id}` ? <Loader2 size={12} className="animate-spin text-neutral-700" /> : <FolderPlus size={12} />}
                                    </button>
                                  </div>
                               )}

                               <button
                                 type="button"
                                 disabled={isCopying}
                                 onClick={() => populateFormWithPastRequest(req)}
                                 className="p-2 text-neutral-600 hover:text-neutral-950 bg-white hover:bg-neutral-100 border border-neutral-200 rounded-lg transition cursor-pointer shadow-2xs disabled:opacity-50"
                                 title="Bilgileri Talep Formuna Aktar"
                               >
                                 {isCopying ? <Loader2 size={13} className="animate-spin text-neutral-700" /> : <Copy size={13} />}
                               </button>

                               <button
                                 type="button"
                                 disabled={isReordering}
                                 onClick={() => handleDirectReorderAction(req)}
                                 className="p-2 text-neutral-700 hover:text-white bg-white hover:bg-neutral-950 border border-neutral-200 hover:border-neutral-950 rounded-lg transition cursor-pointer shadow-2xs disabled:opacity-50"
                                 title="Aynı Şartlarla Doğrudan Tekrarla"
                               >
                                 {isReordering ? <Loader2 size={13} className="animate-spin text-neutral-700" /> : <RefreshCw size={13} />}
                               </button>
                             </div>
                           </div>
                         </div>
                       );
                     })}
                   </div>
                 </div>
                )}
             </div>
          )}
        </>
      )}
  </div>
  );
}

export default function CustomerDashboard() {
  return (
    <SafeDashboardBoundary>
      <CustomerDashboardContent />
    </SafeDashboardBoundary>
  );
}