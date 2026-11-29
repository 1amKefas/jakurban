import { createSignal } from 'solid-js';
import { L } from '../../utils/i18n';
import { tr } from '../../utils/autoTranslate';

export default function SearchBar(props) {
  const [query, setQuery] = createSignal('');

  const resolvedPlaceholder = () => {
    const raw = String(props.placeholder || '').trim();
    if (!raw || raw === 'Lokasi, Nama Proyek, Harga ...') {
      return L('Lokasi, Nama Proyek, Harga ...', 'Location, Project Name, Price ...');
    }
    return tr(raw);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    props.onSearch?.(query().trim());
  };

  return (
    <form class="search-pill-container" onSubmit={handleSubmit}>
      <input
        type="text"
        class="search-pill-input"
        placeholder={resolvedPlaceholder()}
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      <button type="submit" class="search-pill-btn">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <span>{L('Cari', 'Search')}</span>
      </button>
    </form>
  );
}