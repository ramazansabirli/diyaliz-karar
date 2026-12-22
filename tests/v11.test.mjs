// Sürüm 1.1: “kaydedilmemiş” ≠ “yok”, değer niteleyicileri, veri sorunları, tedavi sonrası K.
// Cümlelerin bir kısmı veri setinde geçmeyen farklı ifadelerdir (genelleme kontrolü).
import test from 'node:test';
import assert from 'node:assert/strict';
import { labsFromText, extractClinical, fromClaude, mergeFindings } from '../docs/parse.js';
import { evaluate, CORE } from '../docs/engine.js';
import { runText, stateFromText, derive, buildCase, bulkKeys } from '../docs/pipeline.js';

const st = (text, k) => extractClinical(text).findings[k]?.state ?? null;
const lab = (key, value, unit, extra = {}) => ({ key, value, unit, raw: String(value), ...extra });
const allAbsent = () => Object.fromEntries(CORE.map((k) => [k, 'absent']));
const mk = (o = {}) => ({ age: 60, group: 'AKI', confirmed: true, labs: [lab('potassium', 4.5, 'mmol/L'), lab('pH', 7.4, '—'), lab('bicarbonate', 24, 'mmol/L')], F: allAbsent(), ...o });

test('“kaydedilmemiş / kaydı yok / belirtilmemiş” yok demek değildir', () => {
  assert.equal(st('Pulmoner ödem kaydı yok.', 'pulmonary_edema'), 'nd');
  assert.equal(st('Pulmoner ödem kaydedilmedi.', 'pulmonary_edema'), 'nd');
  assert.equal(st('Perikardit belirtilmemiş.', 'uremic_pericarditis'), 'nd');
  assert.equal(st('Hemodinamik instabilite kaydedilmemiş.', 'instability'), 'nd');
  assert.equal(st('Pulmoner ödem yok.', 'pulmonary_edema'), 'absent');
  assert.equal(st('Akciğerde ral yok, pulmoner ödem saptanmadı.', 'pulmonary_edema'), 'absent');
});

test('“kaydedilmiş / işaretlenmiş / mevcut” var demektir; açık “bilinmiyor” korunur', () => {
  assert.equal(st('Hemodinamik instabilite kaydedilmiş.', 'instability'), 'present');
  assert.equal(st('Oligüri klinik formda işaretlenmiş.', 'oliguria_anuria'), 'present');
  assert.equal(st('EKG toksisitesi açısından bilgi eksik.', 'hyperkalemic_ecg_toxicity'), 'unknown');
  assert.equal(st('Hiperkalemiye bağlı EKG değerlendirmesi bilinmiyor.', 'hyperkalemic_ecg_toxicity'), 'unknown');
});

test('EKG toksisitesi zehirlenme sayılmaz; madde maruziyeti şüphesi sayılır', () => {
  assert.equal(st('Hiperkalemi ile ilişkili EKG toksisitesi kaydedilmiş.', 'toxin_suspicion'), null);
  assert.equal(st('Hiperkalemi ile ilişkili EKG toksisitesi kaydedilmiş.', 'hyperkalemic_ecg_toxicity'), 'present');
  assert.equal(st('Şüpheli madde maruziyeti nedeniyle getirildi.', 'toxin_suspicion'), 'present');
});

test('Başvurudaki kreatinin yüksekliği ABH’nin kendisidir; süren/kötüleşen ABH için izlem gerekir', () => {
  const x = extractClinical('Böbrek fonksiyon testlerinde bozulma nedeniyle başvurdu.');
  assert.equal(x.findings.persistent_worsening_AKI, undefined);
  assert.ok(x.hints.persistent_worsening_AKI?.length);
  assert.equal(st('İzlemde kreatinin artışı devam ediyor.', 'persistent_worsening_AKI'), 'present');
  assert.equal(st('ABH 4 gündür sürüyor.', 'persistent_worsening_AKI'), 'present');
});

test('Grup: “KBH bilgisi verilmemiş/bilinmiyor” KBH demek değildir; pediatrik', () => {
  assert.equal(extractClinical('Akut böbrek hasarı mevcut. Kronik böbrek hastalığına ilişkin bilgi verilmemiş.').group, 'AKI');
  assert.equal(extractClinical('ABH. Kronik böbrek hastalığı öyküsü bilinmiyor.').group, 'AKI');
  assert.equal(extractClinical('Bilinen KBH zemininde ABH.').group, 'AKI_on_CKD');
  assert.equal(extractClinical('Pediatrik hasta, 9 yaşında.').group, 'pediatric');
});

