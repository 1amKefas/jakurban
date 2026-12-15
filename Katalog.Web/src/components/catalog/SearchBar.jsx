import { createSignal, createEffect } from 'solid-js';
import { L } from '../../utils/i18n';
import { tr } from '../../utils/autoTranslate';
import { Icons } from '../common/Icons';

export default function SearchBar(props) {
  const [query, setQuery] = createSignal(props.value || '');

  // Ikut kosongkan input saat tombol "Reset Pencarian" di App.jsx diklik
  createEffect(() => {
    if (props.value !== undefined) {
      setQuery(props.value);
    }
  });

  const resolvedPlaceholder = () => {
    const raw = String(props.placeholder || '').trim();
    if (!raw || raw === 'Lokasi, Nama Proyek, Harga ...') {
      return L('Lokasi, Nama Proyek, Harga ...', 'Location, Project Name, Price ...', 'Lokasi, Nama Projek, Harga ...');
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
        <Icons.Search />
        <span>{L('Cari', 'Search')}</span>
      </button>
    </form>
  );
}