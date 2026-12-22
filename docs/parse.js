// Ekran görüntüsü / yapıştırılan metinden laboratuvar ve anamnez verisi çıkarma.
// Deterministik: düzenli ifadeler + Türkçe olumsuzluk/şüphe kuralları. Sonuçlar hekim onayına sunulur.
import { ANALYTES, FINDINGS, plausible } from './engine.js';

// ---------- yardımcılar ----------
export function fold(s) {
  return String(s ?? '')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[₀-₉]/g, (d) => String(d.charCodeAt(0) - 0x2080))
    .replace(/[⁰¹²³⁴-⁹]/g, (d) => ({ '⁰': '0', '¹': '1', '²': '2', '³': '3' })[d] ?? String(d.charCodeAt(0) - 0x2070))
    .replace(/⁺/g, '+')
    .replace(/[⁻−–—]/g, '-')
    .replace(/[µμ]/g, 'u')
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'");
}
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// "7,18" → 7.18 ; "<0,5" → {value:0.5, cmp:'<'}
export function readNumber(raw) {
  const m = /^([<>≤≥])?\s*(-?\d+(?:[.,]\d+)?)$/.exec(String(raw).trim());
  if (!m) return null;
  const value = Number(m[2].replace(',', '.'));
  return Number.isFinite(value) ? { value, cmp: m[1] || null } : null;
}

const UNIT_MAP = [
  [/^m?mmol\/?l$|^mmol\/1$|^mm01\/l$|^mmo1\/l$|^mmo\/l$/, 'mmol/L'],
  [/^meq\/?l$|^meq\/1$/, 'mEq/L'],
  [/^mg\/?dl$|^mg\/d1$|^mg\/di$|^mgdl$/, 'mg/dL'],
  [/^umol\/?l$|^umo1\/l$|^umol\/1$/, 'µmol/L'],
  [/^mmhg$|^mm\.?hg$/, 'mmHg'],
  [/^kpa$/, 'kPa'],
  [/^g\/?dl$|^g\/d1$/, 'g/dL'],
  [/^mg\/l$/, 'mg/L'],
  [/^i?u\/l$/, 'U/L'],
  [/^ml\/(dk|min)\/1[.,]73\s?m2?$/, 'mL/dk/1.73m²'],
  [/^%$/, '%'],
];
export function normUnit(raw) {
  const s = fold(raw).replace(/\s+/g, '');
  if (!s) return null;
  for (const [re, u] of UNIT_MAP) if (re.test(s)) return u;
  return null;
}
const UNIT_TOKEN = /^(?:m?mol\/?[l1]|meq\/?[l1]|mg\/?d[l1i]|umol\/?[l1]|umo1\/[l1]|mm\.?\s?hg|kpa|g\/d[l1]|mg\/[l1]|i?u\/[l1]|ml\/(?:dk|min)\/1[.,]73\s?m2?|%)(?![a-z])/;

