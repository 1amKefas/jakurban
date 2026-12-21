import { DEFAULT_COVER_IMG } from '../constants/defaultData';
import { isValidGuid } from '../utils/formatters';
import { isEn, isMs, translateJakartaRegion } from '../utils/i18n';
import { getCurrency, convertIdr, initLiveExchangeRates } from '../utils/currency';

const isLocalhost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

// Bersihkan otomatis jika VITE_API_URL tidak sengaja mengandung kurung siku Markdown [...] atau tanda kutip
const rawEnvUrl = String(import.meta.env.VITE_API_URL || '').trim();
const cleanEnvUrl = rawEnvUrl
  .replace(/^\[([^\]]+)\]\([^)]+\)$/, '$1')
  .replace(/^[\["']+|[\]"']+$/g, '')
  .replace(/\/+$/, '');

const API_BASE_URL =
  cleanEnvUrl.startsWith('http')
    ? cleanEnvUrl
    : isLocalhost
    ? 'http://localhost:5151/api'
    : 'https://jakurban.onrender.com/api';
const SESSION_STORAGE_KEY = 'jakurban_chat_session_uuid';
const MAP_STORAGE_KEY = 'jakurban_custom_maps';

const getSavedMapsMap = () => {
  try {
    return JSON.parse(localStorage.getItem(MAP_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
};

export const saveProjectCustomMap = (projectKey, exactLocationInput) => {
  if (!projectKey) return;
  try {
    const mapStore = getSavedMapsMap();
    if (exactLocationInput && exactLocationInput.trim()) {
      mapStore[String(projectKey)] = exactLocationInput.trim();
    } else {
      delete mapStore[String(projectKey)];
    }
    localStorage.setItem(MAP_STORAGE_KEY, JSON.stringify(mapStore));
  } catch {
    // Abaikan jika localStorage penuh
  }
};

export const getProjectCustomMap = (project) => {
  if (!project) return '';
  if (project.exactLocation) return project.exactLocation;
  const mapStore = getSavedMapsMap();
  return mapStore[String(project.id)] || mapStore[String(project.name)] || '';
};

/**
 * Memastikan URL eksternal hanya memakai protokol http:// atau https:// (blokir javascript:, data:, dll.).
 */
export const sanitizeExternalUrl = (rawUrl = '') => {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // URL tidak valid
  }
  return '';
};

/**
 * Mengamankan URL gambar sebelum dipasang ke CSS background-image: url("...").
 */
export const escapeCssUrl = (rawUrl = '') => {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed) && !/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed)) {
    return '';
  }
  return trimmed.replace(/["'\\\r\n()]/g, encodeURIComponent);
};

const isTrustedGoogleMapsEmbedUrl = (urlStr) => {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    const isGoogleHost = host === 'maps.google.com' || host === 'www.google.com' || host === 'google.com';
    if (!isGoogleHost) return false;
    return (
      parsed.pathname.startsWith('/maps/embed') ||
      (parsed.pathname.startsWith('/maps') && parsed.searchParams.get('output') === 'embed')
    );
  } catch {
    return false;
  }
};

export const resolveExactMapUrls = (rawExactInput = '', fallbackQuery = '') => {
  const trimmed = String(rawExactInput || '').trim();
  const cleanFallback = encodeURIComponent(String(fallbackQuery || 'Jakarta').trim());
  const defaultResult = {
    exactLocation: '',
    mapEmbedUrl: `https://maps.google.com/maps?q=${cleanFallback}&t=&z=15&ie=UTF8&iwloc=&output=embed`,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${cleanFallback}`
  };

  if (!trimmed) return defaultResult;

  // 1. Jika Admin menempelkan tag <iframe ... src="...">
  const iframeSrcMatch = trimmed.match(/src=["']([^"']+)["']/i);
  const extractedValue = iframeSrcMatch ? iframeSrcMatch[1].trim() : trimmed;

  // 2. Hanya izinkan URL embed resmi dari host google.com / maps.google.com
  if (isTrustedGoogleMapsEmbedUrl(extractedValue)) {
    return {
      exactLocation: trimmed,
      mapEmbedUrl: extractedValue,
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${cleanFallback}`
    };
  }

  // 3. Jika berupa URL http(s) Google Maps share link
  const safeHttpUrl = sanitizeExternalUrl(extractedValue);
  if (safeHttpUrl) {
    const coordMatch = safeHttpUrl.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    const placeMatch = safeHttpUrl.match(/\/place\/([^/?#]+)/i);
    const qParamMatch = safeHttpUrl.match(/[?&](?:q|query)=([^&#]+)/i);

    let embedQuery = cleanFallback;
    if (coordMatch) {
      embedQuery = encodeURIComponent(`${coordMatch[1]},${coordMatch[2]}`);
    } else if (qParamMatch) {
      embedQuery = encodeURIComponent(decodeURIComponent(qParamMatch[1]));
    } else if (placeMatch) {
      embedQuery = encodeURIComponent(decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')));
    }

    return {
      exactLocation: trimmed,
      mapEmbedUrl: `https://maps.google.com/maps?q=${embedQuery}&t=&z=17&ie=UTF8&iwloc=&output=embed`,
      mapUrl: safeHttpUrl
    };
  }

  // 4. Jika berupa titik koordinat langsung atau alamat lengkap spesifik
  const encodedExact = encodeURIComponent(extractedValue);
  return {
    exactLocation: trimmed,
    mapEmbedUrl: `https://maps.google.com/maps?q=${encodedExact}&t=&z=17&ie=UTF8&iwloc=&output=embed`,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodedExact}`
  };
};


/**
 * Membersihkan sintaks markdown/rich-text untuk tampilan kartu singkat (PropertyCard).
 */
export const stripRichText = (text = '') =>
  String(text || '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/(\*\*|__|\*|_)/g, '')
    .replace(/^[•\-*]\s+/gm, '')
    .replace(/\n+/g, ' ')
    .trim();

export const getChatSessionId = () => {
  let sessionId = localStorage.getItem(SESSION_STORAGE_KEY);
  if (!sessionId || !isValidGuid(sessionId)) {
    sessionId = crypto.randomUUID
      ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          const v = c === 'x' ? r : (r & 0x3) | 0x8;
          return v.toString(16);
        });
    localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
  }
  return sessionId;
};

export const resetChatSessionId = () => {
  localStorage.removeItem(SESSION_STORAGE_KEY);
  return getChatSessionId();
};

export const parseSmartRupiahNumber = (rawValue) => {
  if (typeof rawValue === 'number') {
    return Number.isNaN(rawValue) || rawValue <= 0 ? 0 : Math.round(rawValue);
  }

  if (typeof rawValue !== 'string') return 0;
  const str = rawValue.trim();
  if (!str) return 0;

  const lower = str.toLowerCase();
  // Tangkap nominal + satuan (termasuk tanpa spasi seperti "500jt" / "1.5M") tanpa salah tangkap "m²" / "m2"
  const unitMatch = lower.match(
    /(\d+(?:[.,]\d+)?)\s*(miliar|milyar|billion|juta|million|jt|m|b)(?![a-z²2])/i
  );

  if (unitMatch) {
    const normalizedFloat = parseFloat(unitMatch[1].replace(',', '.'));
    const unit = unitMatch[2].toLowerCase();
    if (!Number.isNaN(normalizedFloat)) {
      const isBillion = unit === 'miliar' || unit === 'milyar' || unit === 'billion' || unit === 'm' || unit === 'b';
      return Math.round(normalizedFloat * (isBillion ? 1000000000 : 1000000));
    }
  }

  const digitsOnly = str.replace(/[^\d]/g, '');
  return digitsOnly ? parseInt(digitsOnly, 10) : 0;
};

const formatThreeMainDigits = (val) => {
  const formatted = Number(val.toPrecision(3)).toString();
  return isEn() ? formatted : formatted.replace('.', ',');
};

export const formatCompactRupiah = (rawValue, { useSelectedCurrency = false } = {}) => {
  const num = parseSmartRupiahNumber(rawValue);
  if (!num || num <= 0) {
    if (typeof rawValue === 'string' && rawValue.trim() && rawValue !== '0') {
      return rawValue;
    }
    return isEn() ? 'Contact Marketing' : isMs() ? 'Hubungi Ejen' : 'Hubungi Marketing';
  }

  if (useSelectedCurrency) {
    const curr = getCurrency();
    if (curr !== 'IDR') {
      const converted = convertIdr(num, curr);
      const prefix = curr === 'MYR' ? 'RM ' : curr === 'SGD' ? 'S$ ' : '$ ';
      if (converted >= 1000000) {
        const unit = isMs() ? ' Juta' : 'M';
        return `${prefix}${(converted / 1000000).toFixed(2)}${unit}`;
      }
      return `${prefix}${Math.round(converted).toLocaleString('en-US')}`;
    }
  }

  if (num >= 1000000000) {
    return isEn()
      ? `IDR ${formatThreeMainDigits(num / 1000000000)} Billion`
      : isMs()
      ? `Rp ${formatThreeMainDigits(num / 1000000000)} Bilion`
      : `Rp ${formatThreeMainDigits(num / 1000000000)} Miliar`;
  }

  if (num >= 1000000) {
    return isEn()
      ? `IDR ${formatThreeMainDigits(num / 1000000)} Million`
      : `Rp ${formatThreeMainDigits(num / 1000000)} Juta`;
  }

  return isEn()
    ? `IDR ${num.toLocaleString('en-US')}`
    : `Rp ${num.toLocaleString('id-ID')}`;
};

export const formatFullRupiah = (rawValue, { useSelectedCurrency = false } = {}) => {
  const num = parseSmartRupiahNumber(rawValue);
  if (!num || num <= 0) {
    if (typeof rawValue === 'string' && rawValue.trim() && rawValue !== '0') {
      return rawValue;
    }
    return isEn() ? 'Contact Marketing' : isMs() ? 'Hubungi Ejen' : 'Hubungi Marketing';
  }

  if (useSelectedCurrency) {
    const curr = getCurrency();
    if (curr !== 'IDR') {
      const converted = Math.round(convertIdr(num, curr));
      const prefix = curr === 'MYR' ? 'RM ' : curr === 'SGD' ? 'S$ ' : '$ ';
      return `${prefix}${converted.toLocaleString('en-US')}`;
    }
  }

  return isEn()
    ? `IDR ${num.toLocaleString('en-US')}`
    : `Rp ${num.toLocaleString('id-ID')}`;
};

export const formatPublicLocation = (rawLocation = '') => {
  if (!rawLocation || typeof rawLocation !== 'string') return 'Jakarta';
  const cleaned = rawLocation
    .split(',')
    .map((part) => part.trim().replace(/^kec(\.|amatan)?\s+/i, ''))
    .filter((part) => part && !/^kel(\.|urahan)?\s+/i.test(part))
    .join(', ');
  return translateJakartaRegion(cleaned || rawLocation);
};

/**
 * Membersihkan format lokasi untuk disimpan ke PostgreSQL (selalu baku Bahasa Indonesia,
 * tidak ikut berubah jadi "South Jakarta" ketika Admin menyimpan di mode EN-US).
 */
export const cleanLocationForStorage = (rawLocation = '') => {
  if (!rawLocation || typeof rawLocation !== 'string') return '';
  return rawLocation
    .split(',')
    .map((part) => part.trim().replace(/^kec(\.|amatan)?\s+/i, ''))
    .filter((part) => part && !/^kel(\.|urahan)?\s+/i.test(part))
    .join(', ')
    .replace(/South Jakarta/gi, 'Jakarta Selatan')
    .replace(/Central Jakarta/gi, 'Jakarta Pusat')
    .replace(/West Jakarta/gi, 'Jakarta Barat')
    .replace(/East Jakarta/gi, 'Jakarta Timur')
    .replace(/North Jakarta/gi, 'Jakarta Utara');
};

const calcMinMaxText = (values, fallbackVal = '-') => {
  const nums = values.map((v) => Number(v)).filter((v) => !Number.isNaN(v) && v > 0);
  if (!nums.length) return String(fallbackVal ?? '-');
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return min === max ? `${min}` : `${min} - ${max}`;
};

const calcCarportRange = (unitsList = [], fallbackVal = 0) => {
  if (unitsList.length > 0) {
    const nums = unitsList
      .map((u) => Number(u.carport ?? 0))
      .filter((v) => !Number.isNaN(v) && v >= 0);
    if (!nums.length || Math.max(...nums) <= 0) return '';
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    return min === max ? `${min}` : `${min} - ${max}`;
  }
  const fb = Number(fallbackVal ?? 0);
  return fb > 0 ? `${fb}` : '';
};

const R2_DEV_PUBLIC_PREFIX = /^https:\/\/pub-[a-z0-9]+\.r2\.dev\//i;
const SAFE_MEDIA_PROXY_BASE = 'https://jakurban.pages.dev/media/';

export const normalizeMediaUrl = (rawUrl = '') => {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (R2_DEV_PUBLIC_PREFIX.test(url)) {
    return url.replace(R2_DEV_PUBLIC_PREFIX, SAFE_MEDIA_PROXY_BASE);
  }
  return url;
};

const extractPhotos = (p, fallback = []) => {
  if (Array.isArray(p.photos) && p.photos.length > 0) {
    return p.photos.map(normalizeMediaUrl).filter(Boolean);
  }
  if (p.img) return [normalizeMediaUrl(p.img)];
  return fallback;
};

const resolveUnitNumericPrice = (u) => {
  // Jika u.price adalah input angka digit murni dari form modal, gunakan u.price
  if (typeof u.price === 'number' && u.price > 0) return Math.round(u.price);
  if (typeof u.price === 'string' && /^\d+$/.test(u.price.trim())) {
    return parseInt(u.price.trim(), 10);
  }
  // Prioritaskan rawPrice agar teks "Rp ... Miliar" tidak membulatkan angka asli
  const rawNum = parseSmartRupiahNumber(u.rawPrice);
  if (rawNum > 0) return rawNum;
  return parseSmartRupiahNumber(u.price);
};

export const computeProjectSummary = (p, options = {}) => {
  const useSelectedCurrency = Boolean(options?.useSelectedCurrency);
  const photos = extractPhotos(p, [DEFAULT_COVER_IMG]);
  const videos = Array.isArray(p.videos) ? p.videos : [];
  const rawUnits = Array.isArray(p.units) ? p.units : [];

  const units = rawUnits.map((u) => {
    const numPrice = resolveUnitNumericPrice(u);
    return {
      ...u,
      rawPrice: numPrice,
      price:
        numPrice > 0
          ? formatCompactRupiah(numPrice, { useSelectedCurrency })
          : u.price || 'Hubungi Marketing',
      beds: Number(u.beds ?? 0),
      baths: Number(u.baths ?? 0),
      carport: Number(u.carport ?? 0),
      landArea: u.landArea ?? '',
      buildArea: u.buildArea ?? '',
      photos: Array.isArray(u.photos) ? u.photos : []
    };
  });

  const validPrices = units.map((u) => u.rawPrice).filter((val) => val > 0);
  const minPrice =
    validPrices.length > 0
      ? Math.min(...validPrices)
      : parseSmartRupiahNumber(p.priceNum ?? p.price ?? 0);
  const maxPrice = validPrices.length > 0 ? Math.max(...validPrices) : minPrice;

  let priceDisplay = isEn() ? 'Contact Marketing' : isMs() ? 'Hubungi Ejen' : 'Hubungi Marketing';
  if (validPrices.length > 0) {
    priceDisplay =
      minPrice === maxPrice
        ? formatCompactRupiah(minPrice, { useSelectedCurrency })
        : `${formatCompactRupiah(minPrice, { useSelectedCurrency })} - ${formatCompactRupiah(maxPrice, { useSelectedCurrency })}`;
  } else if (minPrice > 0) {
    priceDisplay = formatCompactRupiah(minPrice, { useSelectedCurrency });
  } else if (p.price) {
    priceDisplay = p.price;
  }

  const publicLoc = formatPublicLocation(p.location || '');
  const rawExactLoc = p.exactLocation ?? getProjectCustomMap(p);
  if (rawExactLoc) {
    saveProjectCustomMap(p.id || p.name, rawExactLoc);
    if (p.name) saveProjectCustomMap(p.name, rawExactLoc);
  }
  const resolvedMap = resolveExactMapUrls(rawExactLoc, `${p.name || ''} ${publicLoc}`);

  return {
    ...p,
    location: publicLoc,
    publicLocation: publicLoc,
    exactLocation: resolvedMap.exactLocation,
    mapEmbedUrl: resolvedMap.mapEmbedUrl,
    mapUrl: resolvedMap.mapUrl,
    plainDescription: stripRichText(p.description || ''),
    img: photos[0] || DEFAULT_COVER_IMG,
    photos,
    videos,
    units,
    price: priceDisplay,
    priceRange: priceDisplay,
    priceNum: minPrice,
    maxPriceNum: maxPrice,
    bedsRange: calcMinMaxText(units.map((u) => u.beds), p.beds || 0),
    bathsRange: calcMinMaxText(units.map((u) => u.baths), p.baths || 0),
    carportRange: calcCarportRange(units, p.carport),
    landAreaRange: calcMinMaxText(units.map((u) => u.landArea), p.landArea || '-'),
    buildAreaRange: calcMinMaxText(units.map((u) => u.buildArea), p.buildArea || '-')
  };
};

export const formatProjectForApi = (p) => {
  const unitsSource = p.units || p.properties || [];
  return {
    id: isValidGuid(p.id) ? p.id : undefined,
    name: p.name || 'Project Baru',
    location: cleanLocationForStorage(p.location || ''),
    exactLocation: String(p.exactLocation || '').trim(),
    electricity: Number(p.electricity) > 0 ? Number(p.electricity) : 2200,
    description: p.description || '',
    photos: extractPhotos(p),
    videos: [],
    properties: unitsSource.map((u) => ({
      id: isValidGuid(u.id) ? u.id : undefined,
      unitCode: `${String(u.unitCode || u.name || 'Unit').replace(/\|CP:\d+/, '')}|CP:${Number(u.carport ?? 0)}`,
      title: u.name || u.title || 'Unit Rumah',
      price: resolveUnitNumericPrice(u),
      status: u.status || 'Tersedia',
      landArea: String(u.landArea ?? ''),
      buildArea: String(u.buildArea ?? ''),
      beds: parseInt(u.beds, 10) || 0,
      baths: parseInt(u.baths, 10) || 0,
      description: u.description || '',
      photos: Array.isArray(u.photos) ? u.photos : [],
      videos: []
    }))
  };
};

export const normalizeProjectFromApi = (p) => {
  const rawPhotos = p.photos || p.Photos || (p.img || p.Img ? [p.img || p.Img] : []);
  const photos = rawPhotos.map(normalizeMediaUrl).filter(Boolean);
  const rawUnits = p.properties || p.Properties || p.units || p.Units || [];

  const units = rawUnits.map((u) => {
    const numericPrice = parseSmartRupiahNumber(u.price ?? u.Price ?? 0);
    const rawUnitCode = String(u.unitCode ?? u.UnitCode ?? '');
    const carportMatch = rawUnitCode.match(/\|CP:(\d+)/);

    return {
      id: u.id ?? u.Id,
      unitCode: rawUnitCode.replace(/\|CP:\d+/, ''),
      name: u.title ?? u.Title ?? u.name ?? u.Name ?? 'Unit Properti',
      rawPrice: numericPrice,
      price: formatCompactRupiah(numericPrice),
      landArea: u.landArea ?? u.LandArea ?? '',
      buildArea: u.buildArea ?? u.BuildArea ?? '',
      beds: Number(u.beds ?? u.Beds ?? 0),
      baths: Number(u.baths ?? u.Baths ?? 0),
      carport: carportMatch ? Number(carportMatch[1]) : Number(u.carport ?? 0),
      status: u.status ?? u.Status ?? 'Tersedia',
      description: u.description ?? u.Description ?? '',
      photos: (u.photos ?? u.Photos ?? []).map(normalizeMediaUrl).filter(Boolean),
      videos: []
    };
  });

  const firstUnit = units[0];
  const projectName = p.name ?? p.Name ?? '';
  const dbExactLocation = String(p.exactLocation ?? p.ExactLocation ?? '').trim();
  const dbElectricity = Number(p.electricity ?? p.Electricity ?? 2200) || 2200;

  return computeProjectSummary({
    id: p.id ?? p.Id,
    name: projectName,
    cluster: projectName || p.cluster || '',
    location: cleanLocationForStorage(p.location ?? p.Location ?? ''),
    exactLocation: dbExactLocation || undefined,
    electricity: dbElectricity,
    description: p.description ?? p.Description ?? '',
    img: photos[0] || p.img || p.Img || DEFAULT_COVER_IMG,
    photos,
    videos: [],
    units,
    beds: firstUnit ? firstUnit.beds : Number(p.beds ?? 0),
    baths: firstUnit ? firstUnit.baths : Number(p.baths ?? 0),
    carport: firstUnit ? firstUnit.carport : Number(p.carport ?? 0),
    landArea: firstUnit ? firstUnit.landArea : p.landArea ?? '',
    status: firstUnit ? firstUnit.status : p.status ?? p.Status ?? 'Tersedia'
  });
};

const getActiveSessionToken = () => {
  try {
    const rawUser = sessionStorage.getItem('jakurban_current_user');
    if (!rawUser) return '';
    const parsed = JSON.parse(rawUser);
    const token = String(parsed?.sessionToken || '').trim();
    if (!token || token.startsWith('local-')) return '';
    return token;
  } catch {
    return '';
  }
};

const buildAuthHeaders = (extraHeaders = {}) => {
  const token = getActiveSessionToken();
  const headers = { ...extraHeaders };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    headers['X-Session-Token'] = token;
  }
  return headers;
};

/* Membaca pesan error detail dari response JSON ASP.NET Core / Minimal API. */
const parseApiError = async (res, prefix) => {
  const errorBody = await res.json().catch(() => null);
  const msg = errorBody?.message
    ? errorBody.message
    : errorBody?.errors
    ? JSON.stringify(errorBody.errors)
    : errorBody?.title || res.statusText;
  const err = new Error(`${prefix} (${res.status}): ${msg}`);
  err.status = res.status;
  throw err;
};

/* Helper HTTP terpusat dengan header otorisasi otomatis. */
const requestApi = async (path, { method = 'GET', body, errorPrefix, detailedError = false } = {}) => {
  const headers = buildAuthHeaders(body !== undefined ? { 'Content-Type': 'application/json' } : {});
  const options = {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  };

  const res = await fetch(`${API_BASE_URL}${path}`, options);
  if (!res.ok) {
    if (detailedError) await parseApiError(res, errorPrefix);
    const errorBody = await res.json().catch(() => null);
    const err = new Error(errorBody?.message || `${errorPrefix} (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res;
};

/**
 * Mengompres file gambar di browser menjadi WebP (maks 1440x1080, kualitas 82%)
 * agar ukuran file menyusut ~85-90% sebelum diunggah ke Cloudflare R2.
 */
export const compressImageToWebp = (file, maxWidth = 1440, maxHeight = 1080, quality = 0.82) =>
  new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;

      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(maxWidth / width, maxHeight / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error('Gagal mengompres gambar ke WebP.'));
          const baseName = (file.name || 'photo').replace(/\.[^/.]+$/, '');
          resolve(new File([blob], `${baseName}.webp`, { type: 'image/webp' }));
        },
        'image/webp',
        quality
      );
    };

    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };

    img.src = objectUrl;
  });

export const apiService = {
  
  /** Mengambil seluruh daftar project/cluster beserta unitnya dari PostgreSQL. */
  async getProjects() {
    const res = await requestApi('/properties', { errorPrefix: 'Gagal memuat data properti' });
    const data = await res.json();
    return Array.isArray(data) ? data.map(normalizeProjectFromApi) : [];
  },

  /** Menyimpan project/cluster baru ke PostgreSQL & memicu auto-indexing pgvector. */
  async createProject(projectPayload) {
    const res = await requestApi('/properties', {
      method: 'POST',
      body: formatProjectForApi(projectPayload),
      errorPrefix: 'Gagal menyimpan project',
      detailedError: true
    });
    return normalizeProjectFromApi(await res.json());
  },

  /** Memperbarui data project/cluster beserta daftar unitnya berdasarkan ID. */
  async updateProject(id, projectPayload) {
    const res = await requestApi(`/properties/${id}`, {
      method: 'PUT',
      body: formatProjectForApi({ ...projectPayload, id }),
      errorPrefix: 'Gagal memperbarui project',
      detailedError: true
    });
    return normalizeProjectFromApi(await res.json());
  },

  /** Menghapus project/cluster dari database berdasarkan ID. */
  async deleteProject(id) {
    await requestApi(`/properties/${id}`, {
      method: 'DELETE',
      errorPrefix: 'Gagal menghapus project'
    });
    return true;
  },

  /**
   * Mengompres foto ke WebP lalu mengunggahnya ke Cloudflare R2 via POST /api/media/upload.
   * Di mode localhost (dev), jika R2 belum dikonfigurasi, otomatis fallback ke WebP DataURL agar tetap bisa dites.
   */
  async uploadImage(file) {
    const compressedFile = await compressImageToWebp(file);
    const formData = new FormData();
    formData.append('file', compressedFile);

    try {
      const res = await fetch(`${API_BASE_URL}/media/upload`, {
        method: 'POST',
        headers: buildAuthHeaders(),
        body: formData
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.url) return data.url;
      }

      const errBody = await res.json().catch(() => null);
      throw new Error(errBody?.message || `Gagal mengunggah foto (${res.status})`);
    } catch (err) {
      // Pengaman khusus development lokal sebelum kredensial R2 diisi di appsettings.json
      if (isLocalhost) {
        console.warn('Upload R2 lokal dilewati (memakai fallback WebP lokal):', err.message);
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(compressedFile);
        });
      }
      throw err;
    }
  },

  /** Mengirim pesan pengguna ke endpoint RAG Chatbot dengan SessionId UUID aktif. */
  async sendChatMessage(message) {
    const res = await requestApi('/chat', {
      method: 'POST',
      body: { sessionId: getChatSessionId(), message },
      errorPrefix: 'Gagal menghubungi server AI'
    });
    return await res.json();
  },

  /** Mengirim pesan ke endpoint Streaming SSE agar token LLM tampil real-time kata-per-kata. */
  async streamChatMessage(message, { onToken, onDone, signal } = {}) {
    const res = await fetch(`${API_BASE_URL}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: getChatSessionId(), message }),
      signal
    });

    if (!res.ok || !res.body) {
      const errBody = await res.json().catch(() => null);
      const err = new Error(errBody?.reply || errBody?.message || `Gagal membuka stream AI (${res.status})`);
      err.status = res.status;
      throw err;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';

      for (const rawEvent of events) {
        const line = rawEvent.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;

        try {
          const payload = JSON.parse(line.slice(6));
          if (payload.type === 'token' && payload.text) {
            onToken?.(payload.text);
          } else if (payload.type === 'done') {
            onDone?.(payload);
          }
        } catch {
          // Abaikan chunk JSON parsial
        }
      }
    }
  },

  /** Memulihkan riwayat percakapan berdasarkan UUID sesi pengguna. */
  async getChatHistory(sessionId) {
    const activeId = sessionId || getChatSessionId();
    const res = await requestApi(`/chat/${activeId}`, {
      errorPrefix: 'Gagal memuat riwayat sesi'
    });
    return await res.json();
  },

  /** Menghapus riwayat percakapan pada sesi UUID tertentu di server. */
  async clearChatHistory(sessionId) {
    const activeId = sessionId || getChatSessionId();
    const res = await requestApi(`/chat/${activeId}`, {
      method: 'DELETE',
      errorPrefix: 'Gagal menghapus sesi'
    });
    return await res.json();
  },

  /** Mengambil daftar dokumen tambahan pada Knowledge Base AI (Super Admin). */
  async getKnowledgeDocs() {
    const res = await requestApi('/chat/knowledge', {
      errorPrefix: 'Gagal memuat Knowledge Base'
    });
    return await res.json();
  },

  /** Menambahkan dokumen baru ke Knowledge Base AI beserta vektor embedding-nya. */
  async createKnowledgeDoc(payload) {
    const res = await requestApi('/chat/knowledge', {
      method: 'POST',
      body: payload,
      errorPrefix: 'Gagal menyimpan dokumen ke Knowledge Base'
    });
    return await res.json();
  },

  /** Menghapus dokumen dari Knowledge Base AI berdasarkan ID. */
  async deleteKnowledgeDoc(id) {
    const res = await requestApi(`/chat/knowledge/${id}`, {
      method: 'DELETE',
      errorPrefix: 'Gagal menghapus dokumen Knowledge Base'
    });
    return await res.json();
  },

  /** Mengambil daftar publik kontak referral agent (TANPA email & password). */
  async getPublicAgents() {
    const res = await requestApi('/auth/agents', {
      errorPrefix: 'Gagal memuat kontak agen'
    });
    return await res.json();
  },

  /** Mengambil daftar akun tim (Khusus SUPER_ADMIN dengan token valid). */
  async getAccounts() {
    const res = await requestApi('/auth/accounts', {
      errorPrefix: 'Gagal memuat daftar akun'
    });
    return await res.json();
  },

  /** Login dengan skema Last-In Wins + PBKDF2 di server. */
  async loginAccount(email, password) {
    const res = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.message || `Gagal login (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  },

  /** Mengecek validitas token sesi & role aktual dari server. */
  async sendSessionHeartbeat(email, sessionToken) {
    const res = await fetch(`${API_BASE_URL}/auth/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, sessionToken })
    });
    if (res.status === 401) return { valid: false, kicked: true };
    const data = await res.json().catch(() => ({}));
    return { valid: res.ok, kicked: false, role: data?.role || null };
  },

  /** Melepaskan token sesi di server saat pengguna klik Logout. */
  async logoutAccount(email, sessionToken) {
    if (!email || !sessionToken) return;
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, sessionToken }),
      keepalive: true
    }).catch(() => {});
  },

  /** Menyimpan atau memperbarui kredensial akun tim (Khusus SUPER_ADMIN). */
  async saveAccount(accountPayload) {
    const res = await requestApi('/auth/accounts', {
      method: 'POST',
      body: accountPayload,
      errorPrefix: 'Gagal menyimpan akun',
      detailedError: true
    });
    return await res.json();
  },

  /** Menghapus kredensial akun tim (Khusus SUPER_ADMIN). */
  async deleteAccount(id) {
    await requestApi(`/auth/accounts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      errorPrefix: 'Gagal menghapus akun',
      detailedError: true
    });
    return true;
  },

  /** Mengambil konfigurasi konten Homepage (selalu fresh tanpa HTTP cache). */
  async getSiteConfig() {
    const res = await fetch(`${API_BASE_URL}/site-config?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`Gagal memuat konfigurasi homepage (${res.status})`);
    return await res.json();
  },

  /** Menyimpan konfigurasi konten Homepage dari Dashboard Super Admin ke PostgreSQL. */
  async saveSiteConfig(configPayload) {
    const res = await requestApi('/site-config', {
      method: 'PUT',
      body: configPayload,
      errorPrefix: 'Gagal menyimpan konfigurasi homepage ke server',
      detailedError: true
    });
    return await res.json();
  },

  /** Menerjemahkan kumpulan teks dinamis via backend + cache PostgreSQL. */
  async translateTexts(texts, targetLang = 'en-US') {
    const res = await requestApi('/translate', {
      method: 'POST',
      body: { texts, targetLang },
      errorPrefix: 'Gagal menerjemahkan konten'
    });
    return await res.json();
  },

  /** Mengambil log aktivitas tim dari PostgreSQL (RBAC diterapkan di server). */
  async getActivityLogs() {
    const res = await requestApi('/telemetry/logs', {
      errorPrefix: 'Gagal memuat log aktivitas'
    });
    return await res.json();
  },

  /** Mencatat log aktivitas baru ke PostgreSQL (identitas actor diambil dari token sesi). */
  async createActivityLog(logPayload) {
    const res = await requestApi('/telemetry/logs', {
      method: 'POST',
      body: logPayload,
      errorPrefix: 'Gagal mencatat log aktivitas'
    });
    return await res.json();
  },

  /** Mengambil analitik kunjungan & klik real-time dari PostgreSQL. */
  async getAnalytics() {
    const res = await requestApi('/telemetry/analytics', {
      errorPrefix: 'Gagal memuat analitik'
    });
    return await res.json();
  },

  /** Mencatat kunjungan katalog, klik proyek/unit, atau interaksi chat pengunjung publik. */
  async trackMetric(type, key = '') {
    try {
      await fetch(`${API_BASE_URL}/telemetry/track`, {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ type, key }),
        keepalive: true
      });
    } catch {
      // Abaikan jika offline sesaat agar tidak mengganggu navigasi pengunjung
    }
  },

  /** Memperluas link pendek maps.app.goo.gl menjadi URL penuh berisi koordinat. */
  async resolveShortMapUrl(shortUrl) {
    const res = await requestApi(`/maps/resolve?url=${encodeURIComponent(shortUrl)}`, {
      errorPrefix: 'Gagal membaca koordinat link Google Maps'
    });
    return await res.json();
  },

  /** Memuat kurs tukar real-time dari backend (/api/exchange-rates). */
  async initExchangeRates() {
    await initLiveExchangeRates(API_BASE_URL);
  }
};