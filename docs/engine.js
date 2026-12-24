// Diyaliz (RRT) karar destek motoru — deterministik, iki eksenli.
// Kaynak: DialysisAI v0.2 kural taslağı (rules.json, SPEC.md §4–5, evaluate.ts, run_validation.py).
// Bu dosya karar verir; hiçbir dil modeli eşik koymaz veya sonucu değiştirmez.

export const VERSION = '1.2 · 24.12.2026 · kurallar güncel kılavuzlarla güncellendi (UKKA 2026, SRLF-GFRUP 2025, Meersch-Dini 2026, CSCCM 2026)';

export const SOURCES = {
  S1: { short: 'KDIGO 2012', name: 'KDIGO ABH 2012 · 5.1.1–5.1.2', url: 'https://kdigo.org/guidelines/acute-kidney-injury/' },
  S2: { short: 'NICE NG148', name: 'NICE NG148 · 1.5.8–1.5.11', url: 'https://www.nice.org.uk/guidance/ng148/chapter/Recommendations' },
  S3: {
    short: 'UKKA 2026',
    name: 'UK Kidney Association hiperkalemi kılavuzu, Temmuz 2026 güncellemesi · 16.3, 17.1.2, 18.1, 19.1, 19.6',
    url: 'https://www.ukkidney.org/sites/default/files/documents/FINAL%20VERSION%20-%20UKKA%20CLINICAL%20PRACTICE%20GUIDELINE%20-%20MANAGEMENT%20OF%20HYPERKALAEMIA%20IN%20ADULTS%20-%20UPDATED%20JULY%202026_0.pdf',
  },
  S4: { short: 'STARRT-AKI', name: 'STARRT-AKI · NEJM 2020 (standart kol ölçütleri)', url: 'https://doi.org/10.1056/NEJMoa2000741' },
  S5: { short: 'KDIGO KBH 2024', name: 'KDIGO KBH 2024', url: 'https://kdigo.org/guidelines/ckd-evaluation-and-management/' },
  S6: { short: 'EXTRIP', name: 'EXTRIP önerileri', url: 'https://www.extrip-workgroup.org/recommendations' },
  S7: { short: 'AKIKI 2', name: 'AKIKI 2 · Lancet 2021', url: 'https://doi.org/10.1016/S0140-6736(21)00350-0' },
  S8: {
    short: 'Meersch-Dini 2026',
    name: 'Almanya-Avusturya çok disiplinli yoğun bakım RRT kılavuzu · Crit Care 2026;30:46 · öneri 1.1–1.5, Tablo 3',
    url: 'https://doi.org/10.1186/s13054-025-05817-6',
  },
  S9: {
    short: 'SRLF-GFRUP 2025',
    name: 'Fransız yoğun bakım RRT uzlaşı kılavuzu (SRLF-GFRUP) · Ann Intensive Care 2025 · öneri 1.1A–1.1F, 1.2',
    url: 'https://doi.org/10.1186/s13613-025-01517-0',
  },
  S10: {
    short: 'CSCCM 2026',
    name: 'Çin Yoğun Bakım Derneği ABH’de RRT kılavuzu · J Intensive Med 2026 · soru 1, öneri 1–2',
    url: 'https://doi.org/10.1016/j.jointm.2026.08.001',
  },
  S11: { short: 'BICARICU-2', name: 'BICARICU-2 · JAMA 2025 (ağır metabolik asidemi + ABH’de IV bikarbonat)', url: 'https://doi.org/10.1001/jama.2025.20231' },
  S12: {
    short: 'KDIGO taslak',
    name: 'KDIGO ABH/ABD kılavuzu kamuya açık inceleme taslağı, Mart 2026 (kesinleşmedi) · öneri 3.1.3, 5.1.1',
    url: 'https://kdigo.org/guidelines/acute-kidney-injury/',
  },
};

