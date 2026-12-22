import { type Analyte, numberInput, units } from '../engine/model';
import { candidate, type Line } from './parser';

type Extra =
  | 'AST'
  | 'ALT'
  | 'amylase'
  | 'totalBilirubin'
  | 'directBilirubin'
  | 'CRP'
  | 'lipase'
  | 'serumIndex'
  | 'ureaOrBUN';
export type LabKey = Analyte | Extra;
export type TableRow = {
  key: LabKey;
  value: string;
  unit: string;
  index: number;
  rawText: string;
  editedText: string;
  box?: number[];
  crop?: string;
};
export type LabSheet = { id: string; rows: TableRow[] };
const compact = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9+]/g, '');
const names: [LabKey, RegExp][] = [
  ['glucose', /^(?:glukoz|glikoz|glucose)(?:aclik|tokluk|fasting)?$/],
  ['ureaOrBUN', /^ure(?:serum)?ureazotu(?:bun)?$|^urebun$/],
  ['BUN', /^(?:bun|serumureazotubun|kanureazotubun|bloodureanitrogen)$/],
  ['urea', /^(?:ure|urea)$/],
  ['creatinine', /^(?:kreatinin|creatinine|crea|cr)(?:cr|crea)?$/],
  ['sodium', /^(?:na|sodyum|sodium)(?:na)?\+?$/],
  ['chloride', /^(?:cl|klor|klorur|chloride)(?:cl)?$/],
  ['potassium', /^(?:k|potasyum|potassium)(?:k)?\+?$/],
  ['AST', /^ast(?:aspartat(?:amino)?trans(?:feraz|aminaz))?$|^astsgot$/],
  ['ALT', /^alt(?:alanin(?:amino)?trans(?:feraz|aminaz))?$|^altsgpt$/],
  ['amylase', /^(?:amilaz|amylase)$/],
  ['totalBilirubin', /^(?:bilirubintotal|totalbilirubin|bilirubintoplam)$/],
  ['directBilirubin', /^(?:bilirubindire[ck]t|dire[ck]tbilirubin)$/],
  ['CRP', /^crp(?:turbidimetrik)?$|^creaktifprotein$/],
  ['lipase', /^(?:lipaz|lipase)$/],
  ['serumIndex', /^seruminde(?:x|ks)$/],
  ['pH', /^ph$/],
  ['bicarbonate', /^(?:hco3(?:act|std)?|bikarbonat|bicarbonate)$/],
  ['lactate', /^la[ck]tat[e]?$/],
  ['calcium', /^(?:ca|kalsiyum|calcium)$/],
  ['phosphate', /^(?:fosfor|fosfat|phosphate)$/],
  ['PaO2', /^pao2$/],
  ['PaCO2', /^paco2$/],
  ['eGFR', /^egfr$/],
];
const catalog: Partial<Record<LabKey, string>> = {
  glucose: 'Glukoz',
  ureaOrBUN: 'Üre / BUN',
  urea: 'Üre',
  BUN: 'BUN',
  creatinine: 'Kreatinin',
  sodium: 'Sodyum',
  chloride: 'Klor',
  potassium: 'Potasyum',
  AST: 'AST',
  ALT: 'ALT',
  amylase: 'Amilaz',
  totalBilirubin: 'Total bilirubin',
  directBilirubin: 'Direkt bilirubin',
  CRP: 'CRP',
  lipase: 'Lipaz',
  serumIndex: 'Serum indeks',
  pH: 'pH',
  bicarbonate: 'HCO3',
  calcium: 'Kalsiyum',
  phosphate: 'Fosfat',
  lactate: 'Laktat',
};
export function labKey(raw: string, ocr = false): LabKey | undefined {
  if (/[<>=]|\d[.,]\d/.test(raw)) return;
  let name = compact(raw.replace(/₃/g, '3').replace(/₂/g, '2'));
  name = name.replace(/acil$/, '');
  const exact = names.find(([, re]) => re.test(name))?.[0];
  if (exact || !ocr) return exact;
  // Variants only for isolated name cells. Never fuzzy-match a number.
  const n = name
    .replace(/0/g, 'o')
    .replace(/[1l]/g, 'i')
    .replace(/aci[iıj]?$/, '');
  if (/^ure.*(?:azot|bun)|^ureserum/.test(n)) return 'ureaOrBUN';
  if (/^astasp/.test(n)) return 'AST';
  if (/^aitaia/.test(n)) return 'ALT';
  if (/^crpt[ui]/.test(n)) return 'CRP';
  if (/^serumind/.test(n)) return 'serumIndex';
  if (/^biiirubin/.test(n)) {
    if (n.includes('tota')) return 'totalBilirubin';
    if (n.includes('dire')) return 'directBilirubin';
  }
  const variants: [LabKey, RegExp][] = [
    ['potassium', /^potasyum(k)?$/],
    ['sodium', /^sodyum(n[a4][yn]?)?$/],
    ['chloride', /^kior(ci)?$/],
    ['glucose', /^giukoz(ac[i]ik)?$/],
    ['creatinine', /^kreatinin$/],
    ['amylase', /^am[il]iaz$/],
    ['lipase', /^iipaz$/],
  ];
  return variants.find(([, re]) => re.test(n))?.[0];
}
const knownUnits = [
  'mmol/L',
  'mEq/L',
  'µmol/L',
  'mg/dL',
  'mg/L',
  'IU/L',
  'U/L',
  'mmHg',
  'mL/min/1.73m²',
];
export function readUnit(raw: string, ocr = false) {
  let s = raw.replace(/\s/g, '').replace(/μ/g, 'µ').toLowerCase();
  if (ocr)
    s = s
      .replace(/([/])(?:1|i|\|)$/, '$1l')
      .replace(/\/d[1i|]$/, '/dl')
      .replace(/^[1l]u\//, 'iu/')
      .replace(/^mmo[1i]\//, 'mmol/')
      .replace(/^umol\//, 'µmol/');
  return knownUnits.find((u) => u.toLowerCase() === s);
}
export function clinicalKey(key: LabKey): key is Analyte {
  return Object.prototype.hasOwnProperty.call(units, key);
}
// Grid OCR passes the three bounded cells separately. Blank cells remain explicit.
export function cellLine(cells: string[], box?: number[]): Line {
  const [name, result, unit] = cells.map((s) => s.replace(/[\r\n\t|]+/g, ' ').trim());
  const key = labKey(name, true);
  const symbol = readUnit(unit, true);
  return {
    text: [key ? (catalog[key] ?? key) : name || '?', result || '—', symbol || unit || '—'].join(' | '),
    source: cells.join(' | '),
    box,
    grid: true,
  };
}
const num = '\\d+(?:[.,]\\d+)?';
const tail = new RegExp(
  '^(' +
    num +
    ')(?:\\s*([-–])\\s*|\\s+)(' +
    num +
    ')(?:\\s+(?:Grafik|Graph|' +
    num +
    '(?:\\s*/\\s*' +
    num +
    ')?))?$',
  'i',
);
function readFields(raw: string) {
  const clean = raw
    .trim()
    .replace(/^[\s↑↓↗↘*]+/, '')
    .replace(/⁻/g, '-')
    .replace(/İ/g, 'i')
    .replace(/₃/g, '3')
    .replace(/₂/g, '2')
    .replace(/⁺/g, '+');
  // Pasted tables with explicit columns: take the current cell, even when it is empty.
  if (/[|\t]/.test(clean)) {
    const [name, result, unit = ''] = clean.split(/[|\t]/).map((s) => s.trim());
    const key = labKey(name);
    if (!key) return;
    const value = numberInput(result) === null || result.startsWith('-') ? '' : result;
    return { key, value, unit: readUnit(unit) ?? (key === 'pH' && (!unit || unit === '—') ? '1' : '') };
  }
  const plain = candidate({ text: clean });
  if (plain) return { key: plain.analyte, unit: plain.unit, value: plain.value };
  const justName = labKey(clean.replace(/\s+(?:Grafik|Graph)$/i, ''));
  const lipase =
    /^(.*?)\s+(\d+(?:[.,]\d+)?)\s+\d+(?:[.,]\d+)?\s+\d+(?:[.,]\d+)?\s+(?:Grafik|Graph)$/i.exec(clean);
  if (lipase && labKey(lipase[1]) === 'lipase' && numberInput(lipase[2]) !== null)
    return { key: 'lipase' as const, value: lipase[2], unit: '' };
  if (justName === 'serumIndex') return { key: justName, unit: '', value: '' };
  const row = /^(.+?)(?:\s*[:=]\s*|\s+)(\d+(?:[.,]\d+)?)(?:\s*([a-zA-Zµμ/².0-9]+))?(?:\s+(.+))?$/.exec(
    clean,
  );
  if (
    !row ||
    numberInput(row[2]) === null ||
    (/[<>=]|\d\s*$/.test(row[1]) && !/^(HCO3|Pa[OC]O?2)$/i.test(row[1]))
  )
    return;
  const key = labKey(row[1]);
  if (!key) return;
  const unit = row[3] ? readUnit(row[3]) : key === 'pH' ? '1' : '';
  if (unit === undefined) return;
  if (row[4]) {
    const ref = tail.exec(row[4].replace(/^\((.+)\)$/, '$1'));
    if (!unit || !ref) return;
  }
  return { key, value: row[2], unit };
}
export function tableRows(text: string, original: Line[] = []): TableRow[] {
  return text.split(/\r?\n/).flatMap((editedText, index) => {
    const fields = readFields(editedText);
    if (!fields) return [];
    const src = original[index];
    const aligned = src && (src.text === editedText || src.grid);
    return [
      {
        ...fields,
        index,
        rawText: aligned ? (src.source ?? src.text) : editedText,
        editedText,
        box: aligned ? src.box : undefined,
        crop: aligned ? src.crop : undefined,
      },
    ];
  });
}