// ---------- analit adları ----------
const NAMES = [
  ['ureaOrBUN', /^(?:serum\s+)?ure\s*\(\s*(?:serum\s+|kan\s+)?ure\s+azotu\s*\(?\s*(?:bun)?\s*\)?\s*\)/],
  ['ureaOrBUN', /^ure\s*\/\s*bun(?![a-z])/],
  ['BUN', /^(?:bun|kan\s+ure\s+azotu|serum\s+ure\s+azotu|ure\s+azotu|blood\s+urea\s+nitrogen)(?![a-z])/],
  ['urea', /^(?:serum\s+|kan\s+)?(?:ure|urea)(?![a-z])/],
  ['creatinine', /^(?:serum\s+)?(?:kreatinin|creatinine|kreatin(?!\s*kinaz)|crea|krea|cre|cr)(?![a-z])/],
  ['eGFR', /^(?:e\s*-?\s*gfr|tahmini\s+gfr|gfr)(?![a-z])/],
  ['potassium', /^(?:potasyum|potassium|kalium|c?k\s*\+)(?![a-z])|^k(?=\s*[:=(|]|\s+[<>]?\d|\s*$)/],
  ['sodium', /^(?:sodyum|sodium|natrium|c?na\s*\+?)(?![a-z])/],
  ['chloride', /^(?:klor(?:ur|id)?|chloride|c?cl\s*-?)(?![a-z])/],
  ['ionizedCalcium', /^(?:iyonize\s+kalsiyum|iyonize\s+ca|ionized\s+calcium|ica|i\s+ca|c?ca\s*(?:2\s*\+|\+\+))(?![a-z])/],
  ['calcium', /^(?:kalsiyum|calcium|ca)(?![a-z0-9+])/],
  ['magnesium', /^(?:magnezyum|magnesium|mg)(?![a-z/])/],
  ['phosphate', /^(?:inorganik\s+)?(?:fosfor|fosfat|phosphate|phosphorus|p)(?![a-z0-9])/],
  ['glucose', /^(?:glukoz|glikoz|glucose|c?glu)(?![a-z])/],
  ['lactate', /^(?:laktat|lactate|c?lac)(?![a-z])/],
  ['pH', /^p\s*h(?![a-z])/],
  ['pCO2', /^(?:p\s*[av]?\s*co\s*2)(?![a-z0-9])/],
  ['pO2', /^(?:p\s*[av]?\s*o\s*2)(?![a-z0-9])/],
  ['bicarbonate', /^(?:c?hco\s*3\s*-?(?:\s*\(?\s*(?:act|std|st|p|p\s*,\s*st|p\s*,\s*c)\s*\)?\s*c?)?|standart\s+bikarbonat|bikarbonat|bicarbonate|sbc|abc)(?![a-z])/],
  ['baseExcess', /^(?:baz\s+(?:acigi|fazlasi)|base\s+excess|c?be\s*(?:\(\s*(?:b|ecf|vt|vv)\s*\))?|abe|sbe|cbase\s*(?:\(\s*(?:b|ecf)\s*\))?)(?![a-z])/],
  ['hemoglobin', /^(?:hemoglobin|hgb|hb|cthb)(?![a-z])/],
];
const FILLER = /^(?:acil|serum|plazma|kan|venoz|arter(?:iyel)?|aclik|tokluk|duzeyi?|degeri?|sonucu?|total|t|act|std|ecf|b|vt|olcumu|kontrol|tekrar|son|ilk|bakilan|olan|olarak|:|=|\|)$/;

function matchName(folded) {
  for (const [key, re] of NAMES) {
    const m = re.exec(folded);
    if (m) return { key, rest: folded.slice(m[0].length), name: m[0] };
  }
  return null;
}
// Kısa ve başka anlama gelebilen adlar (ör. "Ca" = kanser, "K" = kadın): açık birim olmadan güvenilmez.
const SAFE_SHORT = ['ph', 'bun', 'ure', 'pco2', 'po2', 'hco3'];
const ambiguousAlias = (name) => {
  const s = String(name || '').replace(/[\s+\-()]/g, '');
  return s.length <= 3 && !SAFE_SHORT.includes(s);
};

// Satırın tamamı: ad + sonuç (+ birim) (+ referans) (+ önceki). Tarih, referans ve önceki sonuç ölçüm sayılmaz.
export function parseLabLine(line) {
  let s = fold(line)
    .replace(/^[\s↑↓*•>!#\-]+/, '')
    .replace(/^\d{1,2}[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  const hit = matchName(s);
  if (!hit) return null;
  let rest = hit.rest;
  // Grid/sekme biçimi: ad | sonuç | birim
  if (/[|\t]/.test(line)) {
    const parts = rest.split(/[|\t]/).map((x) => x.trim());
    const before = parts.shift();
    if (before && !/^(?:\(.*\)|acil|\s)*$/.test(before.replace(/\(.*?\)/g, '').trim()) && !FILLER.test(before)) {
      // ad hücresinde fazladan metin olabilir; yok say
    }
    const valueCell = parts[0] ?? '';
    const unitCell = parts[1] ?? '';
    if (/↔/.test(valueCell)) return { key: hit.key, value: null, raw: valueCell, unit: normUnit(unitCell), note: 'İki okuma farklı: ' + valueCell, line: clean(line) };
    const n = readNumber(valueCell.replace(/\s/g, ''));
    if (!n) return null;
    return { ...finish(hit.key, n, valueCell.trim(), normUnit(unitCell), parts.slice(2).join(' '), line), alias: hit.name };
  }
  // Ad sonrası parantezler: birim olabilir, değilse at.
  let nameUnit = null;
  rest = rest.replace(/\(([^()]*)\)/g, (m0, inner) => {
    const u = normUnit(inner);
    if (u && !nameUnit) nameUnit = u;
    return ' ';
  });
  const tokens = rest.trim().split(/\s+/).filter(Boolean);
  let i = 0,
    skipped = 0;
  while (i < tokens.length && !/^[<>≤≥]?-?\d/.test(tokens[i])) {
    const t = tokens[i];
    if (FILLER.test(t) || /^[:=|]+$/.test(t)) {
      i++;
      continue;
    }
    if (/^[a-z]+$/.test(t) && skipped < 3) {
      skipped++;
      i++;
      continue;
    }
    return null;
  }
  if (i >= tokens.length) return null;
  const after = tokens.slice(i).join(' ');
  // değer
  const vm = /^([<>≤≥]?\s?-?\d+(?:[.,]\d+)?)(.*)$/.exec(after);
  if (!vm) return null;
  let rawVal = vm[1].replace(/\s/g, '');
  let tail = vm[2];
  if (rawVal.startsWith('-') && hit.key !== 'baseExcess') return null;
  // tarih / saat
  if (/^[./-]\d{1,2}[./-]\d{2,4}/.test(tail) || /^:\d{2}/.test(tail)) return null;
  if (/^[.,]\d{3}/.test(tail)) return null;
  // değer-aralık (sonuç değil, referans): "3.5 - 5.0" ve birim yok
  if (/^\s*-\s*\d/.test(tail)) return null;
  // ayrık ondalık şüphesi: "4 38 mmol/L"
  const split = /^\s(\d{1,3})\s*(?=m?mol|meq|mg|umol|g\/)/.exec(tail);
  if (split && !rawVal.includes('.') && !rawVal.includes(',')) {
    return { key: hit.key, value: null, raw: rawVal + ' ' + split[1], unit: null, note: 'Ondalık ayırıcı okunamadı', line: clean(line) };
  }
  tail = tail.trim();
  // bayraklar
  let flag = null;
  const fm = /^(h|l|y|d|\*|↑|↓|!)(?![a-z0-9])\s*/.exec(tail);
  if (fm) {
    flag = fm[1];
    tail = tail.slice(fm[0].length);
  }
  let unit = null;
  const um = UNIT_TOKEN.exec(tail);
  if (um) {
    unit = normUnit(um[0]);
    tail = tail.slice(um[0].length).trim();
  }
  if (!unit) unit = nameUnit;
  const n = readNumber(rawVal);
  if (!n) return null;
  return { ...finish(hit.key, n, rawVal, unit, tail, line, flag), alias: hit.name, narrative: /^[a-z]{2,}/.test(tail) && !/^(?:h|l|y|d)\b/.test(tail) };
}

function finish(key0, n, raw, unit, tail, line, flag = null) {
  let key = key0;
  let ref = null,
    prev = null,
    note = null;
  const t = clean(tail).replace(/^[|:,;.\s]+/, '');
  const rm = /^\[?\(?\s*(-?\d+(?:[.,]\d+)?)\s*(?:-|\s)\s*(-?\d+(?:[.,]\d+)?)\s*\)?\]?(.*)$/.exec(t);
  if (rm) {
    ref = rm[1].replace('.', ',') + ' – ' + rm[2].replace('.', ',');
    prev = clean(rm[3]) || null;
  } else if (t) prev = t.length < 40 ? t : null;
  const refHigh = rm ? Number(rm[2].replace(',', '.')) : null;
  if (key === 'ureaOrBUN') {
    if (refHigh != null) key = refHigh > 30 ? 'urea' : 'BUN';
    else key = 'urea';
    note = 'Üre/BUN etiketi birlikte: ' + (refHigh != null ? `referans üst sınır ${refHigh} → ${key === 'urea' ? 'üre' : 'BUN'} kabul edildi` : 'referans yok, üre kabul edildi') + '. Kontrol edin.';
  }
  const a = ANALYTES[key];
  let value = n.value;
  let unitAssumed = false;
  if (key === 'pH') unit = '—';
  if (unit && !a.units.includes(unit)) {
    if (!(unit === 'mEq/L' && a.units.includes('mmol/L'))) note = (note ? note + ' ' : '') + `Birim “${unit}” bu test için beklenmiyor.`;
  }
  if (!unit) {
    // birimi yalnızca değer o birimde makulse varsay
    const cand = key === 'creatinine' && value > 30 ? 'µmol/L' : a.def;
    if (plausible(key, value, cand)) {
      unit = cand;
      unitAssumed = key !== 'pH';
    }
  }
  if (n.cmp) note = (note ? note + ' ' : '') + `Karşılaştırmalı sonuç (${n.cmp}).`;
  return {
    key,
    value: n.cmp ? null : value,
    raw,
    unit,
    unitAssumed,
    ref,
    prev,
    flag,
    note,
    line: clean(line).slice(0, 160),
  };
}

// Canlı Metin hücre hücre kopyalandığında: ad satırı + sonraki satırda değer (+ birim).
// Satır içindeki tüm test adlarını bul: "VKG: pH 7,31 HCO3 17 mmol/L", "Na 140 mmol/L K 5,2 mmol/L",
// "… Kreatinin 4,2 mg/dL, bazal 1,1." Her başlangıçtan bir sonrakine kadar olan parça ayrı okunur.
function labSegments(line) {
  if (/[|\t]/.test(line)) return [{ text: line, start: 0 }];
  const f = fold(line);
  const starts = [];
  for (let i = 0; i < f.length; i++) {
    if (i > 0 && !/[\s,;:(\/]/.test(f[i - 1])) continue;
    if (!/[a-z]/.test(f[i])) continue;
    const hit = matchName(f.slice(i));
    if (!hit) continue;
    // adın hemen ardından (parantez/dolgu sözcükleri sonrası) bir sayı gelmeli
    const after = hit.rest.replace(/\([^()]*\)/g, ' ').trimStart();
    if (!/^(?:(?:acil|serum|plazma|duzeyi?|degeri?|sonucu?|aclik|tokluk|olcumu|kontrol|tekrar|son)\s+)*[:=]?\s*[<>≤≥]?-?\d/.test(after)) continue;
    starts.push(i);
    i += hit.name.length - 1;
  }
  if (!starts.length) return [{ text: line, start: 0 }];
  if (starts[0] !== 0) starts.unshift(0);
  return starts.map((st, j) => ({ text: line.slice(st, starts[j + 1] ?? line.length).trim(), start: st }));
}

export function parseLabText(text, origin = 'paste') {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const segs = labSegments(lines[i]);
    if (segs.length > 1 || segs[0].start > 0) {
      for (const sg of segs) {
        const e = parseLabLine(sg.text);
        if (!e) continue;
        const loose = !e.unit || e.unitAssumed;
        if (ambiguousAlias(e.alias) && loose && (sg.start > 0 || e.narrative)) continue;
        out.push({ ...e, seg: sg.text, line: clean(lines[i]).slice(0, 160), src: origin });
      }
      continue;
    }
    let e = parseLabLine(lines[i]);
    if (e && ambiguousAlias(e.alias) && (!e.unit || e.unitAssumed) && e.narrative) e = null;
    if (!e) {
      const only = matchName(fold(lines[i]).replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim());
      if (only && !only.rest.trim().replace(/\bacil\b/g, '').trim() && i + 1 < lines.length && /^[<>]?\d+(?:[.,]\d+)?$/.test(lines[i + 1])) {
        const unitLine = lines[i + 2] && normUnit(lines[i + 2]) ? lines[i + 2] : '';
        e = parseLabLine(lines[i] + ' ' + lines[i + 1] + ' ' + unitLine);
        if (e) i += unitLine ? 2 : 1;
      }
    }
    if (e) out.push({ ...e, seg: e.seg ?? lines[i], src: origin });
  }
  return out;
}

export function sampleContext(text) {
  const f = fold(text);
  if (/venoz\s+kan\s+gaz|\bvkg\b|venous\s+blood\s+gas/.test(f)) return 'venous';
  if (/arter(?:iyel|yal)?\s+kan\s+gaz|\bakg\b|arterial\s+blood\s+gas/.test(f)) return 'arterial';
  return 'unknown';
}
const GAS = ['pH', 'pCO2', 'pO2', 'bicarbonate', 'baseExcess', 'lactate'];
// Değerin yanındaki niteleyiciler (parantez içi atılır: “(önceki 4,8)” eski sonuç demek değildir).
const LABQ = {
  hemolysis: /hemoliz\w*/,
  unverified: /dogrulanmamis|dogrulanmadi|teyit\s*edilmemis|onaylanmamis/,
  stale: /guncel\s*degil|eski\s*(?:tarihli\s*)?(?:sonuc|olcum|ornek|deger)\w*|onceki\s*olcum\w*\s*(?:ait|,\s*guncel)|onceki\s*olcum\w*\s*$/,
  pretreatment: /(?:tedavi|mudahale)\w*\s*(?:oncesi|once)\b/,
};
// docText: belge düzeyindeki ifadelerin aranacağı metin (OCR'da tablo satırları + sayfa metni).
export function labsFromText(text, origin, docText = text) {
  const ctx = sampleContext(docText);
  const hem = hemolysisIn(docText);
  const doc = docFacts(docText);
  return parseLabText(text, origin).map((e) => {
    const seg = e.seg ?? e.line ?? '';
    const q = fold(seg).replace(/\([^()]*\)/g, ' ');
    const t = sampleTime(seg);
    const isK = e.key === 'potassium';
    const pre = LABQ.pretreatment.test(q) || (isK && doc.kPretreatment) || (t != null && doc.interventionAt != null && t < doc.interventionAt);
    const { seg: _s, ...rest } = e;
    return {
      ...rest,
      sample: GAS.includes(e.key) ? ctx : isK ? 'unknown' : 'serum',
      hemolysis: isK && (hem === true || LABQ.hemolysis.test(q)),
      unverified: LABQ.unverified.test(q) || (isK && doc.kUnverified),
      stale: LABQ.stale.test(q) || (isK && doc.kStale),
      foreign: doc.identity,
      pretreatment: isK && pre,
      time: t,
    };
  });
}
// “17.12.2026 10:00” → ms (UTC kabul edilir; yalnız sıralama için).
function parseTime(s) {
  const m = /(\d{1,2})[./](\d{1,2})[./](\d{4})\s+(\d{1,2})[:.](\d{2})/.exec(s);
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : null;
}
function sampleTime(seg) {
  const m = /(?:ornek|numune|alinma|ornekleme)\w*\s*(?:zamani|saati|tarihi)?\s*:?\s*([0-9][0-9./:\s]{9,20})/.exec(fold(seg));
  return m ? parseTime(m[1]) : null;
}
// Belge düzeyinde ifadeler: kimlik uyuşmazlığı, K hakkında doğrulanmamış/eski/tedavi öncesi notu, müdahale zamanları.
const IDENTITY_RE = /hastayla\s*eslesmeyen|olguyla\s*eslesme(?:dig|yen)\w*|hastayla\s*eslesme(?:dig|yen)\w*|eslesme\w*\s*(?:sorunu|celiskili|hatasi)|hastaya\s*(?:ait\s*oldugu\s*varsayilmamali|atfedilemez|ait\s*degil)|baska\s*(?:bir\s*)?hastaya\s*ait/;
const CHRONO_RE = /zaman\w*\s*sirasi\s*celiskili|zamanlari\s*celiskili|kontrol\s*(?:zamani|ornegi)\s*mudahale\w*\s*once/;
export function docFacts(text) {
  const out = { identity: false, chronology: false, interventionAt: null, reassessAt: null, kUnverified: false, kStale: false, kPretreatment: false, quotes: {} };
  for (const sent of sentences(text)) {
    const f = fold(sent);
    const q = clean(sent).slice(0, 160);
    if (IDENTITY_RE.test(f)) (out.identity = true), (out.quotes.identity ??= q);
    if (CHRONO_RE.test(f)) (out.chronology = true), (out.quotes.chronology ??= q);
    const it = /mudahale\w*\s*(?:zamani|saati|tarihi)\s*:?\s*([0-9][0-9./:\s]{9,20})/.exec(f);
    if (it && out.interventionAt == null) (out.interventionAt = parseTime(it[1])), (out.quotes.intervention ??= q);
    const rt = /(?:yeniden\s*degerlendirme|kontrol)\w*\s*(?:zamani|saati|tarihi)?\s*:?\s*([0-9][0-9./:\s]{9,20})/.exec(f);
    if (rt && out.reassessAt == null) out.reassessAt = parseTime(rt[1]);
    // Değer içermeyen, potasyum sonucu hakkındaki cümleler
    if (/potasyum|\bk\b/.test(f) && !/\d/.test(f)) {
      if (LABQ.unverified.test(f)) out.kUnverified = true;
      if (/guncel\s*degil|onceki\s*olcum\w*\s*ait|eski\s*(?:tarihli\s*)?(?:sonuc|olcum|ornek)/.test(f)) out.kStale = true;
      if (/(?:tedavi|mudahale)\w*\s*(?:oncesi|once)\b/.test(f)) out.kPretreatment = true;
    }
  }
  if (out.interventionAt != null && out.reassessAt != null && out.reassessAt <= out.interventionAt) out.chronology = true;
  return out;
}
function hemolysisIn(text) {
  const r = scan(text, [{ key: 'hem', re: /hemoliz\w*/ }]);
  return r.hem?.state === 'present' ? true : r.hem?.state === 'absent' ? false : null;
}

// Tesseract TSV → satırlar (motorun kendi satır gruplaması).
export function linesFromTSV(tsv) {
  const rows = [];
  let row = null;
  for (const raw of String(tsv).split('\n')) {
    const f = raw.split('\t');
    if (f[0] === '4') {
      row = { text: '', conf: [] };
      rows.push(row);
    }
    if (row && f[0] === '5' && f[11]?.trim()) {
      row.text += (row.text ? ' ' : '') + f[11].trim();
      row.conf.push(Number(f[10]));
    }
  }
  return rows.filter((r) => r.text).map((r) => r.text);
}

// ---------- anamnez ----------
const NEG = /\b(?:yok|yoktu|yoktur|yok idi|bulunmuyor|bulunmamakta(?:dir)?|bulunmadi|saptanmadi|saptanmamis(?:tir)?|izlenmedi|izlenmemis(?:tir)?|gorulmedi|gorulmemis(?:tir)?|gozlenmedi|rastlanmadi|mevcut degil|negatif|tarif etmiyor|tarif etmedi|tariflemiyor|ifade etmiyor|ifade etmedi|belirtmiyor|eslik etmiyor|olmadi|dislandi|ekarte edildi|dusunulmedi|yoktur)\b|\(\s*-\s*\)|(?:^|\s)-\s*$/;
const UNC = /\b(?:supheli|suphesi|suphe|olasi|muhtemel|dusunuldu|dusunulmekte|dusunulen|ekarte edilmeli|dislanmali|ayirici tani|olabilir|acisindan|yonunden|on tani)\b|\?|\br\/o\b/;
const NEG_LOCAL = /\b(?:normal|olagan|dogal|degil)\b/;
const POS = /\b(?:var|vardi|mevcut|mevcuttu|saptandi|saptanmis|izlendi|goruldu|gozlendi|pozitif|kaydedilmis|kaydedildi|isaretlenmis|isaretlendi|bildirilmis|belgelenmis|tarifliyor|tariflemekte|tarif ediyor|tarif etti|ifade ediyor|belirtiyor|eslik ediyor|gelisti|basladi|duyuldu|alindi)\b|\(\s*\+\s*\)|\+{1,3}/;
const PAST = /\b(?:gecirilmis|daha once|eskiden|\d+\s*(?:yil|ay)\s*once)\b/;
// “Kaydedilmemiş / kaydı yok / belirtilmemiş” = belgelenmemiş: “yok” anlamına gelmez (eksik ≠ negatif).
const ND = /\b(?:kaydi\s+yok|kaydi\s+bulunmuyor|kayitlarda\s+yok|kaydedilmemis(?:tir)?|kaydedilmedi|kayitli\s+degil|belirtilmemis(?:tir)?|belirtilmedi|not\s+edilmemis|bilgi\s+(?:yok|verilmemis|bulunmuyor)|veri\s+yok|sorgulanmamis|degerlendirilmemis|degerlendirilmedi)\b/;
// Açıkça bilinmiyor: toplu “Yok” ile kapatılmamalı.
const UNKN = /\b(?:bilinmiyor|bilinmemekte|belirsiz|net\s+degil|bilgi\s+eksik|veri\s+eksik|belirlenmemis|degerlendirilemedi)\b/;

// OCR satır kaydırması cümleyi böler ("Pulmoner ödem" / "yok."). Önceki satır noktalama ile bitmiyor
// ve sonraki küçük harf/rakamla başlıyorsa satırları birleştir; sonra cümlelere ayır.
function sentences(text) {
  const lines = String(text ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const merged = [];
  for (const l of lines) {
    const prev = merged[merged.length - 1];
    if (prev && !/[.;!?]$/.test(prev) && /^[a-zçğıöşü0-9(%+]/.test(l)) merged[merged.length - 1] = prev + ' ' + l;
    else merged.push(l);
  }
  return merged
    .flatMap((p) => p.split(/(?<=[.;!?])\s+(?=\S)|(?<=[^\d][.;!?])(?=[^\s\d])/))
    .map((s) => s.trim())
    .filter(Boolean);
}
function segments(f) {
  // virgül, noktalı virgül ve bağlaçlarda böl; konumları koru
  const out = [];
  const re = /,|;| ve | ama | fakat | ancak | ise | olup /g;
  let last = 0,
    m;
  while ((m = re.exec(f))) {
    out.push([last, m.index]);
    last = m.index + m[0].length;
  }
  out.push([last, f.length]);
  return out;
}
function markerOf(t) {
  if (ND.test(t)) return 'nd';
  if (UNKN.test(t)) return 'unknown';
  if (NEG.test(t)) return 'absent';
  if (UNC.test(t)) return 'possible';
  if (NEG_LOCAL.test(t)) return 'absent';
  if (POS.test(t)) return 'present';
  return null;
}
function polarity(f, index, len) {
  const segs = segments(f);
  let si = segs.findIndex(([a, b]) => index >= a && index < b);
  if (si < 0) si = segs.length - 1;
  const [a, b] = segs[si];
  const after = f.slice(index + len, b);
  const own = markerOf(after) ?? markerOf(f.slice(a, index));
  if (own) return own;
  for (let j = si + 1; j < segs.length; j++) {
    const t = f.slice(segs[j][0], segs[j][1]);
    const m = markerOf(t);
    if (m && m !== 'absent') return m;
    if (m === 'absent' && NEG.test(t)) return m; // listede “yok” tüm maddelere uygulanır
    if (m) break;
  }
  return 'present';
}

// Tüm metni tarar. defs: [{key, re, mode:'polar'|'present'|'absent'|'hint', note}]
function scan(text, defs) {
  const res = {};
  for (const sent of sentences(text)) {
    const f = fold(sent);
    const past = PAST.test(f);
    const fixedHere = new Set();
    for (const d of defs) {
      const re = new RegExp(d.re.source, 'g');
      let m;
      while ((m = re.exec(f))) {
        if (d.exclude && d.exclude.test(f.slice(Math.max(0, m.index - 20), m.index))) continue;
        let state;
        if (d.mode === 'present' || d.mode === 'absent') {
          state = d.mode;
          fixedHere.add(d.key);
        } else if (d.mode === 'hint') state = 'hint';
        else {
          if (fixedHere.has(d.key)) continue;
          state = polarity(f, m.index, m[0].length);
        }
        if (past && state === 'present') state = 'hint';
        const r = (res[d.key] ??= { states: new Set(), quotes: [], hints: [], notes: new Set() });
        const quote = clean(sent).slice(0, 160);
        if (state === 'hint') r.hints.push(quote);
        else {
          r.states.add(state);
          if (!r.quotes.includes(quote)) r.quotes.push(quote);
        }
        if (d.note) r.notes.add(d.note);
        if (d.mode !== 'polar') break;
      }
    }
  }
  // Duyarlılık öncelikli birleştirme: var > şüphe > yok. Hem var hem yok görülürse not düşülür.
  for (const r of Object.values(res)) {
    const S = r.states;
    r.mixed = S.has('present') && S.has('absent');
    r.state = S.has('present') ? 'present' : S.has('possible') ? 'possible' : S.has('absent') ? 'absent' : S.has('unknown') ? 'unknown' : S.has('nd') ? 'nd' : 'hint';
    r.notes = [...r.notes];
  }
  return res;
}

const TERMS = [
  // E — EKG
  { key: 'hyperkalemic_ecg_toxicity', re: /p\s*dalga\w*\s*(?:yok|kayb\w*|silik\w*|izlenme\w*|gorulme\w*|secilemedi|kaybol\w*)/, mode: 'present' },
  { key: 'hyperkalemic_ecg_toxicity', re: /ekg\w*\s*:?\s*(?:normal|nsr|olagan|normal sinus ritmi)(?!\w)(?![^.]*(?:sivri|genis|qrs|p dalga))/, mode: 'absent' },
  {
    key: 'hyperkalemic_ecg_toxicity',
    re: /sivri\s*t\b|sivri\s*t\s*dalga\w*|t\s*dalga\w*\s*(?:sivri|yuksek|uzun|cadir)\w*|cadir\s*(?:seklinde\s*)?t\b|genis\s*qrs|qrs\w*\s*(?:genis\w*|uzam\w*)|sinus\s*dalga\w*|sine\s*wave|hiperkalemi\w*\s*(?:ile\s*)?(?:uyumlu|bagli|iliskili)\s*ekg|ekg\w*\s*(?:de|da)?\s*hiperkalemi\w*\s*(?:bulgu|degisiklik)\w*|hiperkalemik\s*ekg|ekg\w*\s*toksisite\w*|peaked\s*t/,
    mode: 'polar',
  },
  { key: 'hyperkalemic_ecg_toxicity', re: /bradikardi\w*|av\s*blok\w*|tam\s*blok|idioventrikuler|genis\s*kompleks\w*|ekg\s*degisiklik\w*/, mode: 'hint' },
  { key: 'life_threatening_hyperkalemia', re: /(?:hayati|yasami)\s*tehdit\s*eden\s*hiperkalemi\w*/, mode: 'polar' },
  // A
  { key: 'metabolic_acidosis', re: /metabolik\s*asidoz\w*|laktik\s*asidoz\w*|ketoasidoz\w*|\bdka\b|metabolic\s*acidosis/, mode: 'polar' },
  { key: 'life_threatening_metabolic_acidosis', re: /(?:hayati|yasami)\s*tehdit\s*eden\s*(?:metabolik\s*)?asidoz\w*/, mode: 'polar' },
  // I
  {
    key: 'toxin_suspicion',
    re: /intoksikasyon\w*|zehirlen\w*|toksisite\w*|asiri\s*doz\w*|overdoz\w*|ilac\w*\s*(?:alim\w*|ictig\w*|icme\w*|icmis\w*)|suisid\w*|intihar\w*|toksik\s*(?:alim|madde|duzey)\w*|antifriz\w*|metanol\w*\s*(?:alim|ictig|icme|zehir)\w*|madde\s*maruziyet\w*|maruziyet\w*\s*suphe\w*/,
    mode: 'polar',
    exclude: /(?:ekg|kardiyak|hiperkalemi\w*)\s*$/,
  },
  // O
  {
    key: 'pulmonary_edema',
    re: /pulmoner\s*odem\w*|akciger\s*odem\w*|hipervolemi\w*|volum\s*yuk\w*|volum\s*fazla\w*|sivi\s*yuk\w*|volume\s*overload|pulmonary\s*o?edema|kerley\w*|yaygin\s*b\s*-?\s*(?:cizgi|line)\w*|bilateral\s*b\s*-?\s*(?:cizgi|line)\w*/,
    mode: 'polar',
  },
  { key: 'pulmonary_edema', re: /(?:akciger|solunum)\s*sesleri\s*(?:dogal|normal|olagan|temiz)|dinlemekle\s*(?:dogal|normal|olagan)/, mode: 'absent' },
  { key: 'life_threatening_volume_overload', re: /(?:hayati|yasami)\s*tehdit\s*eden\s*(?:volum|sivi)\w*/, mode: 'polar' },
  { key: 'oliguria_anuria', re: /idrar\w*\s*(?:cikisi|cikis|miktari)?\s*(?:yok|olmuyor|cikmiyor|gelmiyor|azal\w*|kesil\w*|az\b|dusuk|minimal)|idrar\w*\s*yap(?:a|e)m\w*|idrar\w*\s*yapmiyor\w*|(?:az|azalmis)\s*idrar|sonda\w*\s*idrar\w*\s*(?:gelmiyor|yok)/, mode: 'present' },
  { key: 'oliguria_anuria', re: /idrar\w*\s*(?:cikisi|miktari)\s*(?:normal|yeterli|mevcut|var\b|iyi)/, mode: 'absent' },
  { key: 'oliguria_anuria', re: /oligur\w*|anur\w*/, mode: 'polar' },
  // U
  { key: 'uremic_pericarditis', re: /uremik\s*perikardit\w*/, mode: 'polar' },
  { key: 'uremic_pericarditis', re: /perikardit\w*|perikardiyal\s*frotman\w*|frotman\w*/, mode: 'polar', note: 'Perikarditin üremiye bağlı olduğunu doğrulayın.' },
  { key: 'uremic_pericarditis', re: /perikard\w*\s*(?:efuzyon|sivi|tampon)\w*/, mode: 'hint' },
  { key: 'uremic_encephalopathy', re: /uremik\s*ensefalopati\w*/, mode: 'polar' },
  { key: 'uremic_encephalopathy', re: /ensefalopati\w*|asteriksis\w*|flapping\s*tremor\w*/, mode: 'polar', exclude: /(?:hepatik|wernicke|hipertansif|septik|hipoksik)\s*$/, note: 'Ensefalopatinin üremiye bağlı olduğunu doğrulayın.' },
  { key: 'uremic_encephalopathy', re: /bilinc\w*\s*(?:acik|normal)|oryante|koopere|gks\s*:?\s*15|glasgow\w*\s*:?\s*15/, mode: 'absent' },
  { key: 'uremic_encephalopathy', re: /konfuz\w*|konfuze|bilinc\w*\s*(?:bulanik\w*|kapali|degisik\w*|bozuk\w*|kotules\w*|bulaniklig\w*)|letarj\w*|somnolan\w*|somnolen\w*|deliryum\w*|ajitasyon\w*|dezoryant\w*|uykuya\s*meyil\w*|nobet\w*|konvulz\w*/, mode: 'hint' },
  { key: 'other_uremic_complication', re: /uremik\s*(?:kanama|gastrit|polinoropati|noropati|kasinti|semptom|bulgu|sendrom|komplikasyon)\w*|uremi\w*\s*(?:bulgu|semptom)\w*/, mode: 'polar' },
  { key: 'other_uremic_complication', re: /kasinti\w*|bulanti\w*|kusma\w*|istahsiz\w*|melena\w*|hematemez\w*|gis\s*kanama\w*/, mode: 'hint' },
  // G
  {
    key: 'instability',
    re: /hipotansi\w*|\bsok\b|sok\s*tablosu|kardiyojenik\s*sok|septik\s*sok|inotrop\w*|vazopres\w*|noradrenalin\w*|norepinefrin\w*|dopamin\w*|dobutamin\w*|entube|entubasyon\w*|mekanik\s*ventil\w*|\bcpr\b|\bkpr\b|arrest\w*|resusitasyon\w*|hemodinami\w*\s*(?:instabil|stabil\s*degil|bozuk)\w*|\binstabil\w*/,
    mode: 'polar',
  },
  { key: 'instability', re: /hemodinami\w*\s*(?:olarak\s*)?stabil(?!\s*degil)|vital\w*\s*(?:bulgu\w*\s*)?stabil(?!\s*degil)/, mode: 'absent' },
  // Süren/kötüleşen ABH: izlemde süreklilik veya ilerleme gerekir; başvurudaki “kreatinin yüksekliği” ABH'nin kendisidir (ipucu).
  {
    key: 'persistent_worsening_AKI',
    re: /progresif\s*(?:abh|aby|bobrek)\w*|kotules\w*\s*(?:abh|aby)\w*|persist(?:an|ent)\s*(?:abh|aby|aki|kotules|bobrek)\w*|(?:abh|aby|bobrek\s*fonksiyon\w*\s*bozuklug\w*|bobrek\s*hasar\w*)\s*(?:\w+\s){0,2}(?:suruyor|devam\s*ediyor|devam\s*etmekte|persist\w*)|izlem\w*\s*(?:\w+\s){0,4}(?:kotules\w*|art\w*\s*devam|yuksel\w*\s*devam)|kotulesme\w*\s*devam|(?:72|yetmis\s*iki)\s*saat\w*\s*(?:\w+\s){0,3}(?:suren|devam|persist)\w*/,
    mode: 'polar',
  },
  { key: 'persistent_worsening_AKI', re: /kreatinin\w*\s*(?:\w+\s){0,3}(?:yuksel\w*|art\w*)|bobrek\s*fonksiyon\w*\s*(?:\w+\s){0,2}(?:bozul\w*|kotules\w*)/, mode: 'hint' },
  {
    key: 'advanced_CKD',
    re: /evre\s*(?:4|5|iv|v)\s*(?:kbh|kby|kronik)|(?:kbh|kby|kronik\s*bobrek\w*\s*(?:hastaligi|yetmezligi)?)\s*(?:evre\s*)?(?:4|5|iv|v)\b|son\s*donem\s*bobrek\w*|\bsdby\b|\besrd\b|ileri\s*evre\s*(?:kbh|kby|bobrek|kronik)\w*|prediyaliz\w*|predializ\w*/,
    mode: 'polar',
  },
  { key: 'missed_session', re: /seans\w*\s*(?:\w+\s){0,2}(?:kacir\w*|gitme\w*|girme\w*|alama\w*|almam\w*|aksat\w*)|diyaliz\w*\s*(?:\w+\s){0,2}(?:gitme\w*|girme\w*|kacir\w*|aksat\w*|almam\w*|alama\w*|olmam\w*)/, mode: 'present' },
];
const CONGESTION = [
  { key: 'rales', re: /\bral(?:ler|lar|i)?\b|krepitan\w*|krepitasyon\w*|\bcrackles?\b/, mode: 'polar' },
  { key: 'orthopnea', re: /ortopne\w*|\bpnd\b|paroksismal\s*noktur\w*/, mode: 'polar' },
  { key: 'jvd', re: /\bjvd\b|juguler\s*ven\w*\s*(?:dolgun|distans|basinc)\w*|boyun\s*ven\w*\s*dolgun\w*/, mode: 'polar' },
  { key: 'edema', re: /pretibial\s*odem\w*|bacak\w*\s*(?:sislik|odem)\w*|anazarka\w*|periferik\s*odem\w*|ayak\w*\s*(?:sislik|odem)\w*/, mode: 'polar' },
  { key: 'effusion', re: /plevral\s*(?:efuzyon|sivi)\w*/, mode: 'polar' },
  { key: 'dyspnea', re: /dispne\w*|nefes\s*darlig\w*|solunum\s*sikinti\w*|takipne\w*/, mode: 'polar' },
];
const REFRACT = /(?:tedavi\w*|medikal\s*tedavi\w*|uygulanan\w*|mudahale\w*)\s*(?:ye|ya)?\s*(?:ragmen|yanitsiz|direncli|cevapsiz|yanit\s*(?:alinamadi|yok|vermedi)|cevap\s*(?:alinamadi|vermedi|yok))|tedavi\w*\s*direnc\w*|direnc\w*\s*(?:bildiril|kaydedil|isaretlen|gelis)\w*|refrakter|direncli|diureti[gk]\w*\s*(?:ragmen|yanitsiz|direncli)|diureti[gk]\w*\s*(?:yanit|cevap)\w*\s*(?:yok|alinamadi|vermedi)|furosemid\w*\s*(?:ragmen|e\s*yanit\w*\s*(?:yok|alinamadi))/;
const TREATED = /kalsiyum\s*glukonat|ca\s*glukonat|insulin\w*.{0,25}(?:dekstroz|glukoz)|salbutamol|ventolin|beta\s*agonist|nahco3|sodyum\s*bikarbonat|bikarbonat\s*(?:verildi|infuzyon|replasman)|furosemid|lasix|diuretik\w*\s*(?:verildi|baslandi|yapildi)|kayeksalat|patiromer|zirkonyum/;
const SUBSTANCES = [
  ['lityum', /lityum|lithium/],
  ['metanol', /metanol|methanol/],
  ['etilen glikol', /etilen\s*glikol|antifriz/],
  ['salisilat', /salisilat|asetilsalisilik|\baspirin/],
  ['metformin', /metformin/],
  ['valproat', /valproat|valproik/],
  ['karbamazepin', /karbamazepin/],
  ['teofilin', /teofilin/],
  ['fenobarbital', /fenobarbital|barbitur\w*/],
  ['talyum', /talyum|thallium/],
];
const GROUP_TERMS = [
  { key: 'pediatric', re: /pediatrik\s*hasta\w*|cocuk\s*hasta\w*/, mode: 'polar' },
  { key: 'peritoneal_dialysis', re: /periton\s*diyaliz\w*|\bsapd\b|\bcapd\b|\bapd\b/, mode: 'polar' },
  { key: 'transplant', re: /bobrek\s*nakl\w*|transplant\w*|nakil\s*hasta\w*|\btx\b/, mode: 'polar' },
  { key: 'pregnancy', re: /\bgebe\b|gebelik\w*|hamile\w*/, mode: 'polar' },
  { key: 'maintenance_HD', re: /hemodiyaliz\w*|hemodializ\w*|\bhd\b|diyaliz\s*hasta\w*|diyaliz\w*\s*(?:program|gir|alan|aliyor|ali|olan)\w*|haftada\s*[23]\s*(?:gun|kez|seans)|kalici\s*kateter\w*|perm\s*-?\s*kateter\w*|tunelli\s*kateter\w*|av\s*fistul\w*|idame\s*diyaliz\w*/, mode: 'polar' },
  { key: 'AKI', re: /\babh\b|\baby\b|akut\s*bobrek\s*(?:hasar|yetmezlig)\w*|\baki\b|akut\s*renal\s*yetmezlik\w*|\bary\b/, mode: 'polar' },
  { key: 'CKD', re: /\bkbh\b|\bkby\b|\bkrf\b|\bkry\b|kronik\s*bobrek\w*|kronik\s*renal\w*/, mode: 'polar' },
];

function firstNum(re, f) {
  const m = re.exec(f);
  return m ? Number(m[m.length - 1].replace(',', '.')) : null;
}

export function identityRisk(text) {
  return /\b(?:tc\s*kimlik|t\.?\s*c\.?\s*(?:no|kimlik)|ad[i]?\s*soyad|hasta\s*(?:adi|numara|no)|protokol\s*(?:no|numara|[:#])|dosya\s*no|dogum\s*tarihi|patient\s*name|date\s*of\s*birth|mrn\b)|\b[1-9]\d{10}\b|\b(?:0\s*)?5\d\d[ -]?\d{3}[ -]?\d\d[ -]?\d\d\b|\S+@\S+\.\S+/.test(fold(text));
}

/** Anamnez/muayene metninden klinik bilgi. */
export function extractClinical(text) {
  const out = { findings: {}, hints: {}, suspected: {}, vitals: {}, toxins: [], notes: [] };
  if (!text || !String(text).trim()) return out;
  const r = scan(text, TERMS);
  for (const [key, v] of Object.entries(r)) {
    // Zehirlenmede “şüphe/düşünüldü” zaten şüphe bulgusudur.
    const state = key === 'toxin_suspicion' && v.state === 'possible' ? 'present' : v.state;
    if (state === 'present' || state === 'absent') {
      const quote = state === 'present' ? v.quotes.find((q) => !NEG.test(fold(q))) ?? v.quotes[0] : v.quotes[0];
      out.findings[key] = { state, quote, notes: v.notes };
      if (v.mixed) out.notes.push(`${FINDINGS[key]?.tr ?? key}: metinde hem olumlu hem olumsuz ifade var; “var” kabul edildi, kontrol edin.`);
    } else if (state === 'possible') {
      out.suspected[key] = v.quotes[0];
    } else if (state === 'unknown' || state === 'nd') {
      out.findings[key] = { state, quote: v.quotes[0], notes: v.notes };
    }
    if (v.hints.length) out.hints[key] = [...new Set(v.hints)].slice(0, 3);
  }
  // Konjesyon: açık “pulmoner ödem” yoksa, ral + (ortopne/JVD/dispne/efüzyon/ödem) iki bulgu ile çıkarım.
  const c = scan(text, CONGESTION);
  const pos = Object.entries(c).filter(([, v]) => v.state === 'present');
  const has = (k) => c[k]?.state === 'present';
  if (!['present', 'absent'].includes(out.findings.pulmonary_edema?.state)) {
    if (has('rales') && pos.length >= 2) {
      out.findings.pulmonary_edema = {
        state: 'present',
        quote: pos.map(([, v]) => v.quotes[0]).filter((q, i, a) => a.indexOf(q) === i).join(' · '),
        inferred: true,
        notes: ['Ral + başka konjesyon bulgusundan çıkarıldı; doğrulayın.'],
      };
    } else if (c.rales?.state === 'absent' && !pos.length) {
      out.findings.pulmonary_edema = { state: 'absent', quote: c.rales.quotes[0], inferred: true };
    } else if (pos.length) {
      out.hints.pulmonary_edema = [...new Set([...(out.hints.pulmonary_edema || []), ...pos.map(([, v]) => v.quotes[0])])].slice(0, 3);
    }
  }
  // Tedavi direnci: cümledeki konuya, yoksa bir önceki konulu cümleye göre eşle.
  // Doğrulanamayan direnç kaydı (zaman çelişkisi, tedavi sonrası değer yok, “doğrulanmamış”) “bilinmiyor” kalır.
  const doc = docFacts(text);
  let lastTopic = [];
  const unverifiedResp = (k, q, why) => {
    if (out.findings[k]?.state === 'present' && !out.findings[k].fromClaim) return;
    out.findings[k] = { state: 'unknown', quote: q, notes: [why] };
  };
  for (const sent of sentences(text)) {
    const f = fold(sent);
    const q = clean(sent).slice(0, 160);
    const topic = {
      refractory_hyperkalemia: /\bk\b|potasyum|hiperkalemi|\bk\s*\+/.test(f),
      refractory_acidosis: /asidoz|bikarbonat|hco3|\bph\b/.test(f),
      refractory_volume: /diureti[gk]|furosemid|lasix|odem|volum|sivi|idrar|hipervolemi/.test(f),
    };
    const own = Object.keys(topic).filter((k) => topic[k]);
    const keys = own.length ? own : lastTopic;
    if (own.length) lastTopic = own;
    const rm = REFRACT.exec(f);
    const unknownResp = /(?:tedavi\w*|yanit\w*|mudahale\w*)\s*(?:ye\s*|ya\s*)?(?:yanit\w*\s*)?(?:bilgisi\s*)?(?:bilinmiyor|belirsiz)|etkisi\s*(?:bilinmiyor|belirsiz)/.test(f);
    const cantVerify = /dogrulanmamis|dogrulanmadi|mudahale\w*\s*once|tedavi\w*\s*once|zaman\w*\s*(?:sirasi\s*)?celiskili/.test(f);
    if (rm && !/^\s*(?:degil|olmadi|saptanmadi)/.test(f.slice(rm.index + rm[0].length))) {
      if (cantVerify || doc.chronology) for (const k of keys) unverifiedResp(k, q, 'Direnç kaydı doğrulanamıyor (zaman sırası / tedavi sonrası değer). Tedavi sonrası kontrolü doğrulayın.');
      else for (const k of keys) out.findings[k] ??= { state: 'present', quote: q, fromClaim: true, notes: ['Tedaviye direnç metinden çıkarıldı; zaman sırasını doğrulayın.'] };
      if (!keys.length) for (const k of Object.keys(topic)) (out.hints[k] ??= []).push(q);
    } else if (unknownResp && keys.length) {
      for (const k of keys) if (out.findings[k]?.state !== 'present') out.findings[k] = { state: 'unknown', quote: q, notes: ['Tedavi yanıtı bilinmiyor.'] };
    } else if (TREATED.test(f)) {
      for (const k of Object.keys(topic)) if (topic[k] || /kalsiyum|insulin|salbutamol|kayeksalat|patiromer|zirkonyum/.test(f) && k === 'refractory_hyperkalemia') (out.hints[k] ??= []).push(q);
    }
  }
  // Tedavi sonrası K yoksa hiperkalemi direnci gösterilemez.
  const noPostK = sentences(text).find((t) => /(?:tedavi|mudahale)\w*\s*sonras\w*\s*(?:ait\s*)?(?:potasyum|k)\w*\s*(?:sonuc|deger|olcum)\w*\s*(?:yok|bulunmuyor|mevcut\s*degil)/.test(fold(t)));
  if (noPostK && out.findings.refractory_hyperkalemia?.state === 'present')
    out.findings.refractory_hyperkalemia = { state: 'unknown', quote: clean(noPostK).slice(0, 160), notes: ['Tedavi sonrası K yok: direnç doğrulanamıyor.'] };
  for (const k of Object.keys(out.findings)) delete out.findings[k].fromClaim;
  for (const k of Object.keys(out.hints)) out.hints[k] = [...new Set(out.hints[k])].slice(0, 3);
  // Veri sorunları
  out.issues = [];
  if (doc.identity)
    out.issues.push({ code: 'IDENTITY', text: 'Belgenin bu hastayla eşleşmediği belirtilmiş: laboratuvar değerleri karar için kullanılmadı. Hasta kimliğini doğrulayın.', quote: doc.quotes.identity });
  if (doc.chronology)
    out.issues.push({ code: 'CHRONOLOGY', text: 'Müdahale ve kontrol zamanları çelişkili: tedavi yanıtı değerlendirilemez. Zamanları doğrulayın.', quote: doc.quotes.chronology ?? doc.quotes.intervention });

  const f = fold(text);
  // Zehirlenme maddeleri
  for (const [name, re] of SUBSTANCES) if (re.test(f)) out.toxins.push(name);
  if (out.toxins.length && !out.findings.toxin_suspicion) {
    (out.hints.toxin_suspicion ??= []).push('Metinde geçen madde: ' + out.toxins.join(', '));
  }
  // Hemoliz
  out.hemolysis = hemolysisIn(text);
  // Grup
  const g = scan(text, GROUP_TERMS);
  const yes = (k) => g[k]?.state === 'present';
  out.groupEvidence = Object.fromEntries(Object.entries(g).filter(([, v]) => v.state === 'present').map(([k, v]) => [k, v.quotes[0]]));
  out.group = yes('pediatric')
    ? 'pediatric'
    : yes('peritoneal_dialysis')
    ? 'peritoneal_dialysis'
    : yes('transplant')
      ? 'transplant'
      : yes('pregnancy')
        ? 'pregnancy'
        : yes('maintenance_HD')
          ? 'maintenance_HD'
          : yes('AKI') && yes('CKD')
            ? 'AKI_on_CKD'
            : yes('CKD') && out.findings.advanced_CKD?.state === 'present'
              ? 'advanced_CKD'
              : yes('AKI')
                ? 'AKI'
                : yes('CKD')
                  ? 'AKI_on_CKD'
                  : null;
  if (out.group === 'AKI_on_CKD' && !yes('AKI')) out.notes.push('KBH geçiyor, ABH belirtilmemiş: grup “KBH üzerine ABH” önerildi, kontrol edin.');
  // Yaş, cinsiyet
  const ages = [...f.matchAll(/\b(\d{1,3})\s*(?:yas(?:inda|li|indaki)?|yo)\b|\byas\w*\s*[:=]?\s*(\d{1,3})\b/g)]
    .map((m) => Number(m[1] ?? m[2]))
    .filter((n) => n > 0 && n < 120);
  if (new Set(ages).size === 1) out.age = ages[0];
  else if (ages.length > 1) out.notes.push('Metinde birden çok yaş geçiyor; yaşı elle girin.');
  const sex = /\b(erkek|kadin|bayan)\b/.exec(f);
  if (sex) out.sex = sex[1] === 'erkek' ? 'E' : 'K';
  // Vital bulgular
  const bp = /\b(?:ta|kb|tansiyon|kan\s*basinci|bp|ab)\s*[:=]?\s*(\d{2,3})\s*\/\s*(\d{2,3})/.exec(f) || /\b(\d{2,3})\s*\/\s*(\d{2,3})\s*mm\s*hg/.exec(f);
  if (bp) {
    out.vitals.SBP = Number(bp[1]);
    out.vitals.DBP = Number(bp[2]);
  } else {
    const sbp = firstNum(/\b(?:skb|sistolik\s*(?:kan\s*basinci|tansiyon|ta|kb)?|sbp)\s*[:=]?\s*(\d{2,3})\b/, f);
    if (sbp) out.vitals.SBP = sbp;
  }
  const hr = firstNum(/\b(?:nabiz|nb|kta|kalp\s*hizi|hr|nabz)\s*[:=]?\s*(\d{2,3})/, f);
  if (hr) out.vitals.HR = hr;
  const rr = firstNum(/\b(?:ss|solunum\s*sayisi|solunum\s*hizi|sh|rr)\s*[:=]?\s*(\d{1,2})\b/, f);
  if (rr) out.vitals.RR = rr;
  const sp = firstNum(/\b(?:spo2|sp\s*o2|sat|saturasyon\w*|sao2|o2\s*sat\w*)\s*[:=]?\s*%?\s*(\d{2,3})/, f);
  if (sp && sp <= 100) out.vitals.SpO2 = sp;
  const fio = firstNum(/\bfio2\s*[:=]?\s*%?\s*(\d{1,3}(?:[.,]\d+)?)/, f);
  if (fio != null) out.vitals.FiO2 = fio > 1 ? fio / 100 : fio;
  const gcs = firstNum(/\b(?:gks|gcs|glasgow)\s*[:=]?\s*(\d{1,2})\b/, f);
  if (gcs) out.vitals.GCS = gcs;
  // İdrar
  const um = /idrar[^.\n]{0,40}?(?<![\d.,])(\d{1,5}(?:[.,]\d+)?)\s*(?:ml|cc)\b|(?<![\d.,])(\d{1,5}(?:[.,]\d+)?)\s*(?:ml|cc)\s*idrar/.exec(f);
  if (um) {
    out.urineMl = Number((um[1] ?? um[2]).replace(',', '.'));
    const sent = sentences(text).map(fold).find((s) => s.includes(um[0])) ?? '';
    const hm = /(\d{1,2})\s*saat|(24)\s*saat|(gunluk)/.exec(sent);
    if (hm) out.urineHours = hm[3] ? 24 : Number(hm[1] ?? hm[2]);
  }
  const bz = /\bbazal\s*(?:kreatinin\w*|kr|cr)?\s*[:=]?\s*(?:degeri\s*)?(\d+(?:[.,]\d+)?)/.exec(f);
  if (bz) {
    const n = Number(bz[1].replace(',', '.'));
    if (n > 0 && n <= 15) out.baselineCr = n;
    else if (n > 30 && n < 1500) out.baselineCr = Math.round((n / 88.4) * 100) / 100;
  }
  const kg = firstNum(/\b(\d{2,3}(?:[.,]\d)?)\s*kg\b/, f);
  if (kg && kg >= 20 && kg <= 250) out.weightKg = kg;
  const ld = /son\s*(?:diyaliz|hd|seans)\w*\s*[:=]?\s*(\d{1,2})\s*gun\s*once|(\d{1,2})\s*gun(?:dur)?\s*(?:diyaliz|hd)\w*\s*(?:gir|git|al|ol)m/.exec(f);
  if (ld) out.lastDialysisDays = Number(ld[1] ?? ld[2]);
  if (/\bdnr\b|palyatif|yogun\s*bakim\w*\s*(?:kabul\w*|istem\w*)|diyaliz\w*\s*(?:reddet\w*|kabul\s*etm\w*|istem\w*)|tedavi\w*\s*reddet\w*/.test(f))
    out.notes.push('Metinde bakım hedefi / tedavi reddi ifadesi var: karar öncesi gözden geçirin.');
  out.identity = identityRisk(text);
  return out;
}

// Claude’un döndürdüğü JSON’u temizle (yalnız beyaz listedeki alanlar).
const CLAUDE_KEYS = {
  potassium: 'potassium', sodium: 'sodium', chloride: 'chloride', calcium: 'calcium', ionized_calcium: 'ionizedCalcium',
  magnesium: 'magnesium', phosphate: 'phosphate', urea: 'urea', BUN: 'BUN', bun: 'BUN', creatinine: 'creatinine', eGFR: 'eGFR', egfr: 'eGFR',
  glucose: 'glucose', pH: 'pH', ph: 'pH', pCO2: 'pCO2', pco2: 'pCO2', pO2: 'pO2', po2: 'pO2', bicarbonate: 'bicarbonate',
  base_excess: 'baseExcess', lactate: 'lactate', hemoglobin: 'hemoglobin',
};
export function fromClaude(json) {
  const o = json && typeof json === 'object' ? json : {};
  const str = (x, n = 200) => (typeof x === 'string' ? x.slice(0, n) : x == null ? '' : String(x).slice(0, n));
  const labs = [];
  for (const l of Array.isArray(o.labs) ? o.labs.slice(0, 80) : []) {
    const key = CLAUDE_KEYS[str(l?.key, 30)];
    if (!key) continue;
    const raw = str(l.value, 20).trim();
    const n = raw ? readNumber(raw.replace(/\s/g, '')) : null;
    let unit = key === 'pH' ? '—' : normUnit(str(l.unit, 20));
    let unitAssumed = false;
    const a = ANALYTES[key];
    if (!unit && n && plausible(key, n.value, a.def)) {
      unit = a.def;
      unitAssumed = key !== 'pH';
    }
    const sample = ['arterial', 'venous', 'serum'].includes(l.sample) ? l.sample : 'unknown';
    const fl = Array.isArray(l.flags) ? l.flags.slice(0, 6).map((x) => str(x, 20)) : [];
    labs.push({
      key,
      value: n && !n.cmp ? n.value : null,
      raw: raw || '—',
      unit,
      unitAssumed,
      ref: str(l.ref, 40) || null,
      prev: str(l.prev, 40) || null,
      note: [n?.cmp ? `Karşılaştırmalı sonuç (${n.cmp}).` : '', l.unsure ? 'Okuma belirsiz.' : '', !n && raw ? 'Sayı okunamadı.' : '', str(l.note, 120)].filter(Boolean).join(' ') || null,
      line: str(l.test, 80),
      sample,
      hemolysis: key === 'potassium' && (o.hemolysis === true || fl.includes('hemolysis')),
      unverified: l.unsure === true || fl.includes('unverified'),
      stale: fl.includes('stale'),
      pretreatment: key === 'potassium' && fl.includes('pretreatment'),
      foreign: fl.includes('other_patient'),
      img: Number.isInteger(l.img) ? l.img : null,
      src: 'claude',
    });
  }
  const findings = {},
    suspected = {};
  for (const fnd of Array.isArray(o.findings) ? o.findings.slice(0, 60) : []) {
    const key = str(fnd?.key, 60);
    if (!FINDINGS[key]) continue;
    const quote = str(fnd.quote, 160);
    if (fnd.state === 'present' || fnd.state === 'absent') findings[key] = { state: fnd.state, quote };
    else if (fnd.state === 'not_documented') findings[key] = { state: 'nd', quote };
    else if (fnd.state === 'unknown') findings[key] = { state: 'unknown', quote };
    else if (fnd.state === 'possible') suspected[key] = quote;
  }
  const num = (x, lo, hi) => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? x : null);
  const V = o.vitals && typeof o.vitals === 'object' ? o.vitals : {};
  const vitals = {
    SBP: num(V.SBP, 30, 300), DBP: num(V.DBP, 10, 200), HR: num(V.HR, 10, 300), RR: num(V.RR, 2, 80),
    SpO2: num(V.SpO2, 30, 100), FiO2: num(V.FiO2, 0.21, 1), GCS: num(V.GCS, 3, 15),
  };
  for (const k of Object.keys(vitals)) if (vitals[k] == null) delete vitals[k];
  const groups = Object.keys({ AKI: 1, AKI_on_CKD: 1, maintenance_HD: 1, advanced_CKD: 1, peritoneal_dialysis: 1, transplant: 1, pregnancy: 1 });
  return {
    labs,
    text: str(o.notes, 20000),
    findings,
    suspected,
    age: num(o.age, 0, 120),
    sex: o.sex === 'E' || o.sex === 'K' ? o.sex : null,
    group: groups.includes(o.group) ? o.group : null,
    vitals,
    urineMl: num(o.urine?.ml, 0, 20000),
    urineHours: num(o.urine?.hours, 0.5, 168),
    weightKg: num(o.weightKg, 20, 250),
    toxins: Array.isArray(o.toxins) ? o.toxins.slice(0, 5).map((t) => str(t, 40)).filter(Boolean) : [],
    hemolysis: o.hemolysis === true ? true : null,
    sampleTime: str(o.sampleTime, 40) || null,
    identifiers: o.identifiersSeen === true,
  };
}

// İki bulgu kümesini birleştir: var/yok > açıkça bilinmiyor > kaydedilmemiş; var–yok uyuşmazlığı → bilinmiyor + not.
const RANK = { present: 2, absent: 2, unknown: 1, nd: 0 };
export function mergeFindings(a, b, notes) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const u = out[k];
    const ru = u ? (u.conflict ? 1 : RANK[u.state] ?? 0) : -1,
      rv = RANK[v.state] ?? 0;
    if (rv > ru) out[k] = v;
    else if (rv === 2 && ru === 2 && u.state !== v.state) {
      out[k] = { state: 'unknown', quote: [u.quote, v.quote].filter(Boolean).join(' / '), conflict: true };
      notes?.push(`${FINDINGS[k]?.tr ?? k}: iki okuma farklı (${u.state === 'present' ? 'var' : 'yok'} / ${v.state === 'present' ? 'var' : 'yok'}). Metni kontrol edin.`);
    }
  }
  return out;
}
