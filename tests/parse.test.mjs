import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLabLine, parseLabText, labsFromText, extractClinical, fromClaude, linesFromTSV, normUnit } from '../docs/parse.js';

const one = (s) => parseLabLine(s);

test('HBYS tablo satırları: güncel sonuç referans ve önceki sonuçtan ayrılır', () => {
  let e = one('POTASYUM (ACİL) 4.38 mmol/L 3.6 5.2 6.91 / 5.84');
  assert.equal(e.key, 'potassium');
  assert.equal(e.value, 4.38);
  assert.equal(e.unit, 'mmol/L');
  assert.equal(e.ref, '3,6 – 5,2');
  assert.equal(e.prev, '6.91 / 5.84');
  e = one('ÜRE (SERUM ÜRE AZOTU BUN) (ACİL) 113.6 mg/dL 15 49 50.1 / 57.2');
  assert.equal(e.key, 'urea');
  assert.equal(e.value, 113.6);
  e = one('KREATİNİN (ACİL) 3.47 mg/dL 0.8 1.3 3.16 / 2.97');
  assert.equal(e.key, 'creatinine');
  assert.equal(e.value, 3.47);
  e = one('SODYUM (NA)(ACİL) 132.7 mmol/L 135 146 142.8 / 138.9');
  assert.equal(e.key, 'sodium');
  assert.equal(e.value, 132.7);
  e = one('KLOR (CL) (ACİL) 94.0 mmol/L 99 106 97.1 / 93.2');
  assert.equal(e.key, 'chloride');
  assert.equal(e.value, 94);
  e = one('GLUKOZ AÇLIK (ACİL) 189 mg/dL 70 105 114 / 98');
  assert.equal(e.key, 'glucose');
  assert.equal(e.value, 189);
  assert.equal(one('CRP (TÜRBİDİMETRİK) (ACİL) 182.56 mg/L 0 6 32.06 / 24.1'), null);
});

test('basit satırlar ve kan gazı adları', () => {
  assert.deepEqual([one('K 7,1 mmol/L').key, one('K 7,1 mmol/L').value], ['potassium', 7.1]);
  assert.equal(one('pH 7.18').value, 7.18);
  assert.equal(one('HCO3 11 mmol/L').value, 11);
  assert.equal(one('cK+ 6.8 mmol/L').value, 6.8);
  assert.equal(one('cHCO3-(P)c 12.1 mmol/L').key, 'bicarbonate');
  assert.equal(one('BE(B) -8.2 mmol/L').value, -8.2);
  assert.equal(one('pCO2 32 mmHg').key, 'pCO2');
  assert.equal(one('pO2 65 mmHg').key, 'pO2');
  assert.equal(one('Laktat 4,2 mmol/L').value, 4.2);
  assert.equal(one('Cr 2.5 mg/dL').key, 'creatinine');
  assert.equal(one('BUN 42 mg/dL').key, 'BUN');
  assert.equal(one('Potasyum | 6.8 | mmol/L').value, 6.8);
  assert.equal(one('HCO₃⁻ 10,5 mmol/L').value, 10.5);
});

test('referans aralığı, tarih ve saat ölçüm sayılmaz', () => {
  assert.equal(one('K 3.5 - 5.0'), null);
  assert.equal(one('K 2026-12-17'), null);
  assert.equal(one('K 13:45'), null);
  assert.equal(one('pH 7.35 - 7.45'), null);
  assert.equal(one('K/72 yaşında'), null);
});

test('ondalık kaybı değer üretmez; birimsiz K varsayılır ve işaretlenir', () => {
  const e = one('Potasyum 4 38 mmol/L');
  assert.equal(e.value, null);
  const k = one('Potasyum 6,9');
  assert.equal(k.value, 6.9);
  assert.equal(k.unitAssumed, true);
  const cr = one('Kreatinin 884');
  assert.equal(cr.unit, 'µmol/L');
});

test('Canlı Metin hücre hücre ve tek satırda çok test', () => {
  const labs = parseLabText('POTASYUM (ACİL)\n6,8\nmmol/L\nSODYUM (NA)(ACİL)\n131\nmmol/L');
  assert.deepEqual(labs.map((l) => [l.key, l.value]), [['potassium', 6.8], ['sodium', 131]]);
  const gas = parseLabText('pH 7.12 pCO2 30 mmHg HCO3 9.4 mmol/L\nNa 138 mmol/L K 6.6 mmol/L');
  assert.deepEqual(gas.map((l) => l.key), ['pH', 'pCO2', 'bicarbonate', 'sodium', 'potassium']);
  assert.equal(gas.find((l) => l.key === 'potassium').value, 6.6);
});

test('kan gazı türü ve hemoliz bağlamı', () => {
  const labs = labsFromText('VENÖZ KAN GAZI\npH 7.14\nHCO3 10 mmol/L\nK 6.9 mmol/L\nNumune hemolizli.', 'paste');
  assert.equal(labs.find((l) => l.key === 'pH').sample, 'venous');
  assert.equal(labs.find((l) => l.key === 'potassium').hemolysis, true);
  const no = labsFromText('K 6.9 mmol/L\nHemoliz yok.', 'paste');
  assert.equal(no[0].hemolysis, false);
});

