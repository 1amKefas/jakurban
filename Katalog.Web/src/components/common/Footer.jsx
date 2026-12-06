import { createSignal, createMemo, createEffect, onCleanup, For, Show } from 'solid-js';
import { Icons } from './Icons';
import logoImg from '../../assets/img/jakhome.png';
import { t, isEn, L, getActiveAgentContact } from '../../utils/i18n';

const LINK_SECTIONS = [
  {
    headingKey: 'footerCompany',
    linkKeys: ['footerAbout', 'footerContact']
  },
  {
    headingKey: 'footerServices',
    linkKeys: ['footerKprCalc', 'footerGuide', 'footerTerms', 'footerPrivacy']
  }
];

const SOCIALS = [
  { name: 'Instagram', href: 'https://www.instagram.com/jakurban62/', icon: () => <Icons.Instagram /> },
  { name: 'TikTok', href: 'https://www.tiktok.com/@jakurban62', icon: () => <Icons.TikTok /> },
  { name: 'Facebook', href: 'https://www.facebook.com/jakurban62', icon: () => <Icons.Facebook /> },
  { name: 'Threads', href: 'https://www.threads.net/@jakurban62', icon: () => <Icons.Threads /> }
];

const FOOTER_INFO_CONTENT = {
  footerAbout: {
    idTitle: 'Tentang JakHome (JakUrban)',
    enTitle: 'About JakHome (JakUrban)',
    idBody:
      'JakHome adalah platform katalog properti terpusat resmi dari JakUrban yang menghadirkan hunian modern di kawasan strategis Jakarta dengan legalitas SHM & PBG terverifikasi serta dukungan konsultasi Asisten AI 24/7.',
    enBody:
      'JakHome is the official centralized property catalog by JakUrban, offering modern residences across prime Jakarta locations with verified SHM & PBG titles and 24/7 AI Assistant support.'
  },
  footerGuide: {
    idTitle: 'Panduan Pembelian Rumah',
    enTitle: 'Home Buying Guide',
    idBody:
      '1. Pilih proyek & tipe unit sesuai kebutuhan keluarga.\n2. Gunakan Kalkulator KPR atau tanya JakHome AI untuk estimasi cicilan.\n3. Hubungi agen pemasaran resmi melalui tombol WhatsApp untuk jadwal survei lokasi & cek legalitas SHM/PBG.\n4. Lanjutkan pemesanan unit (booking) hingga proses akad KPR bersama bank mitra.',
    enBody:
      '1. Browse clusters and unit types that fit your needs.\n2. Use the KPR Simulator or ask JakHome AI for monthly installment estimates.\n3. Contact our official marketing agent via WhatsApp to schedule a site visit and verify SHM/PBG documents.\n4. Proceed with unit booking through to mortgage signing with partner banks.'
  },
  footerTerms: {
    idTitle: 'Syarat & Ketentuan',
    enTitle: 'Terms & Conditions',
    idBody:
      'Seluruh harga, ketersediaan unit, dan hasil simulasi KPR yang ditampilkan pada platform ini bersifat indikatif dan dapat berubah mengikuti kebijakan pengembang maupun ketentuan bank rekanan. Konfirmasi harga final dan promo resmi dilakukan secara langsung bersama tim pemasaran JakUrban.',
    enBody:
      'All prices, unit availability, and mortgage (KPR) simulations displayed on this platform are indicative estimates and subject to developer updates and partner bank policies. Final pricing and official terms are confirmed directly with JakUrban marketing representatives.'
  },
  footerPrivacy: {
    idTitle: 'Kebijakan Privasi',
    enTitle: 'Privacy Policy',
    idBody:
      'Pengunjung publik dapat menjelajahi katalog dan berkonsultasi dengan JakHome AI tanpa pendaftaran akun. Riwayat percakapan chat diisolasi menggunakan UUID sesi anonim di browser Anda dan tidak dibagikan ke pihak ketiga.',
    enBody:
      'Public visitors can browse the catalog and consult with JakHome AI without account registration. Chat histories are isolated via an anonymous session UUID in your browser and are never shared with third parties.'
  }
};

