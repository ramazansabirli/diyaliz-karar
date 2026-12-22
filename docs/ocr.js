// Telefonda (tarayıcıda) yazı tanıma. Tesseract işçisini bir kez yükler, görüntüleri sırayla okur.
// Görüntüler cihazdan çıkmaz; yalnız okuma dosyaları (yaklaşık 13 MB) ilk kullanımda indirilir.
import { linesFromTSV } from './parse.js';

const ASSETS = ['tess/tesseract-core-lstm.wasm', 'tess/tur.traineddata', 'tess/eng.traineddata'];
let worker = null,
  ready = null,
  seq = 0;

const aborted = () => new DOMException('Durduruldu', 'AbortError');
function reset() {
  worker?.terminate();
  worker = null;
  ready = null;
}
async function fetchAsset(url, signal) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw Error('Okuma dosyası indirilemedi (' + url + ')');
  return r.arrayBuffer();
}
function start(signal) {
  if (ready) return ready;
  ready = (async () => {
    const [core, tur, eng] = await Promise.all(ASSETS.map((u) => fetchAsset(u, signal)));
    const w = (worker = new Worker('ocr-worker.js'));
    await new Promise((resolve, reject) => {
      const stop = () => reject(aborted());
      signal?.addEventListener('abort', stop, { once: true });
      w.onerror = (e) => reject(Error(e.message || 'Okuma motoru başlatılamadı'));
      w.onmessage = ({ data }) => {
        if (data?.type === 'ready') signal?.removeEventListener('abort', stop), resolve();
        else if (data?.type === 'error') reject(Error(data.message));
      };
      w.postMessage({ type: 'init', assets: { core, tur, eng } }, [core, tur, eng]);
    });
  })();
  ready.catch(reset);
  return ready;
}

// Tablo bulucu en parlak kanalı, sayfa okuması parlaklığı (luma) kullanır.
function grayOf(canvas) {
  const { width, height } = canvas;
  const d = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(width * height),
    light = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < pixels.length; i++, j += 4) {
    const r = d[j],
      g = d[j + 1],
      b = d[j + 2];
    pixels[i] = Math.max(r, g, b);
    light[i] = (0.3 * r + 0.58 * g + 0.12 * b + 0.5) | 0;
  }
  return { pixels, light, width, height };
}

// Görüntü genişliği yaklaşık 1800 piksele getirilir: dar ekran görüntüleri büyütülür (ondalık nokta
// küçük kalınca "1.4" → "14" okunabiliyor), büyük fotoğraflar küçültülür. Büyütme en çok 2 kat, en çok 9 MP.
export const scaleFor = (w, h) => Math.min(2, 1800 / w, Math.sqrt(9e6 / (w * h)));

// canvases: karartılmış görüntüler. onProgress(oran, metin).
// Dönüş: görüntü başına { grid: tablo satırları ("ad | değer | birim"), lines: sayfa metni satırları }.
export async function readImages(canvases, onProgress, signal) {
  onProgress?.(0.02, 'Okuma motoru yükleniyor… (ilk kullanımda yaklaşık 13 MB indirilir)');
  await start(signal);
  const out = [];
  for (const [i, c] of canvases.entries()) {
    if (signal?.aborted) throw aborted();
    const step = (f) => onProgress?.((i + f) / canvases.length, `Görüntü ${i + 1}/${canvases.length} telefonda okunuyor…`);
    step(0.03);
    const gray = grayOf(c);
    const page = { pixels: new Uint8Array(gray.light), width: gray.width, height: gray.height };
    const id = ++seq;
    const res = await new Promise((resolve, reject) => {
      const done = (fn, v) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        fn(v);
      };
      const timer = setTimeout(() => (reset(), done(reject, Error('Okuma zaman aşımına uğradı'))), 180000);
      const stop = () => (reset(), done(reject, aborted()));
      signal?.addEventListener('abort', stop, { once: true });
      worker.onerror = (e) => (reset(), done(reject, Error(e.message || 'Okuma hatası')));
      worker.onmessage = ({ data }) => {
        if (data?.id !== id) return;
        if (data.stage === 'grid') step(0.05 + 0.6 * (data.done / data.total));
        else if (data.stage === 'page-start') step(0.68);
        else if (data.type === 'result') data.error ? done(reject, Error(data.error)) : done(resolve, data);
      };
      worker.postMessage({ type: 'read', id, gray, page }, [gray.pixels.buffer, gray.light.buffer, page.pixels.buffer]);
    });
    out.push({ grid: (res.grid || []).map((l) => l.source).filter(Boolean), lines: linesFromTSV(res.tsv || '') });
  }
  onProgress?.(1, 'Okuma bitti.');
  return out;
}
