import { createStore } from 'solid-js/store';
import { createSignal, createMemo, createEffect, onMount, onCleanup, For, Show } from 'solid-js';
import Navbar from './components/common/Navbar';
import LoginModal from './components/common/LoginModal';
import Hero from './components/catalog/Hero';
import { Icons } from './components/common/Icons';
import Footer from './components/common/Footer';
import PropertyCard from './components/catalog/PropertyCard';
import PropertyDetail from './views/PropertyDetail';
import Dashboard from './views/Dashboard';
import Chatbot from './views/Chatbot';
import FilterBar from './components/catalog/FilterBar';
import UnitDetail from './views/UnitDetail';
import { apiService, computeProjectSummary } from './services/api';
import TrustHeroSlides from './components/catalog/TrustHeroSlides';
import ModernShowcaseSection from './components/catalog/ModernShowcaseSection';
import { captureAgentFromUrl, t } from './utils/i18n';
import PromoPopup from './components/catalog/PromoPopup';
import JakMascotTrigger from './components/common/JakMascotTrigger';
import { getCurrency, getRates } from './utils/currency';
import {
  DEFAULT_HOMEPAGE_CONFIG,
  HOMEPAGE_STORAGE_KEY,
  mergeHomepageConfig
} from './constants/homepageDefault';

const DEFAULT_ACCOUNTS = [
  {
    id: 'usr-super-1',
    name: 'Super Admin (Owner)',
    email: 'super@jakurban.com',
    password: '123',
    phone: '6287819112003',
    slug: 'owner',
    role: 'SUPER_ADMIN',
    title: 'Principal / Super Admin',
    createdAt: '01 Okt 2026, 09:00'
  },
  {
    id: 'usr-admin-1',
    name: 'Andi Pratama',
    email: 'admin@jakurban.com',
    password: '123',
    phone: '6281298765432',
    slug: 'andi-pratama',
    role: 'ADMIN',
    title: 'Senior Property Agent',
    createdAt: '05 Okt 2026, 10:30'
  }
];

const INITIAL_CLUSTERS = [
  computeProjectSummary({
    id: 'proj-setiabudi',
    name: 'Cluster Setiabudi',
    location: 'Kec. Setiabudi, Jakarta Selatan',
    electricity: 2200,
    description: 'Hunian terjangkau di daerah Jakarta Selatan, terintegrasi dengan sistem smart home dan dekat akses MRT/LRT.',
    photos: [
      'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1600566753376-12c8ab7fb75b?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1600585154526-990dced4db0d?auto=format&fit=crop&w=1200&q=80'
    ],
    videos: [],
    units: [
      {
        id: 'u-101',
        name: 'Tipe Sapphire 72/90',
        rawPrice: 900000000,
        beds: 2,
        baths: 1,
        carport: 1,
        landArea: 90,
        buildArea: 72,
        status: 'Tersedia',
        description: 'Tipe compact modern 2 lantai untuk keluarga muda.',
        photos: ['https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80']
      },
      {
        id: 'u-102',
        name: 'Tipe Emerald 110/120',
        rawPrice: 1350000000,
        beds: 3,
        baths: 2,
        carport: 2,
        landArea: 120,
        buildArea: 110,
        status: 'Tersedia',
        description: 'Tipe sudut 2 lantai dengan smart door lock dan taman belakang luas.',
        photos: ['https://images.unsplash.com/photo-1600566753376-12c8ab7fb75b?auto=format&fit=crop&w=1200&q=80']
      }
    ]
  }),
  computeProjectSummary({
    id: 'proj-menteng',
    name: 'Cluster Menteng',
    location: 'Kec. Menteng, Jakarta Pusat',
    electricity: 3500,
    description: 'Residensial premium di kawasan elite Menteng, dekat dengan fasilitas diplomatik dan pusat pemerintahan.',
    photos: [
      'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80'
    ],
    videos: [],
    units: [
      {
        id: 'u-201',
        name: 'Tipe Sovereign 180/200',
        rawPrice: 2500000000,
        beds: 4,
        baths: 3,
        carport: 2,
        landArea: 200,
        buildArea: 180,
        status: 'Tersedia',
        description: 'Hunian mewah 2 lantai dengan private courtyard.',
        photos: ['https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=1200&q=80']
      },
      {
        id: 'u-202',
        name: 'Tipe Grand Ambassador 250/280',
        rawPrice: 3800000000,
        beds: 5,
        baths: 4,
        carport: 3,
        landArea: 280,
        buildArea: 250,
        status: 'Booking',
        description: 'Tipe flagship 3 lantai dengan private lift dan kolam renang.',
        photos: ['https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80']
      }
    ]
  }),
  computeProjectSummary({
    id: 'proj-kemang',
    name: 'Cluster Kemang',
    location: 'Kec. Mampang Prapatan, Jakarta Selatan',
    electricity: 2200,
    description: 'Hunian modern di area Kemang yang terkenal dengan gaya hidup kosmopolitan dan sekolah internasional.',
    photos: [
      'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1600573472592-401b489a3cdc?auto=format&fit=crop&w=1200&q=80'
    ],
    videos: [],
    units: [
      {
        id: 'u-301',
        name: 'Tipe Botanica 110/150',
        rawPrice: 1200000000,
        beds: 3,
        baths: 2,
        carport: 1,
        landArea: 150,
        buildArea: 110,
        status: 'Tersedia',
        description: 'Konsep tropis modern dengan sirkulasi udara silang.',
        photos: ['https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80']
      },
      {
        id: 'u-302',
        name: 'Tipe Casavera 145/180',
        rawPrice: 1750000000,
        beds: 4,
        baths: 3,
        carport: 2,
        landArea: 180,
        buildArea: 145,
        status: 'Tersedia',
        description: 'Dilengkapi rooftop garden dan garasi 2 mobil.',
        photos: ['https://images.unsplash.com/photo-1600573472592-401b489a3cdc?auto=format&fit=crop&w=1200&q=80']
      }
    ]
  })
];

