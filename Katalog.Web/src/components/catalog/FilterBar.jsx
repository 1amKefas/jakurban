import { For } from 'solid-js';
import { t } from '../../utils/i18n';
import { formatPublicLocation } from '../../services/api';

const PRICE_OPTIONS = [
  { value: 'Semua', labelKey: 'filterAllPrices' },
  { value: '< Rp 500jt', labelKey: 'priceUnder500' },
  { value: 'Rp 500jt - 1M', labelKey: 'price500To1B' },
  { value: 'Rp 1M - 2M', labelKey: 'price1BTo2B' },
  { value: '> Rp 2M', labelKey: 'priceOver2B' }
];

const DEFAULT_LOCATIONS = [
  'Jakarta Selatan',
  'Jakarta Barat',
  'Jakarta Utara',
  'Jakarta Timur',
  'Jakarta Pusat'
];

const SORT_OPTIONS = [
  { value: 'Terbaru', labelKey: 'filterSortNewest' },
  { value: 'Harga Terendah', labelKey: 'filterSortLowest' },
  { value: 'Harga Tertinggi', labelKey: 'filterSortHighest' }
];

export default function FilterBar(props) {
  const currentLocation = () => props.filters?.location ?? '';
  const currentPriceRange = () => props.filters?.priceRange || 'Semua';
  const currentSort = () => props.filters?.sort || 'Terbaru';

  const emitChange = (patch) => {
    props.onFilter?.({
      location: currentLocation(),
      priceRange: currentPriceRange(),
      sort: currentSort(),
      ...patch
    });
  };

  const locationList = () =>
    Array.isArray(props.locations) && props.locations.length > 0
      ? props.locations
      : DEFAULT_LOCATIONS;

  return (
    <div class="filter-bar">
      <div class="filter-group">
        <label class="filter-label" for="filter-location">{t('filterLocation')}</label>
        <select
          id="filter-location"
          class="filter-select"
          value={currentLocation()}
          onInput={(e) => emitChange({ location: e.currentTarget.value })}
        >
          <option value="">{t('filterAllLocations')}</option>
          <For each={locationList()}>
            {(loc) => <option value={loc}>{formatPublicLocation(loc)}</option>}
          </For>
        </select>
      </div>

      <div class="filter-group">
        <span class="filter-label">{t('filterPrice')}</span>
        <div class="price-chips">
          <For each={PRICE_OPTIONS}>
            {(price) => (
              <button
                type="button"
                class={`price-chip ${currentPriceRange() === price.value ? 'active' : ''}`}
                onClick={() => emitChange({ priceRange: price.value })}
              >
                {t(price.labelKey)}
              </button>
            )}
          </For>
        </div>
      </div>

      <div class="filter-group">
        <label class="filter-label" for="filter-sort">{t('filterSort')}</label>
        <select
          id="filter-sort"
          class="filter-select"
          value={currentSort()}
          onInput={(e) => emitChange({ sort: e.currentTarget.value })}
        >
          <For each={SORT_OPTIONS}>
            {(opt) => <option value={opt.value}>{t(opt.labelKey)}</option>}
          </For>
        </select>
      </div>
    </div>
  );
}