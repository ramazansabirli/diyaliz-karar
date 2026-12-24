import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, CORE } from '../docs/engine.js';

const lab = (key, value, unit, extra = {}) => ({ key, value, unit, raw: String(value), ...extra });
const allAbsent = () => Object.fromEntries(CORE.map((k) => [k, 'absent']));
function mk({ group = 'AKI', age = 60, labs, F = {}, base = true, ...rest } = {}) {
  return {
    age,
    group,
    confirmed: true,
    labs: labs ?? [lab('potassium', 4.5, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')],
    F: { ...(base ? allAbsent() : {}), ...F },
    ...rest,
  };
}
const axes = (r) => [r.urgency, r.rrt];

test('T01 ABH; K 6,8; yanıt bilinmiyor → acil + uzman (direnç çıkarılmaz)', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 6.8, 'mmol/L'), lab('pH', 7.36, '—'), lab('bicarbonate', 23, 'mmol/L')] }));
  assert.deepEqual(axes(r), ['URGENT', 'SPECIALIST']);
  assert.ok(r.pending.some((p) => p.key === 'refractory_hyperkalemia'));
});
test('T02 İdame HD; K 6,5 → olası acil kriter (UKKA 18.1)', () => {
  const r = evaluate(mk({ group: 'maintenance_HD', labs: [lab('potassium', 6.5, 'mmol/L'), lab('pH', 7.36, '—'), lab('bicarbonate', 23, 'mmol/L')] }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
});
test('T03 K 6,6 + hekim: hayatı tehdit eden hiperkalemi; pH yok', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 6.6, 'mmol/L')], F: { life_threatening_hyperkalemia: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
  assert.ok(r.missing.some((m) => m.key === 'pH'));
});
test('T04 pH 7,19; HCO3 11; yanıt bilinmiyor → öncelikli + uzman', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 4.9, 'mmol/L'), lab('pH', 7.19, '—'), lab('bicarbonate', 11, 'mmol/L')], F: { metabolic_acidosis: 'present' } }));
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
});
test('T05 doğrulanmış dirençli metabolik asidoz → olası acil kriter', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 4.9, 'mmol/L'), lab('pH', 7.12, '—'), lab('bicarbonate', 9, 'mmol/L')], F: { metabolic_acidosis: 'present', refractory_acidosis: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
});
test('T06 yalnız respiratuvar asidoz pH 7,18 → öncelikli + uzman, not', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 4.5, 'mmol/L'), lab('pH', 7.18, '—'), lab('bicarbonate', 27, 'mmol/L')] }));
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
  assert.ok(r.info.some((i) => i.title === 'Respiratuvar komponent'));
});
test('T07 ABH; kreatinin 9, BUN 130, diğerleri bilinmiyor → v1.2: uzman değerlendirmesi (B1); BUN tek başına acil kriter değil', () => {
  const r = evaluate(mk({ base: false, labs: [lab('creatinine', 9, 'mg/dL'), lab('BUN', 130, 'mg/dL')] }));
  // v1.1 beklentisi UNDETERMINED / INSUFFICIENT idi; SRLF-GFRUP 2025 1.1D ve CSCCM 2026 öneri 2 ile öncelikli uzman değerlendirmesi oldu.
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
  assert.ok(r.flags.some((f) => f.rule === 'B1' && f.level === 'priority'));
  assert.ok(!r.flags.some((f) => f.level === 'potential'));
});
test('T08 dirençli pulmoner ödem → olası acil kriter', () => {
  const r = evaluate(mk({ F: { pulmonary_edema: 'present', refractory_volume: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
});
test('T09 üremik perikardit → olası acil kriter', () => {
  const r = evaluate(mk({ F: { uremic_pericarditis: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
});
test('T10 onaysız OCR K 7,1 → yalnız doğrulama uyarısı', () => {
  const r = evaluate({ ...mk({ labs: [lab('potassium', 7.1, 'mmol/L')] }), confirmed: false });
  assert.deepEqual(axes(r), ['UNDETERMINED', 'PENDING']);
  assert.ok(r.critical.some((c) => c.includes('Potasyum')));
  assert.equal(r.flags.length, 0);
});
test('T11 hemolizli K 6,9, tekrar yok → veri yetersiz + kritik uyarı', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 6.9, 'mmol/L', { hemolysis: true }), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.deepEqual(axes(r), ['UNDETERMINED', 'INSUFFICIENT']);
  assert.ok(r.critical.length);
});
test('T12 normal ama eski K → olumsuz sınıflama yok', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 4.2, 'mmol/L', { stale: true }), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.deepEqual(axes(r), ['UNDETERMINED', 'INSUFFICIENT']);
});
test('T13 tam ve güncel veri, tüm bulgular yok → belgelenmiş kriter yok', () => {
  const r = evaluate(mk({}));
  assert.deepEqual(axes(r), ['NONE', 'NO_CRITERION']);
});
test('T14 metanol şüphesi + instabilite → acil + kapsam dışı', () => {
  const r = evaluate(mk({ F: { toxin_suspicion: 'present', instability: 'present' }, toxin: 'metanol' }));
  assert.deepEqual(axes(r), ['URGENT', 'OUT_OF_SCOPE']);
});
test('T16 kreatinin 884 µmol/L → 10 mg/dL; otomatik RRT değil', () => {
  const r = evaluate(mk({ base: false, labs: [lab('creatinine', 884, 'µmol/L')] }));
  assert.equal(Math.round(r.values.creatinine.value * 10) / 10, 10);
  assert.deepEqual(axes(r), ['UNDETERMINED', 'INSUFFICIENT']);
});
test('T17 K 6,4 + hekim onaylı EKG toksisitesi ve hayatı tehdit → olası kriter', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 6.4, 'mmol/L'), lab('pH', 7.36, '—'), lab('bicarbonate', 23, 'mmol/L')], F: { hyperkalemic_ecg_toxicity: 'present', life_threatening_hyperkalemia: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
});
test('T18 pH 7,20 ve HCO3 12 (sınır dahil) → öncelikli + uzman', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 4.5, 'mmol/L'), lab('pH', 7.2, '—'), lab('bicarbonate', 12, 'mmol/L')] }));
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
});
test('T20 çocuk; K 6,8 → acil + kapsam dışı', () => {
  const r = evaluate(mk({ group: 'pediatric', age: 12, labs: [lab('potassium', 6.8, 'mmol/L')] }));
  assert.deepEqual(axes(r), ['URGENT', 'OUT_OF_SCOPE']);
});
test('ek: çelişkili eşzamanlı K (7,2 ve 4,1) kullanılmaz, kritik uyarı', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 7.2, 'mmol/L'), lab('potassium', 4.1, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.ok(r.warnings.some((w) => w.code === 'CONFLICT_potassium'));
  assert.ok(r.critical.length);
  assert.notEqual(r.rrt, 'NO_CRITERION');
});
test('ek: yakın iki K (6,4 ve 6,7) → en yüksek kullanılır', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 6.4, 'mmol/L'), lab('potassium', 6.7, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.equal(r.values.potassium.value, 6.7);
  assert.equal(r.urgency, 'URGENT');
});
test('ek: K 6,2 + dirençli → olası kriter (STARRT-AKI K ≥6,0; NICE 1.5.8)', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 6.2, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')], F: { refractory_hyperkalemia: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
});
test('ek: eş zamanlı çoklu bulgu ve eksikler birlikte görünür', () => {
  const r = evaluate(mk({ base: false, labs: [lab('potassium', 7.4, 'mmol/L')], group: 'maintenance_HD', F: { pulmonary_edema: 'present', uremic_encephalopathy: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'POTENTIAL']);
  assert.ok(r.flags.filter((f) => f.level === 'potential').length >= 2);
  assert.ok(r.missing.length > 5);
});
test('ek: grup seçilmezse RRT ekseni veri yetersiz ama acil bayrak kalır', () => {
  const r = evaluate(mk({ group: 'unknown', labs: [lab('potassium', 7.0, 'mmol/L')], F: { refractory_hyperkalemia: 'present' } }));
  assert.deepEqual(axes(r), ['URGENT', 'INSUFFICIENT']);
});
test('ek: olağan dışı değer (K 43) uyarı verir, olumsuz sınıflamayı engeller', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 43, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.ok(r.warnings.some((w) => w.code === 'RANGE_potassium'));
  assert.equal(r.rrt, 'INSUFFICIENT');
});
test('ek: metinde şüpheli perikardit → uzman değerlendirmesi', () => {
  const F = allAbsent();
  delete F.uremic_pericarditis;
  const r = evaluate({ ...mk({}), F, suspected: { uremic_pericarditis: 'Üremik perikardit şüphesi.' } });
  assert.deepEqual(axes(r), ['PRIORITY', 'SPECIALIST']);
});
test('ek: KDIGO evresi bazal kreatininden', () => {
  const r = evaluate(mk({ labs: [lab('potassium', 4.5, 'mmol/L'), lab('pH', 7.38, '—'), lab('bicarbonate', 24, 'mmol/L'), lab('creatinine', 3.6, 'mg/dL')], baselineCr: 1.0 }));
  assert.equal(r.akiStage.stage, 3);
});
