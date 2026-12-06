import { createSignal, onMount, For } from 'solid-js';
import { createStore } from 'solid-js/store';
import { apiService } from '../../services/api';
import { L } from '../../utils/i18n';
import { tr } from '../../utils/autoTranslate';

const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

let pdfJsPromise = null;
function loadPdfJs() {
  if (typeof window !== 'undefined' && window.pdfjsLib) {
    return Promise.resolve(window.pdfjsLib);
  }
  if (pdfJsPromise) return pdfJsPromise;

  pdfJsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PDFJS_CDN;
    script.onload = () => {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
        resolve(window.pdfjsLib);
      } else {
        reject(new Error('pdfjsLib gagal dimuat'));
      }
    };
    script.onerror = () => reject(new Error('Gagal memuat library PDF.js'));
    document.head.appendChild(script);
  });
  return pdfJsPromise;
}

// Helper membaca dan mendekompresi entry XML dari file arsip ZIP (.docx / .xlsx)
async function extractZipXmlEntries(buffer, targetPredicate) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const results = {};

  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) {
      offset++;
      continue;
    }

    const compressionMethod = view.getUint16(offset + 8, true);
    let compressedSize = view.getUint32(offset + 18, true);
    const fileNameLength = view.getUint16(offset + 26, true);
    const extraFieldLength = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + fileNameLength + extraFieldLength;
    const entryName = decoder.decode(bytes.subarray(offset + 30, offset + 30 + fileNameLength));

    if (compressedSize === 0) {
      let scan = dataStart;
      while (scan + 4 <= bytes.length) {
        const sig = view.getUint32(scan, true);
        if (sig === 0x04034b50 || sig === 0x02014b50 || sig === 0x08074b50) break;
        scan++;
      }
      compressedSize = Math.max(0, scan - dataStart);
    }

    if (targetPredicate(entryName)) {
      const compressedSlice = bytes.subarray(dataStart, dataStart + compressedSize);
      let xmlText = '';
      if (compressionMethod === 0) {
        xmlText = decoder.decode(compressedSlice);
      } else if (compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(compressedSlice).catch(() => {});
        writer.close().catch(() => {});
        xmlText = await new Response(ds.readable).text();
      }
      if (xmlText) results[entryName] = xmlText;
    }

    offset = dataStart + compressedSize;
  }

  return results;
}

const decodeXmlEntities = (str = '') =>
  str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");