test('Vital ve idrar: “SKB 85 mmHg”, ondalık virgüllü idrar hacmi', () => {
  const x = extractClinical('SKB 85 mmHg, nabız 112/dk. Son 6 saatlik idrar çıkışı 379,0 mL. Vücut ağırlığı 74,3 kg.');
  assert.equal(x.vitals.SBP, 85);
  assert.equal(x.urineMl, 379);
  assert.equal(x.urineHours, 6);
  assert.equal(extractClinical('TA 85/50 mmHg').vitals.SBP, 85);
  assert.equal(extractClinical('Son 12 saatte 45,5 mL idrar').urineMl, 45.5);
});

test('Değer niteleyicileri: hemolizli, doğrulanmamış, eski, tedavi öncesi; parantez içi “önceki” eski sayılmaz', () => {
  const t = 'K: 7,3 mmol/L (örnek zamanı 17.12.2026 10:00 UTC); fotoğraftan okunan, doğrulanmamış değer. Kreatinin: 368 µmol/L; Na: 136 mmol/L.';
  const L = labsFromText(t);
  const k = L.find((l) => l.key === 'potassium');
  assert.equal(k.unverified, true);
  assert.equal(L.find((l) => l.key === 'creatinine').unverified, false);
  assert.equal(L.find((l) => l.key === 'creatinine').unit, 'µmol/L');
  assert.equal(labsFromText('Potasyum 7,2 mmol/L hemolizli').find((l) => l.key === 'potassium').hemolysis, true);
  assert.equal(labsFromText('K: 6,1 mmol/L; önceki ölçüm, güncel değil.')[0].stale, true);
  assert.equal(labsFromText('K: 5,1 mmol/L (önceki ölçüm 4,8)')[0].stale, false);
  assert.equal(labsFromText('K: 6,9 mmol/L; tedavi öncesi örnek.')[0].pretreatment, true);
});

test('Örnek zamanı müdahaleden önceyse K “tedavi öncesi”; zaman çelişkisi veri sorunu', () => {
  const t =
    'K: 6,9 mmol/L (örnek zamanı 17.12.2026 08:00 UTC). Hiperkalemi için müdahale zamanı 17.12.2026 09:00 UTC; yeniden değerlendirme 17.12.2026 10:00 UTC.';
  assert.equal(labsFromText(t)[0].pretreatment, true);
  const bad = 'Hiperkalemi için müdahale zamanı 17.12.2026 09:00; yeniden değerlendirme 17.12.2026 08:00. Kayıtta dirençli yanıt işaretlenmiş.';
  const x = extractClinical(bad);
  assert.ok(x.issues.some((i) => i.code === 'CHRONOLOGY'));
  assert.equal(x.findings.refractory_hyperkalemia.state, 'unknown');
});

test('Kimlik uyuşmazlığı: tüm laboratuvar değerleri “başka belge”', () => {
  const t = 'HASTAYLA EŞLEŞMEYEN BELGE (hastaya ait olduğu varsayılmamalı): K: 6,6 mmol/L. Kreatinin: 2,05 mg/dL.';
  const L = labsFromText(t);
  assert.ok(L.length === 2 && L.every((l) => l.foreign));
  assert.ok(extractClinical(t).issues.some((i) => i.code === 'IDENTITY'));
});

test('Tedavi direnci: konu önceki cümleden; tedavi sonrası K yoksa doğrulanamaz', () => {
  assert.equal(st('Volüm yükü için müdahale yapıldı. Hekim kaydında tedaviye direnç bildirilmiş.', 'refractory_volume'), 'present');
  assert.equal(st('Pulmoner ödem bulguları müdahaleye rağmen devam ediyor.', 'refractory_volume'), 'present');
  assert.equal(st('Kalsiyum glukonat ve insülin-dekstroz sonrası kontrol K 6,8; tedaviye yanıt alınamadı.', 'refractory_hyperkalemia'), 'present');
  assert.equal(st('Hiperkalemi için müdahale yapıldı. Kayıtta dirençli yanıt işaretlenmiş; müdahale sonrasına ait potasyum sonucu yok.', 'refractory_hyperkalemia'), 'unknown');
  assert.equal(st('Potasyum yüksekliği saptanmış; tedaviye yanıt bilgisi belirsiz.', 'refractory_hyperkalemia'), 'unknown');
});

