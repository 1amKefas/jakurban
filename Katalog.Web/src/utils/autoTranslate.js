import { createSignal } from 'solid-js';
import { isEn } from './i18n';
import { apiService } from '../services/api';

const TR_CACHE_KEY = 'jakurban_auto_translate_en_us_v1';

const loadLocalCache = () => {
  try {
    const raw = localStorage.getItem(TR_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const MAX_CACHE_ENTRIES = 400;
const saveLocalCache = (mapObj) => {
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
  if (isFlushing || pendingQueue.size === 0) return;
  isFlushing = true;

  const batch = Array.from(pendingQueue).slice(0, 30);
  batch.forEach((txt) => pendingQueue.delete(txt));

  try {
    const data = await apiService.translateTexts(batch, 'en-US');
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

/**
 * Helper reaktif untuk menerjemahkan teks dinamis (CMS Homepage, deskripsi proyek & unit).
 * - Jika bahasa aktif adalah ID: langsung mengembalikan teks asli (0 overhead).
 * - Jika bahasa aktif adalah EN-US: membaca dari cache reaktif, atau mengantrekan batch ke backend.
 */
export const tr = (rawText) => {
  const text = String(rawText ?? '');
  if (!isEn()) return text;

  const clean = text.trim();
  // Lewati teks kosong, angka/simbol saja (misal "15+", "100%", "24/7"), atau URL
  if (!clean || !/[a-zA-Z]/.test(clean) || /^https?:\/\/\S+$/i.test(clean)) {
    return text;
  }

  const cached = translationMap()[clean];
  if (cached) return cached;

  scheduleTranslation(clean);
  return text;
};