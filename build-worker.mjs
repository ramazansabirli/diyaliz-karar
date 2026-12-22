// Cihazda OCR işçisini tek dosya olarak paketler: Tesseract çekirdek yapıştırıcısı + işçi kodu.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const worker = await build({
  entryPoints: ['worker-src/ocr-worker.js'],
  write: false,
  bundle: true,
  format: 'iife',
  target: 'safari16.4',
  minify: false,
  legalComments: 'none',
});
const core = readFileSync('node_modules/tesseract.js-core/tesseract-core-lstm.js', 'utf8');
const header =
  '/* Diyaliz karar destek · cihazda OCR işçisi.\n' +
  ' * Tesseract.js Core 6.0.0 (Apache-2.0) + tablo okuma kodu (DialysisAI projesi).\n' +
  ' * Bu dosya build-worker.mjs ile üretilir. */\n';
mkdirSync('docs', { recursive: true });
writeFileSync('docs/ocr-worker.js', header + core + '\n;\n' + worker.outputFiles[0].text);
console.log('docs/ocr-worker.js', (header.length + core.length + worker.outputFiles[0].text.length) / 1024 | 0, 'KB');
