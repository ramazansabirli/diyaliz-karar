import { numberInput, type Analyte } from '../engine/model';
export type Line = {
  text: string;
  source?: string;
  grid?: boolean;
  corners?: number[];
  box?: number[];
  crop?: string;
  confidence?: number;
};
const labels: Record<string, Analyte> = {
  k: 'potassium',
  'k+': 'potassium',
  potasyum: 'potassium',
  potassium: 'potassium',
  ph: 'pH',
  hco3: 'bicarbonate',
  'hco3-act': 'bicarbonate',
  'hco3-std': 'bicarbonate',
  'hco3-': 'bicarbonate',
  bikarbonat: 'bicarbonate',
  bicarbonate: 'bicarbonate',
  kreatinin: 'creatinine',
  creatinine: 'creatinine',
  cr: 'creatinine',
  crea: 'creatinine',
  bun: 'BUN',
  üre: 'urea',
  urea: 'urea',
  na: 'sodium',
  sodyum: 'sodium',
  cl: 'chloride',
  laktat: 'lactate',
  lactate: 'lactate',
  glukoz: 'glucose',
  glucose: 'glucose',
  ca: 'calcium',
  fosfor: 'phosphate',
  pao2: 'PaO2',
  paco2: 'PaCO2',
  egfr: 'eGFR',
};
const strings = ['mmol/L', 'mEq/L', 'µmol/L', 'mg/dL', 'mmHg', 'mL/min/1.73m²'];
export function candidate(line: Line) {
  const text = line.text
    .trim()
    .replace(/₃/g, '3')
    .replace(/₂/g, '2')
    .replace(/⁺/g, '+')
    .replace(/−/g, '-')
    .replace(/μ/g, 'µ');
  // Anchor the full row. Do not choose among dates, previous values or reference intervals.
  const row = /^([a-zA-ZüÜ0-9+-]+)(?:\s*[:=]\s*|\s+)(\d+(?:[.,]\d+)?)(?:\s*([a-zA-Zµ/².0-9]+))?$/.exec(
    text,
  );
  if (!row) return null;
  const analyte = labels[row[1].toLowerCase()];
  if (!Object.prototype.hasOwnProperty.call(labels, row[1].toLowerCase())) return null;
  const value = numberInput(row[2]);
  const unit = row[3]
    ? strings.find((s) => s.toLowerCase() === row[3].toLowerCase())
    : analyte === 'pH'
      ? '1'
      : null;
  if (value === null || unit === undefined) return null;
  return {
    analyte,
    value: row[2],
    unit: unit ?? '',
    rawText: line.text,
    box: line.box,
    crop: line.crop,
  };
}
export const syntheticLines: Line[] = [
  { text: 'K 7,1 mmol/L' },
  { text: 'pH 7.18' },
  { text: 'HCO3 11 mmol/L' },
];
export function parse(lines: Line[]) {
  return lines.map(candidate).filter((c) => c !== null);
}
