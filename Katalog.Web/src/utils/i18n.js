const LANG_STORAGE_KEY = 'jakurban_lang';
const ACTIVE_AGENT_STORAGE_KEY = 'jakurban_active_agent_ref';
const ACCOUNTS_STORAGE_KEY = 'jakurban_accounts';

export const DEFAULT_OFFICE_WA = {
  name: 'Tim Marketing JakUrban',
  phoneDisplay: '+62 878 1911 2003',
  phoneNumber: '6287819112003',
  slug: ''
};

export const getLang = () => {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'en' || saved === 'ms' ? saved : 'id';
  } catch {
    return 'id';
  }
};

export const isEn = () => getLang() === 'en';
export const isMs = () => getLang() === 'ms';
export const L = (idText, enText, msText = idText) =>
  isEn() ? enText : isMs() ? msText : idText;

export const setLangAndRefresh = (nextLang) => {
  const normalized = nextLang === 'en' || nextLang === 'ms' ? nextLang : 'id';
  try {
    localStorage.setItem(LANG_STORAGE_KEY, normalized);
  } catch {
    // Abaikan jika storage penuh
  }
  window.location.reload();
};

export const createAgentSlug = (name = '') =>
  String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const normalizeWaNumber = (rawPhone = '') => {
  let digits = String(rawPhone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  } else if (digits.startsWith('8')) {
    digits = '62' + digits;
  }
  return digits;
};

export const formatWaDisplay = (rawPhone = '') => {
  const norm = normalizeWaNumber(rawPhone);
  if (!norm) return DEFAULT_OFFICE_WA.phoneDisplay;
  if (!norm.startsWith('62')) return `+${norm}`;
  const rest = norm.slice(2);
  const p1 = rest.slice(0, 3);
  const p2 = rest.slice(3, 7);
  const p3 = rest.slice(7);
  return ['+62', p1, p2, p3].filter(Boolean).join(' ');
};

/**
 * Membaca parameter ?agent=... atau ?ref=... dari URL saat halaman dibuka,
 * lalu menyimpannya ke Local Storage agar nomor WhatsApp pada PropertyDetail & UnitDetail
 * otomatis menyesuaikan dengan agen pemilik link tersebut.
 */
export const captureAgentFromUrl = () => {
  if (typeof window === 'undefined') return;
  try {
    const params = new URLSearchParams(window.location.search);
    const agentParam = (params.get('agent') || params.get('ref') || '').trim().toLowerCase();

    if (['reset', 'office', 'default'].includes(agentParam)) {
      localStorage.removeItem(ACTIVE_AGENT_STORAGE_KEY);
      return;
    }

    if (agentParam) {
      localStorage.setItem(ACTIVE_AGENT_STORAGE_KEY, agentParam);
    }
  } catch {
    // Abaikan jika URLSearchParams gagal diparse
  }
};

export const getActiveAgentContact = (accountsProp = null) => {
  try {
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const urlAgent = (params?.get('agent') || params?.get('ref') || '').trim().toLowerCase();
    const slugOrId =
      urlAgent && !['reset', 'office', 'default'].includes(urlAgent)
        ? urlAgent
        : localStorage.getItem(ACTIVE_AGENT_STORAGE_KEY);
    if (!slugOrId) return DEFAULT_OFFICE_WA;

    const accounts =
      Array.isArray(accountsProp) && accountsProp.length > 0
        ? accountsProp
        : JSON.parse(localStorage.getItem(ACCOUNTS_STORAGE_KEY) || '[]');

    const matched = accounts.find((acc) => {
      const accSlug = (acc.slug || createAgentSlug(acc.name)).toLowerCase();
      const emailPrefix = String(acc.email || '').split('@')[0].toLowerCase();
      return (
        accSlug === slugOrId ||
        emailPrefix === slugOrId ||
        String(acc.id || '').toLowerCase() === slugOrId
      );
    });

    if (matched && matched.phone) {
      const cleanNum = normalizeWaNumber(matched.phone);
      if (cleanNum) {
        return {
          name: matched.name,
          title: matched.title || 'Property Agent',
          phoneDisplay: formatWaDisplay(cleanNum),
          phoneNumber: cleanNum,
          slug: matched.slug || createAgentSlug(matched.name)
        };
      }
    }
  } catch {
    // Fallback ke nomor kantor
  }
  return DEFAULT_OFFICE_WA;
};

