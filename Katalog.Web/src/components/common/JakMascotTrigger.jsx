import { createSignal, createMemo, createEffect, onMount, onCleanup, Show } from 'solid-js';
import chatbotLogo from '../../assets/img/jakhome-ai.png';
import { L, isEn } from '../../utils/i18n';

let cachedCutoutDataUrl = null;

/**
 * Menghapus latar belakang hitam solid pada JakHome AI.jpg via BFS flood-fill dari tepi
 * + anti-aliasing halus agar robot tampil transparan berdiri sendiri.
 * Jika suatu saat file diganti ke .png transparan, fungsi ini otomatis melewatinya.
 */
const createTransparentMascotUrl = (src) =>
  new Promise((resolve) => {
    if (cachedCutoutDataUrl) {
      resolve(cachedCutoutDataUrl);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 320;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);

        const imgData = ctx.getImageData(0, 0, size, size);
        const data = imgData.data;

        // Jika sudut gambar sudah transparan (PNG asli), langsung pakai apa adanya
        if (data[3] < 200) {
          cachedCutoutDataUrl = src;
          resolve(src);
          return;
        }

        const total = size * size;
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0;
        let tail = 0;

        const isNearBlack = (idx) => {
          const p = idx * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          const maxC = Math.max(r, g, b);
          const sat = maxC - Math.min(r, g, b);
          return maxC < 28 && sat < 16;
        };

        const enqueue = (idx) => {
          if (visited[idx]) return;
          if (!isNearBlack(idx)) return;
          visited[idx] = 1;
          queue[tail++] = idx;
        };

        // Mulai flood-fill dari seluruh tepi luar gambar
        for (let x = 0; x < size; x++) {
          enqueue(x);
          enqueue((size - 1) * size + x);
        }
        for (let y = 0; y < size; y++) {
          enqueue(y * size);
          enqueue(y * size + (size - 1));
        }

        while (head < tail) {
          const idx = queue[head++];
          data[idx * 4 + 3] = 0;

          const x = idx % size;
          const y = (idx - x) / size;
          if (x > 0) enqueue(idx - 1);
          if (x < size - 1) enqueue(idx + 1);
          if (y > 0) enqueue(idx - size);
          if (y < size - 1) enqueue(idx + size);
        }

        // Pelembutan tepi (1px feathering) agar tidak ada garis hitam bergerigi di pinggir robot
        for (let y = 1; y < size - 1; y++) {
          for (let x = 1; x < size - 1; x++) {
            const idx = y * size + x;
            if (visited[idx]) continue;

            const touchesBg =
              visited[idx - 1] ||
              visited[idx + 1] ||
              visited[idx - size] ||
              visited[idx + size];

            if (touchesBg) {
              const p = idx * 4;
              const maxC = Math.max(data[p], data[p + 1], data[p + 2]);
              const sat = maxC - Math.min(data[p], data[p + 1], data[p + 2]);
              if (maxC < 52 && sat < 22) {
                data[p + 3] = Math.round(((maxC - 16) / 36) * 180);
              }
            }
          }
        }

        ctx.putImageData(imgData, 0, 0);

        // Trim ruang transparan berlebih agar ukuran & bayangan pas mengikuti siluet robot
        let minX = size;
        let minY = size;
        let maxX = 0;
        let maxY = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (data[(y * size + x) * 4 + 3] > 20) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }

        const trimW = Math.max(1, maxX - minX + 1);
        const trimH = Math.max(1, maxY - minY + 1);
        const outCanvas = document.createElement('canvas');
        outCanvas.width = trimW;
        outCanvas.height = trimH;
        outCanvas.getContext('2d').drawImage(canvas, minX, minY, trimW, trimH, 0, 0, trimW, trimH);

        cachedCutoutDataUrl = outCanvas.toDataURL('image/png');
        resolve(cachedCutoutDataUrl);
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });

export default function JakMascotTrigger(props) {
  const [mascotSrc, setMascotSrc] = createSignal(cachedCutoutDataUrl || chatbotLogo);
  const [isHovered, setIsHovered] = createSignal(false);
  const [isWaving, setIsWaving] = createSignal(false);
  const [bubbleDismissed, setBubbleDismissed] = createSignal(false);
  const [showIdleBubble, setShowIdleBubble] = createSignal(false);
  const [promptIndex, setPromptIndex] = createSignal(0);
  const [tilt, setTilt] = createSignal({ rx: 0, ry: 0 });

  const promptList = createMemo(() => {
    const en = isEn();
    if (props.view === 'detail' || props.view === 'unit-detail') {
      const targetName = props.propertyName || (en ? 'this property' : 'properti ini');
      return en
        ? [
            `Interested in ${targetName}? Let Jak calculate the KPR!`,
            'Ask Jak about specs, availability, or mortgage plans'
          ]
        : [
            `Tertarik ${targetName}? Mau Jak hitungin KPR-nya?`,
            'Tanya Jak soal spek, stok unit, atau cicilan yuk!'
          ];
    }

    return en
      ? [
          'Hi! Looking for a home in Jakarta? Ask Jak!',
          'Need a KPR simulation? Click me!'
        ]
      : [
          'Halo! Lagi cari rumah di Jakarta? Tanya Jak yuk!',
          'Mau simulasi cicilan KPR? Klik aku aja!'
        ];
  });

  const activeBubbleText = createMemo(() => {
    if (isHovered()) {
      return isEn() ? 'Chat with Jak AI' : 'Ngobrol sama Jak AI';
    }
    const list = promptList();
    return list[promptIndex() % list.length];
  });

  onMount(() => {
    createTransparentMascotUrl(chatbotLogo).then(setMascotSrc);

    // Munculkan sapaan ringan setelah 2.5 detik agar tidak langsung menumpuk saat load awal
    const initialTimer = setTimeout(() => {
      setShowIdleBubble(true);
    }, 2500);

    let waveResetTimer = null;
    const waveInterval = setInterval(() => {
      setIsWaving(true);
      setPromptIndex((prev) => prev + 1);
      waveResetTimer = setTimeout(() => setIsWaving(false), 950);
    }, 8000);

    onCleanup(() => {
      clearTimeout(initialTimer);
      clearTimeout(waveResetTimer);
      clearInterval(waveInterval);
    });
  });

  createEffect(() => {
    // Reset indeks sapaan saat pindah halaman (katalog <-> detail properti)
    props.view;
    setPromptIndex(0);
  });

  const handleMouseMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width - 0.5;
    const relY = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-relY * 18).toFixed(2)),
      ry: Number((relX * 22).toFixed(2))
    });
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    setTilt({ rx: 0, ry: 0 });
  };

  return (
    <div class="jak-mascot-dock chatbot-trigger">
      <Show when={isHovered() || (showIdleBubble() && !bubbleDismissed())}>
        <div class={`jak-speech-bubble ${isHovered() ? 'is-active' : ''}`}>
          <button
            type="button"
            class="jak-bubble-open"
            onClick={() => props.onOpen?.()}
          >
            <span class="jak-bubble-dot" aria-hidden="true"></span>
            <span class="jak-bubble-text">{activeBubbleText()}</span>
          </button>
          <Show when="{!isHovered()}">
            <button
              type="button"
              class="jak-bubble-close"
              aria-label={L('Tutup pesan', 'Dismiss message')}
              onClick={() => setBubbleDismissed(true)}
            >
              ×
            </button>
          </Show>
        </div>
      </Show>

      <button
        type="button"
        class={`jak-mascot-btn ${isWaving() ? 'is-waving' : ''}`}
        onClick={() => props.onOpen?.()}
        onMouseEnter={() => setIsHovered(true)}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        aria-label={L('Buka JakHome AI', 'Open JakHome AI')}
        title={L('Tanya JakHome AI', 'Ask JakHome AI')}
        style={{
          '--jak-rx': `${tilt().rx}deg`,
          '--jak-ry': `${tilt().ry}deg`
        }}
      >
        <div class="jak-mascot-float">
          <img src={mascotSrc()} alt="JakHome AI" class="jak-mascot-figure" draggable={false} />
        </div>
        <span class="jak-ground-shadow" aria-hidden="true"></span>
      </button>
    </div>
  );
}