// key: [Türkçe ad, kısa ad, izinli birimler, varsayılan birim, makul aralık (varsayılan birimde)]
export const ANALYTES = {
  potassium: { tr: 'Potasyum', short: 'K', units: ['mmol/L', 'mEq/L'], def: 'mmol/L', range: [1, 12] },
  pH: { tr: 'pH', short: 'pH', units: ['—'], def: '—', range: [6.5, 8] },
  bicarbonate: { tr: 'Bikarbonat (HCO₃)', short: 'HCO₃', units: ['mmol/L', 'mEq/L'], def: 'mmol/L', range: [1, 60] },
  pCO2: { tr: 'pCO₂', short: 'pCO₂', units: ['mmHg', 'kPa'], def: 'mmHg', range: [5, 200] },
  pO2: { tr: 'pO₂', short: 'pO₂', units: ['mmHg', 'kPa'], def: 'mmHg', range: [10, 700] },
  baseExcess: { tr: 'Baz açığı (BE)', short: 'BE', units: ['mmol/L', 'mEq/L'], def: 'mmol/L', range: [-40, 40] },
  lactate: { tr: 'Laktat', short: 'Laktat', units: ['mmol/L', 'mg/dL'], def: 'mmol/L', range: [0, 40] },
  sodium: { tr: 'Sodyum', short: 'Na', units: ['mmol/L', 'mEq/L'], def: 'mmol/L', range: [90, 200] },
  chloride: { tr: 'Klor', short: 'Cl', units: ['mmol/L', 'mEq/L'], def: 'mmol/L', range: [50, 150] },
  calcium: { tr: 'Kalsiyum', short: 'Ca', units: ['mg/dL', 'mmol/L'], def: 'mg/dL', range: [2, 20] },
  ionizedCalcium: { tr: 'İyonize kalsiyum', short: 'iCa', units: ['mmol/L', 'mg/dL'], def: 'mmol/L', range: [0.3, 3] },
  phosphate: { tr: 'Fosfor', short: 'P', units: ['mg/dL', 'mmol/L'], def: 'mg/dL', range: [0.5, 25] },
  magnesium: { tr: 'Magnezyum', short: 'Mg', units: ['mg/dL', 'mmol/L'], def: 'mg/dL', range: [0.3, 10] },
  urea: { tr: 'Üre', short: 'Üre', units: ['mg/dL', 'mmol/L'], def: 'mg/dL', range: [3, 800] },
  BUN: { tr: 'BUN (kan üre azotu)', short: 'BUN', units: ['mg/dL'], def: 'mg/dL', range: [1, 380] },
  creatinine: { tr: 'Kreatinin', short: 'Kr', units: ['mg/dL', 'µmol/L'], def: 'mg/dL', range: [0.1, 30] },
  eGFR: { tr: 'eGFR', short: 'eGFR', units: ['mL/dk/1.73m²'], def: 'mL/dk/1.73m²', range: [0, 200] },
  glucose: { tr: 'Glukoz', short: 'Glu', units: ['mg/dL', 'mmol/L'], def: 'mg/dL', range: [10, 2500] },
  hemoglobin: { tr: 'Hemoglobin', short: 'Hb', units: ['g/dL'], def: 'g/dL', range: [2, 25] },
};
export const KEY_ANALYTES = ['potassium', 'pH', 'bicarbonate'];

// Varsayılan birime çeviri. null: bilinmeyen birim.
export function toDefault(key, value, unit) {
  if (value == null || !Number.isFinite(value)) return null;
  const a = ANALYTES[key];
  if (!a) return null;
  if (key === 'pH') return value;
  if (!unit || unit === a.def || (key !== 'pH' && unit === 'mEq/L' && a.units.includes('mEq/L'))) return value;
  if (unit === 'mEq/L' && ['potassium', 'sodium', 'chloride', 'bicarbonate', 'baseExcess'].includes(key)) return value;
  const f = {
    'creatinine|µmol/L': 1 / 88.4,
    'urea|mmol/L': 6.006,
    'pCO2|kPa': 7.50062,
    'pO2|kPa': 7.50062,
    'lactate|mg/dL': 1 / 9.008,
    'calcium|mmol/L': 4.008,
    'ionizedCalcium|mg/dL': 1 / 4.008,
    'phosphate|mmol/L': 3.097,
    'magnesium|mmol/L': 2.431,
    'glucose|mmol/L': 18.016,
  }[key + '|' + unit];
  return f ? value * f : null;
}
// Plausible value in its own unit?
export function plausible(key, value, unit) {
  const v = toDefault(key, value, unit || ANALYTES[key]?.def);
  if (v == null) return false;
  const [lo, hi] = ANALYTES[key].range;
  return v >= lo && v <= hi;
}

export const GROUPS = {
  unknown: 'Seçilmedi',
  AKI: 'Akut böbrek hasarı (ABH)',
  AKI_on_CKD: 'KBH üzerine ABH',
  maintenance_HD: 'İdame hemodiyaliz hastası',
  advanced_CKD: 'İleri evre KBH (diyaliz dışı)',
  peritoneal_dialysis: 'Periton diyalizi',
  transplant: 'Böbrek nakli',
  pregnancy: 'Gebelik',
  pediatric: 'Çocuk (<18 yaş)',
};
const OUTSIDE_GROUPS = ['peritoneal_dialysis', 'transplant', 'pregnancy', 'pediatric'];

// 14 çekirdek bulgu (DialysisAI şeması) + 3 tedavi yanıtı + seans kaçırma.
export const FINDINGS = {
  hyperkalemic_ecg_toxicity: { p: 'E', tr: 'Hiperkalemiye bağlı EKG değişikliği', help: 'Sivri T, geniş QRS, P kaybı, sinüs dalgası, yeni bradiaritmi/blok', core: true },
  life_threatening_hyperkalemia: { p: 'E', tr: 'Hayatı tehdit eden hiperkalemi (hekim kararı)', core: true },
  refractory_hyperkalemia: { p: 'E', tr: 'Hiperkalemi medikal tedaviye dirençli', help: 'Kalsiyum, insülin+dekstroz, β-agonist sonrası kontrol K yüksek', response: true },
  metabolic_acidosis: { p: 'A', tr: 'Metabolik asidoz (doğrulanmış)', help: 'Respiratuvar asidoz tek başına sayılmaz', core: true },
  life_threatening_metabolic_acidosis: { p: 'A', tr: 'Hayatı tehdit eden metabolik asidoz', core: true },
  refractory_acidosis: { p: 'A', tr: 'Asidoz medikal tedaviye dirençli', response: true },
  toxin_suspicion: { p: 'I', tr: 'Diyalizle uzaklaştırılabilir zehirlenme şüphesi', help: 'Lityum, metanol, etilen glikol, salisilat, metformin, valproat…', core: true },
  pulmonary_edema: { p: 'O', tr: 'Pulmoner ödem / volüm yükü', core: true },
  life_threatening_volume_overload: { p: 'O', tr: 'Hayatı tehdit eden volüm yükü', core: true },
  refractory_volume: { p: 'O', tr: 'Volüm yükü diüretiğe dirençli', help: 'Anürik/idame HD hastasında diüretik yanıtı beklenmez', response: true },
  oliguria_anuria: { p: 'O', tr: 'Oligüri / anüri', help: '<0,5 mL/kg/sa ≥6 sa veya anüri', core: true },
  uremic_pericarditis: { p: 'U', tr: 'Üremik perikardit', help: 'Frotman, plöritik göğüs ağrısı; üremiye bağlanmalı', core: true },
  uremic_encephalopathy: { p: 'U', tr: 'Üremik ensefalopati', help: 'Konfüzyon, asteriksis, nöbet; başka nedenler dışlanmalı', core: true },
  other_uremic_complication: { p: 'U', tr: 'Diğer üremik komplikasyon', help: 'Üremik kanama, inatçı bulantı-kusma, nöropati', core: true },
  instability: { p: 'G', tr: 'Hemodinamik / klinik instabilite', help: 'Hipotansiyon, şok, vazopressör, solunum yetmezliği', core: true },
  persistent_worsening_AKI: { p: 'G', tr: 'Süren (≥72 sa) veya kötüleşen ABH', core: true },
  advanced_CKD: { p: 'G', tr: 'İleri evre KBH (evre 4–5)', core: true },
  missed_session: { p: 'G', tr: 'Diyaliz seansı kaçırılmış', help: 'İdame HD hastasında', context: true },
};
export const CORE = Object.keys(FINDINGS).filter((k) => FINDINGS[k].core);