export const buildAgentReferralUrl = (acc) => {
  if (typeof window === 'undefined' || !acc) return '';
  const slug = acc.slug || createAgentSlug(acc.name);
  const baseUrl = window.location.origin + window.location.pathname;
  return `${baseUrl}?agent=${encodeURIComponent(slug)}`;
};

export const translateStatus = (rawStatus = '') => {
  const s = String(rawStatus || '').trim();
  if (isMs()) {
    const mapMs = {
      tersedia: 'Tersedia',
      booking: 'Ditempah',
      terjual: 'Terjual',
      'sold out': 'Terjual',
      sold: 'Terjual',
      indent: 'Pra-Tempah'
    };
    return mapMs[s.toLowerCase()] || s || 'Tersedia';
  }
  if (!isEn()) return s || 'Tersedia';
  const map = {
    tersedia: 'Available',
    booking: 'Reserved',
    terjual: 'Sold Out',
    'sold out': 'Sold Out',
    sold: 'Sold Out',
    indent: 'Pre-Order'
  };
  return map[s.toLowerCase()] || s || 'Available';
};

export const translateJakartaRegion = (rawLocation = '') => {
  const loc = String(rawLocation || '');
  if (!isEn()) return loc;
  return loc
    .replace(/Jakarta Selatan/gi, 'South Jakarta')
    .replace(/Jakarta Pusat/gi, 'Central Jakarta')
    .replace(/Jakarta Barat/gi, 'West Jakarta')
    .replace(/Jakarta Timur/gi, 'East Jakarta')
    .replace(/Jakarta Utara/gi, 'North Jakarta');
};