test('anamnez: DialysisAI sentetik örneği', () => {
  const r = extractClinical('HBYS / SENTETİK ÖRNEK\n64 yaşında. İdame hemodiyaliz.\nPulmoner ödem yok.\nOligüri tarifliyor.\nÜremik perikardit şüphesi.');
  assert.equal(r.age, 64);
  assert.equal(r.group, 'maintenance_HD');
  assert.equal(r.findings.pulmonary_edema.state, 'absent');
  assert.equal(r.findings.oliguria_anuria.state, 'present');
  assert.ok(r.suspected.uremic_pericarditis);
  assert.equal(r.findings.uremic_pericarditis, undefined);
});

test('anamnez: olumsuzluk, liste ve sabit kalıplar', () => {
  const t =
    '72 yaşında erkek hasta, bilinen KBY ve DM. 2 gündür idrar yapamadığını tarifliyor. ' +
    'Bilinç açık, oryante, koopere. TA: 85/50 mmHg, Nb: 118/dk, SpO2: %86, SS: 28/dk. ' +
    'Bilateral bazallerde ral mevcut, pretibial ödem +++, ortopne tarifliyor. ' +
    'EKG: sivri T dalgaları mevcut, QRS geniş değil. Perikardiyal frotman yok. Zehirlenme öyküsü yok.';
  const r = extractClinical(t);
  assert.equal(r.age, 72);
  assert.equal(r.sex, 'E');
  assert.equal(r.findings.oliguria_anuria.state, 'present');
  assert.equal(r.findings.uremic_encephalopathy.state, 'absent');
  assert.equal(r.findings.pulmonary_edema.state, 'present');
  assert.equal(r.findings.pulmonary_edema.inferred, true);
  assert.equal(r.findings.hyperkalemic_ecg_toxicity.state, 'present');
  assert.equal(r.findings.uremic_pericarditis.state, 'absent');
  assert.equal(r.findings.toxin_suspicion.state, 'absent');
  assert.deepEqual(r.vitals, { SBP: 85, DBP: 50, HR: 118, RR: 28, SpO2: 86 });
  assert.equal(r.group, 'AKI_on_CKD');
});

test('anamnez: P dalgası yok = EKG bulgusu; idrar çıkışı yok = anüri; EKG normal = yok', () => {
  assert.equal(extractClinical('EKG: P dalgası yok, geniş QRS.').findings.hyperkalemic_ecg_toxicity.state, 'present');
  assert.equal(extractClinical('Sondadan idrar gelmiyor.').findings.oliguria_anuria.state, 'present');
  assert.equal(extractClinical('İdrar çıkışı yok.').findings.oliguria_anuria.state, 'present');
  assert.equal(extractClinical('İdrar çıkışı normal.').findings.oliguria_anuria.state, 'absent');
  assert.equal(extractClinical('Oligüri yok.').findings.oliguria_anuria.state, 'absent');
  assert.equal(extractClinical('EKG normal sinüs ritmi.').findings.hyperkalemic_ecg_toxicity.state, 'absent');
  assert.equal(extractClinical('Hemodinamik olarak stabil.').findings.instability.state, 'absent');
  assert.equal(extractClinical('Hipotansif, noradrenalin infüzyonu başlandı.').findings.instability.state, 'present');
});

test('anamnez: HD, seans kaçırma, tedavi direnci, zehirlenme', () => {
  const r = extractClinical(
    "Haftada 3 gün HD'ye giriyor, son 2 seansa gitmemiş. Kalsiyum glukonat, insülin+dekstroz verildi; kontrol K 6,9, tedaviye rağmen hiperkalemi devam ediyor. Diüretiğe yanıt alınamadı.",
  );
  assert.equal(r.group, 'maintenance_HD');
  assert.equal(r.findings.missed_session.state, 'present');
  assert.equal(r.findings.refractory_hyperkalemia.state, 'present');
  assert.equal(r.findings.refractory_volume.state, 'present');
  const t = extractClinical('Lityum zehirlenmesi düşünüldü, lityum düzeyi bekleniyor.');
  assert.equal(t.findings.toxin_suspicion.state, 'present');
  assert.deepEqual(t.toxins, ['lityum']);
  const med = extractClinical('Kullandığı ilaçlar: metformin, ramipril.');
  assert.equal(med.findings.toxin_suspicion, undefined);
  assert.ok(med.hints.toxin_suspicion);
});

test('anamnez: konfüzyon yalnız ipucu; hepatik ensefalopati üremik sayılmaz', () => {
  const r = extractClinical('Konfüzyon mevcut.');
  assert.equal(r.findings.uremic_encephalopathy, undefined);
  assert.ok(r.hints.uremic_encephalopathy);
  assert.equal(extractClinical('Hepatik ensefalopati?').suspected.uremic_encephalopathy, undefined);
});

test('idrar miktarı ve kilo', () => {
  const r = extractClinical('Son 24 saatte 150 ml idrar çıkışı. Kilo 70 kg.');
  assert.equal(r.urineMl, 150);
  assert.equal(r.urineHours, 24);
  assert.equal(r.weightKg, 70);
});

