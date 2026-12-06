import { createSignal, createEffect, createMemo, untrack, For, Show } from 'solid-js';
import {
  DEFAULT_HOMEPAGE_CONFIG,
  mergeHomepageConfig,
  normalizeDriveImageUrl
} from '../../constants/homepageDefault';
import { apiService } from '../../services/api';
import { isEn, L } from '../../utils/i18n';
import { escapeCssUrl, sanitizeExternalUrl } from '../../services/api';

const SUB_TABS = [
  { key: 'hero', idLabel: 'Hero & Billboard', enLabel: 'Hero & Billboard' },
  { key: 'popup', idLabel: 'Pop-Up Promo', enLabel: 'Promo Pop-Up' },
  { key: 'carousel', idLabel: 'Carousel & Statistik', enLabel: 'Carousel & Stats' },
  { key: 'showcase', idLabel: 'Seksi Keunggulan', enLabel: 'Highlights Section' }
];

export default function HomepageManager(props) {
  const [subTab, setSubTab] = createSignal('hero');
  const [draft, setDraft] = createSignal(mergeHomepageConfig(props.homepageConfig));
  const [saveNotice, setSaveNotice] = createSignal('');
  const [saveError, setSaveError] = createSignal('');
  const [isSaving, setIsSaving] = createSignal(false);
  const [uploadingKey, setUploadingKey] = createSignal('');
  const [previewBillboardIdx, setPreviewBillboardIdx] = createSignal(0);
  const [activeSlideIdx, setActiveSlideIdx] = createSignal(0);
  const [isDirty, setIsDirty] = createSignal(false);

  createEffect(() => {
    const incoming = props.homepageConfig;
    if (!untrack(isDirty)) {
      setDraft(mergeHomepageConfig(incoming));
    }
  });

  createEffect(() => {
    props.onDirtyChange?.(isDirty());
  });

  const patchDraft = (updater) => {
    setIsDirty(true);
    setDraft((prev) => {
      const next = structuredClone(prev);
      updater(next);
      return next;
    });
  };

  const handleUploadFileToTarget = async (file, key, applyUrl) => {
    if (!file) return;
    setUploadingKey(key);
    try {
      const uploadedUrl = await apiService.uploadImage(file);
      patchDraft((d) => applyUrl(d, uploadedUrl));
    } catch (err) {
      alert(`Gagal mengunggah gambar: ${err.message}`);
    } finally {
      setUploadingKey('');
    }
  };

  const handleSaveAll = async (e) => {
    e?.preventDefault();
    setSaveNotice('');
    setSaveError('');
    setIsSaving(true);

    const cleanData = structuredClone(draft());
    cleanData.hero.billboards = (cleanData.hero.billboards || []).map((b) => ({
      ...b,
      imageUrl: normalizeDriveImageUrl(b.imageUrl)
    }));
    cleanData.popup.imageUrl = normalizeDriveImageUrl(cleanData.popup.imageUrl);
    cleanData.carouselSlides = (cleanData.carouselSlides || []).map((slide) => ({
      ...slide,
      photos: (slide.photos || []).map((p) => ({
        ...p,
        url: normalizeDriveImageUrl(p.url)
      }))
    }));

    try {
      if (cleanData.popup.ctaAction === 'link' && cleanData.popup.ctaUrl?.trim()) {
        const safeCta = sanitizeExternalUrl(cleanData.popup.ctaUrl);
        if (!safeCta) {
          setSaveError(L(
            'URL tombol Pop-Up harus diawali http:// atau https://.',
            'Pop-Up button URL must start with http:// or https://.'
          ));
          setIsSaving(false);
          return;
        }
        cleanData.popup.ctaUrl = safeCta;
      }
      await props.onSaveConfig?.(cleanData);
      setIsDirty(false);
      const activeBillboardCount = cleanData.hero.billboards.filter((b) => b.imageUrl).length;
      props.addActivityLog?.({
        action: 'UPDATE',
        category: 'HOMEPAGE',
        target: 'Konten Homepage & Billboard',
        details: `Memperbarui homepage (${activeBillboardCount} billboard hero, ${cleanData.carouselSlides.length} slide rekam jejak, Pop-Up ${
          cleanData.popup.enabled ? 'Aktif' : 'Nonaktif'
        })`
      });

      setSaveNotice(L(
        'Berhasil disimpan ke server! Semua pengunjung & perangkat sekarang melihat versi terbaru.',
        'Saved to server! All visitors & devices now see the latest version.'
      ));
      setTimeout(() => setSaveNotice(''), 4000);
    } catch (err) {
      setSaveError(
        L(
          `Hanya tersimpan di browser ini — GAGAL sinkron ke server (${err.message}).`,
          `Saved locally only — FAILED to sync to server (${err.message}).`
        )
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefault = () => {
    if (!confirm(L(
      'Kembalikan seluruh teks, billboard, statistik, dan foto homepage ke pengaturan awal?',
      'Reset all homepage text, billboards, stats, and photos to default?'
    ))) return;
    setDraft(structuredClone(DEFAULT_HOMEPAGE_CONFIG));
    setPreviewBillboardIdx(0);
    setActiveSlideIdx(0);
    setIsDirty(true);
  };

  // --- Helper Hero Billboard ---
  const previewBillboard = createMemo(() => {
    const list = draft().hero.billboards || [];
    const target = list[previewBillboardIdx()] || list.find((b) => b.imageUrl) || null;
    return target ? { ...target, resolvedUrl: normalizeDriveImageUrl(target.imageUrl) } : null;
  });

  const addBillboard = () => {
    patchDraft((d) => {
      d.hero.billboards.push({
        id: `bb-${Date.now()}`,
        imageUrl: '',
        caption: ''
      });
    });
    setPreviewBillboardIdx(draft().hero.billboards.length - 1);
  };

  const removeBillboard = (idx) => {
    patchDraft((d) => {
      if (d.hero.billboards.length <= 1) {
        d.hero.billboards[0] = { id: 'bb-1', imageUrl: '', caption: '' };
      } else {
        d.hero.billboards.splice(idx, 1);
      }
    });
    setPreviewBillboardIdx((prev) =>
      Math.max(0, Math.min(prev, draft().hero.billboards.length - 1))
    );
  };

  const moveBillboard = (idx, dir) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= draft().hero.billboards.length) return;
    patchDraft((d) => {
      const arr = d.hero.billboards;
      [arr[idx], arr[nextIdx]] = [arr[nextIdx], arr[idx]];
    });
    setPreviewBillboardIdx(nextIdx);
  };

  // --- Helper Carousel Slides ---
  const currentSlide = () => draft().carouselSlides[activeSlideIdx()] || draft().carouselSlides[0];

  const addSlide = () => {
    const num = draft().carouselSlides.length + 1;
    patchDraft((d) => {
      d.carouselSlides.push({
        id: `slide-${Date.now()}`,
        tag: `${String(num).padStart(2, '0')} / HIGHLIGHT`,
        title: 'Judul Slide Baru',
        desc: 'Deskripsi singkat keunggulan atau pencapaian perusahaan.',
        stats: [
          { value: '10+', label: 'Statistik 1' },
          { value: '100+', label: 'Statistik 2' },
          { value: '100%', label: 'Statistik 3' }
        ],
        photos: [{ url: '', label: 'Highlight', caption: 'Keterangan Foto' }]
      });
    });
    setActiveSlideIdx(draft().carouselSlides.length - 1);
  };

  const removeSlide = (idx) => {
    if (draft().carouselSlides.length <= 1) {
      alert(L(
        'Minimal harus ada 1 slide pada carousel homepage.',
        'At least 1 slide is required in the homepage carousel.'
      ));
      return;
    }
    patchDraft((d) => {
      d.carouselSlides.splice(idx, 1);
    });
    setActiveSlideIdx((prev) => Math.max(0, Math.min(prev, draft().carouselSlides.length - 1)));
  };

  const addPhotoToSlide = (slideIdx) => {
    patchDraft((d) => {
      d.carouselSlides[slideIdx].photos.push({
        url: '',
        label: 'Galeri',
        caption: 'Judul Foto Baru'
      });
    });
  };

  const removePhotoFromSlide = (slideIdx, photoIdx) => {
    patchDraft((d) => {
      d.carouselSlides[slideIdx].photos.splice(photoIdx, 1);
    });
  };

  const addShowcaseCard = () => {
    const num = draft().showcase.cards.length + 1;
    patchDraft((d) => {
      d.showcase.cards.push({
        id: `card-${Date.now()}`,
        tag: `${String(num).padStart(2, '0')} / KEUNGGULAN`,
        stat: 'Highlight',
        title: 'Judul Kartu Baru',
        desc: 'Penjelasan singkat keunggulan proyek.'
      });
    });
  };

  const removeShowcaseCard = (idx) => {
    if (draft().showcase.cards.length <= 1) return;
    patchDraft((d) => {
      d.showcase.cards.splice(idx, 1);
    });
  };

  return (
    <div class="homepage-cms-wrapper">
      <div class="workspace-header">
        <div>
          <h1 class="page-title">{L('Kelola Konten Homepage', 'Manage Homepage Content')}</h1>
          <p class="page-subtitle">
            {L(
              'Atur Billboard latar Hero, teks & search bar, Pop-Up promo, slide Carousel & statistik, hingga kartu keunggulan secara terpusat.',
              'Centrally manage Hero billboards, copy & search bar, promo pop-ups, track-record slides, and feature highlights.'
            )}
          </p>
        </div>
        <div class="header-actions">
          <button type="button" class="btn-ghost" onClick={handleResetDefault}>
            {L('Reset Default', 'Reset Default')}
          </button>
          <button
            type="button"
            class="btn-ghost"
            onClick={() => {
              if (isDirty()) {
                const leave = confirm(L(
                  'Ada perubahan Homepage yang belum disimpan. Keluar ke Pratinjau tanpa menyimpan?',
                  'You have unsaved Homepage changes. Leave for Full Preview without saving?'
                ));
                if (!leave) return;
              }
              props.setView?.('catalog');
            }}
          >
            {L('Pratinjau Penuh', 'Full Preview')}
          </button>
          <button type="button" class="btn-primary" onClick={handleSaveAll} disabled={isSaving()}>
            {isSaving() ? L('Menyimpan...', 'Saving...') : L('Simpan & Publikasikan', 'Save & Publish')}
          </button>
        </div>
      </div>

      <Show when={isEn()}>
        <div class="cms-save-toast" style={{ background: '#eff6ff', color: '#1e40af', 'border-color': '#bfdbfe' }}>
          Source-of-Truth Mode: Form inputs below display original saved text so edits stay intact; public visitors in English (US) automatically see AI-translated content.
        </div>
      </Show>

      <Show when={saveNotice()}>
        <div class="cms-save-toast">{saveNotice()}</div>
      </Show>
      <Show when={saveError()}>
        <div class="cms-save-toast" style={{ background: '#fee2e2', color: '#991b1b', 'border-color': '#fecaca' }}>
          {saveError()}
        </div>
      </Show>

      <div class="log-filter-pills cms-subtabs">
        <For each={SUB_TABS}>
          {(tab) => (
            <button
              type="button"
              class={`filter-pill-btn ${subTab() === tab.key ? 'active' : ''}`}
              onClick={() => setSubTab(tab.key)}
            >
              {L(tab.idLabel, tab.enLabel)}
            </button>
          )}
        </For>
      </div>

      {/* TAB 1: HERO & BILLBOARD */}
      <Show when={subTab() === 'hero'}>
        <div class="form-section cms-card">
          <div class="section-header-inline">
            <div>
              <h3 class="section-heading no-margin">{L('Live Mini-Preview Hero & Billboard', 'Live Hero & Billboard Mini-Preview')}</h3>
              <p class="text-xs text-muted">
                {L(
                  'Billboard tampil di belakang judul & search bar dengan lapisan gelap otomatis agar teks tetap tajam terbaca.',
                  'Billboards appear behind the hero title & search bar with an automatic dark overlay for readability.'
                )}
              </p>
            </div>
            <Show when={(draft().hero.billboards || []).length > 1}>
              <div class="cms-preview-switcher">
                <For each={draft().hero.billboards || []}>
                  {(_, idx) => (
                    <button
                      type="button"
                      class={`btn-sm-outline ${previewBillboardIdx() === idx() ? 'cms-active-outline' : ''}`}
                      onClick={() => setPreviewBillboardIdx(idx())}
                    >
                      Slide #{idx() + 1}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <div
            class="cms-hero-preview-stage"
            style={{
              'background-image': previewBillboard()?.resolvedUrl
                ? `url("${escapeCssUrl(previewBillboard().resolvedUrl)}")`
                : 'none'
            }}
          >
            <div
              class="cms-hero-preview-overlay"
              style={{
                background: previewBillboard()?.resolvedUrl
                  ? `rgba(15, 44, 89, ${draft().hero.overlayOpacity ?? 0.62})`
                  : 'var(--color-primary, #0F2C59)'
              }}
            />
            <div class="cms-hero-preview-content">
              <h4>{draft().hero.title || L('Judul Hero', 'Hero Title')}</h4>
              <p>{draft().hero.subtitle || L('Subjudul Hero', 'Hero Subtitle')}</p>
              <div class="cms-hero-preview-search">
                <span>{draft().hero.searchPlaceholder || L('Lokasi, Nama Proyek, Harga ...', 'Location, Project Name, Price...')}</span>
                <span class="cms-hero-preview-search-btn">{L('Cari', 'Search')}</span>
              </div>
            </div>
            <Show when={previewBillboard()?.caption}>
              <span class="cms-hero-preview-caption">{previewBillboard().caption}</span>
            </Show>
          </div>

          <div class="form-grid">
            <div class="input-group">
              <label>{L('Judul Utama Hero (Tekan Enter untuk baris baru)', 'Hero Main Title (Press Enter for line breaks)')}</label>
              <textarea
                rows="2"
                value={draft().hero.title}
                onInput={(e) => patchDraft((d) => { d.hero.title = e.currentTarget.value; })}
              />
            </div>

            <div class="input-group">
              <label>{L('Subjudul Hero', 'Hero Subtitle')}</label>
              <textarea
                rows="2"
                value={draft().hero.subtitle}
                onInput={(e) => patchDraft((d) => { d.hero.subtitle = e.currentTarget.value; })}
              />
            </div>

            <div class="input-group">
              <label>{L('Placeholder Search Bar', 'Search Bar Placeholder')}</label>
              <input
                type="text"
                value={draft().hero.searchPlaceholder}
                onInput={(e) =>
                  patchDraft((d) => { d.hero.searchPlaceholder = e.currentTarget.value; })
                }
              />
            </div>

            <div class="input-group">
              <label>
                {L('Kegelapan Overlay Billboard:', 'Billboard Overlay Opacity:')} <strong>{Math.round((draft().hero.overlayOpacity ?? 0.62) * 100)}%</strong>
              </label>
              <input
                type="range"
                min="0.25"
                max="0.85"
                step="0.05"
                value={draft().hero.overlayOpacity ?? 0.62}
                onInput={(e) =>
                  patchDraft((d) => { d.hero.overlayOpacity = parseFloat(e.currentTarget.value); })
                }
              />
              <span class="text-xs text-muted">
                {L(
                  'Geser lebih gelap jika gambar billboard terlalu terang agar tulisan putih tetap jelas.',
                  'Increase opacity if the billboard image is bright so white text remains sharp.'
                )}
              </span>
            </div>

            <div class="input-group">
              <label>{L('Kecepatan Ganti Slide Otomatis (Detik)', 'Auto-Slide Interval (Seconds)')}</label>
              <input
                type="number"
                min="3"
                max="20"
                value={draft().hero.autoSlideSeconds ?? 6}
                onInput={(e) =>
                  patchDraft((d) => {
                    d.hero.autoSlideSeconds = Math.max(3, parseInt(e.currentTarget.value, 10) || 6);
                  })
                }
              />
            </div>
          </div>

          <div class="section-header-inline mt-10">
            <div>
              <h4 class="cms-sub-heading no-margin">
                {L('Daftar Gambar Billboard Latar Belakang', 'Background Billboard Images')} ({(draft().hero.billboards || []).length})
              </h4>
              <p class="text-xs text-muted">
                {L(
                  'Bisa tempel link share Google Drive ("Anyone with the link") atau upload langsung dari perangkat. Kosongkan semua untuk kembali ke warna biru polos.',
                  'Paste a public Google Drive share link or upload directly. Leave all blank to use solid navy blue.'
                )}
              </p>
            </div>
            <button type="button" class="btn-sm-primary" onClick={addBillboard}>
              + {L('Tambah Billboard', 'Add Billboard')}
            </button>
          </div>

          <div class="cms-photos-edit-list">
            <For each={draft().hero.billboards || []}>
              {(bb, idx) => (
                <div
                  class={`cms-photo-edit-row ${previewBillboardIdx() === idx() ? 'is-selected-row' : ''}`}
                  onClick={() => setPreviewBillboardIdx(idx())}
                >
                  <div class="cms-photo-thumb">
                    <Show
                      when={bb.imageUrl}
                      fallback={<span class="text-xs text-muted">{L('Biru Polos', 'Solid Navy')}</span>}
                    >
                      <img src={normalizeDriveImageUrl(bb.imageUrl)} alt={`Billboard ${idx() + 1}`} />
                    </Show>
                  </div>

                  <div class="form-grid flex-1">
                    <div class="input-group col-span-2">
                      <label>Billboard #{idx() + 1} — {L('Link Google Drive / URL Gambar', 'Google Drive Link / Image URL')}</label>
                      <div class="media-input-row">
                        <input
                          type="url"
                          value={bb.imageUrl}
                          onInput={(e) =>
                            patchDraft((d) => {
                              d.hero.billboards[idx()].imageUrl = e.currentTarget.value;
                            })
                          }
                          placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                        />
                        <label class="btn-secondary cms-upload-btn">
                          {uploadingKey() === `bb-${idx()}` ? L('Mengunggah...', 'Uploading...') : L('Upload Foto', 'Upload Photo')}
                          <input
                            type="file"
                            accept="image/*"
                            hidden
                            disabled={uploadingKey() !== ''}
                            onChange={(e) => {
                              const file = e.currentTarget.files?.[0];
                              e.currentTarget.value = '';
                              const targetBbId = bb.id;
                              handleUploadFileToTarget(file, `bb-${targetBbId}`, (d, url) => {
                                const found = d.hero.billboards.find((item) => item.id === targetBbId);
                                if (found) found.imageUrl = url;
                              });
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <div class="input-group col-span-2">
                      <label>{L('Label / Caption Halus di Pojok Bawah (Opsional)', 'Subtle Bottom Corner Caption (Optional)')}</label>
                      <input
                        type="text"
                        value={bb.caption || ''}
                        onInput={(e) =>
                          patchDraft((d) => {
                            d.hero.billboards[idx()].caption = e.currentTarget.value;
                          })
                        }
                        placeholder={L('Cth: Cluster Setiabudi — Jakarta Selatan', 'e.g. Cluster Setiabudi — South Jakarta')}
                      />
                    </div>
                  </div>

                  <div class="cms-row-controls">
                    <button
                      type="button"
                      class="photo-ctrl-btn"
                      disabled={idx() === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveBillboard(idx(), -1);
                      }}
                      title={L('Geser ke Atas', 'Move Up')}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="photo-ctrl-btn"
                      disabled={idx() === (draft().hero.billboards || []).length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveBillboard(idx(), 1);
                      }}
                      title={L('Geser ke Bawah', 'Move Down')}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      class="btn-text danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeBillboard(idx());
                      }}
                    >
                      {L('Hapus', 'Remove')}
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>

      {/* TAB 2: POP-UP PROMO */}
      <Show when={subTab() === 'popup'}>
        <div class="form-section cms-card">
          <div class="section-header-inline">
            <div>
              <h3 class="section-heading no-margin">{L('Pop-Up Promo / Pengumuman Homepage', 'Homepage Promo / Announcement Pop-Up')}</h3>
              <p class="text-xs text-muted">
                {L('Muncul otomatis saat pengunjung publik membuka katalog utama.', 'Appears automatically when public visitors open the main catalog.')}
              </p>
            </div>
            <label class="cms-switch-label">
              <input
                type="checkbox"
                checked={draft().popup.enabled}
                onChange={(e) => patchDraft((d) => { d.popup.enabled = e.currentTarget.checked; })}
              />
              <span>{draft().popup.enabled ? L('Status: Aktif', 'Status: Active') : L('Status: Nonaktif', 'Status: Disabled')}</span>
            </label>
          </div>

          <div class="form-grid">
            <div class="input-group">
              <label>{L('Label Atas (Badge)', 'Top Badge Label')}</label>
              <input
                type="text"
                value={draft().popup.badge}
                onInput={(e) => patchDraft((d) => { d.popup.badge = e.currentTarget.value; })}
                placeholder={L('Cth: PROMO TERBATAS', 'e.g. LIMITED PROMO')}
              />
            </div>

            <div class="input-group">
              <label>{L('Judul Pop-Up', 'Pop-Up Title')}</label>
              <input
                type="text"
                value={draft().popup.title}
                onInput={(e) => patchDraft((d) => { d.popup.title = e.currentTarget.value; })}
              />
            </div>

            <div class="input-group col-span-2">
              <label>{L('Isi Deskripsi Pop-Up', 'Pop-Up Description')}</label>
              <textarea
                rows="3"
                value={draft().popup.description}
                onInput={(e) => patchDraft((d) => { d.popup.description = e.currentTarget.value; })}
              />
            </div>

            <div class="input-group col-span-2">
              <label>{L('Gambar Banner (Link Google Drive atau Upload Langsung)', 'Banner Image (Google Drive Link or Direct Upload)')}</label>
              <div class="media-input-row">
                <input
                  type="url"
                  value={draft().popup.imageUrl}
                  onInput={(e) => patchDraft((d) => { d.popup.imageUrl = e.currentTarget.value; })}
                  placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                />
                <label class="btn-secondary cms-upload-btn">
                  {uploadingKey() === 'popup' ? L('Mengunggah...', 'Uploading...') : L('Upload Banner', 'Upload Banner')}
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    disabled={uploadingKey() !== ''}
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      handleUploadFileToTarget(file, 'popup', (d, url) => {
                        d.popup.imageUrl = url;
                      });
                    }}
                  />
                </label>
              </div>
              <Show when={draft().popup.imageUrl}>
                <div class="cms-img-preview-box">
                  <img
                    src={normalizeDriveImageUrl(draft().popup.imageUrl)}
                    alt="Preview Banner Pop-Up"
                  />
                </div>
              </Show>
            </div>

            <div class="input-group">
              <label>{L('Teks Tombol Utama', 'Primary Button Text')}</label>
              <input
                type="text"
                value={draft().popup.ctaLabel}
                onInput={(e) => patchDraft((d) => { d.popup.ctaLabel = e.currentTarget.value; })}
              />
            </div>

            <div class="input-group">
              <label>{L('Aksi Tombol', 'Button Action')}</label>
              <select
                value={draft().popup.ctaAction}
                onChange={(e) => patchDraft((d) => { d.popup.ctaAction = e.currentTarget.value; })}
              >
                <option value="chatbot">{L('Buka Asisten AI (Chatbot)', 'Open AI Assistant (Chatbot)')}</option>
                <option value="link">{L('Buka Link Eksternal / WhatsApp', 'Open External Link / WhatsApp')}</option>
                <option value="close">{L('Hanya Tutup Pop-Up', 'Just Close Pop-Up')}</option>
              </select>
            </div>

            <Show when={draft().popup.ctaAction === 'link'}>
              <div class="input-group col-span-2">
                <label>{L('URL Tujuan Tombol', 'Button Target URL')}</label>
                <input
                  type="url"
                  value={draft().popup.ctaUrl}
                  onInput={(e) => patchDraft((d) => { d.popup.ctaUrl = e.currentTarget.value; })}
                  placeholder="https://wa.me/628..."
                />
              </div>
            </Show>

            <div class="input-group col-span-2">
              <label class="cms-checkbox-inline">
                <input
                  type="checkbox"
                  checked={draft().popup.showOncePerSession}
                  onChange={(e) =>
                    patchDraft((d) => { d.popup.showOncePerSession = e.currentTarget.checked; })
                  }
                />
                <span>{L('Tampilkan cukup 1 kali per sesi kunjungan', 'Show only once per visitor session')}</span>
              </label>
            </div>
          </div>
        </div>
      </Show>

      {/* TAB 3: CAROUSEL & STATISTIK */}
      <Show when={subTab() === 'carousel'}>
        <div class="form-section cms-card">
          <div class="section-header-inline">
            <div>
              <h3 class="section-heading no-margin">{L('Slide Carousel & Statistik Rekam Jejak', 'Track Record Carousel & Stats')}</h3>
              <p class="text-xs text-muted">
                {L(
                  'Kelola slide, angka statistik (misal 15+, 320+, 100%), dan foto dokumentasi dari Google Drive atau upload.',
                  'Manage slides, key metrics (e.g. 15+, 320+, 100%), and handover photos via Google Drive or upload.'
                )}
              </p>
            </div>
            <button type="button" class="btn-sm-primary" onClick={addSlide}>
              + {L('Tambah Slide', 'Add Slide')}
            </button>
          </div>

          <div class="cms-slide-selector">
            <For each={draft().carouselSlides}>
              {(slide, idx) => (
                <button
                  type="button"
                  class={`filter-pill-btn ${activeSlideIdx() === idx() ? 'active' : ''}`}
                  onClick={() => setActiveSlideIdx(idx())}
                >
                  Slide {idx() + 1}: {slide.tag || L('Tanpa Tag', 'Untagged')}
                </button>
              )}
            </For>
          </div>

          <Show when={currentSlide()}>
            <div class="cms-slide-editor">
              <div class="section-header-inline">
                <strong>{L('Mengedit Slide', 'Editing Slide')} #{activeSlideIdx() + 1}</strong>
                <button
                  type="button"
                  class="btn-sm-outline btn-danger-outline"
                  onClick={() => removeSlide(activeSlideIdx())}
                >
                  {L('Hapus Slide Ini', 'Delete This Slide')}
                </button>
              </div>

              <div class="form-grid">
                <div class="input-group">
                  <label>{L('Tag Atas Slide', 'Slide Top Tag')}</label>
                  <input
                    type="text"
                    value={currentSlide().tag}
                    onInput={(e) =>
                      patchDraft((d) => { d.carouselSlides[activeSlideIdx()].tag = e.currentTarget.value; })
                    }
                  />
                </div>
                <div class="input-group">
                  <label>{L('Judul Slide (Gunakan Enter untuk baris baru)', 'Slide Title (Use Enter for line breaks)')}</label>
                  <textarea
                    rows="2"
                    value={currentSlide().title}
                    onInput={(e) =>
                      patchDraft((d) => { d.carouselSlides[activeSlideIdx()].title = e.currentTarget.value; })
                    }
                  />
                </div>
                <div class="input-group col-span-2">
                  <label>{L('Deskripsi Slide', 'Slide Description')}</label>
                  <textarea
                    rows="2"
                    value={currentSlide().desc}
                    onInput={(e) =>
                      patchDraft((d) => { d.carouselSlides[activeSlideIdx()].desc = e.currentTarget.value; })
                    }
                  />
                </div>
              </div>

              <h4 class="cms-sub-heading">{L('Statistik (3 Kotak Angka)', 'Statistics (3 Metric Boxes)')}</h4>
              <div class="cms-stats-edit-grid">
                <For each={currentSlide().stats || []}>
                  {(st, stIdx) => (
                    <div class="cms-mini-box">
                      <div class="input-group">
                        <label>{L('Angka', 'Value')} #{stIdx() + 1}</label>
                        <input
                          type="text"
                          value={st.value}
                          onInput={(e) =>
                            patchDraft((d) => {
                              d.carouselSlides[activeSlideIdx()].stats[stIdx()].value =
                                e.currentTarget.value;
                            })
                          }
                        />
                      </div>
                      <div class="input-group mt-6">
                        <label>{L('Keterangan', 'Label')}</label>
                        <input
                          type="text"
                          value={st.label}
                          onInput={(e) =>
                            patchDraft((d) => {
                              d.carouselSlides[activeSlideIdx()].stats[stIdx()].label =
                                e.currentTarget.value;
                            })
                          }
                        />
                      </div>
                    </div>
                  )}
                </For>
              </div>

              <div class="section-header-inline mt-10">
                <h4 class="cms-sub-heading no-margin">{L('Foto Slide (Link Google Drive / Upload)', 'Slide Photos (Google Drive / Upload)')}</h4>
                <button
                  type="button"
                  class="btn-sm-outline"
                  onClick={() => addPhotoToSlide(activeSlideIdx())}
                >
                  + {L('Tambah Foto', 'Add Photo')}
                </button>
              </div>

              <div class="cms-photos-edit-list">
                <For each={currentSlide().photos || []}>
                  {(photo, pIdx) => (
                    <div class="cms-photo-edit-row">
                      <div class="cms-photo-thumb">
                        <Show
                          when={photo.url}
                          fallback={<span class="text-xs text-muted">{L('Kosong', 'Empty')}</span>}
                        >
                          <img src={normalizeDriveImageUrl(photo.url)} alt={photo.caption} />
                        </Show>
                      </div>
                      <div class="form-grid flex-1">
                        <div class="input-group col-span-2">
                          <label>{L('Link Google Drive / URL Foto', 'Google Drive Link / Photo URL')}</label>
                          <div class="media-input-row">
                            <input
                              type="url"
                              value={photo.url}
                              onInput={(e) =>
                                patchDraft((d) => {
                                  d.carouselSlides[activeSlideIdx()].photos[pIdx()].url =
                                    e.currentTarget.value;
                                })
                              }
                              placeholder="https://drive.google.com/file/d/.../view"
                            />
                            <label class="btn-secondary cms-upload-btn">
                              {uploadingKey() === `slide-${activeSlideIdx()}-${pIdx()}`
                                ? L('Mengunggah...', 'Uploading...')
                                : 'Upload'}
                              <input
                                type="file"
                                accept="image/*"
                                hidden
                                disabled={uploadingKey() !== ''}
                                onChange={(e) => {
                                  const file = e.currentTarget.files?.[0];
                                  e.currentTarget.value = '';
                                  handleUploadFileToTarget(
                                    file,
                                    `slide-${activeSlideIdx()}-${pIdx()}`,
                                    (d, url) => {
                                      const foundSlide = d.carouselSlides.find((s) => s.id === targetSlideId); if (foundSlide?.photos[targetPhotoIdx]) foundSlide.photos[targetPhotoIdx].url = url;
                                    }
                                  );
                                }}
                              />
                            </label>
                          </div>
                        </div>
                        <div class="input-group">
                          <label>{L('Label Kecil (Tag)', 'Small Tag Label')}</label>
                          <input
                            type="text"
                            value={photo.label}
                            onInput={(e) =>
                              patchDraft((d) => {
                                d.carouselSlides[activeSlideIdx()].photos[pIdx()].label =
                                  e.currentTarget.value;
                              })
                            }
                          />
                        </div>
                        <div class="input-group">
                          <label>{L('Caption Foto', 'Photo Caption')}</label>
                          <input
                            type="text"
                            value={photo.caption}
                            onInput={(e) =>
                              patchDraft((d) => {
                                d.carouselSlides[activeSlideIdx()].photos[pIdx()].caption =
                                  e.currentTarget.value;
                              })
                            }
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        class="btn-text danger"
                        onClick={() => removePhotoFromSlide(activeSlideIdx(), pIdx())}
                      >
                        {L('Hapus', 'Remove')}
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>
        </div>
      </Show>

      {/* TAB 4: SEKSI KEUNGGULAN */}
      <Show when={subTab() === 'showcase'}>
        <div class="form-section cms-card">
          <h3 class="section-heading">{L('Header Seksi Keunggulan', 'Highlights Section Header')}</h3>
          <div class="form-grid">
            <div class="input-group">
              <label>{L('Label Atas (Eyebrow)', 'Eyebrow Label')}</label>
              <input
                type="text"
                value={draft().showcase.eyebrow}
                onInput={(e) => patchDraft((d) => { d.showcase.eyebrow = e.currentTarget.value; })}
              />
            </div>
            <div class="input-group">
              <label>{L('Judul Seksi', 'Section Title')}</label>
              <input
                type="text"
                value={draft().showcase.title}
                onInput={(e) => patchDraft((d) => { d.showcase.title = e.currentTarget.value; })}
              />
            </div>
            <div class="input-group col-span-2">
              <label>{L('Subjudul Seksi', 'Section Subtitle')}</label>
              <textarea
                rows="2"
                value={draft().showcase.subtitle}
                onInput={(e) => patchDraft((d) => { d.showcase.subtitle = e.currentTarget.value; })}
              />
            </div>
          </div>

          <div class="section-header-inline mt-10">
            <h4 class="cms-sub-heading no-margin">
              {L('Daftar Kartu Keunggulan', 'Highlight Cards')} ({draft().showcase.cards.length})
            </h4>
            <button type="button" class="btn-sm-outline" onClick={addShowcaseCard}>
              + {L('Tambah Kartu', 'Add Card')}
            </button>
          </div>

          <div class="cms-cards-edit-list">
            <For each={draft().showcase.cards}>
              {(card, cIdx) => (
                <div class="cms-mini-box">
                  <div class="section-header-inline">
                    <strong>{L('Kartu', 'Card')} #{cIdx() + 1}</strong>
                    <Show when={draft().showcase.cards.length > 1}>
                      <button
                        type="button"
                        class="btn-text danger"
                        onClick={() => removeShowcaseCard(cIdx())}
                      >
                        {L('Hapus', 'Remove')}
                      </button>
                    </Show>
                  </div>
                  <div class="form-grid">
                    <div class="input-group">
                      <label>{L('Tag Nomor', 'Number Tag')}</label>
                      <input
                        type="text"
                        value={card.tag}
                        onInput={(e) =>
                          patchDraft((d) => { d.showcase.cards[cIdx()].tag = e.currentTarget.value; })
                        }
                      />
                    </div>
                    <div class="input-group">
                      <label>{L('Badge Pill', 'Badge Pill')}</label>
                      <input
                        type="text"
                        value={card.stat}
                        onInput={(e) =>
                          patchDraft((d) => { d.showcase.cards[cIdx()].stat = e.currentTarget.value; })
                        }
                      />
                    </div>
                    <div class="input-group col-span-2">
                      <label>{L('Judul Kartu', 'Card Title')}</label>
                      <input
                        type="text"
                        value={card.title}
                        onInput={(e) =>
                          patchDraft((d) => { d.showcase.cards[cIdx()].title = e.currentTarget.value; })
                        }
                      />
                    </div>
                    <div class="input-group col-span-2">
                      <label>{L('Deskripsi Kartu', 'Card Description')}</label>
                      <textarea
                        rows="2"
                        value={card.desc}
                        onInput={(e) =>
                          patchDraft((d) => { d.showcase.cards[cIdx()].desc = e.currentTarget.value; })
                        }
                      />
                    </div>
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
  
}