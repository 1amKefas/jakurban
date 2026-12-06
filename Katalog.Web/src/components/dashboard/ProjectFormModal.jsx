import { createSignal, createMemo, createEffect, For, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import { createDefaultUnitForm } from '../../constants/defaultData';
import { getStatusColor } from '../../utils/formatters';
import { apiService, cleanLocationForStorage, parseSmartRupiahNumber, resolveExactMapUrls } from '../../services/api';
import { RichTextContent } from '../../views/PropertyDetail';
import { L, isEn, translateJakartaRegion, translateStatus } from '../../utils/i18n';

export const JAKARTA_REGIONS = {
  'Jakarta Pusat': [
    'Cempaka Putih', 'Gambir', 'Johar Baru', 'Kemayoran',
    'Menteng', 'Sawah Besar', 'Senen', 'Tanah Abang'
  ],
  'Jakarta Utara': [
    'Cilincing', 'Kelapa Gading', 'Koja',
    'Pademangan', 'Penjaringan', 'Tanjung Priok'
  ],
  'Jakarta Barat': [
    'Cengkareng', 'Grogol Petamburan', 'Kalideres', 'Kebon Jeruk',
    'Kembangan', 'Palmerah', 'Taman Sari', 'Tambora'
  ],
  'Jakarta Selatan': [
    'Cilandak', 'Jagakarsa', 'Kebayoran Baru', 'Kebayoran Lama', 'Mampang Prapatan',
    'Pancoran', 'Pasar Minggu', 'Pesanggrahan', 'Setiabudi', 'Tebet'
  ],
  'Jakarta Timur': [
    'Cakung', 'Cipayung', 'Ciracas', 'Duren Sawit', 'Jatinegara',
    'Kramat Jati', 'Makasar', 'Matraman', 'Pasar Rebo', 'Pulo Gadung'
  ],
  'Kepulauan Seribu': [
    'Kepulauan Seribu Utara', 'Kepulauan Seribu Selatan'
  ]
};

const KOTA_LIST = Object.keys(JAKARTA_REGIONS);

const SvgBase = (props) => (
  <svg
    width={props.size || 15}
    height={props.size || 15}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={props.strokeWidth || 1.8}
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    {props.children}
  </svg>
);

const ModalIcon = {
  Close: () => (
    <SvgBase size={16} strokeWidth={2}>
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </SvgBase>
  ),
  Camera: () => (
    <SvgBase>
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
      <circle cx="12" cy="13" r="4"></circle>
    </SvgBase>
  ),
  Upload: () => (
    <SvgBase>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
      <polyline points="17 8 12 3 7 8"></polyline>
      <line x1="12" y1="3" x2="12" y2="15"></line>
    </SvgBase>
  ),
  MapPin: () => (
    <SvgBase>
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
      <circle cx="12" cy="10" r="3"></circle>
    </SvgBase>
  ),
  ArrowLeft: () => (
    <SvgBase size={14} strokeWidth={2.2}>
      <polyline points="15 18 9 12 15 6"></polyline>
    </SvgBase>
  ),
  ArrowRight: () => (
    <SvgBase size={14} strokeWidth={2.2}>
      <polyline points="9 18 15 12 9 6"></polyline>
    </SvgBase>
  )
};

const removeAtIndex = (list, index) => (list || []).filter((_, idx) => idx !== index);

const promoteToFirst = (list, index) => {
  const arr = [...(list || [])];
  if (index <= 0 || index >= arr.length) return arr;
  const [chosen] = arr.splice(index, 1);
  arr.unshift(chosen);
  return arr;
};

const moveItem = (list, index, direction) => {
  const arr = [...(list || [])];
  const targetIdx = index + direction;
  if (targetIdx < 0 || targetIdx >= arr.length) return arr;
  [arr[index], arr[targetIdx]] = [arr[targetIdx], arr[index]];
  return arr;
};

const reorderList = (list, fromIndex, toIndex) => {
  const arr = [...(list || [])];
  if (
    fromIndex === null ||
    toIndex === null ||
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= arr.length ||
    toIndex >= arr.length
  ) {
    return arr;
  }
  const [moved] = arr.splice(fromIndex, 1);
  arr.splice(toIndex, 0, moved);
  return arr;
};

function PhotoManagerCard(props) {
  const [isDragOver, setIsDragOver] = createSignal(false);

  const handleDragStart = (e) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(props.index));
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragOver(false);
    const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
    if (!Number.isNaN(fromIdx) && fromIdx !== props.index) {
      props.onDropReorder?.(fromIdx, props.index);
    }
  };

  return (
    <div
      class={`photo-manager-card ${props.index === 0 ? 'is-cover' : ''} ${
        isDragOver() ? 'drag-over' : ''
      }`}
      draggable={true}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      title="Tahan dan geser (Drag & Drop) untuk mengubah urutan foto"
    >
      <div class="photo-manager-img-wrap">
        <img src={props.photo} alt={`${props.altPrefix || 'Foto'} ${props.index + 1}`} loading="lazy" />
        <span class="photo-order-badge">
          {props.index === 0 ? props.coverLabel : `#${props.index + 1}`}
        </span>
        <button
          type="button"
          class="remove-media-btn"
          onClick={props.onRemove}
          title={L('Hapus Foto', 'Delete Photo')}
        >
          <ModalIcon.Close />
        </button>
      </div>

      <div class="photo-manager-controls">
        <button
          type="button"
          class="photo-ctrl-btn arrow-btn"
          disabled={props.index === 0}
          onClick={props.onMoveLeft}
          title={L('Geser ke Kiri', 'Move Left')}
          aria-label={L('Geser ke Kiri', 'Move Left')}
        >
          <ModalIcon.ArrowLeft />
        </button>
        <Show
          when={props.index !== 0}
          fallback={<span class="cover-active-label">{L('Utama', 'Primary')}</span>}
        >
          <button
            type="button"
            class="photo-ctrl-btn make-cover"
            onClick={props.onSetCover}
            title="Jadikan Cover"
          >
            Set Cover
          </button>
        </Show>
        <button
          type="button"
          class="photo-ctrl-btn arrow-btn"
          disabled={props.index === props.total - 1}
          onClick={props.onMoveRight}
          title={L('Geser ke Kanan', 'Move Right')}
          aria-label={L('Geser ke Kanan', 'Move Right')}
        >
          <ModalIcon.ArrowRight />
        </button>
      </div>

      {props.children}
    </div>
  );
}

