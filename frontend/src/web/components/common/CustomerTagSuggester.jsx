import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { Sparkles, Tag, Check, Plus, Loader2 } from 'lucide-react';
import { useAuth } from "../../../core/context/AuthContext";

export default function CustomerTagSuggester({
  rawText = '',
  location = '',
  selectedTags = [],
  onChangeSelectedTags,
  onChangeSelectedKeywords
}) {
  const { API_BASE } = useAuth();
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingTag, setSavingTag] = useState(null);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState(null);
  const lastQueriedRef = useRef('');

  const fetchSuggestions = async (textToAnalyze) => {
    const trimmed = String(textToAnalyze || '').trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    lastQueriedRef.current = trimmed;

    try {
      const res = await axios.post(`${API_BASE}/agent/customer-suggest-tags`, {
        rawText: trimmed,
        location
      });
      setSuggestions(Array.isArray(res.data?.suggestions) ? res.data.suggestions : []);
    } catch (err) {
      setError(err.response?.data?.error || 'Etiket önerileri alınamadı.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const trimmed = String(rawText || '').trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      return;
    }
    if (trimmed === lastQueriedRef.current) return;

    const timer = setTimeout(() => {
      fetchSuggestions(trimmed);
    }, 750);

    return () => clearTimeout(timer);
  }, [rawText, location]);

  const handleToggleSuggestion = async (sug) => {
    const tagName = String(sug.tag_name || '').replace(/^#/, '').trim();
    if (!tagName) return;

    const alreadySelected = selectedTags.includes(tagName);
    if (alreadySelected) {
      const nextTags = selectedTags.filter((t) => t !== tagName);
      onChangeSelectedTags?.(nextTags);
      if (typeof onChangeSelectedKeywords === 'function') {
        const remainingKws = suggestions
          .filter((s) => nextTags.includes(s.tag_name))
          .flatMap((s) => s.keywords || []);
        onChangeSelectedKeywords(Array.from(new Set(remainingKws)));
      }
      return;
    }

    setSavingTag(tagName);
    setSavedNotice('');
    try {
      const res = await axios.post(`${API_BASE}/agent/confirm-tag`, {
        tag_name: tagName,
        keywords: sug.keywords || []
      });

      const nextTags = Array.from(new Set([...selectedTags, tagName]));
      onChangeSelectedTags?.(nextTags);

      if (typeof onChangeSelectedKeywords === 'function') {
        const allSelectedKws = suggestions
          .filter((s) => nextTags.includes(s.tag_name))
          .flatMap((s) => s.keywords || []);
        onChangeSelectedKeywords(Array.from(new Set(allSelectedKws)));
      }

      if (res.data?.status === 'CREATED') {
        setSavedNotice(`#${tagName} sistem etiketlerine otomatik eklendi.`);
        setSuggestions((prev) =>
          prev.map((item) =>
            item.tag_name === tagName ? { ...item, isExisting: true } : item
          )
        );
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Etiket kaydedilirken hata oluştu.');
    } finally {
      setSavingTag(null);
    }
  };

  if (!String(rawText || '').trim() || String(rawText).trim().length < 3) {
    return null;
  }

  return (
    <div className="mt-2.5 p-3 bg-blue-50/50 border border-blue-200/80 rounded-xl space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-blue-950 flex items-center gap-1.5 text-[11px]">
          <Sparkles size={13} className="text-blue-700" />
          <span>AI Kategori &amp; Etiket Önerileri (Seçin)</span>
        </span>
        <button
          type="button"
          disabled={loading}
          onClick={() => fetchSuggestions(rawText)}
          className="px-2 py-0.5 bg-white hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-md text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
          {loading ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />}
          <span>{loading ? 'Analiz Ediliyor...' : 'Yenile'}</span>
        </button>
      </div>

      {error && (
        <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
          {error}
        </div>
      )}

      {!loading && suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((sug, idx) => {
            const isSelected = selectedTags.includes(sug.tag_name);
            const isSaving = savingTag === sug.tag_name;
            const kwText = Array.isArray(sug.keywords) ? sug.keywords.slice(0, 3).join(', ') : '';

            return (
              <button
                key={`${sug.tag_name}-${idx}`}
                type="button"
                disabled={Boolean(savingTag)}
                onClick={() => handleToggleSuggestion(sug)}
                title={kwText ? `Anahtar kelimeler: ${sug.keywords.join(', ')}` : sug.reason}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                  isSelected
                    ? 'bg-blue-900 text-white border-blue-900 shadow-xs'
                    : 'bg-white text-blue-950 border-blue-200 hover:border-blue-900 hover:bg-blue-50'
                }`}
              >
                {isSaving ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : isSelected ? (
                  <Check size={11} />
                ) : sug.isExisting ? (
                  <Tag size={11} className="text-blue-600" />
                ) : (
                  <Plus size={11} className="text-emerald-600" />
                )}
                <span>#{sug.tag_name}</span>
                {kwText && (
                  <span className={`text-[9px] font-normal hidden sm:inline ${isSelected ? 'text-blue-100' : 'text-neutral-500'}`}>
                    ({kwText})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {savedNotice && (
        <div className="text-[10px] font-semibold text-emerald-800 flex items-center gap-1">
          <Check size={11} className="text-emerald-600" />
          <span>{savedNotice}</span>
        </div>
      )}
    </div>
  );
}