export const PILLARS = {
  A: 'Asidoz',
  E: 'Elektrolit (K)',
  I: 'İntoksikasyon',
  O: 'Volüm (Overload)',
  U: 'Üremi',
};

const RULES = {
  K1: { tr: 'Hiperkalemi', src: ['S3', 'S8', 'S9', 'S1', 'S2'] },
  K_MODERATE: { tr: 'Orta düzey hiperkalemi (6,0–6,4)', src: ['S3', 'S4'] },
  A1: { tr: 'Asidoz', src: ['S8', 'S9', 'S1', 'S2', 'S4'] },
  O1: { tr: 'Volüm yükü', src: ['S8', 'S9', 'S1', 'S2', 'S4'] },
  U1: { tr: 'Üremik komplikasyon', src: ['S8', 'S9', 'S10', 'S1', 'S2'] },
  B1: { tr: 'Belirgin azotemi', src: ['S9', 'S10', 'S7', 'S8', 'S2'] },
  P1: { tr: 'Böbrek bulgusu', src: ['S1', 'S4', 'S5', 'S9'] },
  I1: { tr: 'Zehirlenme şüphesi', src: ['S6', 'S9'] },
  G1: { tr: 'İnstabilite', src: ['S1', 'S2', 'S3'] },
  Q1: { tr: 'Şüpheli bulgu — doğrulanmalı', src: ['S1', 'S2'] },
};

export const fmt = (n, d = 2) =>
  n == null || !Number.isFinite(n) ? '—' : String(+n.toFixed(d)).replace('.', ',');

