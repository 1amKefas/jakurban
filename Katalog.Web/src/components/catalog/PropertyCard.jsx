import { For, Show } from 'solid-js';
import { Icons } from '../common/Icons';
import { DEFAULT_COVER_IMG } from '../../constants/defaultData';
import { formatPublicLocation } from '../../services/api';
import { t, isEn, L, translateStatus } from '../../utils/i18n';

export default function PropertyCard(props) {
  const p = () => props.property || {};
  const coverImg = () => p().photos?.[0] || p().img || DEFAULT_COVER_IMG;
  const unitCount = () => (p().units || []).length;

  const formatAreaRange = (val) => (val && val !== '-' ? `${val} m²` : '');

  const specItems = () => {
    const items = [
      { title: L('Rentang Kamar Tidur', 'Bedroom Range'), Icon: Icons.Bed, value: p().bedsRange || p().beds || '-' },
      { title: L('Rentang Kamar Mandi', 'Bathroom Range'), Icon: Icons.Bath, value: p().bathsRange || p().baths || '-' },
    ];
    if (p().carportRange) {
      items.push({ title: L('Rentang Carport', 'Carport Range'), Icon: Icons.Car, value: p().carportRange });
    }
    return items;
  };

  const landAreaText = () => formatAreaRange(p().landAreaRange);
  const buildAreaText = () => formatAreaRange(p().buildAreaRange);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      props.onCardClick?.();
    }
  };

  return (
    <div
      class="property-card"
      role="button"
      tabIndex={0}
      onClick={props.onCardClick}
      onKeyDown={handleKeyDown}
    >
      <div class="card-img-container">
        <img src={coverImg()} alt={p().name} loading="lazy" decoding="async" />
        <span class="card-unit-badge">
          {unitCount() > 0
            ? `${unitCount()} ${unitCount() === 1 ? t('unitTypeSingle') : t('unitTypePlural')}`
            : translateStatus(p().status)}
        </span>
      </div>

      <div class="card-info">
        <div class="card-location-tag">
          <span>{formatPublicLocation(p().location)}</span>
        </div>
        <h3>{p().name}</h3>
        <span class="card-price">{p().priceRange || p().price}</span>

        <div class="card-specs-range">
          <For each={specItems()}>
            {(spec) => (
              <span class="card-spec-pill" title={spec.title}>
                <spec.Icon /> {spec.value}
              </span>
            )}
          </For>
        </div>

        <Show when={landAreaText() || buildAreaText()}>
          <div class="card-area-info">
            <Show when={landAreaText()}>
              <div class="card-area-row">
                <span class="card-area-label">{t('tableLand')}:</span>
                <span class="card-area-val">{landAreaText()}</span>
              </div>
            </Show>
            <Show when={buildAreaText()}>
              <div class="card-area-row">
                <span class="card-area-label">
                  {L('Luas Bangunan', 'Building Area', 'Keluasan Binaan')}:
                </span>
                <span class="card-area-val">{buildAreaText()}</span>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}