const DICT = {
  id: {
    activeAgentLabel: 'Agen Pemasaran Resmi:',
    filterSortNewest: 'Terbaru',
    priceUnder500: '< Rp 500jt',
    price500To1B: 'Rp 500jt - 1M',
    price1BTo2B: 'Rp 1M - 2M',
    priceOver2B: '> Rp 2M',
    unitTypeSingle: 'Tipe Unit',
    unitTypePlural: 'Tipe Unit',
    chatNewConv: 'Percakapan Baru',
    chatCheckUnits: 'Cek Unit Tersedia',
    chatCheckUnitsPrompt: 'Tampilkan daftar project dan unit yang tersedia saat ini',
    chatKprSim: 'Simulasi KPR',
    chatKprPrompt: 'Bagaimana simulasi perhitungan cicilan KPR?',
    chatBackCatalog: 'Kembali ke Katalog',
    chatQuickTitle: 'Pertanyaan Cepat',
    chatQuick1Label: 'Rumah 3 Kamar Tidur',
    chatQuick1Prompt: 'Rekomendasi rumah 3 kamar tidur yang masih tersedia',
    chatQuick2Label: 'Area Jakarta Selatan',
    chatQuick2Prompt: 'Project properti di area Jakarta Selatan',
    chatQuick3Label: 'Hunian Keluarga Muda',
    chatQuick3Prompt: 'Ada hunian ramah kantong untuk keluarga muda?',
    chatPrivateSession: 'Sesi Privat',
    chatExit: 'Keluar',
    chatCalcKpr: 'Hitung KPR',
    chatViewUnit: 'Lihat Unit',
    chatThinking: 'Berpikir...',
    chatPlaceholder: 'Tanyakan lokasi, tipe unit, luas tanah, atau simulasi KPR...',
    chatDisclaimer: 'Setiap sesi menggunakan UUID unik agar percakapan anda tetap privat dan faktual.',
    chatGreeting: 'Selamat datang di JakHome! Saya dapat membantu Anda menemukan hunian impian di Jakarta beserta simulasi KPR dan ketersediaan unit terbaru.',
    footerTagline: 'Partner terpercaya dalam menemukan hunian impian Anda di Jakarta. Menghadirkan properti eksklusif dengan transparansi dan kualitas terbaik.',
    footerCompany: 'Perusahaan',
    footerAbout: 'Tentang Kami',
    footerContact: 'Hubungi Kami',
    footerServices: 'Layanan',
    footerKprCalc: 'Kalkulator KPR',
    footerGuide: 'Panduan Beli Rumah',
    footerTerms: 'Syarat & Ketentuan',
    footerPrivacy: 'Kebijakan Privasi',
    footerContactHeading: 'Kontak Kami',
    navCatalog: 'Katalog',
    navDashboard: 'Dashboard',
    navSignIn: 'Portal Agen',
    navSignOut: 'Keluar',
    heroTitle: 'Temukan Hunian Modern Impian Anda di Jakarta',
    heroSubtitle: 'Katalog resmi terpusat dengan asisten AI pintar 24/7 untuk membantu Anda memilih properti dan simulasi KPR secara akurat.',
    searchPlaceholder: 'Cari berdasarkan lokasi, nama cluster, atau tipe rumah...',
    searchBtn: 'Cari Properti',
    propertyListTitle: 'Daftar Properti',
    searchResultFor: 'Hasil pencarian:',
    resetSearch: 'Reset Pencarian',
    noPropertyFound: 'Tidak ada properti ditemukan',
    noPropertySub: 'Coba ubah filter atau kata kunci pencarian Anda.',
    filterLocation: 'Lokasi:',
    filterAllLocations: 'Semua Lokasi',
    filterSort: 'Urutkan:',
    filterSortDefault: 'Paling Relevan',
    filterSortLowest: 'Harga Terendah',
    filterSortHighest: 'Harga Tertinggi',
    filterPrice: 'Rentang Harga:',
    filterAllPrices: 'Semua',
    backToCatalog: 'Kembali ke Katalog',
    backToProject: 'Kembali ke',
    bedsLabel: 'Kamar Tidur',
    bathsLabel: 'Kamar Mandi',
    carportLabel: 'Carport',
    landAreaLabel: 'm² Luas Tanah',
    buildAreaLabel: 'm² Luas Bangunan',
    electricityLabel: 'VA Listrik',
    propDescHeading: 'Deskripsi Properti & Kawasan',
    unitDescHeading: 'Spesifikasi & Deskripsi Unit',
    unitChoicesHeading: 'Pilihan Unit',
    unitChoicesSub: 'tipe unit terdaftar di',
    unitChoicesClickHint: 'klik unit untuk melihat foto & detail',
    tablePhoto: 'Foto',
    tableUnit: 'Unit',
    tableLand: 'Luas Tanah',
    tableStatus: 'Status',
    tablePrice: 'Harga',
    viewUnitDetail: 'Lihat Detail Unit',
    prevBtn: 'Sebelumnya',
    nextBtn: 'Berikutnya',
    photoLabel: 'Foto',
    videoLabel: 'Video',
    ofLabel: 'dari',
    mapHeadingProp: 'Lokasi Properti',
    mapHeadingUnit: 'Lokasi Unit & Kawasan',
    openInGmaps: 'Buka di Google Maps',
    contactUs: 'Hubungi Kami',
    askJakBtn: 'Tanya Jak (AI)',
    askKprBtn: 'Tanya AI Simulasi KPR',
    kprTitle: 'Simulasi KPR',
    kprBankSubtitle: 'Kalkulator Estimasi Pembiayaan Properti',
    kprSelectUnitLabel: 'Pilih Tipe Unit',
    kprPropertyPrice: 'Harga Properti',
    kprDownPayment: 'Uang Muka (DP)',
    kprMinDpHint: 'Kebijakan perusahaan: standar DP 30%',
    kprProgramLabel: 'Pilihan Program KPR',
    kprTenorLabel: 'Jangka Waktu (Tenor)',
    kprYears: 'Tahun',
    kprSimulateBtn: 'Simulasikan',
    kprResultHeading: 'Hasil Estimasi Angsuran KPR',
    kprMonthlyInstallment: 'Estimasi Angsuran / Bulan',
    kprLoanAmount: 'Pokok Pinjaman (Plafon KPR)',
    kprDpAmount: 'Total Uang Muka (DP)',
    kprInterestRate: 'Suku Bunga Acuan',
    kprDisclaimerBold: 'Disclaimer',
    kprDisclaimerText: 'Hasil di atas merupakan angka estimasi. Hubungi agen pemasaran kami untuk perhitungan bank rekanan lebih lanjut.',
    logoutConfirmTitle: 'Konfirmasi Keluar Sesi',
    logoutConfirmDesc: 'Apakah Anda yakin ingin keluar?',
    cancelBtn: 'Batal',
    confirmLogoutBtn: 'Ya, Keluar Sesi',
    loginModalClose: 'Tutup',
    loginTitle: 'Portal Agen & Admin',
    loginSubtitle: 'Masuk menggunakan kredensial resmi agen atau administrator terdaftar.',
    loginEmailLabel: 'Email Resmi',
    loginEmailPlaceholder: 'nama@jakurban.com',
    loginEmailInvalid: 'Gunakan format email valid (contoh: nama@jakurban.com)',
    loginEmailNotFound: 'Email ini tidak terdaftar sebagai agen atau administrator.',
    loginEmailValid: 'Format email valid',
    loginPasswordLabel: 'Kata Sandi',
    loginPasswordLocked: 'Masukkan email valid terlebih dahulu',
    loginPasswordPlaceholder: 'Masukkan kata sandi',
    loginPasswordInvalid: 'Kata sandi tidak sesuai. Silakan periksa kembali.',
    loginSubmitBtn: 'Masuk ke Dashboard',
    loginPublicNote: 'Pengunjung umum tidak perlu masuk untuk melihat katalog atau berkonsultasi.'
  },
  en: {
    filterSortNewest: 'Newest',
    priceUnder500: '< IDR 500M',
    price500To1B: 'IDR 500M - 1B',
    price1BTo2B: 'IDR 1B - 2B',
    priceOver2B: '> IDR 2B',
    unitTypeSingle: 'Unit Type',
    unitTypePlural: 'Unit Types',
    chatNewConv: 'New Conversation',
    chatCheckUnits: 'Available Units',
    chatCheckUnitsPrompt: 'Show me all currently available projects and units in English',
    chatKprSim: 'Mortgage Simulation',
    chatKprPrompt: 'How does the mortgage (KPR) installment simulation work?',
    chatBackCatalog: 'Back to Catalog',
    chatQuickTitle: 'Quick Questions',
    chatQuick1Label: '3-Bedroom Homes',
    chatQuick1Prompt: 'Recommend available 3-bedroom homes in Jakarta',
    chatQuick2Label: 'South Jakarta Area',
    chatQuick2Prompt: 'Show property projects in South Jakarta',
    chatQuick3Label: 'Starter Family Homes',
    chatQuick3Prompt: 'Are there budget-friendly homes for young families?',
    chatPrivateSession: 'Private Session',
    chatExit: 'Close',
    chatCalcKpr: 'Estimate KPR',
    chatViewUnit: 'View Unit',
    chatThinking: 'Thinking...',
    chatPlaceholder: 'Ask about locations, unit types, land area, or mortgage estimates...',
    chatDisclaimer: 'Each session uses a unique UUID to keep your conversation private and factual.',
    chatGreeting: 'Welcome to JakHome! I can help you find your ideal home in Jakarta along with mortgage (KPR) estimates and real-time unit availability.',
    footerTagline: 'Your trusted partner in finding modern homes across Jakarta. Curated properties with full transparency and verified legal titles.',
    footerCompany: 'Company',
    footerAbout: 'About Us',
    footerContact: 'Contact Us',
    footerServices: 'Services',
    footerKprCalc: 'Mortgage Calculator',
    footerGuide: 'Home Buying Guide',
    footerTerms: 'Terms & Conditions',
    footerPrivacy: 'Privacy Policy',
    footerContactHeading: 'Contact Us',
    navCatalog: 'Catalog',
    navDashboard: 'Dashboard',
    navSignIn: 'Agent Portal',
    navSignOut: 'Log Out',
    heroTitle: 'Discover Your Dream Modern Home in Jakarta',
    heroSubtitle: 'Official centralized property catalog powered by a 24/7 RAG AI Assistant for instant unit specs and mortgage simulations.',
    searchPlaceholder: 'Search by location, cluster name, or unit type...',
    searchBtn: 'Search Properties',
    propertyListTitle: 'Property Listings',
    searchResultFor: 'Search results for:',
    resetSearch: 'Reset Search',
    noPropertyFound: 'No properties found',
    noPropertySub: 'Try adjusting your filters or search keywords.',
    filterLocation: 'Location:',
    filterAllLocations: 'All Locations',
    filterSort: 'Sort By:',
    filterSortDefault: 'Most Relevant',
    filterSortLowest: 'Lowest Price',
    filterSortHighest: 'Highest Price',
    filterPrice: 'Price Range:',
    filterAllPrices: 'All',
    backToCatalog: 'Back to Catalog',
    backToProject: 'Back to',
    bedsLabel: 'Bedrooms',
    bathsLabel: 'Bathrooms',
    carportLabel: 'Carport',
    landAreaLabel: 'm² Land Area',
    buildAreaLabel: 'm² Building Area',
    electricityLabel: 'VA Electricity',
    propDescHeading: 'Property & Area Description',
    unitDescHeading: 'Unit Specifications & Description',
    unitChoicesHeading: 'Available Unit Types',
    unitChoicesSub: 'unit types registered in',
    unitChoicesClickHint: 'click a unit to view photos & details',
    tablePhoto: 'Photo',
    tableUnit: 'Unit',
    tableLand: 'Land Area',
    tableStatus: 'Status',
    tablePrice: 'Price',
    viewUnitDetail: 'View Unit Details',
    prevBtn: 'Previous',
    nextBtn: 'Next',
    photoLabel: 'Photo',
    videoLabel: 'Video',
    ofLabel: 'of',
    mapHeadingProp: 'Property Location',
    mapHeadingUnit: 'Unit & Cluster Location',
    openInGmaps: 'Open in Google Maps',
    contactUs: 'Contact Us',
    activeAgentLabel: 'Official Marketing Agent:',
    askJakBtn: 'Ask Jak (AI)',
    askKprBtn: 'Ask AI Mortgage Plan',
    kprTitle: 'Mortgage Simulation (KPR)',
    kprBankSubtitle: 'Property Financing Estimation Calculator',
    kprSelectUnitLabel: 'Select Unit Type',
    kprPropertyPrice: 'Property Price',
    kprDownPayment: 'Down Payment (DP)',
    kprMinDpHint: 'Company policy: 30% standard DP',
    kprProgramLabel: 'Mortgage Program Option',
    kprTenorLabel: 'Loan Tenure (Tenor)',
    kprYears: 'Years',
    kprSimulateBtn: 'Calculate Simulation',
    kprResultHeading: 'Estimated Mortgage Breakdown',
    kprMonthlyInstallment: 'Estimated Monthly Payment',
    kprLoanAmount: 'Principal Loan Amount',
    kprDpAmount: 'Total Down Payment (DP)',
    kprInterestRate: 'Applied Interest Rate',
    kprDisclaimerBold: 'Disclaimer',
    kprDisclaimerText: 'The figures above are estimates only. Contact us for official partner bank calculations.',
    logoutConfirmTitle: 'Confirm Sign Out',
    logoutConfirmDesc: 'Are you sure you want to sign out?',
    cancelBtn: 'Cancel',
    confirmLogoutBtn: 'Yes, Sign Out',
    loginModalClose: 'Close',
    loginTitle: 'Agent & Admin Portal',
    loginSubtitle: 'Sign in with your authorized agent or administrator credentials.',
    loginEmailLabel: 'Work Email',
    loginEmailPlaceholder: 'name@jakurban.com',
    loginEmailInvalid: 'Enter a valid email address (e.g. name@jakurban.com)',
    loginEmailNotFound: 'This email is not registered as an agent or administrator.',
    loginEmailValid: 'Valid email format',
    loginPasswordLabel: 'Password',
    loginPasswordLocked: 'Enter a valid email first to unlock',
    loginPasswordPlaceholder: 'Enter your password',
    loginPasswordInvalid: 'Incorrect password. Please check and try again.',
    loginSubmitBtn: 'Sign In to Dashboard', 
    loginPublicNote: 'Public visitors do not need an account to browse listings or consult.'
  },
  ms: {
    activeAgentLabel: 'Ejen Pemasaran Rasmi:',
    filterSortNewest: 'Terkini',
    priceUnder500: '< Rp 500 Juta',
    price500To1B: 'Rp 500 Juta - 1B',
    price1BTo2B: 'Rp 1B - 2B',
    priceOver2B: '> Rp 2B',
    unitTypeSingle: 'Jenis Unit',
    unitTypePlural: 'Jenis Unit',
    chatNewConv: 'Perbualan Baharu',
    chatCheckUnits: 'Semak Unit Tersedia',
    chatCheckUnitsPrompt: 'Tunjukkan senarai projek dan unit yang tersedia sekarang dalam Bahasa Melayu',
    chatKprSim: 'Simulasi Pembiayaan',
    chatKprPrompt: 'Bagaimanakah pengiraan ansuran bulanan pembiayaan perumahan (KPR)?',
    chatBackCatalog: 'Kembali ke Katalog',
    chatQuickTitle: 'Soalan Pantas',
    chatQuick1Label: 'Rumah 3 Bilik Tidur',
    chatQuick1Prompt: 'Cadangkan rumah 3 bilik tidur yang masih tersedia di Jakarta',
    chatQuick2Label: 'Kawasan Jakarta Selatan',
    chatQuick2Prompt: 'Senarai projek hartanah di kawasan Jakarta Selatan',
    chatQuick3Label: 'Rumah Keluarga Muda',
    chatQuick3Prompt: 'Adakah rumah mampu milik untuk keluarga muda dalam anggaran RM?',
    chatPrivateSession: 'Sesi Peribadi',
    chatExit: 'Tutup',
    chatCalcKpr: 'Kira Ansuran',
    chatViewUnit: 'Lihat Unit',
    chatThinking: 'Sedang berfikir...',
    chatPlaceholder: 'Tanya lokasi, jenis unit, keluasan tanah, anggaran RM, atau ansuran...',
    chatDisclaimer: 'Setiap sesi menggunakan UUID unik agar perbualan anda kekal peribadi dan tepat.',
    chatGreeting: 'Selamat datang ke JakHome! Saya sedia membantu anda mencari kediaman idaman di Jakarta berserta anggaran mata wang semasa, simulasi pembiayaan (KPR), dan status unit terkini.',
    footerTagline: 'Rakan dipercayai dalam mencari kediaman idaman anda di Jakarta. Membawakan hartanah eksklusif dengan ketelusan penuh dan kualiti terbaik.',
    footerCompany: 'Syarikat',
    footerAbout: 'Tentang Kami',
    footerContact: 'Hubungi Kami',
    footerServices: 'Perkhidmatan',
    footerKprCalc: 'Kalkulator Pembiayaan',
    footerGuide: 'Panduan Beli Rumah',
    footerTerms: 'Terma & Syarat',
    footerPrivacy: 'Dasar Privasi',
    footerContactHeading: 'Hubungi Kami',
    navCatalog: 'Katalog',
    navDashboard: 'Dashboard',
    navSignIn: 'Portal Ejen',
    navSignOut: 'Log Keluar',
    heroTitle: 'Temui Kediaman Moden Idaman Anda di Jakarta',
    heroSubtitle: 'Katalog hartanah berpusat rasmi dengan pembantu AI pintar 24/7 untuk membantu anda memilih rumah dan mengira anggaran pembiayaan dengan tepat.',
    searchPlaceholder: 'Cari mengikut lokasi, nama projek, atau jenis rumah...',
    searchBtn: 'Cari Hartanah',
    propertyListTitle: 'Senarai Hartanah',
    searchResultFor: 'Hasil carian:',
    resetSearch: 'Set Semula Carian',
    noPropertyFound: 'Tiada hartanah ditemui',
    noPropertySub: 'Cuba ubah penapis atau kata kunci carian anda.',
    filterLocation: 'Lokasi:',
    filterAllLocations: 'Semua Lokasi',
    filterSort: 'Susun:',
    filterSortDefault: 'Paling Relevan',
    filterSortLowest: 'Harga Terendah',
    filterSortHighest: 'Harga Tertinggi',
    filterPrice: 'Julat Harga:',
    filterAllPrices: 'Semua',
    backToCatalog: 'Kembali ke Katalog',
    backToProject: 'Kembali ke',
    bedsLabel: 'Bilik Tidur',
    bathsLabel: 'Bilik Air',
    carportLabel: 'Parkir Kereta',
    landAreaLabel: 'm² Keluasan Tanah',
    buildAreaLabel: 'm² Keluasan Binaan',
    electricityLabel: 'VA Elektrik',
    propDescHeading: 'Penerangan Hartanah & Kawasan',
    unitDescHeading: 'Spesifikasi & Penerangan Unit',
    unitChoicesHeading: 'Pilihan Unit',
    unitChoicesSub: 'jenis unit berdaftar di',
    unitChoicesClickHint: 'klik unit untuk melihat foto & butiran',
    tablePhoto: 'Foto',
    tableUnit: 'Unit',
    tableLand: 'Keluasan Tanah',
    tableStatus: 'Status',
    tablePrice: 'Harga',
    viewUnitDetail: 'Lihat Butiran Unit',
    prevBtn: 'Sebelumnya',
    nextBtn: 'Seterusnya',
    photoLabel: 'Foto',
    videoLabel: 'Video',
    ofLabel: 'daripada',
    mapHeadingProp: 'Lokasi Hartanah',
    mapHeadingUnit: 'Lokasi Unit & Kawasan',
    openInGmaps: 'Buka di Google Maps',
    contactUs: 'Hubungi Kami',
    askJakBtn: 'Tanya Jak (AI)',
    askKprBtn: 'Tanya AI Simulasi Ansuran',
    kprTitle: 'Simulasi Pembiayaan (KPR)',
    kprBankSubtitle: 'Kalkulator Anggaran Pembiayaan Hartanah',
    kprSelectUnitLabel: 'Pilih Jenis Unit',
    kprPropertyPrice: 'Harga Hartanah',
    kprDownPayment: 'Wang Pendahuluan (DP)',
    kprMinDpHint: 'Polisi syarikat: DP standard 30%',
    kprProgramLabel: 'Pilihan Program Pembiayaan',
    kprTenorLabel: 'Tempoh Pinjaman',
    kprYears: 'Tahun',
    kprSimulateBtn: 'Kira Simulasi',
    kprResultHeading: 'Hasil Anggaran Ansuran Bulanan',
    kprMonthlyInstallment: 'Anggaran Ansuran / Bulan',
    kprLoanAmount: 'Jumlah Pinjaman',
    kprDpAmount: 'Jumlah Wang Pendahuluan (DP)',
    kprInterestRate: 'Kadar Faedah Rujukan',
    kprDisclaimerBold: 'Penafian',
    kprDisclaimerText: 'Angka di atas adalah anggaran sahaja. Hubungi ejen pemasaran kami untuk pengiraan rasmi bank rakan kongsi.',
    logoutConfirmTitle: 'Sahkan Log Keluar',
    logoutConfirmDesc: 'Adakah anda pasti mahu log keluar?',
    cancelBtn: 'Batal',
    confirmLogoutBtn: 'Ya, Log Keluar',
    loginModalClose: 'Tutup',
    loginTitle: 'Portal Ejen & Admin',
    loginSubtitle: 'Log masuk menggunakan akaun rasmi ejen atau pentadbir berdaftar.',
    loginEmailLabel: 'E-mel Rasmi',
    loginEmailPlaceholder: 'nama@jakurban.com',
    loginEmailInvalid: 'Gunakan format e-mel sah (contoh: nama@jakurban.com)',
    loginEmailNotFound: 'E-mel ini tidak berdaftar sebagai ejen atau pentadbir.',
    loginEmailValid: 'Format e-mel sah',
    loginPasswordLabel: 'Kata Laluan',
    loginPasswordLocked: 'Masukkan e-mel sah terlebih dahulu',
    loginPasswordPlaceholder: 'Masukkan kata laluan',
    loginPasswordInvalid: 'Kata laluan tidak sepadan. Sila semak semula.',
    loginSubmitBtn: 'Masuk ke Dashboard',
    loginPublicNote: 'Pelawat awam tidak perlu log masuk untuk melihat katalog atau berunding dengan AI.'
  }
};

export const t = (key) => {
  const lang = getLang();
  return DICT[lang]?.[key] ?? DICT.id[key] ?? key;
};