// Laboratuvar seçimi: geçerli değerler, birim çevirisi, hemoliz, çelişki.
const TOL = { potassium: 1.0, pH: 0.1, bicarbonate: 5 };
function chooseLabs(labs, warnings, critical) {
  const out = {};
  const byKey = {};
  for (const l of labs || []) {
    if (!l || !ANALYTES[l.key]) continue;
    (byKey[l.key] ??= []).push(l);
  }
  const crit = (key, v) =>
    (key === 'potassium' && v >= 6.5) || (key === 'pH' && v <= 7.2) || (key === 'bicarbonate' && v <= 12);
  for (const [key, list] of Object.entries(byKey)) {
    const a = ANALYTES[key];
    const good = [];
    for (const l of list) {
      if (l.value == null || !Number.isFinite(l.value)) continue;
      const unit = l.unit || a.def;
      const v = toDefault(key, l.value, unit);
      if (v == null) {
        warnings.push({ code: 'UNIT_' + key, text: `${a.tr}: birim tanınmadı (“${l.unit}”). Birimi düzeltin.` });
        continue;
      }
      if (v < a.range[0] || v > a.range[1]) {
        warnings.push({
          code: 'RANGE_' + key,
          text: `${a.tr} ${l.raw ?? fmt(l.value)} ${unit}: olağan dışı değer. Ondalık ayırıcıyı ve birimi kontrol edin.`,
        });
        if (crit(key, v)) critical.push(`${a.tr} ${l.raw ?? fmt(l.value)}: olası kritik değer — hemen doğrulayın.`);
        continue;
      }
      const shown = `${a.tr} ${l.raw ?? fmt(l.value)}`;
      if (l.foreign) {
        warnings.push({ code: 'FOREIGN_' + key, text: `${shown}: hastayla eşleşmediği belirtilen belgeden; karar için kullanılmadı.` });
        if (crit(key, v)) critical.push(`${shown}: eşleşmeyen belgede olası kritik değer. Belge bu hastaya aitse acil; kimliği hemen doğrulayın.`);
        continue;
      }
      if (l.unverified) {
        warnings.push({ code: 'UNVERIFIED_' + key, text: `${shown}: doğrulanmamış okuma; kaynağından doğrulayıp “doğrulanmadı” işaretini kaldırın.` });
        if (crit(key, v)) critical.push(`${shown}: doğrulanmamış olası kritik değer — hemen doğrulayın.`);
        continue;
      }
      if (l.stale) {
        warnings.push({ code: 'STALE_' + key, text: `${shown}: eski/güncel olmayan ölçüm olarak işaretli; karar için kullanılmadı.` });
        if (crit(key, v)) critical.push(`${shown}: eski ölçümde olası kritik değer — güncel değeri hemen bakın.`);
        continue;
      }
      if (key === 'potassium' && l.hemolysis) {
        warnings.push({
          code: 'HEMOLYSIS_potassium',
          text: `Hemolizli numunede K ${fmt(v)} mmol/L. Yalancı yükseklik olabilir; tekrar K (tercihen kan gazı) bakın.`,
        });
        if (v >= 6.5) critical.push(`Hemolizli numunede K ${fmt(v)}: olası kritik değer — hemen tekrar ölçün, klinik değerlendirmeyi bekletmeyin.`);
        continue;
      }
      good.push({ l, v });
    }
    if (!good.length) continue;
    if (good.length > 1) {
      const vals = good.map((g) => g.v);
      const spread = Math.max(...vals) - Math.min(...vals);
      if (TOL[key] != null && spread > TOL[key]) {
        warnings.push({
          code: 'CONFLICT_' + key,
          text: `${a.tr} için çelişkili değerler (${vals.map((x) => fmt(x)).join(' / ')}). Hangisinin güncel ve bu hastaya ait olduğunu doğrulayın; yanlış olanı silin.`,
        });
        if (vals.some((x) => crit(key, x)))
          critical.push(`${a.tr}: çelişkili değerlerden biri kritik (${vals.map((x) => fmt(x)).join(' / ')}). Hemen doğrulayın.`);
        continue;
      }
    }
    // Birden çok uyumlu değer: K için en yüksek, pH/HCO3 için en düşük (güvenli taraf).
    let pick = good[0];
    for (const g of good) {
      if (key === 'potassium' ? g.v > pick.v : ['pH', 'bicarbonate'].includes(key) ? g.v < pick.v : false) pick = g;
    }
    out[key] = { value: pick.v, entry: pick.l, n: good.length };
    if (good.length > 1 && KEY_ANALYTES.includes(key))
      warnings.push({
        code: 'MULTIPLE_' + key,
        soft: true,
        text: `${a.tr}: ${good.length} değer var; ${key === 'potassium' ? 'en yüksek' : 'en düşük'} değer (${fmt(pick.v)}) kullanıldı.`,
      });
  }
  // BUN yoksa üreden türet (üre mg/dL ÷ 2,14).
  if (!out.BUN && out.urea) out.BUN = { value: out.urea.value / 2.14, derived: true };
  return out;
}

// KDIGO ABH evresi (bilgi amaçlı). Bazal değer yoksa uydurulmaz.
export function akiStage(c, cr) {
  const res = { stage: null, basis: [] };
  const base = c.baselineCr;
  if (cr != null && base > 0) {
    const ratio = cr / base;
    let s = 0;
    if (ratio >= 3 || (cr >= 4 && (cr - base >= 0.3 || ratio >= 1.5))) s = 3;
    else if (ratio >= 2) s = 2;
    else if (ratio >= 1.5 || cr - base >= 0.3) s = 1;
    if (s) res.basis.push(`kreatinin ${fmt(cr)} / bazal ${fmt(base)} mg/dL (×${fmt(ratio, 1)})`);
    res.stage = s;
  }
  const rate = urineRate(c);
  if (rate != null) {
    const h = c.urineHours;
    let s = 0;
    if ((rate < 0.3 && h >= 24) || (c.urineMl === 0 && h >= 12)) s = 3;
    else if (rate < 0.5 && h >= 12) s = 2;
    else if (rate < 0.5 && h >= 6) s = 1;
    if (s) res.basis.push(`idrar ${fmt(rate)} mL/kg/sa (${h} sa)`);
    res.stage = Math.max(res.stage ?? 0, s);
  }
  return res;
}
export function urineRate(c) {
  const m = c.urineMl,
    h = c.urineHours,
    w = c.weightKg;
  return m != null && m >= 0 && h > 0 && w > 0 ? m / (w * h) : null;
}

/**
 * c = { age, group, confirmed, labs:[{key,value,unit,raw,hemolysis,stale,unverified,foreign,pretreatment}],
 *       F:{key:'present'|'absent'|'unknown'}, suspected:{key:quote}, vitals:{SBP,DBP,HR,RR,SpO2,FiO2,PaO2},
 *       urineMl, urineHours, weightKg, baselineCr, issues:[{code,text}] }
 */
