// Cihazda OCR işçisi. Tesseract çekirdeği bu dosyanın başına eklenir (TesseractCore).
// Tablo hücresi okuma mantığı DialysisAI projesindeki ocr-worker.js'den alınmıştır;
// burada tek bir işçi oturum boyunca açık kalır ve görüntüleri sırayla okur.
import { detectGrid, preparedCells, rectify, rowCorners } from '../src/ocr/grid';
import {
  separateUnitInk,
  compareReadings,
  sharpen,
  gridLine,
  hasInk,
  usableGrid,
  unitGlyphs,
} from '../src/ocr/cells';
import { readUnit, labKey } from '../src/ocr/table';

let t = null;
let api = null;
let langs = '';
let assets = null;

async function ready(order) {
  if (!t) {
    t = await TesseractCore({
      wasmBinary: new Uint8Array(assets.core),
      print() {},
      printErr() {},
      TesseractProgress() {},
    });
    t.FS.writeFile('tur.traineddata', new Uint8Array(assets.tur));
    t.FS.writeFile('eng.traineddata', new Uint8Array(assets.eng));
  }
  if (langs !== order) {
    if (api) {
      api.End();
      t.destroy(api);
    }
    api = new t.TessBaseAPI();
    if (api.Init('.', order, 1) !== 0) throw Error('Tesseract başlatılamadı');
    langs = order;
  }
}

function setGray(image) {
  const { pixels, width, height } = image;
  const ptr = t._malloc(pixels.length);
  if (!ptr) throw Error('Bellek yetersiz');
  t.HEAPU8.set(pixels, ptr);
  api.SetImage(ptr, width, height, 1, width);
  return ptr;
}

function readGrid(gray, id) {
  const rows = detectGrid(gray);
  if (!rows.length || rows.length > 55) return null;
  const images = preparedCells(gray, rows);
  const luminance = { ...gray, pixels: gray.light };
  function readCell(image, col) {
    if (!hasInk(image)) return '';
    const ptr = setGray(image);
    try {
      api.SetPageSegMode(col === 0 ? 6 : 7);
      // Karşılaştırma işaretlerini ve noktalamayı koru: <x asla x olmaz.
      api.SetVariable('tessedit_char_whitelist', col === 1 ? '0123456789.,<>+-/=' : '');
      return api.GetUTF8Text().trim().replace(/\n/g, ' ');
    } finally {
      api.Clear();
      t._free(ptr);
    }
  }
  const lines = images.map((batch, i) => {
    const cells = batch.map((image, col) => {
      if (col === 1) {
        const alt = rectify(luminance, rows[i].cells[1], image.height, true);
        return compareReadings(readCell(sharpen(image), col), readCell(alt, col));
      }
      const text = readCell(image, col);
      if (col === 0 && !labKey(text, true)) {
        const second = readCell(
          sharpen(rectify(luminance, rows[i].cells[col], Math.round(image.height * 0.78))),
          col,
        );
        if (labKey(second, true)) return second;
      }
      if (col === 2 && hasInk(image) && !readUnit(unitGlyphs(image, text), true)) {
        const crop = sharpen(rectify(luminance, rows[i].cells[col], 118, true));
        const second = unitGlyphs(crop, readCell(crop, col));
        if (readUnit(second, true)) return second;
        const thin = separateUnitInk(sharpen(rectify(luminance, rows[i].cells[col], 196, true)));
        const third = unitGlyphs(thin, readCell(thin, col));
        if (readUnit(third, true)) return third;
      }
      return text;
    });
    self.postMessage({ id, stage: 'grid', done: i + 1, total: rows.length });
    return { ...gridLine(cells, batch, rows[i].box), corners: rowCorners(rows[i]) };
  });
  api.SetVariable('tessedit_char_whitelist', '');
  return usableGrid(lines) ? lines : null;
}

function fullPage(image) {
  const ptr = setGray(image);
  try {
    api.SetPageSegMode(6);
    api.SetVariable('tessedit_char_whitelist', '');
    return api.GetTSVText(0);
  } finally {
    api.Clear();
    t._free(ptr);
  }
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    assets = data.assets;
    try {
      await ready('tur+eng');
      self.postMessage({ type: 'ready' });
    } catch (e) {
      self.postMessage({ type: 'error', message: String((e && e.message) || e) });
    }
    return;
  }
  if (data.type !== 'read') return;
  const { id, gray, page } = data;
  try {
    let grid = null;
    if (gray) {
      await ready('eng+tur');
      self.postMessage({ id, stage: 'grid-start' });
      grid = readGrid(gray, id);
    }
    await ready('tur+eng');
    self.postMessage({ id, stage: 'page-start' });
    const tsv = fullPage(page);
    self.postMessage({ id, type: 'result', grid, tsv, width: page.width, height: page.height });
  } catch (e) {
    self.postMessage({ id, type: 'result', error: String((e && e.message) || e) });
  }
};
