// Yapıştırılan metin → form durumu → değerlendirme. app.js ile aynı kurallar; DOM'suz (testler ve veri seti denemesi için).
import { labsFromText, extractClinical } from './parse.js';
import { evaluate, toDefault, ANALYTES, FINDINGS, CORE, fmt } from './engine.js';

export const ND_NOTE = 'Metinde “kaydedilmemiş / kaydı yok” yazıyor: bu “yok” demek değildir. Değerlendirdiyseniz Var veya Yok seçin.';

// Çıkarılan bulguyu form durumuna çevir (app.js applyExtraction ile aynı).
export function findingState(f) {
  if (!f) return null;
  if (f.state === 'present' || f.state === 'absent') return { state: f.state, src: 'auto', quote: f.quote, notes: f.notes, inferred: f.inferred };
  if (f.state === 'nd') return { state: 'unknown', src: 'auto', nd: true, quote: f.quote, notes: [ND_NOTE] };
  if (f.state === 'unknown') return { state: 'unknown', src: 'auto', explicit: true, quote: f.quote, notes: f.notes?.length ? f.notes : ['Metinde açıkça bilinmiyor.'] };
  if (f.conflict) return { state: 'unknown', src: 'auto', quote: f.quote, notes: ['İki okuma uyuşmuyor; kontrol edin.'] };
  return null;
}

export function stateFromText(text) {
  const S = { labs: [], F: {}, hints: {}, suspected: {}, age: null, group: null, vitals: {}, urineMl: null, urineHours: null, weightKg: null, baselineCr: null, toxin: '', msgs: [], issues: [] };
  const labs = labsFromText(text, 'paste');
  const x = extractClinical(text);
  for (const l of labs) S.labs.push({ ...l, hemolysis: l.key === 'potassium' && (l.hemolysis || x.hemolysis === true) });
  for (const k of Object.keys(FINDINGS)) {
    const st = findingState(x.findings[k]);
    if (st) S.F[k] = st;
  }
  S.hints = x.hints || {};
  S.suspected = x.suspected || {};
  if (x.age != null) S.age = x.age;
  if (x.group) S.group = x.group;
  Object.assign(S.vitals, x.vitals || {});
  for (const k of ['urineMl', 'urineHours', 'weightKg', 'baselineCr']) if (x[k] != null) S[k] = x[k];
  if (x.toxins?.length) S.toxin = x.toxins.join(', ');
  S.msgs = x.notes || [];
  S.issues = x.issues || [];
  return S;
}

// Laboratuvar ve vital bulgulardan öneriler (yalnız boş bulgular için; hekim/metin kararı önceliklidir).
// “Kaydedilmemiş” (nd) bulgu boş sayılır: ölçülen değer belgesizlikten daha güçlü kanıttır.
export function derivedFindings(S) {
  const val = (key) => {
    const xs = S.labs
      .filter((l) => l.key === key && l.value != null && !l.stale && !l.unverified && !l.foreign)
      .map((l) => toDefault(key, l.value, l.unit || ANALYTES[key].def))
      .filter((x) => x != null);
    if (!xs.length) return null;
    return key === 'potassium' ? Math.max(...xs) : Math.min(...xs);
  };
  const out = {};
  const ph = val('pH'),
    h = val('bicarbonate');
  if (ph != null && h != null) {
    if ((ph <= 7.2 || h <= 12) && h < 22) out.metabolic_acidosis = { state: 'present', quote: `pH ${fmt(ph)}, HCO₃ ${fmt(h, 1)}`, note: 'Laboratuvardan: asidemi + düşük bikarbonat.' };
    else if (ph >= 7.35 && h >= 22) out.metabolic_acidosis = { state: 'absent', quote: `pH ${fmt(ph)}, HCO₃ ${fmt(h, 1)}`, note: 'Laboratuvardan.' };
  }
  const idOk = !(S.issues || []).some((i) => i.code === 'IDENTITY');
  if (idOk && S.vitals.SBP != null && S.vitals.SBP < 90) out.instability = { state: 'present', quote: `Sistolik TA ${S.vitals.SBP} mmHg`, note: 'Hipotansiyondan önerildi.' };
  const rate = S.urineMl != null && S.urineHours > 0 && S.weightKg > 0 ? S.urineMl / (S.weightKg * S.urineHours) : null;
  if (idOk && rate != null && S.urineHours >= 6)
    out.oliguria_anuria = { state: rate < 0.5 ? 'present' : 'absent', quote: `İdrar ${fmt(rate)} mL/kg/sa (${S.urineHours} sa)`, note: 'KDIGO idrar ölçütü.' };
  return out;
}

export function derive(S) {
  for (const [k, f] of Object.entries(S.F))
    if (f.lab && f.src === 'auto') {
      if (f.was) S.F[k] = f.was;
      else delete S.F[k];
    }
  for (const [k, d] of Object.entries(derivedFindings(S))) {
    const cur = S.F[k];
    if (cur && !(cur.nd && cur.src === 'auto')) continue;
    S.F[k] = { state: d.state, src: 'auto', quote: d.quote, notes: [d.note], lab: true, was: cur };
  }
}

export function buildCase(S, confirmed = true) {
  const F = {};
  for (const [k, v] of Object.entries(S.F)) F[k] = v.state;
  return {
    age: S.age, group: S.group, confirmed, labs: S.labs.filter((l) => l.value != null), F, suspected: S.suspected,
    vitals: S.vitals, urineMl: S.urineMl, urineHours: S.urineHours, weightKg: S.weightKg, baselineCr: S.baselineCr, toxin: S.toxin,
    issues: (S.issues || []).filter((i) => !i.dismissed),
  };
}

// Toplu “Yok”a uygun çekirdek bulgular: değerlendirilmemiş ve metinde kanıt/ipucu/şüphe olmayanlar.
// “Kaydedilmemiş” (nd) uygundur; açıkça “bilinmiyor” olan uygun değildir.
export function bulkKeys(S, R) {
  const v = R?.values ?? {};
  const acid = v.pH && v.bicarbonate && v.pH.value < 7.35 && v.bicarbonate.value < 22;
  return CORE.filter(
    (k) =>
      (S.F[k]?.state ?? 'unknown') === 'unknown' &&
      (!S.F[k]?.quote || S.F[k]?.nd) &&
      !S.F[k]?.explicit &&
      !(S.hints[k] || []).length &&
      !S.suspected[k] &&
      !(k === 'metabolic_acidosis' && acid) &&
      !(k === 'hyperkalemic_ecg_toxicity' && (v.potassium?.value ?? 0) >= 6.5),
  );
}

// Metin → (hekim onayı varsayılarak) değerlendirme; ikinci sonuç: “Kalanları Yok yap” düğmesi kullanılmış gibi.
export function runText(text) {
  const S = stateFromText(text);
  derive(S);
  const R = evaluate(buildCase(S));
  const F0 = JSON.parse(JSON.stringify(S.F));
  const keys = bulkKeys(S, R);
  for (const k of keys) S.F[k] = { state: 'absent', src: 'user' };
  derive(S);
  const R2 = evaluate(buildCase(S));
  return { S, F0, R, R2, bulk: keys };
}
