import { isEn, t } from '../utils/i18n';

const BASE_DEFAULT_UNSPLASH =
  '[https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&q=80](https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&q=80)';

export const DEFAULT_COVER_IMG = `${BASE_DEFAULT_UNSPLASH}&w=600`;
export const DEFAULT_THUMB_IMG = `${BASE_DEFAULT_UNSPLASH}&w=200`;

export const getInitialChatGreeting = () => ({
  id: 1,
  sender: 'bot',
  text: t('chatGreeting')
});

export const createDefaultUnitForm = () => ({
  id: 0,
  name: '',
  price: '',
  landArea: '',
  buildArea: '',
  beds: 2,
  baths: 1,
  carport: 1,
  status: 'Tersedia',
  description: '',
  photos: []
});

export const createDefaultProjectForm = () => ({
  id: 0,
  name: '',
  exactLocation: '',
  location: '',
  electricity: 2200,
  description: '',
  photos: [],
  units: []
});

export const getFallbackBotResponse = (userText = '') => {
  const textLower = String(userText).toLowerCase();
  const hasAny = (keywords) => keywords.some((kw) => textLower.includes(kw));

  if (isEn()) {
    if (hasAny(['location', 'area', 'jakarta'])) {
      return 'We have residential clusters across strategic Jakarta areas. Please browse the catalog filters or tell me your preferred Jakarta region and budget in IDR.';
    }
    if (hasAny(['kpr', 'mortgage', 'installment', 'simulate'])) {
      return 'For a mortgage (KPR) simulation, please share the property price in IDR and preferred tenure. Reference rates typically range from 6.5% to 8.0% per year with a 30% standard DP.';
    }
    if (hasAny(['unit', 'available', 'stock'])) {
      return 'We currently have available units across our active Jakarta clusters. Let me know your preferred budget (in IDR) or bedroom count.';
    }
    return 'Thank you for your question. Our AI server is currently busy—please try again shortly or contact our official marketing team via WhatsApp.';
  }

  if (hasAny(['lokasi', 'area', 'jakarta'])) {
    return 'Kami memiliki beberapa pilihan cluster di area strategis Jakarta. Silakan gunakan filter lokasi pada katalog atau sebutkan area Jakarta dan kisaran budget (Rupiah) yang Anda cari.';
  }
  if (hasAny(['kpr', 'hitung', 'simulasi', 'cicilan'])) {
    return 'Untuk simulasi KPR, silakan sebutkan harga properti dalam Rupiah dan tenor yang diinginkan. Acuan bunga KPR saat ini berkisar 6,5%–8,0% per tahun dengan standar DP 30%.';
  }
  if (hasAny(['unit', 'tersedia', 'stok'])) {
    return 'Saat ini tersedia beberapa pilihan tipe unit di katalog utama kami. Silakan sebutkan budget atau jumlah kamar tidur yang Anda butuhkan.';
  }
  return 'Terima kasih atas pertanyaan Anda. Layanan AI sedang sibuk sesaat—silakan coba kirim ulang atau hubungi tim marketing resmi kami melalui WhatsApp.';
};