// Ekstraktor otomatis isi teks dari file PDF (.pdf), Excel (.xlsx), Word (.docx), CSV, MD, atau TXT
async function extractTextFromFile(file) {
  const name = file.name.toLowerCase();

  if (name.endsWith('.txt') || name.endsWith('.md') || name.endsWith('.csv')) {
    return await file.text();
  }

  // 1. Ekstraksi dokumen PDF (.pdf) beserta susunan baris tabel pricelist
  if (name.endsWith('.pdf')) {
    try {
      const pdfjsLib = await loadPdfJs();
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const pageTexts = [];

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();

        // Kelompokkan teks berdasarkan koordinat Y (baris tabel) agar pricelist tetap rapi per baris unit
        const rowsMap = new Map();
        for (const item of textContent.items) {
          const str = (item.str || '').trim();
          if (!str) continue;
          const yKey = Math.round((item.transform?.[5] || 0) / 4) * 4;
          if (!rowsMap.has(yKey)) rowsMap.set(yKey, []);
          rowsMap.get(yKey).push({ x: item.transform?.[4] || 0, text: str });
        }

        const sortedRows = [...rowsMap.entries()]
          .sort((a, b) => b[0] - a[0])
          .map(([, cols]) =>
            cols
              .sort((c1, c2) => c1.x - c2.x)
              .map((c) => c.text)
              .join(' | ')
          );

        if (sortedRows.length > 0) {
          pageTexts.push(`--- Halaman ${pageNum} ---\n${sortedRows.join('\n')}`);
        }
      }

      const combinedPdfText = pageTexts.join('\n\n').trim();
      if (combinedPdfText) {
        return combinedPdfText;
      }
    } catch (err) {
      console.warn('Gagal mengekstrak teks PDF:', err);
    }
  }

  // 2. Ekstraksi dokumen Word (.docx)
  if (name.endsWith('.docx')) {
    try {
      const buffer = await file.arrayBuffer();
      const entries = await extractZipXmlEntries(buffer, (entry) => entry === 'word/document.xml');
      const xmlText = entries['word/document.xml'];
      if (xmlText) {
        const paragraphs = xmlText
          .split(/<\/w:p>/i)
          .map((p) =>
            [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/gi)]
              .map((m) => m[1])
              .join('')
              .trim()
          )
          .filter(Boolean);

        if (paragraphs.length > 0) {
          return decodeXmlEntities(paragraphs.join('\n'));
        }
      }
    } catch (err) {
      console.warn('Gagal mengekstrak XML dari .docx:', err);
    }
  }

  // 3. Ekstraksi tabel spreadsheet Excel (.xlsx)
  if (name.endsWith('.xlsx')) {
    try {
      const buffer = await file.arrayBuffer();
      const entries = await extractZipXmlEntries(
        buffer,
        (entry) => entry === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry)
      );

      const sharedStrings = [];
      if (entries['xl/sharedStrings.xml']) {
        const siBlocks = entries['xl/sharedStrings.xml'].split(/<\/si>/i);
        for (const block of siBlocks) {
          const textParts = [...block.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/gi)].map((m) => m[1]);
          if (textParts.length > 0) {
            sharedStrings.push(decodeXmlEntities(textParts.join('')));
          }
        }
      }

      const sheetLines = [];
      for (const [entryName, sheetXml] of Object.entries(entries)) {
        if (!entryName.startsWith('xl/worksheets/')) continue;
        const rows = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/gi) || [];
        for (const rowXml of rows) {
          const cells = rowXml.match(/<c\b[^>]*>[\s\S]*?<\/c>/gi) || [];
          const rowValues = [];
          for (const cellXml of cells) {
            const isShared = /\bt=["']s["']/i.test(cellXml);
            const inlineStr = cellXml.match(/<t(?:\s[^>]*)?>([^<]*)<\/t>/i);
            const valMatch = cellXml.match(/<v>([^<]*)<\/v>/i);
            if (inlineStr) {
              rowValues.push(decodeXmlEntities(inlineStr[1].trim()));
            } else if (valMatch) {
              const rawVal = valMatch[1].trim();
              const resolved = isShared ? sharedStrings[Number(rawVal)] ?? rawVal : rawVal;
              if (String(resolved).trim()) rowValues.push(String(resolved).trim());
            }
          }
          if (rowValues.length > 0) {
            sheetLines.push(rowValues.join(' | '));
          }
        }
      }

      if (sheetLines.length > 0) {
        return sheetLines.join('\n');
      }
    } catch (err) {
      console.warn('Gagal mengekstrak tabel dari .xlsx:', err);
    }
  }

  return '';
}

const truncateSnippet = (text = '', maxLength = 120) => {
  const str = String(text || '');
  return str.length > maxLength ? `${str.slice(0, maxLength)}...` : str;
};

