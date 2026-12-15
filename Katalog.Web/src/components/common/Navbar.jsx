import { createSignal, createEffect, onCleanup, Show, For } from 'solid-js';
import logoImg from '../../assets/img/jakhome.png';
import { getLang, setLangAndRefresh, t } from '../../utils/i18n';
import { CURRENCIES, getCurrency, setCurrency } from '../../utils/currency';

const LANGUAGES = [
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'ms', label: 'Bahasa Melayu' },
  { code: 'en', label: 'English (US)' }
];

export default function Navbar(props) {
  const [isLangOpen, setIsLangOpen] = createSignal(false);
  const [isCurrOpen, setIsCurrOpen] = createSignal(false);
  let langSelectorRef;
  let currSelectorRef;

  createEffect(() => {
    if (!isLangOpen() && !isCurrOpen()) return;

    const handleOutsidePress = (e) => {
      if (langSelectorRef && !langSelectorRef.contains(e.target)) setIsLangOpen(false);
      if (currSelectorRef && !currSelectorRef.contains(e.target)) setIsCurrOpen(false);
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsLangOpen(false);
        setIsCurrOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleOutsidePress);
    document.addEventListener('keydown', handleKeyDown);

    onCleanup(() => {
      document.removeEventListener('pointerdown', handleOutsidePress);
      document.removeEventListener('keydown', handleKeyDown);
    });
  });

  return (
    <nav class="navbar">
      <div class="nav-container">
        <div class="nav-brand" onClick={() => props.setView('catalog')}>
          <img src={logoImg} alt="JakHome Logo" class="nav-logo-img" />
        </div>

        <div class="nav-actions">
          <Show when={props.user}>
            <span
              class={`nav-link ${props.view === 'dashboard' ? 'active' : ''}`}
              onClick={() => props.setView('dashboard')}
            >
              {t('navDashboard')}
            </span>
          </Show>

          {/* Currency Switcher (Khusus Sisi Publik) */}
          <Show when={!props.user}>
            <div
              ref={currSelectorRef}
              class="lang-selector currency-selector"
              onClick={() => {
                setIsLangOpen(false);
                setIsCurrOpen((prev) => !prev);
              }}
            >
              <span class="currency-code-pill">{getCurrency()}</span>
              <svg class={`lang-arrow ${isCurrOpen() ? 'open' : ''}`} viewBox="0 0 24 24">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>

              <Show when={isCurrOpen()}>
                <div class="lang-dropdown currency-dropdown">
                  <For each={CURRENCIES}>
                    {(curr) => (
                      <div
                        class={`lang-option ${getCurrency() === curr.code ? 'active' : ''}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setCurrency(curr.code);
                          setIsCurrOpen(false);
                        }}
                      >
                        {curr.label}
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </Show>

          {/* Language Switcher */}
          <div
            ref={langSelectorRef}
            class="lang-selector"
            onClick={() => {
              setIsCurrOpen(false);
              setIsLangOpen((prev) => !prev);
            }}
          >
            <svg class="lang-icon" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="2" y1="12" x2="22" y2="12"></line>
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
            </svg>
            <span class="lang-code-pill">{getLang().toUpperCase()}</span>
            <svg class={`lang-arrow ${isLangOpen() ? 'open' : ''}`} viewBox="0 0 24 24">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>

            <Show when={isLangOpen()}>
              <div class="lang-dropdown">
                <For each={LANGUAGES}>
                  {(lang) => (
                    <div
                      class={`lang-option ${getLang() === lang.code ? 'active' : ''}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setIsLangOpen(false);
                        if (getLang() !== lang.code) {
                          setLangAndRefresh(lang.code);
                        }
                      }}
                    >
                      {lang.label}
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <Show
            when={!props.user}
            fallback={
              <button class="btn-signout" onClick={props.onLogout}>
                {t('navSignOut')}
              </button>
            }
          >
            <button type="button" class="btn-signin" onClick={props.onLoginClick}>
              <svg
                class="btn-signin-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
              </svg>
              <span>{t('navSignIn')}</span>
            </button>
          </Show>
        </div>
      </div>
    </nav>
  );
}