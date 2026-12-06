import { createSignal, createMemo, createEffect, For, Show } from 'solid-js';
import {
  DEFAULT_HOMEPAGE_CONFIG,
  normalizeDriveImageUrl
} from '../../constants/homepageDefault';
import { tr } from '../../utils/autoTranslate';
import { t } from '../../utils/i18n';

export default function TrustHeroSlides(props) {
  const [activeIndex, setActiveIndex] = createSignal(0);

  const slides = createMemo(() =>
    Array.isArray(props.slides) && props.slides.length > 0
      ? props.slides
      : DEFAULT_HOMEPAGE_CONFIG.carouselSlides
  );

  createEffect(() => {
    if (activeIndex() >= slides().length) {
      setActiveIndex(0);
    }
  });

  const current = () => slides()[activeIndex()] || slides()[0];

  const validPhotos = createMemo(() =>
    (current().photos || []).filter((photo) => Boolean(normalizeDriveImageUrl(photo?.url)))
  );

  const prevSlide = () =>
    setActiveIndex((i) => (i - 1 + slides().length) % slides().length);
  const nextSlide = () =>
    setActiveIndex((i) => (i + 1) % slides().length);

  return (
    <section class="trust-hero-modern">
      <div class="trust-ambient-orb orb-1"></div>
      <div class="trust-ambient-orb orb-2"></div>

      <div class="container">
        <div class="trust-glass-shell">
          <div class="trust-modern-left">
            <div class="trust-top-meta">
              <span class="trust-modern-tag">{tr(current().tag)}</span>
              <div class="trust-slide-dots">
                <For each={slides()}>
                  {(_, idx) => (
                    <button
                      type="button"
                      class={`trust-dot-btn ${activeIndex() === idx() ? 'active' : ''}`}
                      onClick={() => setActiveIndex(idx())}
                      aria-label={`Slide ${idx() + 1}`}
                    />
                  )}
                </For>
              </div>
            </div>

            <h2>{tr(current().title)}</h2>
            <p>{tr(current().desc)}</p>

            <div class="trust-modern-stats">
              <For each={current().stats || []}>
                {(st) => (
                  <div class="trust-glass-stat">
                    <strong>{st.value}</strong>
                    <span>{tr(st.label)}</span>
                  </div>
                )}
              </For>
            </div>

            <Show when={slides().length > 1}>
              <div class="trust-modern-nav">
                <button type="button" class="trust-glass-btn" onClick={prevSlide}>
                  ← {t('prevBtn')}
                </button>
                <button type="button" class="trust-glass-btn" onClick={nextSlide}>
                  {t('nextBtn')} →
                </button>
              </div>
            </Show>
          </div>

          <div class="trust-modern-right">
            <For each={validPhotos()}>
              {(photo) => (
                <div class="trust-glass-photo">
                  <img
                    src={normalizeDriveImageUrl(photo.url)}
                    alt={photo.caption}
                    loading="lazy"
                  />
                  <div class="trust-photo-overlay">
                    <span class="trust-photo-tag">{tr(photo.label)}</span>
                    <strong>{tr(photo.caption)}</strong>
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    </section>
  );
}