function RichDescriptionEditor(props) {
  const [showPreview, setShowPreview] = createSignal(false);
  let textareaRef;

  const insertFormat = (type) => {
    const el = textareaRef;
    if (!el) return;

    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const currentVal = String(props.value || '');
    const selected = currentVal.slice(start, end);

    let replacement = '';
    let cursorOffset = 0;

    if (type === 'bold') {
      replacement = `**${selected || 'teks tebal'}**`;
      cursorOffset = selected ? replacement.length : 2;
    } else if (type === 'italic') {
      replacement = `*${selected || 'teks miring'}*`;
      cursorOffset = selected ? replacement.length : 1;
    } else if (type === 'heading') {
      const prefix = start > 0 && currentVal[start - 1] !== '\n' ? '\n### ' : '### ';
      replacement = `${prefix}${selected || 'Subjudul Bagian'}`;
      cursorOffset = replacement.length;
    } else if (type === 'bullet') {
      const lines = (selected || 'Item daftar').split('\n');
      const formatted = lines.map((l) => `- ${l.replace(/^[-•*]\s+/, '')}`).join('\n');
      const prefix = start > 0 && currentVal[start - 1] !== '\n' ? '\n' : '';
      replacement = `${prefix}${formatted}`;
      cursorOffset = replacement.length;
    } else if (type === 'number') {
      const lines = (selected || 'Item pertama\nItem kedua').split('\n');
      const formatted = lines
        .map((l, idx) => `${idx + 1}. ${l.replace(/^\d+[.)]\s+/, '')}`)
        .join('\n');
      const prefix = start > 0 && currentVal[start - 1] !== '\n' ? '\n' : '';
      replacement = `${prefix}${formatted}`;
      cursorOffset = replacement.length;
    } else if (type === 'link') {
      const label = selected || window.prompt('Masukkan teks untuk link:', 'Lihat Brosur / Lokasi') || 'Tautan';
      const url = window.prompt('Masukkan URL tujuan (https://...):', 'https://');
      if (!url) return;
      replacement = `[${label}](${url.trim()})`;
      cursorOffset = replacement.length;
    }

    const nextValue = currentVal.slice(0, start) + replacement + currentVal.slice(end);
    props.onChange(nextValue);

    requestAnimationFrame(() => {
      el.focus();
      const pos = start + cursorOffset;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div class="rich-editor-wrapper">
      <div class="rich-editor-toolbar">
        <div class="rich-toolbar-group">
          <button type="button" class="rich-tool-btn" onClick={() => insertFormat('bold')} title="Tebal (Bold)">
            <strong>B</strong>
          </button>
          <button type="button" class="rich-tool-btn" onClick={() => insertFormat('italic')} title="Miring (Italic)">
            <em>I</em>
          </button>
          <button type="button" class="rich-tool-btn" onClick={() => insertFormat('heading')} title="Subjudul">
            H3
          </button>
          <button type="button" class="rich-tool-btn" onClick={() => insertFormat('bullet')} title="Bullet List">
            • List
          </button>
          <button type="button" class="rich-tool-btn" onClick={() => insertFormat('number')} title="Numbered List">
            1. List
          </button>
          <button type="button" class="rich-tool-btn" onClick={() => insertFormat('link')} title="Sematkan Tautan (Link)">
            + Link
          </button>
        </div>
        <button
          type="button"
          class={`rich-tool-btn preview-toggle ${showPreview() ? 'active' : ''}`}
          onClick={() => setShowPreview((prev) => !prev)}
        >
          {showPreview() ? L('Mode Edit', 'Edit Mode') : L('Lihat Preview', 'Preview')}
        </button>
      </div>

      <Show
        when={!showPreview()}
        fallback={
          <div class="rich-editor-preview">
            <RichTextContent
              text={props.value}
              fallback="Belum ada deskripsi yang ditulis."
            />
          </div>
        }
      >
        <textarea
          ref={textareaRef}
          rows={props.rows || 8}
          placeholder={props.placeholder}
          value={props.value || ''}
          onInput={(e) => props.onChange(e.currentTarget.value)}
        ></textarea>
      </Show>
      <span class="text-xs text-muted">
        Tips: Gunakan tombol di atas atau ketik <code>**tebal**</code>, <code>*miring*</code>, <code>- list</code>, <code>1. nomor</code>, dan <code>[Teks](https://...)</code>.
      </span>
    </div>
  );
}

export default function ProjectFormModal(props) {
  const [photoUrlInput, setPhotoUrlInput] = createSignal('');
  const [unitPhotoUrlInput, setUnitPhotoUrlInput] = createSignal('');
  const [isUploadingPhoto, setIsUploadingPhoto] = createSignal(false);
  const [editingUnitIndex, setEditingUnitIndex] = createSignal(null);
  const [unitDraft, setUnitDraft] = createStore(createDefaultUnitForm());

  const [selectedKota, setSelectedKota] = createSignal('');
  const [selectedKecamatan, setSelectedKecamatan] = createSignal('');

  const kecamatanList = createMemo(() => JAKARTA_REGIONS[selectedKota()] || []);

  const toRawDigitString = (unitObj) => {
    const num = parseSmartRupiahNumber(unitObj?.rawPrice || unitObj?.price || '');
    return num > 0 ? String(num) : '';
  };

  const syncLocationString = (kota, kec) => {
    const parts = [];
    if (kec) parts.push(kec);
    if (kota) parts.push(kota);
    props.setProjectForm('location', parts.join(', '));
  };

  const handleKotaChange = (e) => {
    const kota = e.currentTarget.value;
    setSelectedKota(kota);
    setSelectedKecamatan('');
    syncLocationString(kota, '');
  };

  const handleKecamatanChange = (e) => {
    const kec = e.currentTarget.value;
    setSelectedKecamatan(kec);
    syncLocationString(selectedKota(), kec);
  };

  let wasModalOpen = false;
  createEffect(() => {
    const isOpen = !!props.show;
    if (!isOpen) {
      wasModalOpen = false;
      setEditingUnitIndex(null);
      setUnitDraft(createDefaultUnitForm());
      setPhotoUrlInput('');
      setUnitPhotoUrlInput('');
      return;
    }

    if (!wasModalOpen) {
      wasModalOpen = true;
      setEditingUnitIndex(null);
      setUnitDraft(createDefaultUnitForm());

      const normalizedLoc = cleanLocationForStorage(props.projectForm.location || '');
      const loc = normalizedLoc.toLowerCase();
      const matchedKota = KOTA_LIST.find((kota) => loc.includes(kota.toLowerCase())) || '';
      const matchedKec = matchedKota
        ? JAKARTA_REGIONS[matchedKota].find((kec) => loc.includes(kec.toLowerCase())) || ''
        : '';

      setSelectedKota(matchedKota);
      setSelectedKecamatan(matchedKec);
    }
  });

  const handleProjectInput = (field) => (e) => {
    const val = e.currentTarget.value;
    props.setProjectForm(field, val);

    if (field === 'location') {
      const loc = val.toLowerCase();
      const matchedKota = KOTA_LIST.find((kota) => loc.includes(kota.toLowerCase()));
      if (matchedKota) {
        setSelectedKota(matchedKota);
        const matchedKec = JAKARTA_REGIONS[matchedKota].find((kec) =>
          loc.includes(kec.toLowerCase())
        );
        if (matchedKec) setSelectedKecamatan(matchedKec);
      }
    }
    if (field === 'exactLocation' && /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(val.trim())) {
      apiService.resolveShortMapUrl?.(val.trim())
        .then((res) => {
          if (res?.resolvedUrl && res.resolvedUrl !== val.trim()) {
            props.setProjectForm('exactLocation', res.resolvedUrl);
          }
        })
        .catch(() => {});
    }
  };

  const handleUnitInput = (field) => (e) => {
    if (field === 'price') {
      const rawDigits = e.currentTarget.value.replace(/[^\d]/g, '');
      setUnitDraft('price', rawDigits);
      setUnitDraft('rawPrice', rawDigits ? Number(rawDigits) : 0);
      return;
    }
    setUnitDraft(field, e.currentTarget.value);
  };

  const appendUniquePhotos = (existing = [], incoming = []) => {
    const merged = [...existing];
    for (const url of incoming) {
      if (url && !merged.includes(url)) merged.push(url);
    }
    return merged;
  };

  const handleAddPhotoUrl = () => {
    const url = photoUrlInput().trim();
    if (!url) return;
    props.setProjectForm('photos', appendUniquePhotos(props.projectForm.photos, [url]));
    setPhotoUrlInput('');
  };

  /**
   * Mengompres foto ke WebP lalu mengunggah seluruh file terpilih ke Cloudflare R2.
   */
  const uploadSelectedPhotoFiles = async (e) => {
    const files = Array.from(e.currentTarget.files || []).filter((f) =>
      f.type.startsWith('image/')
    );
    e.currentTarget.value = '';
    if (!files.length) return [];

    setIsUploadingPhoto(true);
    try {
      return await Promise.all(files.map((file) => apiService.uploadImage(file)));
    } catch (err) {
      alert(`Gagal mengunggah foto: ${err.message}`);
      return [];
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handlePhotoFilesUpload = async (e) => {
    const uploadedUrls = await uploadSelectedPhotoFiles(e);
    if (uploadedUrls.length) {
      props.setProjectForm('photos', appendUniquePhotos(props.projectForm.photos, uploadedUrls));
    }
  };

  const handleAssignProjectPhotoToUnit = (photoUrl, unitIndexStr) => {
    if (unitIndexStr === '') return;
    if (unitIndexStr === 'ALL') {
      const updatedAll = (props.projectForm.units || []).map((u) => {
        const cur = Array.isArray(u.photos) ? u.photos : [];
        return cur.includes(photoUrl) ? u : { ...u, photos: [...cur, photoUrl] };
      });
      props.setProjectForm('units', updatedAll);
      return;
    }

    const idx = Number(unitIndexStr);
    if (Number.isNaN(idx) || !props.projectForm.units[idx]) return;
    const targetUnit = props.projectForm.units[idx];
    const currentPhotos = Array.isArray(targetUnit.photos) ? [...targetUnit.photos] : [];
    if (!currentPhotos.includes(photoUrl)) {
      const updatedUnits = [...props.projectForm.units];
      updatedUnits[idx] = { ...targetUnit, photos: [...currentPhotos, photoUrl] };
      props.setProjectForm('units', updatedUnits);
    }
    if (editingUnitIndex() === idx) {
      const draftPhotos = Array.isArray(unitDraft.photos) ? [...unitDraft.photos] : [];
      if (!draftPhotos.includes(photoUrl)) {
        setUnitDraft('photos', [...draftPhotos, photoUrl]);
      }
    }
  };

  const togglePhotoInUnitDraft = (photoUrl) => {
    const current = Array.isArray(unitDraft.photos) ? [...unitDraft.photos] : [];
    setUnitDraft(
      'photos',
      current.includes(photoUrl)
        ? current.filter((p) => p !== photoUrl)
        : [...current, photoUrl]
    );
  };

  const handleAddUnitPhotoUrl = () => {
    const url = unitPhotoUrlInput().trim();
    if (!url) return;
    setUnitDraft('photos', appendUniquePhotos(unitDraft.photos, [url]));
    props.setProjectForm('photos', appendUniquePhotos(props.projectForm.photos, [url]));
    setUnitPhotoUrlInput('');
  };

  const handleUnitPhotoFilesUpload = async (e) => {
    const uploadedUrls = await uploadSelectedPhotoFiles(e);
    if (uploadedUrls.length) {
      setUnitDraft('photos', appendUniquePhotos(unitDraft.photos, uploadedUrls));
      props.setProjectForm('photos', appendUniquePhotos(props.projectForm.photos, uploadedUrls));
    }
  };

  const resetUnitDraft = () => {
    setUnitDraft(createDefaultUnitForm());
    setEditingUnitIndex(null);
    props.setShowUnitForm(false);
  };

  const handleSaveUnitToProject = () => {
    const rawDigitPrice = String(unitDraft.price ?? '').replace(/[^\d]/g, '');
    const cleanName = String(unitDraft.name ?? '').trim();
    const cleanLand = String(unitDraft.landArea ?? '').trim();
    const cleanBuild = String(unitDraft.buildArea ?? '').trim();
    const cleanBeds = String(unitDraft.beds ?? '').trim();
    const cleanBaths = String(unitDraft.baths ?? '').trim();
    const cleanCarport = String(unitDraft.carport ?? '').trim();
    const cleanStatus = String(unitDraft.status ?? '').trim();
    const unitPhotos = Array.isArray(unitDraft.photos) ? unitDraft.photos : [];

    if (
      !cleanName ||
      !rawDigitPrice ||
      Number(rawDigitPrice) <= 0 ||
      !cleanLand ||
      !cleanBuild ||
      cleanBeds === '' ||
      cleanBaths === '' ||
      cleanCarport === '' ||
      !cleanStatus
    ) {
      alert(
        'Semua kolom spesifikasi Unit (Nama Unit, Harga, Luas Tanah, Luas Bangunan, Kamar Tidur, Kamar Mandi, Carport, dan Status) wajib diisi!'
      );
      return;
    }

    if (unitPhotos.length === 0) {
      alert('Wajib memilih atau mengunggah minimal 1 Foto untuk Unit ini!');
      return;
    }

    const savedUnit = {
      ...unitDraft,
      name: cleanName,
      price: rawDigitPrice,
      rawPrice: Number(rawDigitPrice) || 0,
      landArea: cleanLand,
      buildArea: cleanBuild,
      beds: Number(cleanBeds),
      baths: Number(cleanBaths),
      carport: Number(cleanCarport),
      status: cleanStatus,
      photos: [...unitPhotos],
      videos: [],
      id: unitDraft.id || Date.now()
    };

    if (editingUnitIndex() !== null) {
      const updatedUnits = [...props.projectForm.units];
      updatedUnits[editingUnitIndex()] = savedUnit;
      props.setProjectForm('units', updatedUnits);
    } else {
      props.setProjectForm('units', [...props.projectForm.units, savedUnit]);
    }

    resetUnitDraft();
  };

  const handleModalSubmit = (e) => {
    e.preventDefault();

    if (isUploadingPhoto()) {
      alert(L('Mohon tunggu proses unggah foto selesai terlebih dahulu.', 'Please wait for photo uploads to finish first.'));
      return;
    }

    if (props.showUnitForm && (String(unitDraft.name || '').trim() || String(unitDraft.price || '').trim())) {
      const proceed = confirm(L(
        'Form unit yang sedang terbuka belum diklik "Simpan Unit ke Daftar" dan isiannya akan terabaikan. Tetap lanjut simpan proyek?',
        'The open unit form has not been saved to the list and will be discarded. Continue saving the project anyway?'
      ));
      if (!proceed) return;
    }

    if (!String(props.projectForm.name || '').trim()) {
      alert(L('Nama Proyek / Cluster wajib diisi!', 'Project / Cluster name is required!'));
      return;
    }

    if (!selectedKota() || !selectedKecamatan() || !String(props.projectForm.location || '').trim()) {
      alert(L(
        'Kota Administrasi, Kecamatan, dan Lokasi Project wajib dipilih/diisi!',
        'Administrative City, Sub-district, and Project Location are required!'
      ));
      return;
    }

    if (!Array.isArray(props.projectForm.photos) || props.projectForm.photos.length === 0) {
      alert(L('Wajib mengunggah atau menambahkan minimal 1 Foto Project!', 'At least 1 Project Photo is required!'));
      return;
    }

    if (!Array.isArray(props.projectForm.units) || props.projectForm.units.length === 0) {
      alert(L(
        'Wajib menambahkan minimal 1 Tipe Unit ke dalam daftar project sebelum menyimpan!',
        'Please add at least 1 Unit Type before saving the project!'
      ));
      return;
    }

    props.onSubmit(e);
  };

  const handleEditUnitInModal = (index) => {
    const target = props.projectForm.units[index];
    const cleanDigits = toRawDigitString(target);

    setUnitDraft({
      ...createDefaultUnitForm(),
      ...target,
      price: cleanDigits,
      rawPrice: cleanDigits ? Number(cleanDigits) : 0,
      carport: target.carport ?? 1,
      photos: Array.isArray(target.photos) ? [...target.photos] : []
    });
    setEditingUnitIndex(index);
    props.setShowUnitForm(true);
  };

  const handleRemoveProjectPhoto = (index) => {
    const removedUrl = props.projectForm.photos[index];
    props.setProjectForm('photos', removeAtIndex(props.projectForm.photos, index));

    if (!removedUrl) return;
    // Ikut bersihkan referensi foto yang dihapus dari seluruh unit & draft unit
    props.setProjectForm(
      'units',
      (props.projectForm.units || []).map((u) => ({
        ...u,
        photos: (u.photos || []).filter((p) => p !== removedUrl)
      }))
    );
    if (Array.isArray(unitDraft.photos) && unitDraft.photos.includes(removedUrl)) {
      setUnitDraft('photos', unitDraft.photos.filter((p) => p !== removedUrl));
    }
  };

  return (
    <Show when={props.show}>
      <div class="modal-backdrop" onClick={props.onClose}>
        <div class="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()}>
          <div class="modal-header">
            <div>
              <h2>
                {props.isEditing
                  ? L('Edit Project Properti', 'Edit Property Project')
                  : L('Tambah Project Baru', 'Add New Project')}
              </h2>
              <p class="modal-subtitle">
                {L(
                  'Atur informasi proyek, pilih Kecamatan, urutkan foto cover, dan assign foto ke unit.',
                  'Configure project details, district location, cover photo order, and assign photos to units.'
                )}
              </p>
            </div>
            <button type="button" class="btn-close" onClick={props.onClose} aria-label={L('Tutup Modal', 'Close Modal')}>
              <ModalIcon.Close />
            </button>
          </div>

          <form onSubmit={handleModalSubmit} class="modal-body scrollable-body">
            {/* SECTION 1 */}
            <div class="form-section">
              <h3 class="section-heading">{L('1. Informasi & Lokasi Proyek / Cluster', '1. Project / Cluster Info & Location')}</h3>
              <div class="form-grid">
                <div class="input-group col-span-2">
                  <label>{L('Nama Proyek / Cluster *', 'Project / Cluster Name *')}</label>
                  <input
                    type="text"
                    placeholder={L('Cth: Cluster Emerald Residence', 'e.g. Cluster Emerald Residence')}
                    value={props.projectForm.name}
                    onInput={handleProjectInput('name')}
                    required
                  />
                </div>

                <div class="input-group col-span-2">
                  <label>{L('Pilih Lokasi', 'Select Location')}</label>
                  <div class="location-cascade-grid two-cols">
                    <div class="input-group">
                      <span class="sub-label">{L('1. Kota / Kab. Administrasi', '1. Administrative City / Region')}</span>
                      <select value={selectedKota()} onChange={handleKotaChange}>
                        <option value="">{L('-- Pilih Kota / Kabupaten --', '-- Select City / Region --')}</option>
                        <For each={KOTA_LIST}>
                          {(kota) => <option value={kota}>{translateJakartaRegion(kota)}</option>}
                        </For>
                      </select>
                    </div>

                    <div class="input-group">
                      <span class="sub-label">{L('2. Kecamatan', '2. Sub-district')}</span>
                      <select
                        value={selectedKecamatan()}
                        onChange={handleKecamatanChange}
                        disabled={!selectedKota()}
                      >
                        <option value="">
                          {selectedKota()
                            ? L('-- Pilih Kecamatan --', '-- Select Sub-district --')
                            : L('Pilih Kota dulu', 'Select City first')}
                        </option>
                        <For each={kecamatanList()}>
                          {(kec) => <option value={kec}>{L(`Kec. ${kec}`, kec)}</option>}
                        </For>
                      </select>
                    </div>
                  </div>
                </div>

                <div class="input-group col-span-2">
                  <label class="label-with-icon">
                    <ModalIcon.MapPin />
                    <span>{L('Lokasi Proyek *', 'Project Location *')}</span>
                  </label>
                  <input
                    type="text"
                    placeholder={L('Kec. ..., Jakarta ...', 'Sub-district, Jakarta ...')}
                    value={props.projectForm.location}
                    onInput={handleProjectInput('location')}
                    required
                  />
                </div>

                <div class="input-group">
                  <label>{L('Daya Listrik Standar (VA)', 'Standard Electricity (VA)')}</label>
                  <input
                    type="number"
                    min="900"
                    step="100"
                    placeholder="2200"
                    value={props.projectForm.electricity ?? 2200}
                    onInput={(e) =>
                      props.setProjectForm('electricity', parseInt(e.currentTarget.value, 10) || 2200)
                    }
                  />
                </div>

                <div class="input-group col-span-2">
                  <label class="label-with-icon">
                    <ModalIcon.MapPin />
                    <span>{L('Link Lokasi', 'Exact Map Link / Coordinates')}</span>
                  </label>
                  <input
                    type="text"
                    placeholder={L('Link Google Maps, atau koordinat (-6.2146, 106.8451)', 'Google Maps link or coordinates (-6.2146, 106.8451)')}
                    value={props.projectForm.exactLocation || ''}
                    onInput={handleProjectInput('exactLocation')}
                  />
                  <span class="text-xs text-muted">
                    {L(
                      'Opsional: Buka Google Maps → Bagikan (Share) → Sematkan Peta, lalu tempel di sini untuk menampilkan titik lokasi persis.',
                      'Optional: Open Google Maps → Share → Embed a map, then paste here to show the exact pin.'
                    )}
                  </span>

                  <Show when={(props.projectForm.exactLocation || '').trim()}>
                    <div class="exact-map-preview-box">
                      <iframe
                        title="Preview Exact Location"
                        src={resolveExactMapUrls(props.projectForm.exactLocation, props.projectForm.location).mapEmbedUrl}
                        class="map-iframe"
                        loading="lazy"
                      ></iframe>
                    </div>
                  </Show>
                </div>

                <div class="input-group col-span-2">
                  <label>{L('Deskripsi Project & Fasilitas Kawasan', 'Project Description & Area Facilities')}</label>
                  <RichDescriptionEditor
                    rows={8}
                    placeholder={L(
                      'Fasilitas keamanan 24 jam, clubhouse, dekat akses tol, atau tautan brosur...',
                      '24-hour security, clubhouse, toll road access, or brochure link...'
                    )}
                    value={props.projectForm.description}
                    onChange={(val) => props.setProjectForm('description', val)}
                  />
                </div>
              </div>
            </div>

            {/* SECTION 2 */}
            <div class="form-section">
              <h3 class="section-heading">
                {L('2. Galeri Foto Proyek (Atur Cover & Assign foto ke Unit)', '2. Project Photo Gallery (Set Cover & Assign to Units)')}
              </h3>
              <p class="text-xs text-muted section-subhint">
                {L('Foto urutan #1 otomatis menjadi', 'Photo #1 automatically becomes the')} <strong>{L('Cover Utama', 'Main Cover')}</strong>.
              </p>

              <div class="form-grid">
                <div class="media-box col-span-2">
                  <label class="media-label label-with-icon">
                    <ModalIcon.Camera />
                    <span>{L('Foto Project', 'Project Photos')} ({props.projectForm.photos.length})</span>
                  </label>
                  <div class="media-input-row">
                    <input
                      type="url"
                      placeholder={L('Tempel URL foto...', 'Paste photo URL...')}
                      value={photoUrlInput()}
                      onInput={(e) => setPhotoUrlInput(e.currentTarget.value)}
                    />
                    <button type="button" class="btn-secondary" onClick={handleAddPhotoUrl}>
                      + {L('Link Foto', 'Add URL')}
                    </button>
                  </div>
                  <label class="upload-dropzone label-with-icon-center">
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={isUploadingPhoto()}
                      onChange={handlePhotoFilesUpload}
                      hidden
                    />
                    <ModalIcon.Upload />
                    <span>
                      {isUploadingPhoto()
                        ? L('Mengunggah foto...', 'Uploading photos...')
                        : L('Pilih Beberapa File Foto dari Perangkat', 'Select Multiple Photo Files from Device')}
                    </span>
                  </label>

                  <Show when={props.projectForm.photos.length > 0}>
                    <div class="photo-manager-grid">
                      <For each={props.projectForm.photos}>
                        {(photo, idx) => {
                          const assignedUnitsCount = () =>
                            (props.projectForm.units || []).filter((u) =>
                              (u.photos || []).includes(photo)
                            ).length;

                          return (
                            <PhotoManagerCard
                              photo={photo}
                              index={idx()}
                              total={props.projectForm.photos.length}
                              coverLabel="COVER CARD"
                              altPrefix="Photo"
                              onRemove={() =>
                                handleRemoveProjectPhoto(idx())
                              }
                              onMoveLeft={() =>
                                props.setProjectForm('photos', moveItem(props.projectForm.photos, idx(), -1))
                              }
                              onMoveRight={() =>
                                props.setProjectForm('photos', moveItem(props.projectForm.photos, idx(), 1))
                              }
                              onSetCover={() =>
                                props.setProjectForm('photos', promoteToFirst(props.projectForm.photos, idx()))
                              }
                              onDropReorder={(fromIdx, toIdx) =>
                                props.setProjectForm('photos', reorderList(props.projectForm.photos, fromIdx, toIdx))
                              }
                            >
                              <Show when={(props.projectForm.units || []).length > 0}>
                                <div class="photo-assign-row">
                                  <select
                                    class="photo-assign-select"
                                    onChange={(e) => {
                                      handleAssignProjectPhotoToUnit(photo, e.currentTarget.value);
                                      e.currentTarget.value = '';
                                    }}
                                  >
                                    <option value="">
                                      {L(`Assign ke Unit (${assignedUnitsCount()} terpilih)`, `Assign to Unit (${assignedUnitsCount()} selected)`)}
                                    </option>
                                    <option value="ALL">{L('Semua Unit', 'All Units')}</option>
                                    <For each={props.projectForm.units}>
                                      {(u, uIdx) => (
                                        <option value={uIdx()}>
                                          {(u.photos || []).includes(photo) ? L('[Terpilih] ', '[Selected] ') : ''}
                                          {u.name}
                                        </option>
                                      )}
                                    </For>
                                  </select>
                                </div>
                              </Show>
                            </PhotoManagerCard>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                </div>
              </div>
            </div>

            {/* SECTION 3 */}
            <div class="form-section">
              <div class="section-header-inline">
                <div>
                  <h3 class="section-heading no-margin">
                    {L('3. Daftar Unit di Proyek Ini', '3. Unit Types in This Project')} ({props.projectForm.units.length})
                  </h3>
                  <span class="text-xs text-muted">
                    {L('Masukkan harga unit dalam angka digit penuh (contoh: 900000000).', 'Enter unit price in full digits (e.g. 900000000).')}
                  </span>
                </div>
                <Show when={!props.showUnitForm}>
                  <button
                    type="button"
                    class="btn-sm-primary"
                    onClick={() => {
                      resetUnitDraft();
                      props.setShowUnitForm(true);
                    }}
                  >
                    + {L('Tambah Unit', 'Add Unit')}
                  </button>
                </Show>
              </div>

              <Show when={props.showUnitForm}>
                <div class="unit-subform">
                  <div class="unit-subform-header">
                    <strong>
                      {editingUnitIndex() !== null
                        ? L('Edit Unit & Galeri Unit', 'Edit Unit & Unit Gallery')
                        : L('Tambah Unit Baru ke Project', 'Add New Unit to Project')}
                    </strong>
                    <button type="button" class="btn-text" onClick={resetUnitDraft}>
                      {L('Tutup', 'Close')}
                    </button>
                  </div>

                  <div class="form-grid">
                    <div class="input-group">
                      <label>{L('Nama Unit / Tipe Rumah *', 'Unit Name / Home Type *')}</label>
                      <input
                        type="text"
                        placeholder={L('Cth: Tipe Magnolia 45/90', 'e.g. Type Magnolia 45/90')}
                        value={unitDraft.name}
                        onInput={handleUnitInput('name')}
                      />
                    </div>

                    <div class="input-group">
                      <label>{L('Harga Unit (Angka Digit Murni) *', 'Unit Price (Full Digits, IDR) *')}</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder={L('Cth: 900000000 atau 1200000000', 'e.g. 900000000 or 1200000000')}
                        value={unitDraft.price}
                        onInput={handleUnitInput('price')}
                      />
                    </div>

                    <div class="input-group">
                      <label>{L('Luas Tanah (m²)', 'Land Area (m²)')}</label>
                      <input type="number" placeholder="90" value={unitDraft.landArea} onInput={handleUnitInput('landArea')} />
                    </div>

                    <div class="input-group">
                      <label>{L('Luas Bangunan (m²)', 'Building Area (m²)')}</label>
                      <input type="number" placeholder="45" value={unitDraft.buildArea} onInput={handleUnitInput('buildArea')} />
                    </div>

                    <div class="input-group">
                      <label>{L('Kamar Tidur (KT)', 'Bedrooms (BR)')}</label>
                      <input type="number" min="0" value={unitDraft.beds} onInput={handleUnitInput('beds')} />
                    </div>

                    <div class="input-group">
                      <label>{L('Kamar Mandi (KM)', 'Bathrooms (BA)')}</label>
                      <input type="number" min="0" value={unitDraft.baths} onInput={handleUnitInput('baths')} />
                    </div>

                    <div class="input-group">
                      <label>{L('Carport (Mobil)', 'Carport (Cars)')}</label>
                      <input type="number" min="0" value={unitDraft.carport ?? 0} onInput={handleUnitInput('carport')} />
                    </div>

                    <div class="input-group">
                      <label>{L('Status Ketersediaan Unit', 'Unit Availability Status')}</label>
                      <select value={unitDraft.status} onChange={handleUnitInput('status')}>
                        <option value="Tersedia">{L('Tersedia', 'Available')}</option>
                        <option value="Booking">{L('Booking', 'Reserved')}</option>
                        <option value="Sold">{L('Sold (Terjual)', 'Sold Out')}</option>
                      </select>
                    </div>

                    <div class="input-group col-span-2">
                      <label>{L('Deskripsi Spesifik Unit', 'Unit-Specific Description')}</label>
                      <RichDescriptionEditor
                        rows={5}
                        placeholder={L(
                          'Smart door lock, carport 2 mobil, spesifikasi bangunan, atau link tur virtual...',
                          'Smart door lock, building specs, layout highlights, or virtual tour link...'
                        )}
                        value={unitDraft.description}
                        onChange={(val) => setUnitDraft('description', val)}
                      />
                    </div>

                    <div class="input-group col-span-2 unit-photo-picker-box">
                      <label>
                        {L(
                          `Foto Unit Ini (${(unitDraft.photos || []).length} dipilih) — Klik foto dari Galeri Project di bawah atau upload baru:`,
                          `Unit Photos (${(unitDraft.photos || []).length} selected) — Pick from Project Gallery below or upload new:`
                        )}
                      </label>

                      <Show
                        when={props.projectForm.photos.length > 0}
                        fallback={
                          <span class="text-xs text-muted">
                            {L(
                              'Belum ada foto di Galeri Project. Anda bisa upload langsung foto unit di bawah.',
                              'No photos in Project Gallery yet. You can upload unit photos directly below.'
                            )}
                          </span>
                        }
                      >
                        <div class="unit-gallery-selector">
                          <For each={props.projectForm.photos}>
                            {(projPhoto, pIdx) => {
                              const isSelected = () => (unitDraft.photos || []).includes(projPhoto);
                              return (
                                <button
                                  type="button"
                                  class={`unit-selectable-thumb ${isSelected() ? 'selected' : ''}`}
                                  onClick={() => togglePhotoInUnitDraft(projPhoto)}
                                >
                                  <img src={projPhoto} alt={`Project Photo ${pIdx() + 1}`} loading="lazy" />
                                  <span class="select-check-badge">
                                    {isSelected() ? L('Terpilih', 'Selected') : L('Pilih', 'Select')}
                                  </span>
                                </button>
                              );
                            }}
                          </For>
                        </div>
                      </Show>

                      <div class="media-input-row mt-8">
                        <input
                          type="url"
                          placeholder={L('Atau tempel URL foto khusus unit ini...', 'Or paste a unit-specific photo URL...')}
                          value={unitPhotoUrlInput()}
                          onInput={(e) => setUnitPhotoUrlInput(e.currentTarget.value)}
                        />
                        <button type="button" class="btn-secondary" onClick={handleAddUnitPhotoUrl}>
                          + {L('Link Foto Unit', 'Add URL')}
                        </button>
                        <label class="btn-secondary label-with-icon">
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            disabled={isUploadingPhoto()}
                            onChange={handleUnitPhotoFilesUpload}
                            hidden
                          />
                          <ModalIcon.Upload /> {isUploadingPhoto() ? L('Mengunggah...', 'Uploading...') : L('Upload Foto Unit', 'Upload Unit Photos')}
                        </label>
                      </div>

                      <Show when={(unitDraft.photos || []).length > 0}>
                        <div class="mt-10">
                          <span class="sub-label">
                            {L('Urutan Foto pada Unit Ini (Foto #1 menjadi Cover Unit):', 'Unit Photo Order (Photo #1 becomes the Unit Cover):')}
                          </span>
                          <div class="photo-manager-grid mt-6">
                            <For each={unitDraft.photos}>
                              {(uPhoto, uIdx) => (
                                <PhotoManagerCard
                                  photo={uPhoto}
                                  index={uIdx()}
                                  total={unitDraft.photos.length}
                                  coverLabel="COVER UNIT"
                                  altPrefix="Unit Photo"
                                  onRemove={() =>
                                    setUnitDraft('photos', removeAtIndex(unitDraft.photos, uIdx()))
                                  }
                                  onMoveLeft={() =>
                                    setUnitDraft('photos', moveItem(unitDraft.photos, uIdx(), -1))
                                  }
                                  onMoveRight={() =>
                                    setUnitDraft('photos', moveItem(unitDraft.photos, uIdx(), 1))
                                  }
                                  onSetCover={() =>
                                    setUnitDraft('photos', promoteToFirst(unitDraft.photos, uIdx()))
                                  }
                                  onDropReorder={(fromIdx, toIdx) =>
                                    setUnitDraft('photos', reorderList(unitDraft.photos, fromIdx, toIdx))
                                  }
                                />
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>
                    </div>
                  </div>

                  <div class="unit-subform-actions">
                    <button type="button" class="btn-ghost" onClick={resetUnitDraft}>
                      {L('Batal', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      class="btn-primary"
                      disabled={isUploadingPhoto()}
                      onClick={handleSaveUnitToProject}
                    >
                      {editingUnitIndex() !== null ? L('Update Unit', 'Update Unit') : L('Simpan Unit ke Daftar', 'Add Unit to List')}
                    </button>
                  </div>
                </div>
              </Show>

              <div class="modal-units-list">
                <For
                  each={props.projectForm.units}
                  fallback={
                    <div class="empty-units">
                      {L('Belum ada unit yang ditambahkan. Klik tombol "+ Tambah Unit" di atas.', 'No units added yet. Click "+ Add Unit" above.')}
                    </div>
                  }
                >
                  {(unit, idx) => (
                    <div class="modal-unit-row">
                      <div class="project-cell">
                        <Show when={unit.photos?.[0]}>
                          <img src={unit.photos[0]} alt={unit.name} class="project-thumb" loading="lazy" />
                        </Show>
                        <div>
                          <div class="unit-item-title">
                            <strong>{unit.name}</strong>
                            <span class={`badge ${getStatusColor(unit.status)}`}>{translateStatus(unit.status)}</span>
                            <span class="media-pill">{(unit.photos || []).length} {L('Foto', 'Photos')}</span>
                          </div>
                          <div class="unit-item-specs">
                            <span>
                              {L('Rp', 'IDR')}{' '}
                              {Number(toRawDigitString(unit) || 0).toLocaleString(isEn() ? 'en-US' : 'id-ID')}
                            </span>
                            <span>•</span>
                            <span>
                              {L('LT', 'Land')} {unit.landArea || '-'}m² / {L('LB', 'Bldg')} {unit.buildArea || '-'}m²
                            </span>
                            <span>•</span>
                            <span>
                              {unit.beds} {L('KT', 'BR')}, {unit.baths} {L('KM', 'BA')}
                              <Show when={Number(unit.carport) > 0}>, {Number(unit.carport)} Carport</Show>
                            </span>
                          </div>
                        </div>
                      </div>
                      <div class="modal-unit-actions">
                        <button type="button" class="btn-text" onClick={() => handleEditUnitInModal(idx())}>
                          {L('Edit', 'Edit')}
                        </button>
                        <button type="button" class="btn-text danger" onClick={() => handleRemoveUnitInModal(idx())}>
                          {L('Hapus', 'Delete')}
                        </button>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>

            <div class="modal-footer">
              <button type="button" class="btn-ghost" onClick={props.onClose}>
                {L('Batal', 'Cancel')}
              </button>
              <button type="submit" class="btn-primary" disabled={props.isSaving || isUploadingPhoto()}>
                {props.isSaving
                  ? L('Menyimpan...', 'Saving...')
                  : isUploadingPhoto()
                  ? L('Mengunggah Foto...', 'Uploading Photos...')
                  : props.isEditing
                  ? L('Simpan Perubahan Project', 'Save Project Changes')
                  : L('Simpan Project', 'Save Project')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Show>
  );
}