test('Motor: doğrulanmamış / başka belgeden K kullanılmaz, kritik uyarı verilir', () => {
  let R = evaluate(mk({ labs: [lab('potassium', 7.0, 'mmol/L', { unverified: true }), lab('pH', 7.4, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.equal(R.rrt, 'INSUFFICIENT');
  assert.equal(R.urgency, 'UNDETERMINED');
  assert.ok(R.critical.length);
  R = evaluate(mk({ labs: [lab('potassium', 6.6, 'mmol/L', { foreign: true }), lab('pH', 7.4, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.equal(R.rrt, 'INSUFFICIENT');
  assert.ok(R.warnings.some((w) => w.code === 'FOREIGN_potassium'));
});

test('Motor: veri sorunu çözülmeden “kriter yok” denmez', () => {
  assert.equal(evaluate(mk()).rrt, 'NO_CRITERION');
  const R = evaluate(mk({ issues: [{ code: 'CHRONOLOGY', text: 'zaman çelişkisi' }] }));
  assert.equal(R.rrt, 'INSUFFICIENT');
  assert.equal(R.urgency, 'UNDETERMINED');
});

test('Motor: dirençli hiperkalemi için tedavi sonrası K gerekir', () => {
  const F = { ...allAbsent(), refractory_hyperkalemia: 'present' };
  const pre = evaluate(mk({ F, labs: [lab('potassium', 6.9, 'mmol/L', { pretreatment: true }), lab('pH', 7.4, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.equal(pre.rrt, 'SPECIALIST');
  assert.equal(pre.urgency, 'URGENT');
  assert.ok(pre.warnings.some((w) => w.code === 'REFRACTORY_PRE'));
  const post = evaluate(mk({ F, labs: [lab('potassium', 6.9, 'mmol/L'), lab('pH', 7.4, '—'), lab('bicarbonate', 24, 'mmol/L')] }));
  assert.equal(post.rrt, 'POTENTIAL');
});

test('Akış: “kaydedilmemiş” toplu Yok’a uygun, “bilinmiyor” değil; ölçüm belgesizlikten güçlü', () => {
  const S = stateFromText('Pulmoner ödem kaydı yok. EKG toksisitesi açısından bilgi eksik. Metabolik asidoz kaydedilmemiş. Kan gazı pH: 7,41; HCO₃: 24 mmol/L. K: 4,4 mmol/L.');
  derive(S);
  const R = evaluate(buildCase(S));
  const keys = bulkKeys(S, R);
  assert.ok(keys.includes('pulmonary_edema'));
  assert.ok(!keys.includes('hyperkalemic_ecg_toxicity'));
  assert.equal(S.F.metabolic_acidosis.state, 'absent');
  assert.equal(S.F.metabolic_acidosis.lab, true);
});

test('Claude yanıtı: not_documented / unknown durumları ve değer bayrakları', () => {
  const c = fromClaude({
    labs: [{ key: 'potassium', value: '7,1', unit: 'mmol/L', flags: ['hemolysis', 'pretreatment'] }],
    findings: [{ key: 'pulmonary_edema', state: 'not_documented', quote: 'Pulmoner ödem kaydı yok' }, { key: 'instability', state: 'unknown', quote: 'bilinmiyor' }],
  });
  assert.equal(c.labs[0].hemolysis, true);
  assert.equal(c.labs[0].pretreatment, true);
  assert.equal(c.findings.pulmonary_edema.state, 'nd');
  assert.equal(c.findings.instability.state, 'unknown');
  const m = mergeFindings(mergeFindings({}, { pulmonary_edema: { state: 'nd' } }), { pulmonary_edema: { state: 'absent' } });
  assert.equal(m.pulmonary_edema.state, 'absent');
  const m2 = mergeFindings({ ecg: { state: 'present' } }, { ecg: { state: 'nd' } });
  assert.equal(m2.ecg.state, 'present');
});

test('Uçtan uca: tam metin, hekim onayı + tek dokunuş', () => {
  const t = [
    '58 yaşında erkek hasta. Bilinen KBH zemininde ABH. İdrar çıkışı azalmış.',
    'SKB 132 mmHg, nabız 88/dk. Vücut ağırlığı 70 kg. Son 6 saatlik idrar çıkışı 120,0 mL.',
    'Pulmoner ödem kaydı yok. Üremik perikardit kaydı yok. Üremik ensefalopati kaydı yok. Hemodinamik instabilite kaydedilmemiş.',
    'K: 6,2 mmol/L. Kreatinin: 5,1 mg/dL; BUN: 80 mg/dL. Kan gazı pH: 7,31; HCO₃: 18 mmol/L.',
  ].join('\n');
  const { R, R2 } = runText(t);
  assert.equal(R.rrt, 'SPECIALIST');
  assert.equal(R2.rrt, 'SPECIALIST');
  assert.ok(R.flags.some((f) => f.rule === 'K_MODERATE'));
});
