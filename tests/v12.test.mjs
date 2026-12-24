// Sürüm 1.2 (24.12.2026): güncel kılavuz kuralları ve kaynak bağlantıları.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, CORE, SOURCES, FINDINGS, VERSION } from '../docs/engine.js';

const lab = (key, value, unit, extra = {}) => ({ key, value, unit, raw: String(value), ...extra });
const allAbsent = () => Object.fromEntries(CORE.map((k) => [k, 'absent']));
const normal = () => [lab('potassium', 4.5, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')];
function mk({ group = 'AKI', age = 60, labs, F = {}, base = true, ...rest } = {}) {
  return { age, group, confirmed: true, labs: labs ?? normal(), F: { ...(base ? allAbsent() : {}), ...F }, ...rest };
}
const axes = (r) => [r.urgency, r.rrt];
const titles = (r) => r.info.map((i) => i.title);

test('v1.2 sürüm etiketi', () => {
  assert.ok(VERSION.startsWith('1.2 '));
});

test('kaynaklar: S1–S12, hepsi https bağlantılı; UKKA 2026', () => {
  for (let i = 1; i <= 12; i++) {
    const s = SOURCES['S' + i];
    assert.ok(s, 'S' + i);
    assert.match(s.url, /^https:\/\//);
    assert.ok(s.short && s.name);
  }
  assert.equal(SOURCES.S3.short, 'UKKA 2026');
  assert.match(SOURCES.S8.url, /10\.1186\/s13054-025-05817-6$/);
  assert.match(SOURCES.S9.url, /10\.1186\/s13613-025-01517-0$/);
  assert.match(SOURCES.S10.url, /10\.1016\/j\.jointm\.2026\.08\.001$/);
  assert.match(SOURCES.S11.url, /10\.1001\/jama\.2025\.20231$/);
  assert.match(SOURCES.S12.name, /kesinleşmedi/);
});

test('B1: ABH + BUN 113, diğer her şey normal ve tam → öncelikli + uzman', () => {
  const r = evaluate(mk({ labs: [...normal(), lab('BUN', 113, 'mg/dL')] }));
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
  const f = r.flags.find((x) => x.rule === 'B1');
  assert.ok(f);
  assert.equal(f.level, 'priority');
  for (const s of ['S9', 'S10', 'S7']) assert.ok(f.src.includes(s), s);
  assert.equal(r.aeiou.U, 'warn');
});

test('B1 eşiği: BUN 112 tam eşikte tetiklemez (>112)', () => {
  const r = evaluate(mk({ labs: [...normal(), lab('BUN', 112, 'mg/dL')] }));
  assert.ok(!r.flags.some((x) => x.rule === 'B1'));
  assert.deepEqual(axes(r), ['NONE', 'NO_CRITERION']);
});

test('B1: üre 250 mg/dL → BUN 116,8 (üreden) → tetikler, kaynak metinde belirtilir', () => {
  const r = evaluate(mk({ labs: [...normal(), lab('urea', 250, 'mg/dL')] }));
  const f = r.flags.find((x) => x.rule === 'B1');
  assert.ok(f);
  assert.ok(f.evidence[0].includes('üreden'));
});

test('B1: üre 40 mmol/L (= 240 mg/dL, BUN 112,3) → tetikler', () => {
  const r = evaluate(mk({ labs: [...normal(), lab('urea', 40, 'mmol/L')] }));
  assert.ok(r.flags.some((x) => x.rule === 'B1'));
});

test('B1: KBH üzerine ABH grubunda da çalışır', () => {
  const r = evaluate(mk({ group: 'AKI_on_CKD', labs: [...normal(), lab('BUN', 120, 'mg/dL')] }));
  assert.ok(r.flags.some((x) => x.rule === 'B1'));
});

test('B1 yok: idame HD + BUN 130 → yalnız bilgi notu, sınıflama değişmez', () => {
  const r = evaluate(mk({ group: 'maintenance_HD', labs: [...normal(), lab('BUN', 130, 'mg/dL')] }));
  assert.ok(!r.flags.some((x) => x.rule === 'B1'));
  assert.ok(titles(r).includes('Yüksek BUN'));
  assert.deepEqual(axes(r), ['NONE', 'NO_CRITERION']);
});

test('B1 yok: grup seçilmemiş + BUN 130 → bilgi notu grubu seçmeyi söyler', () => {
  const r = evaluate(mk({ group: 'unknown', labs: [...normal(), lab('BUN', 130, 'mg/dL')] }));
  assert.ok(!r.flags.some((x) => x.rule === 'B1'));
  const n = r.info.find((i) => i.title === 'Yüksek BUN');
  assert.ok(n && n.text.includes('Grubu seçin'));
  assert.deepEqual(axes(r), ['UNDETERMINED', 'INSUFFICIENT']);
});

test('B1 acil kriter değildir: ABH + BUN 200 tek başına POTENTIAL yapmaz', () => {
  const r = evaluate(mk({ labs: [...normal(), lab('BUN', 200, 'mg/dL')] }));
  assert.notEqual(r.rrt, 'POTENTIAL');
  assert.ok(!r.flags.some((x) => x.level === 'potential'));
});

test('K ≥6,0 → tedavi sonrası K takibi notu (UKKA 17.1.2, 16.3)', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 6.2, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  const n = r.info.find((i) => i.title === 'Tedavi sonrası K');
  assert.ok(n);
  assert.ok(n.src.includes('S3') && n.src.includes('S8'));
  assert.ok(n.text.includes('17.1.2') && n.text.includes('16.3'));
});

test('K 5,9 → takip notu yok', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 5.9, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.ok(!titles(r).includes('Tedavi sonrası K'));
});

test('K 6,8 (HD dışı) → SRLF 1.1A notu; idame HD’de bu not yok (UKKA 18.1 ayrı kural)', () => {
  const k = [lab('potassium', 6.8, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')];
  const r1 = evaluate(mk({ labs: k }));
  assert.ok(titles(r1).includes('K ≥6,5 ve RRT kararı'));
  const r2 = evaluate(mk({ group: 'maintenance_HD', labs: k }));
  assert.ok(!titles(r2).includes('K ≥6,5 ve RRT kararı'));
  assert.deepEqual(axes(r2), ['URGENT', 'POTENTIAL']);
  // K ≥6,5 uyarısı acil danışımı (UKKA 19.1) belirtir
  assert.ok(r1.flags.find((f) => f.rule === 'K1').evidence[0].includes('19.1'));
});

test('asidoz → bikarbonat/RRT notu (SRLF 1.1B, BICARICU-2, KDIGO taslağı); sınıflama değişmez', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 4.9, 'mmol/L'), lab('pH', 7.15, '—'), lab('bicarbonate', 10, 'mmol/L')], F: { metabolic_acidosis: 'present' } }));
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
  const n = r.info.find((i) => i.title === 'Asidozda RRT ve bikarbonat');
  assert.ok(n);
  for (const s of ['S9', 'S11', 'S12', 'S8']) assert.ok(n.src.includes(s), s);
});