export function evaluate(c) {
  const warnings = [],
    critical = [],
    info = [],
    missing = [];
  const F = c.F || {};
  const P = (k) => F[k] === 'present';
  const v = chooseLabs(c.labs, warnings, critical);
  const K = v.potassium?.value,
    ph = v.pH?.value,
    hco3 = v.bicarbonate?.value;

  const base = { version: VERSION, values: v, critical, warnings, info, missing };
  // Metinden gelen veri sorunları (kimlik uyuşmazlığı, tedavi zamanı çelişkisi): çözülene kadar değerlendirme eksik sayılır.
  for (const i of c.issues || []) if (i && i.code) warnings.push({ code: i.code, text: i.text || i.code });
  if (!c.confirmed) {
    // Onaysız okuma: yalnızca doğrulama uyarısı, kesin öneri yok.
    for (const l of c.labs || []) {
      const val = l?.value != null ? toDefault(l.key, l.value, l.unit || ANALYTES[l.key]?.def) : null;
      if (val == null) continue;
      if ((l.key === 'potassium' && val >= 6.5) || (l.key === 'pH' && val <= 7.2) || (l.key === 'bicarbonate' && val <= 12))
        critical.push(`${ANALYTES[l.key].tr} ${l.raw ?? fmt(val)}: olası kritik değer — kaynağı hemen doğrulayın.`);
    }
    return { ...base, stage: 'pending', urgency: 'UNDETERMINED', rrt: 'PENDING', flags: [], critical: [...new Set(critical)], aeiou: {} };
  }

  const flags = [];
  const add = (level, rule, title, evidence) => {
    flags.push({ level, rule, title, evidence: evidence.filter(Boolean), src: RULES[rule].src, ruleName: RULES[rule].tr });
  };

  // Kapsam
  const toxic = P('toxin_suspicion');
  const minor = c.age != null && c.age < 18;
  const outsideGroup = OUTSIDE_GROUPS.includes(c.group);
  const outside = outsideGroup || minor || toxic;
  const unknownScope = c.group === 'unknown' || !c.group;
  if (c.age != null && c.group === 'pediatric' && !minor)
    warnings.push({ code: 'AGE_GROUP', text: 'Yaş ve grup uyumsuz (çocuk grubu seçili, yaş ≥18).' });
  const scope = outside ? 'outside' : unknownScope ? 'unknown' : 'included';

  // Hiperkalemi
  const severe = K >= 6.5,
    moderate = K >= 6.0 && K < 6.5;
  const ecg = P('hyperkalemic_ecg_toxicity'),
    lifeK = P('life_threatening_hyperkalemia'),
    refK = P('refractory_hyperkalemia');
  const hd = c.group === 'maintenance_HD';
  const kTxt = K != null ? `K ${fmt(K)} mmol/L` : null;
  // Direnç ancak tedavi sonrası K (veya süren EKG değişikliği) ile gösterilebilir.
  const kPre = !!v.potassium?.entry?.pretreatment;
  const refKok = refK && ((K >= 6.0 && !kPre) || ecg);
  if (refK && !refKok && K >= 6.0 && kPre)
    warnings.push({ code: 'REFRACTORY_PRE', text: 'Dirençli hiperkalemi işaretli ama elde yalnız tedavi öncesi K var. Direnci göstermek için tedavi sonrası K gerekli.' });
  if (severe || ecg || lifeK)
    add('urgent', 'K1', 'Ciddi / tehlikeli hiperkalemi: acil medikal tedavi ve monitörizasyon', [
      severe && kTxt + ' (≥6,5: ciddi hiperkalemi; 12 derivasyonlu EKG ve sürekli monitör; nefroloji veya yoğun bakıma acil danışım, UKKA 19.1)',
      ecg && 'Hiperkalemiye bağlı EKG değişikliği',
      lifeK && 'Hekim: hayatı tehdit eden hiperkalemi',
    ]);
  if (lifeK || (severe && hd) || refKok)
    add('potential', 'K1', 'Hiperkalemi: olası acil diyaliz kriteri', [
      lifeK && 'Hayatı tehdit eden hiperkalemi (hekim onaylı)',
      severe && hd && `İdame HD hastası + ${kTxt} → acil diyaliz (UKKA 18.1)`,
      refKok && `Medikal tedaviye dirençli hiperkalemi${kTxt ? ' (' + kTxt + ')' : ''}`,
    ]);
  if (moderate) add('priority', 'K_MODERATE', 'Orta düzey hiperkalemi: tedavi ve yakın K takibi', [kTxt]);
  if (K >= 6.0)
    info.push({
      title: 'Tedavi sonrası K',
      text: 'K’yı tedaviden sonra 1, 2, 4, 6 ve 24. saatlerde ölçün (UKKA 17.1.2). İnsülin-glukozdan 2 saat sonra K hâlâ ≥6,0 ise ek infüzyon ve uzman görüşü gerekir (UKKA 16.3). Tedaviye dirençli K >6,0 mutlak RRT endikasyonu sayılır (Meersch-Dini 2026, Tablo 3); RRT zamanlaması ve yöntemi nefroloji veya yoğun bakım uzmanınca acilen belirlenir (UKKA 19.6).',
      src: ['S3', 'S8'],
    });
  if (severe && !hd)
    info.push({
      title: 'K ≥6,5 ve RRT kararı',
      text: 'Uygun medikal tedaviye rağmen K >6,5 sürüyorsa acil RRT önerilir. Anüri, hızlı K artışı riski (yaygın travmaya bağlı rabdomiyoliz, ağır tümör lizisi, yaygın doku iskemisi, sıcak çarpması, malign hipertermi, hızla açılamayan idrar yolu tıkanıklığı) veya EKG değişikliği varlığında RRT daha erken düşünülmelidir (SRLF-GFRUP 2025, öneri 1.1A ve Tablo 3).',
      src: ['S9'],
    });
  if (ecg && !lifeK && !refKok && !(severe && hd))
    info.push({
      title: 'EKG değişikliği',
      text: 'Hiperkalemiye bağlı EKG değişikliği acil tedavi gerektirir. Tedaviye yanıt yoksa veya hekim hayatı tehdit edici kabul ediyorsa ilgili kutuyu “Var” yapın.',
      src: ['S3'],
    });

  // Asidoz
  const acidLab = ph <= 7.2 || hco3 <= 12;
  const metabolic = P('metabolic_acidosis'),
    lifeAcid = P('life_threatening_metabolic_acidosis'),
    refAcid = P('refractory_acidosis');
  const acidTxt = [ph != null && `pH ${fmt(ph)}`, hco3 != null && `HCO₃ ${fmt(hco3, 1)} mmol/L`].filter(Boolean).join(', ');
  const contradictoryAcid = lifeAcid && F.metabolic_acidosis === 'absent';
  if (contradictoryAcid || (refAcid && F.metabolic_acidosis === 'absent'))
    warnings.push({ code: 'CONTRADICTION', text: 'Asidoz kayıtlarında çelişki: metabolik asidoz “Yok” ama ağır/dirençli asidoz işaretli.' });
  if (acidLab || metabolic)
    add('priority', 'A1', acidLab ? 'Asidoz: ağır asidoz olasılığı, öncelikli değerlendirme' : 'Metabolik asidoz: tedavi, yakın izlem ve uzman değerlendirmesi', [
      acidLab && `${acidTxt} (STARRT-AKI eşiği pH ≤7,20 veya HCO₃ ≤12)`,
      metabolic && 'Metabolik asidoz (doğrulanmış)',
    ]);
  if (lifeAcid || (metabolic && refAcid))
    add(contradictoryAcid ? 'urgent' : 'potential', 'A1', 'Metabolik asidoz: olası acil diyaliz kriteri', [
      lifeAcid && 'Hayatı tehdit eden metabolik asidoz (hekim onaylı)',
      metabolic && refAcid && `Medikal tedaviye dirençli metabolik asidoz${acidTxt ? ' (' + acidTxt + ')' : ''}`,
    ]);
  if (ph <= 7.2 && hco3 >= 22)
    info.push({
      title: 'Respiratuvar komponent',
      text: `pH ${fmt(ph)} ama HCO₃ ${fmt(hco3, 1)}: asidemi ağırlıklı respiratuvar olabilir. Respiratuvar asidoz tek başına diyaliz kriteri sayılmaz.`,
      src: ['S1'],
    });
  if (acidLab || metabolic)
    info.push({
      title: 'Asidozda RRT ve bikarbonat',
      text: 'Metabolik asidoz tek başına RRT başlatma ölçütü olarak kullanılmamalıdır (SRLF-GFRUP 2025, öneri 1.1B). pH ≤7,20 ve KDIGO evre 2–3 ABH’de IV sodyum bikarbonat 90. gün mortalitesini değiştirmedi; ikincil sonuç olarak RRT kullanımı daha azdı (%35 ve %50; BICARICU-2). KDIGO taslağı (Mart 2026, kesinleşmedi) pH <7,20 ağır metabolik asidozda başka acil RRT endikasyonu yoksa RRT yerine IV bikarbonat öneriyor (öneri 3.1.3). Tedaviye dirençli ve ABH’ye bağlı pH <7,2 mutlak RRT endikasyonudur (Meersch-Dini 2026, Tablo 3).',
      src: ['S9', 'S11', 'S12', 'S8'],
    });

  // Volüm
  const edema = P('pulmonary_edema'),
    lifeVol = P('life_threatening_volume_overload'),
    refVol = P('refractory_volume');
  if (refVol && F.pulmonary_edema === 'absent')
    warnings.push({ code: 'CONTRADICTION', text: 'Volüm kayıtlarında çelişki: pulmoner ödem “Yok” ama diüretiğe dirençli volüm yükü işaretli.' });
  if (lifeVol || (edema && refVol))
    add('potential', 'O1', 'Volüm yükü: olası acil diyaliz kriteri', [
      lifeVol && 'Hayatı tehdit eden volüm yükü (hekim onaylı)',
      edema && refVol && 'Diüretiğe dirençli pulmoner ödem / volüm yükü',
    ]);
  if (edema) add('priority', 'O1', 'Pulmoner ödem / volüm yükü: öncelikli değerlendirme', ['Pulmoner ödem / volüm yükü']);
  const V = c.vitals || {};
  const pao2 = V.PaO2 ?? (v.pO2 && v.pO2.entry?.sample === 'arterial' ? v.pO2.value : null);
  if (pao2 != null && V.FiO2 > 0 && V.FiO2 <= 1) {
    const pf = pao2 / V.FiO2;
    if (pf <= 200 && edema)
      info.push({
        title: 'PaO₂/FiO₂',
        text: `PaO₂/FiO₂ ${Math.round(pf)} (≤200) + volüm yükü: STARRT-AKI standart kolunda RRT başlatma ölçütüydü. ABH’de pulmoner ödemin yol açtığı orta–ağır hipoksemi (SpO₂ ≤%95 ve 5 L/dk O₂ ya da PaO₂/FiO₂ <200) uygun tedaviye rağmen sürüyorsa RRT önerilir (SRLF-GFRUP 2025, öneri 1.1C). Eşikler araştırma ölçütüdür; hastaya göre yorumlanmalıdır.`,
        src: ['S4', 'S9'],
      });
  }
  if (hd && edema && !refVol && !lifeVol)
    info.push({
      title: 'İdame HD + volüm yükü',
      text: 'Anürik/az idrarlı HD hastasında diüretik yanıtı sınırlıdır. Hekim olarak dirençli kabul ediyorsanız “Volüm yükü diüretiğe dirençli” kutusunu işaretleyin.',
      src: ['S1', 'S2'],
    });

  // Üremi
  const u = ['uremic_pericarditis', 'uremic_encephalopathy'].filter(P);
  if (u.length) add('potential', 'U1', 'Üremik komplikasyon: olası acil diyaliz kriteri', u.map((k) => FINDINGS[k].tr));

  // Diğer uzman değerlendirmesi bulguları
  const p = ['other_uremic_complication', 'oliguria_anuria', 'persistent_worsening_AKI', 'advanced_CKD'].filter(P);
  if (c.group === 'advanced_CKD' && !p.includes('advanced_CKD')) p.push('advanced_CKD');
  if (p.length) add('priority', 'P1', 'Nefroloji değerlendirmesi gerektiren bulgu', p.map((k) => FINDINGS[k].tr));

  if (P('instability')) add('urgent', 'G1', 'Klinik instabilite: acil klinik değerlendirme (RRT kararından bağımsız)', ['Hemodinamik/klinik instabilite']);
  if (toxic)
    add('urgent', 'I1', 'Zehirlenme şüphesi: acil toksikoloji + nefroloji (EXTRIP)', [
      'Zehirlenme şüphesi' + (c.toxin ? ': ' + c.toxin : ''),
    ]);

  // Şüpheli (metinde “şüphe/?” geçen) potansiyel kriter bulguları
  const sus = Object.entries(c.suspected || {}).filter(([k]) => F[k] !== 'present' && F[k] !== 'absent' && FINDINGS[k]);
  if (sus.length) add('priority', 'Q1', 'Metinde şüphe olarak geçen bulgu: doğrulayın', sus.map(([k, q]) => FINDINGS[k].tr + (q ? ` (“${q}”)` : '')));

  // Eksikler
  for (const k of KEY_ANALYTES) if (!v[k]) missing.push({ key: k, text: ANALYTES[k].tr + ' (güncel, doğrulanmış)' });
  for (const k of CORE) if (F[k] !== 'present' && F[k] !== 'absent') missing.push({ key: k, text: FINDINGS[k].tr });
  if (unknownScope) missing.push({ key: 'group', text: 'Klinik grup (ABH / HD / KBH…)' });
  if (c.age == null) missing.push({ key: 'age', text: 'Yaş' });
  const active = [
    ['refractory_hyperkalemia', severe || moderate || ecg || lifeK],
    ['refractory_acidosis', metabolic || lifeAcid],
    ['refractory_volume', edema || lifeVol],
  ];
  const pending = active.filter(([k, on]) => on && F[k] !== 'present' && F[k] !== 'absent').map(([k]) => ({ key: k, text: FINDINGS[k].tr }));

  // Belirgin azotemi: ABH grubunda uzman değerlendirmesi (öncelikli); tek başına acil ölçüt değil.
  const bun = v.BUN?.value;
  const akiGroup = c.group === 'AKI' || c.group === 'AKI_on_CKD';
  const bunTxt = bun != null ? `BUN ${fmt(bun, 0)} mg/dL${v.BUN.derived ? ' (üreden hesaplandı: üre/2,14)' : ''}` : null;
  if (bun > 112 && akiGroup)
    add('priority', 'B1', 'Belirgin azotemi: RRT zamanlaması için nefroloji değerlendirmesi', [
      bunTxt + ' (>112 mg/dL, yani üre >40 mmol/L)',
      'Böbrek düzelme bulgusu yoksa RRT düşünülmeli, daha fazla ertelenmemeli (SRLF-GFRUP 2025 öneri 1.1D; CSCCM 2026 öneri 2; AKIKI 2’de bu eşikten sonra daha fazla erteleme yarar sağlamadı ve olası zararla ilişkiliydi)',
      'Tek başına acil endikasyon değildir; karar hastanın bütün durumuna göre verilir (NICE 1.5.9; Meersch-Dini 2026 öneri 1.5)',
    ]);
  else if (bun > 112)
    info.push({
      title: 'Yüksek BUN',
      text:
        `${bunTxt}. Tek başına diyaliz ölçütü değildir (KDIGO 5.1.2, NICE 1.5.9).` +
        (unknownScope
          ? ' Klinik grup ABH ise BUN >112 mg/dL (üre >40 mmol/L) böbrek düzelmesi yoksa RRT’nin düşünülmesi gereken bir eşiktir (SRLF-GFRUP 2025 öneri 1.1D; CSCCM 2026 öneri 2). Grubu seçin.'
          : ''),
      src: unknownScope ? ['S1', 'S2', 'S9', 'S10'] : ['S1', 'S2'],
    });
  // Bilgi notları (sınıflamayı değiştirmez)
  const stage = akiStage(c, v.creatinine?.value);
  if (stage.stage)
    info.push({
      title: 'KDIGO ABH evresi ' + stage.stage,
      text:
        'Dayanak: ' +
        stage.basis.join('; ') +
        '. Evre tek başına diyaliz ölçütü değildir.' +
        (stage.stage === 3
          ? ' Acil ölçüt yoksa evre 3 ABH’de RRT ilk 72 saatte başlatılmamalı; 72 saatte düzelme yoksa veya anüri sürüyorsa RRT düşünülmeli (SRLF-GFRUP 2025, öneri 1.2). KDIGO taslağı da erken (önleyici) başlatma yerine ertelenmiş başlatmayı öneriyor (öneri 5.1.1, kesinleşmedi).'
          : ''),
      src: stage.stage === 3 ? ['S1', 'S9', 'S12'] : ['S1'],
    });
  if (P('persistent_worsening_AKI'))
    info.push({
      title: 'Süren ABH',
      text: 'Acil ölçüt olmasa da böbrek işlevi 72 saatte düzelmiyorsa veya anüri sürüyorsa RRT düşünülmeli (SRLF-GFRUP 2025, öneri 1.2). AKIKI 2’de KDIGO evre 3 ABH’de 72 saati aşan oligüri veya BUN >112 mg/dL sonrasında RRT’yi daha da ertelemek yarar sağlamadı ve olası zararla ilişkiliydi.',
      src: ['S9', 'S7'],
    });
  if (P('missed_session') && hd)
    info.push({ title: 'Kaçırılan seans', text: 'Seans kaçıran HD hastasında K, volüm ve asidoz hızla kötüleşebilir; diyaliz ünitesiyle erken iletişim.', src: ['S3'] });

  const potential = flags.some((f) => f.level === 'potential');
  const urgentF = flags.some((f) => f.level === 'urgent');
  const priority = flags.some((f) => f.level === 'priority');
  const blocking = warnings.filter((w) => !w.soft);
  const complete = !missing.length && !blocking.length && !pending.length;

  const urgency = potential || urgentF ? 'URGENT' : priority || outside ? 'PRIORITY' : complete ? 'NONE' : 'UNDETERMINED';
  let rrt;
  if (outside) rrt = 'OUT_OF_SCOPE';
  else if (unknownScope) rrt = 'INSUFFICIENT';
  else if (potential) rrt = 'POTENTIAL';
  else if (urgentF || priority) rrt = 'SPECIALIST';
  else if (!complete) rrt = 'INSUFFICIENT';
  else rrt = 'NO_CRITERION';

  // AEIOU özet şeridi
  const lv = (rule) => {
    const fs = flags.filter((f) => f.rule === rule || (rule === 'K1' && f.rule === 'K_MODERATE') || (rule === 'U1' && f.rule === 'B1'));
    if (fs.some((f) => f.level === 'potential')) return 'crit';
    if (fs.length) return 'warn';
    return null;
  };
  const known = (...ks) => ks.every((k) => F[k] === 'present' || F[k] === 'absent');
  // ok: değerlendirildi, sorun yok · todo: veri var ama bulgu değerlendirilmedi · unk: veri yok
  const st = (done, any) => (done ? 'ok' : any ? 'todo' : 'unk');
  const any = (...ks) => ks.some((k) => F[k] === 'present' || F[k] === 'absent');
  const aeiou = {
    A: lv('A1') || st(ph != null && hco3 != null && known('metabolic_acidosis'), ph != null || hco3 != null || any('metabolic_acidosis')),
    E: lv('K1') || st(K != null && known('hyperkalemic_ecg_toxicity'), K != null || any('hyperkalemic_ecg_toxicity')),
    I: toxic ? 'warn' : st(F.toxin_suspicion === 'absent', false),
    O: lv('O1') || (p.includes('oliguria_anuria') ? 'warn' : st(known('pulmonary_edema', 'oliguria_anuria'), any('pulmonary_edema', 'oliguria_anuria'))),
    U: lv('U1') || (P('other_uremic_complication') ? 'warn' : st(known('uremic_pericarditis', 'uremic_encephalopathy'), any('uremic_pericarditis', 'uremic_encephalopathy') || v.BUN != null)),
  };
  if (lv('I1')) aeiou.I = 'warn';

  return {
    ...base,
    stage: 'final',
    scope,
    urgency,
    rrt,
    flags,
    pending,
    critical: [...new Set(critical)],
    aeiou,
    akiStage: stage,
  };
}