export default function KnowledgeBaseManager(props) {
  const [docs, setDocs] = createSignal([]);
  const [isSubmitting, setIsSubmitting] = createSignal(false);
  const [isExtracting, setIsExtracting] = createSignal(false);
  const [form, setForm] = createStore({
    title: '',
    category: 'Aturan KPR & Legalitas',
    fileName: '',
    content: ''
  });

  const loadDocs = async () => {
    try {
      const data = await apiService.getKnowledgeDocs();
      if (Array.isArray(data)) setDocs(data);
    } catch {
      // Gunakan state lokal jika server belum aktif
    }
  };

  onMount(loadDocs);

  const handleFileSelect = async (e) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    const MAX_KB_FILE_BYTES = 10 * 1024 * 1024;
    if (file.size > MAX_KB_FILE_BYTES) {
      alert(L('Ukuran file maksimal 10 MB.', 'Maximum file size is 10 MB.'));
      e.currentTarget.value = '';
      return;
    }
    setForm('fileName', file.name);
    if (!form.title) {
      setForm('title', file.name.replace(/\.[^/.]+$/, ''));
    }

    setIsExtracting(true);
    try {
      const extracted = await extractTextFromFile(file);
      if (extracted && extracted.trim()) {
        setForm('content', extracted);
      } else {
        setForm('content', '');
        alert(L(
          `File "${file.name}" berupa gambar/scan tanpa lapisan teks digital. Silakan ketik atau tempelkan rincian unit/harga dari brosur tersebut pada kolom Isi Teks di bawah.`,
          `File "${file.name}" appears to be an image/scan without selectable text. Please type or paste the unit/pricing details into the content field below.`
        ));
      }
    } finally {
      setIsExtracting(false);
      e.currentTarget.value = '';
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanTitle = form.title.trim();
    const cleanContent = form.content.trim();

    if (!cleanTitle || !cleanContent) {
      alert(L('Judul dan Isi Pengetahuan wajib diisi!', 'Document Title and Content are required!'));
      return;
    }

    if (cleanContent.startsWith('[Lampiran File:')) {
      alert(L(
        'Isi dokumen masih berupa teks placeholder. Silakan unggah ulang file atau isi rincian teks pengetahuan terlebih dahulu.',
        'Document content is still placeholder text. Please re-upload the file or enter the knowledge text first.'
      ));
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await apiService.createKnowledgeDoc({
        ...form,
        title: cleanTitle,
        content: cleanContent
      });
      setDocs((prev) => [saved, ...prev]);
      props.addActivityLog?.({
        action: 'CREATE',
        category: 'KNOWLEDGE',
        target: `Knowledge Base AI: ${cleanTitle}`,
        details: `Super Admin meng-embed dokumen (${form.fileName || form.category}) ke memori RAG`
      });
      setForm({ title: '', category: 'Aturan KPR & Legalitas', fileName: '', content: '' });
    } catch (err) {
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (doc) => {
    if (!window.confirm(L(
      `Hapus dokumen "${doc.title}" dari Knowledge Base AI?`,
      `Delete document "${doc.title}" from the AI Knowledge Base?`
    ))) return;
    try {
      await apiService.deleteKnowledgeDoc(doc.id);
    } catch {}
    setDocs((prev) => prev.filter((d) => d.id !== doc.id));
    props.addActivityLog?.({
      action: 'DELETE',
      category: 'KNOWLEDGE',
      target: `Knowledge Base AI: ${doc.title}`,
      details: 'Super Admin menghapus dokumen dari memori RAG Chatbot'
    });
  };

  return (
    <div>
      <div class="workspace-header">
        <div>
          <h1 class="page-title">{L('Knowledge Base AI (Embed Dokumen Perusahaan)', 'AI Knowledge Base (Embed Company Docs)')}</h1>
          <p class="page-subtitle">
            {L(
              'Otoritas Super Admin — Unggah file Pricelist PDF (.pdf), Word (.docx), Excel/CSV (.xlsx/.csv), atau SOP Perusahaan agar seluruh daftar unit & aturan langsung dipahami Chatbot RAG.',
              'Super Admin Authority — Upload PDF pricelists (.pdf), Word (.docx), Excel/CSV (.xlsx/.csv), or company SOPs so the RAG Chatbot indexes and answers accurately.'
            )}
          </p>
        </div>
      </div>

      <div class="team-management-grid">
        <div class="team-form-card">
          <div class="card-section-title">
            <div>
              <h3>{L('Unggah & Embed Dokumen Baru', 'Upload & Embed New Document')}</h3>
              <p>{L('Teks & tabel dari dokumen akan diekstrak otomatis dan di-embed ke memori RAG.', 'Text & tables are automatically extracted and embedded into RAG vector memory.')}</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} class="credential-form">
            <div class="input-group">
              <label>{L('Pilih File (PDF .pdf, Word .docx, Excel .xlsx, CSV, atau TXT)', 'Select File (PDF .pdf, Word .docx, Excel .xlsx, CSV, or TXT)')}</label>
              <label class="upload-dropzone block-dropzone">
                <input
                  type="file"
                  accept=".pdf,.docx,.xlsx,.csv,.txt,.md"
                  onChange={handleFileSelect}
                  hidden
                />
                <span>
                  {isExtracting()
                    ? L('Mengekstrak isi tabel & teks dari file...', 'Extracting tables & text from file...')
                    : form.fileName
                    ? `${L('File Terpilih:', 'Selected File:')} ${form.fileName}`
                    : L('+ Klik untuk Pilih File dari Perangkat', '+ Click to Select File from Device')}
                </span>
              </label>
            </div>

            <div class="input-group">
              <label>{L('Judul Dokumen / Topik Pengetahuan *', 'Document Title / Knowledge Topic *')}</label>
              <input
                type="text"
                placeholder={L('Cth: Pricelist Lengkap Cluster Setiabudi (Semua Unit)', 'e.g. Complete Pricelist for Cluster Setiabudi')}
                value={form.title}
                onInput={(e) => setForm('title', e.currentTarget.value)}
                required
              />
            </div>

            <div class="input-group">
              <label>{L('Kategori', 'Category')}</label>
              <select
                value={form.category}
                onChange={(e) => setForm('category', e.currentTarget.value)}
              >
                <option value="Aturan KPR & Legalitas">{L('Aturan KPR & Legalitas (SHM/PBG)', 'Mortgage Rules & Legal Titles (SHM/PBG)')}</option>
                <option value="Pricelist & Cara Bayar">{L('Pricelist, Promo & Cara Bayar', 'Pricelist, Promos & Payment Schemes')}</option>
                <option value="Spesifikasi Teknis Bangunan">{L('Spesifikasi Teknis Material Bangunan', 'Building Material Specifications')}</option>
                <option value="SOP & Profil Perusahaan">{L('SOP & Informasi Umum Perusahaan', 'Company SOP & Profile')}</option>
              </select>
            </div>

            <div class="input-group">
              <label>{L('Isi Teks / Hasil Ekstraksi Dokumen (Siap Di-Embed) *', 'Extracted Text / Document Content (Ready to Embed) *')}</label>
              <textarea
                rows="8"
                placeholder={L(
                  'Isi tabel unit, harga, dan teks dokumen yang diekstrak akan muncul otomatis di sini. Anda juga dapat menyuntingnya sebelum disimpan...',
                  'Extracted unit tables, pricing, and text will appear here automatically. You can review or edit before saving...'
                )}
                value={form.content}
                onInput={(e) => setForm('content', e.currentTarget.value)}
                required
              ></textarea>
            </div>

            <button
              type="submit"
              class="btn-primary full-width-btn"
              disabled={isSubmitting() || isExtracting()}
            >
              {isSubmitting()
                ? L('Meng-embed ke RAG...', 'Embedding into RAG...')
                : L('Simpan & Embed ke Chatbot RAG', 'Save & Embed into RAG Chatbot')}
            </button>
          </form>
        </div>

        <div class="table-container">
          <div class="table-card-header">
            <div>
              <h3>{L('Dokumen Aktif di Memori RAG', 'Active Documents in RAG Memory')} ({docs().length})</h3>
              <p>{L('Seluruh dokumen di bawah ini otomatis menjadi rujukan jawaban instan JakUrban AI.', 'All documents below serve as verified references for JakHome AI.')}</p>
            </div>
          </div>

          <table class="data-table">
            <thead>
              <tr>
                <th>{L('Judul & File', 'Title & File')}</th>
                <th>{L('Kategori', 'Category')}</th>
                <th>{L('Cuplikan Isi', 'Content Snippet')}</th>
                <th class="text-right">{L('Aksi', 'Action')}</th>
              </tr>
            </thead>
            <tbody>
              <For
                each={docs()}
                fallback={
                  <tr>
                    <td colSpan="4" class="empty-table-cell">
                      {L(
                        'Belum ada dokumen tambahan yang di-embed. Unggah file di sebelah kiri untuk memulai.',
                        'No additional documents embedded yet. Upload a file on the left to get started.'
                      )}
                    </td>
                  </tr>
                }
              >
                {(doc) => (
                  <tr>
                    <td>
                      <strong>{tr(doc.title)}</strong>
                      <div class="kb-doc-meta">
                        {doc.fileName || L('Input Teks', 'Text Input')} • {doc.createdAt}
                      </div>
                    </td>
                    <td>
                      <span class="role-pill admin">{tr(doc.category)}</span>
                    </td>
                    <td class="kb-doc-snippet">
                      {tr(truncateSnippet(doc.content))}
                    </td>
                    <td class="td-actions">
                      <button
                        type="button"
                        class="btn-sm-outline btn-danger-outline"
                        onClick={() => handleDelete(doc)}
                      >
                        {L('Hapus', 'Delete')}
                      </button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}