test('PaO₂/FiO₂ ≤200 + pulmoner ödem → not SRLF 1.1C’yi de belirtir', () => {
  const r = evaluate(mk({ F: { pulmonary_edema: 'present' }, vitals: { PaO2: 60, FiO2: 0.5 } }));
  const n = r.info.find((i) => i.title === 'PaO₂/FiO₂');
  assert.ok(n && n.src.includes('S9') && n.text.includes('1.1C'));
});

test('KDIGO evre 3 notu 72 saat kuralını ve KDIGO taslağını belirtir; evre 2’de belirtmez', () => {
  const l = (cr) => [...normal(), lab('creatinine', cr, 'mg/dL')];
  const r3 = evaluate(mk({ labs: l(3.6), baselineCr: 1.0 }));
  const n3 = r3.info.find((i) => i.title === 'KDIGO ABH evresi 3');
  assert.ok(n3 && n3.src.includes('S9') && n3.src.includes('S12') && n3.text.includes('72 saat'));
  const r2 = evaluate(mk({ labs: l(2.2), baselineCr: 1.0 }));
  const n2 = r2.info.find((i) => i.title === 'KDIGO ABH evresi 2');
  assert.ok(n2 && !n2.text.includes('72 saat'));
});

test('süren ABH bulgusu → SRLF 1.2 / AKIKI 2 notu; sınıflama öncelikli + uzman kalır', () => {
  const r = evaluate(mk({ F: { persistent_worsening_AKI: 'present' } }));
  assert.ok(titles(r).includes('Süren ABH'));
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
});

test('her bayrak ve notun kaynak anahtarları tanımlı (rastgele 3000 olgu)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const groups = ['AKI', 'AKI_on_CKD', 'maintenance_HD', 'advanced_CKD', 'unknown', 'pregnancy'];
  const states = ['present', 'absent', 'unknown', undefined];
  for (let n = 0; n < 3000; n++) {
    const F = {};
    for (const k of Object.keys(FINDINGS)) {
      const s = states[Math.floor(rnd() * states.length)];
      if (s) F[k] = s;
    }
    const labs = [
      lab('potassium', +(3 + rnd() * 5).toFixed(1), 'mmol/L', { pretreatment: rnd() < 0.2 }),
      lab('pH', +(6.9 + rnd() * 0.6).toFixed(2), '—'),
      lab('bicarbonate', +(5 + rnd() * 25).toFixed(0), 'mmol/L'),
      lab('BUN', +(10 + rnd() * 200).toFixed(0), 'mg/dL'),
      lab('creatinine', +(0.6 + rnd() * 10).toFixed(1), 'mg/dL'),
    ];
    const group = groups[Math.floor(rnd() * groups.length)];
    const r = evaluate({
      age: 20 + Math.floor(rnd() * 70),
      group,
      confirmed: true,
      labs,
      F,
      baselineCr: rnd() < 0.5 ? 1.0 : undefined,
      vitals: rnd() < 0.3 ? { PaO2: 50 + rnd() * 100, FiO2: 0.21 + rnd() * 0.7 } : {},
      urineMl: rnd() < 0.5 ? Math.floor(rnd() * 400) : undefined,
      urineHours: 12,
      weightKg: 70,
    });
    for (const f of r.flags) for (const s of f.src) assert.ok(SOURCES[s], `bayrak ${f.rule}: ${s}`);
    for (const i of r.info) for (const s of i.src) assert.ok(SOURCES[s], `not ${i.title}: ${s}`);
    // B1 yalnız ABH gruplarında ve BUN >112 iken
    const b1 = r.flags.some((f) => f.rule === 'B1');
    const shouldB1 = ['AKI', 'AKI_on_CKD'].includes(group) && r.values.BUN?.value > 112;
    assert.equal(b1, shouldB1, `B1 grup ${group}, BUN ${r.values.BUN?.value}`);
  }
});
