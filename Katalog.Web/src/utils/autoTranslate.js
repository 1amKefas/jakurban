import { createSignal } from 'solid-js';
import { getLang } from './i18n';
import { apiService } from '../services/api';

const activeLang = getLang();
const TR_CACHE_KEY = `jakurban_auto_translate_${activeLang}_v1`;

const loadLocalCache = () => {
  if (activeLang === 'id') return {};
  try {
    const raw = localStorage.getItem(TR_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const MAX_CACHE_ENTRIES = 400;
const saveLocalCache = (mapObj) => {
  if (activeLang === 'id') return;
  try {
    const entries = Object.entries(mapObj || {});
    const trimmed =
      entries.length > MAX_CACHE_ENTRIES
        ? Object.fromEntries(entries.slice(-MAX_CACHE_ENTRIES))
        : mapObj;
    localStorage.setItem(TR_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // Abaikan jika kuota localStorage penuh
  }
};

const [translationMap, setTranslationMap] = createSignal(loadLocalCache());

const pendingQueue = new Set();
const attemptedThisSession = new Set();
let flushTimer = null;
let isFlushing = false;

const flushPendingTranslations = async () => {
  if (isFlushing || pendingQueue.size === 0 || activeLang === 'id') return;
  isFlushing = true;

  const batch = Array.from(pendingQueue).slice(0, 12);
  batch.forEach((txt) => pendingQueue.delete(txt));
  const targetApiLang = activeLang === 'ms' ? 'ms-MY' : 'en-US';

  try {
    const data = await apiService.translateTexts(batch, targetApiLang);
    const incoming = data?.translations;
    if (incoming && typeof incoming === 'object' && Object.keys(incoming).length > 0) {
      setTranslationMap((prev) => {
        const merged = { ...prev, ...incoming };
        saveLocalCache(merged);
        return merged;
      });
    }
  } catch (err) {
    batch.forEach((txt) => attemptedThisSession.delete(txt));
    console.warn('Auto-translate dilewati sementara:', err.message);
  } finally {
    isFlushing = false;
    if (pendingQueue.size > 0) {
      flushTimer = setTimeout(flushPendingTranslations, 150);
    }
  }
};

const scheduleTranslation = (cleanText) => {
  if (attemptedThisSession.has(cleanText)) return;
  attemptedThisSession.add(cleanText);
  pendingQueue.add(cleanText);

  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(flushPendingTranslations, 60);
};

export const tr = (rawText) => {
  const text = String(rawText ?? '');
  if (activeLang === 'id') return text;

  const clean = text.trim();
  if (!clean || !/[a-zA-Z]/.test(clean) || /^https?:\/\/\S+$/i.test(clean)) {
    return text;
  }

  const cached = translationMap()[clean];
  if (cached) return cached;

  scheduleTranslation(clean);
  return text;
};