const DEFAULT_ANALYTICS = {
  catalogViews: 0,
  chatQuestionsCount: 0,
  projectClicks: {},
  unitClicks: {}
};

const VISIT_SESSION_KEY = 'jakurban_visitor_session_counted';

const loadStored = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const createStoredSignal = (key, fallback, { removeWhenNull = false } = {}) => {
  const [state, setState] = createSignal(loadStored(key, fallback));
  const update = (nextVal) => {
    const resolved = typeof nextVal === 'function' ? nextVal(state()) : nextVal;
    setState(resolved);
    try {
      if (removeWhenNull && (resolved === null || resolved === undefined)) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(resolved));
      }
    } catch {
      // Abaikan jika ukuran melebihi kuota cache lokal
    }
  };
  return [state, update];
};

const formatTimestampId = (date = new Date()) =>
  `${date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  })}, ${date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;

const scrollToTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });

function App() {
  const [currentUser, setCurrentUser] = createStoredSignal('jakurban_current_user', null, { removeWhenNull: true });
  const [user, setUser] = createStoredSignal('jakurban_user_role', null, { removeWhenNull: true });
  // Hapus sisa data sensitif lama dari localStorage pengunjung jika masih tertinggal
  try { localStorage.removeItem('jakurban_accounts'); } catch {}
  const [accounts, updateAccounts] = createSignal([]);
  const [publicAgents, setPublicAgents] = createSignal([]);
  const [isLoggingIn, setIsLoggingIn] = createSignal(false);
  const [activityLogs, setActivityLogs] = createSignal([]);
  const [analytics, setAnalytics] = createSignal(DEFAULT_ANALYTICS);
  const loadAdminTelemetry = async () => {
    if (!isAdmin()) return;
    try {
      const [logsData, analyticsData] = await Promise.all([
        apiService.getActivityLogs?.().catch(() => null),
        apiService.getAnalytics?.().catch(() => null)
      ]);
      if (Array.isArray(logsData)) setActivityLogs(logsData);
      if (analyticsData && typeof analyticsData === 'object') setAnalytics(analyticsData);
    } catch {
      // Abaikan jika koneksi sedang terputus
    }
  };
  const [homepageConfig, setHomepageConfig] = createStoredSignal(
    HOMEPAGE_STORAGE_KEY,
    DEFAULT_HOMEPAGE_CONFIG
  );
  const handleSaveHomepageConfig = async (nextConfig) => {
    const merged = mergeHomepageConfig(nextConfig);
    setHomepageConfig(merged);
    await apiService.saveSiteConfig(merged);
  };
  const [view, setViewStorage] = createStoredSignal('jakurban_active_view', 'catalog');
  const [selectedPropertyId, setSelectedPropertyId] = createStoredSignal('jakurban_selected_property_id', null, { removeWhenNull: true });
  const [selectedUnitId, setSelectedUnitId] = createStoredSignal('jakurban_selected_unit_id', null, { removeWhenNull: true });

  const [showLogin, setShowLogin] = createSignal(false);
  const [loginError, setLoginError] = createSignal('');
  const [showLogoutModal, setShowLogoutModal] = createSignal(false);
  const [loginForm, setLoginForm] = createStore({ email: '', password: '' });
  const [clusters, setClustersState] = createSignal(
    loadStored('jakurban_cached_clusters', INITIAL_CLUSTERS).map(computeProjectSummary)
  );
  const [searchQuery, setSearchQuery] = createSignal('');
  const [filters, setFilters] = createSignal({ location: '', priceRange: '', sort: '' });
  const [pendingChatPrompt, setPendingChatPrompt] = createSignal('');
  const [isChatOpen, setIsChatOpen] = createSignal(false);
  const [isChatFullscreen, setIsChatFullscreen] = createSignal(false);

  const openChatWidget = ({ fullscreen = false } = {}) => {
    setIsChatOpen(true);
    setIsChatFullscreen(fullscreen);
  };

  const closeChat = () => {
    setIsChatOpen(false);
    setIsChatFullscreen(false);
  };

  let chatWidgetRef;

  // Tutup otomatis saat user klik di mana saja di luar widget (khusus mode widget kecil)
  createEffect(() => {
    if (!isChatOpen() || isChatFullscreen()) return;

    const handleOutsideClick = (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      const clickedInsideWidget =
        (chatWidgetRef && path.includes(chatWidgetRef)) ||
        chatWidgetRef?.contains(e.target);

      // Abaikan jika klik terjadi di dalam widget atau pada tombol pembuka chat AI
      if (
        clickedInsideWidget ||
        e.target?.closest?.('.chatbot-trigger, .contact-ai-btn, .promo-popup-cta')
      ) {
        return;
      }

      closeChat();
    };

    // Tunda 1 tick agar klik yang baru saja membuka widget tidak langsung menutupnya
    const attachTimer = setTimeout(() => {
      document.addEventListener('click', handleOutsideClick);
    }, 0);

    onCleanup(() => {
      clearTimeout(attachTimer);
      document.removeEventListener('click', handleOutsideClick);
    });
  });

  // Kunci scroll halaman belakang hanya saat chatbot dalam mode Full Screen
  createEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.style.overflow = isChatOpen() && isChatFullscreen() ? 'hidden' : '';
  });

  const hasServerSessionToken = () => {
    const token = String(currentUser()?.sessionToken || '').trim();
    return Boolean(token && !token.startsWith('local-'));
  };

  /* Memeriksa apakah pengguna aktif memiliki sesi token server yang sah + otoritas Admin/Super Admin. */
  const isAdmin = () =>
    hasServerSessionToken() &&
    ['ADMIN', 'SUPER_ADMIN'].includes(currentUser()?.role);

  const isPublicView = () => view() !== 'chatbot' && view() !== 'dashboard';

  const setClusters = (nextClusters) => {
    const resolved = typeof nextClusters === 'function' ? nextClusters(clusters()) : nextClusters;
    const normalized = (resolved || []).map(computeProjectSummary);
    setClustersState(normalized);
    try {
      localStorage.setItem('jakurban_cached_clusters', JSON.stringify(normalized));
    } catch {
      try {
        const lightCache = normalized.map((p) => ({
          ...p,
          videos: (p.videos || []).filter((v) => !String(v).startsWith('data:video/'))
        }));
        localStorage.setItem('jakurban_cached_clusters', JSON.stringify(lightCache));
      } catch {
        // Abaikan jika localStorage penuh
      }
    }
  };

  let isHandlingPopState = false;

  const buildUrlHash = (targetView, propId, unitId) => {
    if (targetView === 'detail' && propId) return `#detail/${encodeURIComponent(propId)}`;
    if (targetView === 'unit-detail' && propId && unitId) {
      return `#unit/${encodeURIComponent(propId)}/${encodeURIComponent(unitId)}`;
    }
    if (targetView === 'dashboard') return `${window.location.pathname}#dashboard`;
    if (targetView === 'chatbot') return '#chatbot';
    return window.location.pathname + window.location.search;
  };

  const parseUrlHash = (hashStr = window.location.hash) => {
    const raw = String(hashStr || '').replace(/^#\/?/, '').trim();
    if (!raw) return null;
    const parts = raw.split('/').map((p) => decodeURIComponent(p));
    if (parts[0] === 'detail' && parts[1]) {
      return { view: 'detail', propertyId: parts[1], unitId: null };
    }
    if (parts[0] === 'unit' && parts[1] && parts[2]) {
      return { view: 'unit-detail', propertyId: parts[1], unitId: parts[2] };
    }
    if (parts[0] === 'dashboard') {
      return { view: 'dashboard', propertyId: null, unitId: null };
    }
    if (parts[0] === 'chatbot') {
      return { view: 'chatbot', propertyId: null, unitId: null };
    }
    return null;
  };

  const setSelectedProperty = (prop) => setSelectedPropertyId(prop?.id ?? null);
  const setSelectedUnit = (unit) => setSelectedUnitId(unit?.id ?? unit?.name ?? null);

  const setView = (nextView, { replace = false } = {}) => {
    if (nextView === 'dashboard') {
      localStorage.setItem('jakurban_dashboard_tab', 'analytics');
    }
    setViewStorage(nextView);

    if (!isHandlingPopState && typeof window !== 'undefined') {
      const stateObj = {
        view: nextView,
        propertyId: selectedPropertyId(),
        unitId: selectedUnitId()
      };
      const targetUrl = buildUrlHash(nextView, stateObj.propertyId, stateObj.unitId);
      const currentState = window.history.state;

      const isSameState =
        currentState &&
        currentState.view === stateObj.view &&
        String(currentState.propertyId ?? '') === String(stateObj.propertyId ?? '') &&
        String(currentState.unitId ?? '') === String(stateObj.unitId ?? '');

      if (replace || !currentState) {
        window.history.replaceState(stateObj, '', targetUrl);
      } else if (!isSameState) {
        window.history.pushState(stateObj, '', targetUrl);
      }
    }
  };

  const publicClusters = createMemo(() => {
    getCurrency();
    getRates();
    return (clusters() || []).map((c) =>
      computeProjectSummary(c, { useSelectedCurrency: true })
    );
  });

  const selectedProperty = createMemo(() => {
    const list = publicClusters() || [];
    const targetId = selectedPropertyId();
    if (!targetId) return list[0] || null;
    return list.find((p) => String(p.id) === String(targetId)) || list[0] || null;
  });

  const selectedUnit = createMemo(() => {
    const units = selectedProperty()?.units || [];
    const targetUnitId = selectedUnitId();
    if (!targetUnitId) return units[0] || null;
    return (
      units.find(
        (u) => String(u.id) === String(targetUnitId) || String(u.name) === String(targetUnitId)
      ) ||
      units[0] ||
      null
    );
  });

  createEffect(() => {
    if (view() === 'dashboard' && !isAdmin()) {
      setView('catalog');
    }
  });

  // Hanya catat kunjungan jika user BUKAN Admin/Super Admin dan belum dihitung pada sesi tab ini
  const recordVisitorCatalogView = () => {
    if (isAdmin()) return;
    if (view() === 'dashboard') return;
    try {
      if (sessionStorage.getItem(VISIT_SESSION_KEY)) return;
      sessionStorage.setItem(VISIT_SESSION_KEY, '1');
    } catch {
      // Abaikan jika sessionStorage diblokir browser
    }
    apiService.trackMetric?.('CATALOG_VIEW');
  };

  onMount(async () => {
    // Tangkap parameter referral agent (?agent=...) dari URL jika ada
    captureAgentFromUrl();
    apiService.initExchangeRates();

    // Prioritaskan deep-link dari URL hash (#detail/..., #unit/.../..., #chatbot, #dashboard) jika ada
    const urlParams = new URLSearchParams(window.location.search);
    const hasAgentParam = Boolean((urlParams.get('agent') || urlParams.get('ref') || '').trim());

    const hashRoute = parseUrlHash();
    if (hashRoute) {
      if (hashRoute.view === 'chatbot') {
        setViewStorage('catalog');
        setIsChatOpen(true);
        setIsChatFullscreen(true);
      } else {
        if (hashRoute.propertyId) setSelectedPropertyId(hashRoute.propertyId);
        if (hashRoute.unitId) setSelectedUnitId(hashRoute.unitId);
        const targetHashView =
          hashRoute.view === 'dashboard' && !isAdmin() ? 'catalog' : hashRoute.view;
        setViewStorage(targetHashView);
      }
    } else if (hasAgentParam || !window.location.hash) {
      setViewStorage('catalog');
    }

    const initialView = view();
    const initPropId = selectedPropertyId();
    const initUnitId = selectedUnitId();

    window.history.replaceState(
      { view: 'catalog', propertyId: null, unitId: null },
      '',
      buildUrlHash('catalog', null, null)
    );

    if (initialView && initialView !== 'catalog') {
      if (initialView === 'unit-detail' && initPropId) {
        window.history.pushState(
          { view: 'detail', propertyId: initPropId, unitId: null },
          '',
          buildUrlHash('detail', initPropId, null)
        );
      }
      window.history.pushState(
        { view: initialView, propertyId: initPropId, unitId: initUnitId },
        '',
        buildUrlHash(initialView, initPropId, initUnitId)
      );
    }

    const handlePopState = (event) => {
      isHandlingPopState = true;
      const state = event.state;

      if (state && state.view) {
        if (state.propertyId !== undefined) setSelectedPropertyId(state.propertyId);
        if (state.unitId !== undefined) setSelectedUnitId(state.unitId);

        const targetView =
          state.view === 'dashboard' && !isAdmin() ? 'catalog' : state.view;
        setViewStorage(targetView);
      } else {
        setViewStorage('catalog');
      }

      scrollToTop();
      isHandlingPopState = false;
    };

    window.addEventListener('popstate', handlePopState);
    // Sinkronisasi sesi login antar-tab pada browser yang sama
    // Sinkronisasi sesi login antar-tab secara aman
    const handleStorageSync = (e) => {
      if (e.key === 'jakurban_current_user') {
        let updatedUser = null;
        try {
          updatedUser = e.newValue ? JSON.parse(e.newValue) : null;
        } catch {
          updatedUser = null;
        }
        setCurrentUser(updatedUser);
        setUser(updatedUser?.role ?? null);
        if (!updatedUser && view() === 'dashboard') {
          setView('catalog');
        }
      } else if (e.key === HOMEPAGE_STORAGE_KEY && e.newValue) {
        try {
          setHomepageConfig(mergeHomepageConfig(JSON.parse(e.newValue)));
        } catch {
          // Abaikan jika JSON rusak
        }
      }
    };
    window.addEventListener('storage', handleStorageSync);

    // Fungsi verifikasi sesi aktif (Last-In Wins + Anti-Bypass localStorage)
    let isKickingSession = false;
    const forceClearLocalSession = (alertMsg = '') => {
      setShowLogoutModal(false);
      setUser(null);
      setCurrentUser(null);
      updateAccounts([]);
      if (view() === 'dashboard') setView('catalog');
      if (alertMsg) alert(alertMsg);
    };

    const verifyActiveSession = async () => {
      const active = currentUser();
      const storedRole = user();

      // Jika ada role nyangkut di localStorage tanpa user/token server valid -> langsung bersihkan!
      if (!active && storedRole) {
        forceClearLocalSession();
        return;
      }
      if (!active || isKickingSession) return;

      const token = String(active.sessionToken || '').trim();
      if (!active.email || !token || token.startsWith('local-')) {
        forceClearLocalSession();
        return;
      }

      try {
        const status = await apiService.sendSessionHeartbeat?.(active.email, token);
        if (status && status.kicked) {
          isKickingSession = true;
          forceClearLocalSession(
            'Sesi Anda di perangkat ini telah berakhir karena akun Anda login di perangkat lain atau dicabut oleh administrator.'
          );
          isKickingSession = false;
          return;
        }

        // Pastikan role lokal selalu sinkron dengan role otoritatif dari server (anti-manipulasi role)
        if (status?.role && (status.role !== active.role || status.role !== storedRole)) {
          setCurrentUser({ ...active, role: status.role });
          setUser(status.role);
        }
      } catch {
        // Abaikan jika jaringan sedang offline sementara
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        verifyActiveSession();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    // Cek langsung saat pertama kali buka halaman & setiap 5 detik
    verifyActiveSession();
    const heartbeatTimer = setInterval(verifyActiveSession, 5000);
    window.addEventListener('resize', updateCatalogScrollState);

    onCleanup(() => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('storage', handleStorageSync);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('resize', updateCatalogScrollState);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(heartbeatTimer);
    });

    recordVisitorCatalogView();

    try {
      const serverProjects = await apiService.getProjects();
      if (Array.isArray(serverProjects)) {
        setClusters(serverProjects);
      }
    } catch (err) {
      console.warn('Menggunakan katalog lokal sementara (API belum aktif):', err.message);
    }

    // Publik hanya memuat kontak referral WhatsApp (tanpa email & password)
    try {
      const agents = await apiService.getPublicAgents?.();
      if (Array.isArray(agents)) {
        setPublicAgents(agents);
      }
    } catch {
      // Gunakan kontak kantor default jika API belum terjangkau
    }

    // Daftar akun tim penuh hanya dimuat jika user yang login adalah SUPER_ADMIN ber-token sah
    if (isAdmin() && currentUser()?.role === 'SUPER_ADMIN') {
      try {
        const serverAccounts = await apiService.getAccounts?.();
        if (Array.isArray(serverAccounts)) {
          updateAccounts(serverAccounts);
        }
      } catch {
        // Abaikan jika sesi baru saja berakhir
      }
    }

    if (isAdmin()) {
      await loadAdminTelemetry();
    }

    try {
      const serverConfig = await apiService.getSiteConfig?.();
      if (serverConfig) {
        setHomepageConfig(mergeHomepageConfig(serverConfig));
      }
    } catch {
      // Gunakan konfigurasi lokal jika endpoint site-config belum tersedia
    }
  });

  const addActivityLog = async ({ action, category = 'PROJECT', target, details }) => {
    try {
      const savedEntry = await apiService.createActivityLog?.({
        action,
        category,
        target,
        details
      });
      if (savedEntry) {
        setActivityLogs((prev) => [savedEntry, ...prev]);
      }
    } catch {
      // Abaikan jika token baru saja berakhir
    }
  };

  const trackProjectClick = (project) => {
    if (isAdmin() || !project) return;
    apiService.trackMetric?.('PROJECT_CLICK', project.name || `Project-${project.id}`);
  };

  const trackUnitClick = (unit, project) => {
    if (isAdmin() || !unit) return;
    apiService.trackMetric?.('UNIT_CLICK', `${unit.name} (${project?.name || 'Cluster'})`);
  };

  const trackChatInteraction = () => {
    if (isAdmin()) return;
    apiService.trackMetric?.('CHAT_QUESTION');
  };

  const handleOpenChatWithPrompt = (promptText) => {
    if (promptText) setPendingChatPrompt(promptText);
    setIsChatOpen(true);
  };

  const filteredClusters = createMemo(() => {
    let result = [...(publicClusters() || [])];
    const q = searchQuery().toLowerCase();
    if (q) {
      result = result.filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.location || '').toLowerCase().includes(q) ||
          (c.description || '').toLowerCase().includes(q) ||
          (c.price || '').toLowerCase().includes(q) ||
          (c.units || []).some((u) => (u.name || '').toLowerCase().includes(q))
      );
    }

    const f = filters();
    if (f.location) {
      const locQuery = f.location.toLowerCase();
      result = result.filter((c) => (c.location || '').toLowerCase().includes(locQuery));
    }

    if (f.priceRange && f.priceRange !== 'Semua') {
      const isPriceInSelectedRange = (priceVal) => {
        const p = Number(priceVal || 0);
        if (p <= 0) return false;
        switch (f.priceRange) {
          case '< Rp 500jt':
            return p < 500000000;
          case 'Rp 500jt - 1M':
            return p >= 500000000 && p <= 1000000000;
          case 'Rp 1M - 2M':
            return p >= 1000000000 && p <= 2000000000;
          case '> Rp 2M':
            return p > 2000000000;
          default:
            return true;
        }
      };

      result = result.filter((c) => {
        const unitPrices = (c.units || [])
          .map((u) => Number(u.rawPrice || 0))
          .filter((p) => p > 0);

        if (unitPrices.length > 0) {
          return unitPrices.some(isPriceInSelectedRange);
        }
        return isPriceInSelectedRange(c.priceNum);
      });
    }

    if (f.sort === 'Harga Terendah') {
      result.sort((a, b) => (a.priceNum || 0) - (b.priceNum || 0));
    } else if (f.sort === 'Harga Tertinggi') {
      result.sort((a, b) => (b.maxPriceNum || b.priceNum || 0) - (a.maxPriceNum || a.priceNum || 0));
    }

    return result;
  });

  let catalogTrackRef;
  const [canScrollPrev, setCanScrollPrev] = createSignal(false);
  const [canScrollNext, setCanScrollNext] = createSignal(false);

  const updateCatalogScrollState = () => {
    const el = catalogTrackRef;
    if (!el) {
      setCanScrollPrev(false);
      setCanScrollNext(false);
      return;
    }
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setCanScrollPrev(el.scrollLeft > 4);
    setCanScrollNext(el.scrollLeft < maxScroll - 4);
  };

  const scrollCatalog = (direction) => {
    const el = catalogTrackRef;
    if (!el) return;
    const style = window.getComputedStyle(el);
    const gap = parseFloat(style.columnGap || style.gap) || 24;
    const cardStep = el.firstElementChild
      ? el.firstElementChild.offsetWidth + gap
      : 364;
    el.scrollBy({
      left: direction * cardStep,
      behavior: 'smooth'
    });
  };

  createEffect(() => {
    filteredClusters();
    view();
    requestAnimationFrame(() => {
      if (catalogTrackRef) {
        catalogTrackRef.scrollTo({ left: 0, behavior: 'auto' });
        updateCatalogScrollState();
      }
    });
  });

  const uniqueLocations = createMemo(() => [
    ...new Set((clusters() || []).map((c) => c.location).filter(Boolean))
  ]);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (isLoggingIn()) return;
    setLoginError('');
    setIsLoggingIn(true);

    const emailInput = (loginForm.email || '').trim().toLowerCase();
    const passInput = (loginForm.password || '').trim();

    try {
      const loggedInAccount = await apiService.loginAccount(emailInput, passInput);

      setCurrentUser(loggedInAccount);
      setUser(loggedInAccount.role);
      loadAdminTelemetry();
      setShowLogin(false);
      setLoginError('');

      if (loggedInAccount.role === 'SUPER_ADMIN') {
        apiService.getAccounts?.()
          .then((list) => Array.isArray(list) && updateAccounts(list))
          .catch(() => {});
      }

      addActivityLog(
        {
          action: 'LOGIN',
          category: 'AUTH',
          target: 'Portal Dashboard',
          details: `${loggedInAccount.name} masuk ke sistem sebagai ${
            loggedInAccount.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin / Agent'
          }`
        },
        loggedInAccount
      );
      try { localStorage.removeItem('jakurban_active_agent_ref'); } catch {}
      setView('dashboard');
    } catch (err) {
      if (err.status === 401) {
        setLoginError(t('loginPasswordInvalid'));
      } else if (err.status === 429) {
        setLoginError(err.message);
      } else {
        setLoginError('Server autentikasi sedang tidak terjangkau. Silakan coba beberapa saat lagi.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleOpenLogin = () => {
    setLoginError('');
    setShowLogin(true);
  };

  // Buka Pop-Up Modal Logout
  const handleLogout = () => {
    setShowLogoutModal(true);
  };

  // Eksekusi Logout saat dikonfirmasi di Pop-Up Modal
  const confirmLogout = async () => {
    const activeAccount = currentUser();
    if (activeAccount) {
      await apiService.logoutAccount(activeAccount.email, activeAccount.sessionToken);
      addActivityLog(
        {
          action: 'LOGOUT',
          category: 'AUTH',
          target: 'Portal Dashboard',
          details: `${activeAccount.name} keluar dari sesi sistem`
        },
        activeAccount
      );
    }
    setShowLogoutModal(false);
    setUser(null);
    setCurrentUser(null);
    setView('catalog');
    setActivityLogs([]);
    setAnalytics(DEFAULT_ANALYTICS);
    updateAccounts([]);
  };

  const handleSearch = (query) => {
    setSearchQuery(query);
    setView('catalog');
  };

  return (
    <div class="app">
      <Show when={isPublicView()}>
        <Navbar
          view={view()}
          setView={setView}
          user={user()}
          onLoginClick={handleOpenLogin}
          onLogout={handleLogout}
        />
      </Show>

      <main>
        <Show when={view() === 'catalog'}>
          <Hero onSearch={handleSearch} searchQuery={searchQuery()} heroConfig={homepageConfig().hero} />
          <div class="container">
            <div class="section-header">
              <div class="section-title">
                <h2>{t('propertyListTitle')}</h2>
              </div>
              <Show when={searchQuery()}>
                <div class="search-reset-bar">
                  <span class="search-result-label">
                    {t('searchResultFor')} "{searchQuery()}"
                  </span>
                  <button type="button" class="btn-reset-search" onClick={() => setSearchQuery('')}>
                    {t('resetSearch')}
                  </button>
                </div>
              </Show>
            </div>

            <div class="catalog-toolbar-row">
              <FilterBar filters={filters()} onFilter={setFilters} locations={uniqueLocations()} />
              <Show when={canScrollPrev() || canScrollNext()}>
                <div class="catalog-nav-buttons">
                  <button
                    type="button"
                    class="catalog-nav-btn"
                    onClick={() => scrollCatalog(-1)}
                    disabled={!canScrollPrev()}
                    aria-label="Properti Sebelumnya"
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="15 18 9 12 15 6"></polyline>
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="catalog-nav-btn"
                    onClick={() => scrollCatalog(1)}
                    disabled={!canScrollNext()}
                    aria-label="Properti Berikutnya"
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="9 18 15 12 9 6"></polyline>
                    </svg>
                  </button>
                </div>
              </Show>
            </div>

            <Show
              when={filteredClusters().length > 0}
              fallback={
                <div class="catalog-empty-state">
                  <svg viewBox="0 0 24 24" class="catalog-empty-icon">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                  </svg>
                  <h3>{t('noPropertyFound')}</h3>
                  <p>{t('noPropertySub')}</p>
                </div>
              }
            >
              <div class="catalog-carousel-wrap">
                <div
                  class="catalog-grid"
                  ref={catalogTrackRef}
                  onScroll={updateCatalogScrollState}
                >
                  <For each={filteredClusters()}>
                    {(c) => (
                      <PropertyCard
                        property={c}
                        onCardClick={() => {
                          trackProjectClick(c);
                          setSelectedProperty(c);
                          setView('detail');
                          scrollToTop();
                        }}
                      />
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>

          <TrustHeroSlides slides={homepageConfig().carouselSlides} />
          <ModernShowcaseSection showcase={homepageConfig().showcase} />
        </Show>

        <Show when={view() === 'detail' && selectedProperty()}>
          <PropertyDetail
            property={selectedProperty()}
            accounts={publicAgents()}
            setView={setView}
            onAskChatbot={handleOpenChatWithPrompt}
            onSelectUnit={(unit) => {
              trackUnitClick(unit, selectedProperty());
              setSelectedUnit(unit);
              setView('unit-detail');
              scrollToTop();
            }}
          />
        </Show>

        <Show when={view() === 'unit-detail' && selectedUnit()}>
          <UnitDetail
            unit={selectedUnit()}
            project={selectedProperty()}
            accounts={publicAgents()}
            onBack={() => setView('detail')}
            setView={setView}
            onAskChatbot={handleOpenChatWithPrompt}
          />
        </Show>

        <Show when={view() === 'dashboard' && isAdmin()}>
          <Dashboard
            clusters={clusters()}
            setClusters={setClusters}
            setView={setView}
            userRole={user()}
            currentUser={currentUser()}
            accounts={accounts()}
            setAccounts={updateAccounts}
            activityLogs={activityLogs()}
            addActivityLog={addActivityLog}
            analytics={analytics()}
            onRefreshTelemetry={loadAdminTelemetry}
            homepageConfig={homepageConfig()}
            onSaveHomepageConfig={handleSaveHomepageConfig}
            onLogout={handleLogout}
          />
        </Show>
      </main>

      <Show when={isPublicView()}>
        <Footer accounts={publicAgents()} />
      </Show>

      <LoginModal
        isOpen={showLogin()}
        isSubmitting={isLoggingIn()}
        onClose={() => {
          setShowLogin(false);
          setLoginError('');
        }}
        onSubmit={handleLogin}
        setLoginForm={setLoginForm}
        passwordError={loginError()}
        onClearPasswordError={() => setLoginError('')}
      />

      <PromoPopup
        config={homepageConfig().popup}
        view={view()}
        isAdmin={isAdmin()}
        onOpenChat={() => openChatWidget()}
      />

      {/* POP-UP MODAL KONFIRMASI LOGOUT */}
      <Show when={showLogoutModal()}>
        <div class="modal-overlay" onClick={() => setShowLogoutModal(false)}>
          <div class="modal-content logout-modal-content" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              class="close-modal-btn"
              onClick={() => setShowLogoutModal(false)}
              aria-label="Tutup"
            >
              <Icons.Close />
            </button>

            <div class="logout-icon-circle">
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
                <polyline points="16 17 21 12 16 7"></polyline>
                <line x1="21" y1="12" x2="9" y2="12"></line>
              </svg>
            </div>

            <h2 class="modal-title" style={{ 'margin-bottom': '8px' }}>
              {t('logoutConfirmTitle')}
            </h2>
            <p class="logout-modal-desc">
              {t('logoutConfirmDesc')}
            </p>

            <div class="logout-modal-actions">
              <button
                type="button"
                class="btn-cancel-logout"
                onClick={() => setShowLogoutModal(false)}
              >
                {t('cancelBtn')}
              </button>
              <button
                type="button"
                class="btn-confirm-logout"
                onClick={confirmLogout}
              >
                {t('confirmLogoutBtn')}
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={isPublicView() && !isAdmin()}>
        {/* WIDGET CHATBOT */}
        <Show when={isChatOpen() && view() !== 'dashboard'}>
          <div
            ref={chatWidgetRef}
            class={`chatbot-widget-shell ${isChatFullscreen() ? 'is-fullscreen' : ''}`}
          >
            <Chatbot
              isFullscreen={isChatFullscreen()}
              onToggleFullscreen={() => setIsChatFullscreen((prev) => !prev)}
              onClose={closeChat}
              setView={setView}
              initialPrompt={pendingChatPrompt()}
              onPromptConsumed={() => setPendingChatPrompt('')}
              onMessageSent={trackChatInteraction}
              onSelectRecommendedUnit={(rec) => {
                const foundProject = (clusters() || []).find(
                  (p) => p.id === rec.projectId || p.name === rec.projectName
                );
                if (foundProject) {
                  closeChat();
                  setSelectedProperty(foundProject);
                  const foundUnit = (foundProject.units || []).find(
                    (u) => u.id === rec.id || u.name === rec.name
                  );
                  if (foundUnit) {
                    setSelectedUnit(foundUnit);
                    setView('unit-detail');
                    scrollToTop();
                    return;
                  }
                  setView('detail');
                  scrollToTop();
                }
              }}
            />
          </div>
        </Show>

        {/* FLOATING TRIGGER BUTTON DENGAN MASKOT BARU (KHUSUS PENGUNJUNG PUBLIK) */}
        <Show when={isPublicView() && !isAdmin() && !isChatOpen()}>
          <JakMascotTrigger
            view={view()}
            propertyName={selectedProperty()?.name}
            onOpen={() => openChatWidget()}
          />
        </Show>
      </Show>
    </div>
  );
}

export default App;