export const RRT_TEXT = {
  PENDING: { t: 'Onay bekleniyor', s: 'Okunan verileri kontrol edip onaylayınca değerlendirme yapılır.' },
  POTENTIAL: { t: 'Olası ACİL diyaliz (RRT) endikasyonu', s: 'Nefroloji / yoğun bakım ile hemen görüşün. Medikal tedaviyi geciktirmeyin.' },
  SPECIALIST: { t: 'Nefroloji değerlendirmesi önerilir', s: 'Acil RRT kriteri belgelenmedi; bulgular uzman değerlendirmesi gerektiriyor.' },
  INSUFFICIENT: { t: 'Karar için veri yetersiz', s: 'Eksik veya doğrulanmamış bilgi var. Eksikleri tamamlayın; olumsuz sonuç verilemez.' },
  NO_CRITERION: { t: 'Belgelenmiş acil diyaliz kriteri yok', s: 'Bu, diyaliz ihtiyacını dışlamaz. K, pH, idrar ve klinik seyirle yeniden değerlendirin.' },
  OUT_OF_SCOPE: { t: 'Kapsam dışı — uzman değerlendirmesi', s: 'Çocuk, gebe, periton diyalizi, nakil veya zehirlenme: otomatik RRT sınıflaması yapılmaz.' },
};
export const URGENCY_TEXT = {
  URGENT: 'Acil klinik değerlendirme',
  PRIORITY: 'Öncelikli değerlendirme',
  UNDETERMINED: 'Belirlenemedi',
  NONE: 'Bu verilerle uyarı yok',
};
