import { createSignal } from 'solid-js';

const CURRENCY_KEY = 'jakurban_currency_v1';
const RATES_CACHE_KEY = 'jakurban_rates_cache_v1';

export const CURRENCIES = [
  { code: 'IDR', label: 'IDR (Rp)' },
  { code: 'MYR', label: 'MYR (RM)' },
  { code: 'SGD', label: 'SGD (S$)' },
  { code: 'USD', label: 'USD ($)' }
];

const DEFAULT_RATES = {
  IDR: 1,
  MYR: 0.00027,
  SGD: 0.000083,
  USD: 0.000062
};

const loadSavedCurrency = () => {
  try {
    const saved = localStorage.getItem(CURRENCY_KEY);
    return CURRENCIES.some((c) => c.code === saved) ? saved : 'IDR';
  } catch {
    return 'IDR';
  }
};

const loadSavedRates = () => {
  try {
    const raw = localStorage.getItem(RATES_CACHE_KEY);
    if (!raw) return DEFAULT_RATES;
    const parsed = JSON.parse(raw);
    return parsed?.rates?.MYR ? parsed.rates : DEFAULT_RATES;
  } catch {
    return DEFAULT_RATES;
  }
};

const [activeCurrency, setActiveCurrencySignal] = createSignal(loadSavedCurrency());
const [exchangeRates, setExchangeRates] = createSignal(loadSavedRates());

export const getCurrency = () => activeCurrency();
export const getRates = () => exchangeRates();

export const setCurrency = (code) => {
  if (!CURRENCIES.some((c) => c.code === code)) return;
  setActiveCurrencySignal(code);
  try {
    localStorage.setItem(CURRENCY_KEY, code);
  } catch {
    // Abaikan jika storage penuh
  }
};

export const initLiveExchangeRates = async (apiBaseUrl) => {
  try {
    const res = await fetch(`${apiBaseUrl}/exchange-rates`);
    if (!res.ok) return;
    const data = await res.json();
    if (data?.rates?.MYR) {
      setExchangeRates(data.rates);
      try {
        localStorage.setItem(
          RATES_CACHE_KEY,
          JSON.stringify({ rates: data.rates, updatedAt: Date.now() })
        );
      } catch {
        // Abaikan jika storage penuh
      }
    }
  } catch (err) {
    console.warn('Menggunakan fallback kurs sementara:', err.message);
  }
};

export const convertIdr = (idrAmount, code = activeCurrency()) => {
  const rate = exchangeRates()[code] ?? 1;
  return idrAmount * rate;
};