export default function Footer(props) {
  const [activeInfoKey, setActiveInfoKey] = createSignal(null);
  const activeAgent = createMemo(() => getActiveAgentContact(props.accounts));

  createEffect(() => {
    if (!activeInfoKey()) return;
    const handleEsc = (e) => {
      if (e.key === 'Escape') setActiveInfoKey(null);
    };
    document.addEventListener('keydown', handleEsc);
    onCleanup(() => document.removeEventListener('keydown', handleEsc));
  });

  const handleLinkClick = (linkKey) => {
    if (linkKey === 'footerContact') {
      const msg = isEn()
        ? 'Hello JakUrban team, I would like to inquire about available properties.'
        : 'Halo tim JakUrban, saya ingin menanyakan informasi properti yang tersedia.';
      window.open(
        `https://wa.me/${activeAgent().phoneNumber}?text=${encodeURIComponent(msg)}`,
        '_blank',
        'noopener,noreferrer'
      );
      return;
    }

    if (linkKey === 'footerKprCalc') {
      const kprEl = document.querySelector('.kpr-card-outer');
      if (kprEl) {
        kprEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        const catalogEl = document.querySelector('.catalog-carousel-wrap');
        if (catalogEl) {
          catalogEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
      return;
    }

    if (FOOTER_INFO_CONTENT[linkKey]) {
      setActiveInfoKey(linkKey);
    }
  };

  const activeInfo = () => (activeInfoKey() ? FOOTER_INFO_CONTENT[activeInfoKey()] : null);

  return (
    <footer class="footer">
      <div class="container">
        <div class="footer-grid">
          <div class="footer-column">
            <img src={logoImg} alt="JakHome Logo" class="footer-logo" />
            <p class="footer-tagline">{t('footerTagline')}</p>
            <div class="social-icons">
              <For each={SOCIALS}>
                {(item) => (
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="social-icon"
                    aria-label={item.name}
                    title={item.name}
                  >
                    {item.icon()}
                  </a>
                )}
              </For>
            </div>
          </div>

          <For each={LINK_SECTIONS}>
            {(section) => (
              <div class="footer-column">
                <h4 class="footer-heading">{t(section.headingKey)}</h4>
                <ul class="footer-links">
                  <For each={section.linkKeys}>
                    {(linkKey) => (
                      <li>
                        <button
                          type="button"
                          class="footer-link footer-link-btn"
                          onClick={() => handleLinkClick(linkKey)}
                        >
                          {t(linkKey)}
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            )}
          </For>

          <div class="footer-column">
            <h4 class="footer-heading">{t('footerContactHeading')}</h4>
            <div class="contact-info">
              <a
                href={`https://wa.me/${activeAgent().phoneNumber}`}
                target="_blank"
                rel="noopener noreferrer"
                class="contact-item footer-contact-link"
              >
                <Icons.Phone />
                <span>{activeAgent().phoneDisplay}</span>
              </a>
              <a href="mailto:support@jakhome.com" class="contact-item footer-contact-link">
                <Icons.Mail />
                <span>support@jakhome.com</span>
              </a>
            </div>
          </div>
        </div>

        <div class="footer-bottom">
          <div>© 2026 JakHome. All rights reserved.</div>
        </div>
      </div>

      <Show when={activeInfo()}>
        {(info) => (
          <div class="modal-overlay" onClick={() => setActiveInfoKey(null)}>
            <div class="modal-content footer-info-modal" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                class="close-modal-btn"
                onClick={() => setActiveInfoKey(null)}
                aria-label={L('Tutup', 'Close')}
              >
                <Icons.Close />
              </button>
              <h3 class="modal-title">{isEn() ? info().enTitle : info().idTitle}</h3>
              <p class="footer-info-body">{isEn() ? info().enBody : info().idBody}</p>
            </div>
          </div>
        )}
      </Show>
    </footer>
  );
}