test('Claude JSON yalnız beyaz listedeki alanlarla alınır', () => {
  const c = fromClaude({
    labs: [
      { test: 'Potasyum', key: 'potassium', value: '7,1', unit: 'mmol/L', sample: 'serum' },
      { test: 'X', key: '<script>', value: '1' },
      { test: 'pH', key: 'pH', value: '7.18', unit: '' },
      { test: 'Kreatinin', key: 'creatinine', value: '<0.5', unit: 'mg/dL' },
    ],
    findings: [
      { key: 'pulmonary_edema', state: 'present', quote: 'akciğer ödemi' },
      { key: 'evil', state: 'present' },
      { key: 'uremic_pericarditis', state: 'possible', quote: 'perikardit?' },
    ],
    vitals: { SBP: 80, SpO2: 140 },
    age: 64,
    group: 'maintenance_HD',
  });
  assert.equal(c.labs.length, 3);
  assert.equal(c.labs[0].value, 7.1);
  assert.equal(c.labs[1].unit, '—');
  assert.equal(c.labs[2].value, null);
  assert.deepEqual(Object.keys(c.findings), ['pulmonary_edema']);
  assert.ok(c.suspected.uremic_pericarditis);
  assert.deepEqual(c.vitals, { SBP: 80 });
  assert.equal(c.group, 'maintenance_HD');
});

test('TSV satırları ve birim düzeltmeleri', () => {
  const tsv = ['level\tpage', '4\t1\t1\t1\t1\t0\t0\t0\t0\t0\t-1\t', '5\t1\t1\t1\t1\t1\t0\t0\t0\t0\t95\tK', '5\t1\t1\t1\t1\t2\t0\t0\t0\t0\t95\t6.8', '4\t1\t1\t1\t2\t0\t0\t0\t0\t0\t-1\t', '5\t1\t1\t1\t2\t1\t0\t0\t0\t0\t90\tpH', '5\t1\t1\t1\t2\t2\t0\t0\t0\t0\t90\t7.1'].join('\n');
  assert.deepEqual(linesFromTSV(tsv), ['K 6.8', 'pH 7.1']);
  assert.equal(normUnit('mmo1/L'), 'mmol/L');
  assert.equal(normUnit('mg/d1'), 'mg/dL');
  assert.equal(normUnit('μmol/L'), 'µmol/L');
});

test('OCR satır kaydırması olumsuzluğu bozmaz', () => {
  const r = extractClinical('Akciğer muayenesi: pulmoner ödem\nyok. Bilateral bazallerde krepitan ral\nmevcut, nefes darlığı\ntarifliyor.\nİdrar çıkışı yok.');
  assert.equal(r.findings.pulmonary_edema.state, 'absent');
  const w = extractClinical('Öykü: 67 yaşında erkek hasta. Bilinen KBY nedeniyle\nhaftada 3 gün HD programında. Son 2 seansa girmemiş.\n2 gündür nefes darlığı ve bacaklarda şişlik\ntarifliyor. İdrar çıkışı yok.\nFizik muayene: Bilinç açık, oryante, koopere. TA:\n165/95 mmHg, Nb: 54/dk, SS: 28/dk, SpO2: %86 (oda\nhavası). Bilateral bazallerde krepitan ral mevcut.\nPretibial ödem +++. Perikardiyal frotman yok.\nEKG: Sinüs bradikardisi, sivri T dalgaları mevcut.');
  assert.equal(w.age, 67);
  assert.equal(w.group, 'maintenance_HD');
  assert.equal(w.findings.missed_session.state, 'present');
  assert.equal(w.findings.oliguria_anuria.state, 'present');
  assert.equal(w.findings.pulmonary_edema.state, 'present');
  assert.equal(w.findings.uremic_pericarditis.state, 'absent');
  assert.equal(w.findings.uremic_encephalopathy.state, 'absent');
  assert.equal(w.findings.hyperkalemic_ecg_toxicity.state, 'present');
  assert.deepEqual(w.vitals, { SBP: 165, DBP: 95, HR: 54, RR: 28, SpO2: 86 });
});

test('satır içi testler ve belirsiz kısa adlar', () => {
  const t = parseLabText('VKG: pH 7,31 HCO3 17 mmol/L\n58 yaşında kadın, ABH. Kreatinin 4,2 mg/dL, bazal 1,1.\nMeme Ca 5 yıl önce opere.\nK/72 yaşında, K 2 gün önce 6,1 idi');
  assert.deepEqual(t.map((e) => [e.key, e.value]), [['pH', 7.31], ['bicarbonate', 17], ['creatinine', 4.2]]);
  const r = extractClinical('Kreatinin 4,2 mg/dL, bazal 1,1.');
  assert.equal(r.baselineCr, 1.1);
  const g = parseLabText('Na 140 mmol/L K 5,2 mmol/L Cl 101 mmol/L');
  assert.deepEqual(g.map((e) => [e.key, e.value]), [['sodium', 140], ['potassium', 5.2], ['chloride', 101]]);
});
