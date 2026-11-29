import { For, Show } from 'solid-js';
import { Icons } from '../common/Icons';
import { DEFAULT_COVER_IMG } from '../../constants/defaultData';
import { formatPublicLocation } from '../../services/api';
import { t, isEn } from '../../utils/i18n';
import { translateStatus } from '../../utils/i18n';

/**
 * Kartu ringkasan proyek/cluster pada grid katalog utama.
 * Menampilkan foto sampul, jumlah tipe unit, lokasi kecamatan, kisaran harga, dan rentang spesifikasi.
 */
export default function PropertyCard(props) {
  const p = () => props.property || {};
  const coverImg = () => p().photos?.[0] || p().img || DEFAULT_COVER_IMG;
  const unitCount = () => (p().units || []).length;

  const carportRangeValue = () => {
    const units = p().units || [];
    if (units.length > 0) {
      const nums = units
        .map((u) => Number(u.carport ?? 0))
        .filter((v) => !Number.isNaN(v) && v >= 0);
      if (!nums.length || Math.max(...nums) <= 0) return '';
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      return min === max ? `${min}` : `${min} - ${max}`;
    }
    const val = Number(p().carport ?? 0);
    return val > 0 ? `${val}` : '';
  };

  const areaRangeValue = (rangeField, unitField) => {
    const precomputed = p()[rangeField];
    if (precomputed && precomputed !== '-') return `${precomputed} m²`;

    const units = p().units || [];
    const nums = units
      .map((u) => Number(u[unitField]))
      .filter((v) => !Number.isNaN(v) && v > 0);
    if (nums.length > 0) {
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      return min === max ? `${min} m²` : `${min} - ${max} m²`;
    }

    const fallback = Number(p()[unitField]);
    return !Number.isNaN(fallback) && fallback > 0 ? `${fallback} m²` : '';
  };

  const specItems = () => {
    const items = [
      { title: 'Rentang Kamar Tidur', Icon: Icons.Bed, value: p().bedsRange || p().beds || '-' },
      { title: 'Rentang Kamar Mandi', Icon: Icons.Bath, value: p().bathsRange || p().baths || '-' }
    ];
    const carportVal = carportRangeValue();
    if (carportVal) {
      items.push({ title: 'Rentang Carport', Icon: Icons.Car, value: carportVal });
    }
    return items;
  };

  const landAreaText = () => areaRangeValue('landAreaRange', 'landArea');
  const buildAreaText = () => areaRangeValue('buildAreaRange', 'buildArea');

  return (
    <div class="property-card" onClick={props.onCardClick}>
      <div class="card-img-container">
        <img src={coverImg()} alt={p().name} />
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
                  {isEn() ? 'Building Area' : 'Luas Bangunan'}:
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