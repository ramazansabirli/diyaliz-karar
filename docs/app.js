// Diyaliz kararı — sayfa mantığı. Görüntü (Claude) veya yapıştırılan metin → hekim kontrolü → deterministik motor.
import { evaluate, ANALYTES, FINDINGS, GROUPS, SOURCES, RRT_TEXT, URGENCY_TEXT, VERSION, CORE, KEY_ANALYTES, fmt, toDefault } from './engine.js';
import { extractClinical, labsFromText, fromClaude, mergeFindings, readNumber, docFacts } from './parse.js';
import { findingState, derivedFindings, bulkKeys } from './pipeline.js';
import { readImages, scaleFor } from './ocr.js';

{
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  let uid = 0;
  const nid = () => 'x' + Date.now().toString(36) + (++uid).toString(36);

  // ---------------- durum ----------------
  const blank = () => ({
    labs: [],
    F: {}, // key → {state, src:'auto'|'user', quote, notes, inferred}
    hints: {},
    suspected: {},
    age: null, ageSrc: null, sex: null,
    group: 'unknown', groupSrc: null, groupNote: null,
    weightKg: null, urineMl: null, urineHours: null, baselineCr: null,
    vitals: {}, vitalsSrc: {},
    toxin: '',
    notesText: '', pasteText: '',
    msgs: [],
    issues: [], // metinden: kimlik uyuşmazlığı, zaman çelişkisi {id, code, text, quote, dismissed}
    confirmed: false,
    readCount: 0,
  });
  let S = blank();
  let images = []; // {id, name, url, w, h, canvas, masks:[[x,y,w,h]], status}

  // ---------------- yardımcılar ----------------
  const debounce = (fn, ms) => {
    let t;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
  };
  function snapshot() {
    const { msgs, ...rest } = S;
    return JSON.parse(JSON.stringify({ ...rest, msgs }));
  }

  // ---------------- görüntüler ----------------
  async function loadImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const max = 2600;
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  // Karartılmış çalışma kopyası
  function masked(im, maxSide) {
    const k = Math.min(1, (maxSide || 1e9) / Math.max(im.canvas.width, im.canvas.height));
    const c = document.createElement('canvas');
    c.width = Math.round(im.canvas.width * k);
    c.height = Math.round(im.canvas.height * k);
    const g = c.getContext('2d');
    g.drawImage(im.canvas, 0, 0, c.width, c.height);
    g.fillStyle = '#000';
    for (const [x, y, w, h] of im.masks) g.fillRect(x * c.width, y * c.height, w * c.width, h * c.height);
    return c;
  }
  const toBlob = (c, q = 0.9) => new Promise((r) => c.toBlob(r, 'image/jpeg', q));
  function thumb(im) {
    const c = masked(im, 360);
    return c.toDataURL('image/jpeg', 0.8);
  }
  async function addFiles(files) {
    for (const file of files) {
      if (!file.type.startsWith('image/') && !/\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) continue;
      const im = { id: nid(), name: file.name, masks: [], status: 'Yeni' };
      try {
        im.canvas = await loadImage(file);
        im.url = thumb(im);
        images.push(im);
      } catch {
        flash('“' + file.name + '” açılamadı. JPEG/PNG ekran görüntüsü deneyin.', 'warn');
      }
    }
    renderThumbs();
  }
  function renderThumbs() {
    $('#thumbs').innerHTML = images
      .map(
        (im, i) => `<div class="th" data-id="${im.id}">
        <img alt="Görüntü ${i + 1}" src="${im.url}">
        <div class="st">${i + 1} · ${esc(im.status)}${im.masks.length ? ' · ' + im.masks.length + ' karartma' : ''}</div>
        <div class="tb"><button type="button" data-act="mask">Karart</button><button type="button" data-act="del">Kaldır</button></div></div>`,
      )
      .join('');
    updateReadButtons();
  }

  // ---------------- karartma ----------------
  let maskIm = null,
    drag = null;
  const mc = $('#maskCanvas');
  function openMask(im) {
    maskIm = im;
    $('#mask').hidden = false;
    drawMask();
  }
  function maskGeom() {
    const r = mc.getBoundingClientRect();
    const W = im0().canvas.width,
      H = im0().canvas.height;
    const s = Math.min(r.width / W, r.height / H);
    return { r, s, ox: (r.width - W * s) / 2, oy: (r.height - H * s) / 2, W, H };
  }
  const im0 = () => maskIm;
  function drawMask() {
    const dpr = window.devicePixelRatio || 1;
    const r = mc.getBoundingClientRect();
    mc.width = Math.round(r.width * dpr);
    mc.height = Math.round(r.height * dpr);
    const g = mc.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const { s, ox, oy, W, H } = maskGeom();
    g.drawImage(maskIm.canvas, ox, oy, W * s, H * s);
    g.fillStyle = '#000';
    for (const [x, y, w, h] of maskIm.masks) g.fillRect(ox + x * W * s, oy + y * H * s, w * W * s, h * H * s);
    if (drag) {
      g.fillStyle = '#e8452c99';
      g.fillRect(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
    }
  }
  mc.addEventListener('pointerdown', (e) => {
    const r = mc.getBoundingClientRect();
    drag = { x0: e.clientX - r.left, y0: e.clientY - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top };
    mc.setPointerCapture(e.pointerId);
  });
  mc.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = mc.getBoundingClientRect();
    drag.x1 = e.clientX - r.left;
    drag.y1 = e.clientY - r.top;
    drawMask();
  });
  mc.addEventListener('pointerup', () => {
    if (!drag) return;
    const { s, ox, oy, W, H } = maskGeom();
    const x = (Math.min(drag.x0, drag.x1) - ox) / (W * s),
      y = (Math.min(drag.y0, drag.y1) - oy) / (H * s);
    const w = Math.abs(drag.x1 - drag.x0) / (W * s),
      h = Math.abs(drag.y1 - drag.y0) / (H * s);
    if (w > 0.01 && h > 0.005) maskIm.masks.push([Math.max(0, x), Math.max(0, y), Math.min(w, 1), Math.min(h, 1)]);
    drag = null;
    drawMask();
  });
  $('#maskUndo').onclick = () => {
    maskIm?.masks.pop();
    drawMask();
  };
  $('#maskDone').onclick = () => {
    $('#mask').hidden = true;
    if (maskIm) maskIm.url = thumb(maskIm);
    maskIm = null;
    renderThumbs();
  };
  addEventListener('resize', () => maskIm && drawMask());

  // ---------------- okuma: ortak ----------------
  let busy = null; // AbortController
  function progress(text, frac) {
    $('#prog').hidden = false;
    $('#progText').textContent = text;
    if (frac != null) $('#progBar').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
  }
  function progressDone() {
    $('#prog').hidden = true;
    $('#progBar').style.width = '0';
  }
  function flash(text, kind = 'warn') {
    const d = document.createElement('div');
    d.className = 'alert ' + kind;
    d.textContent = text;
    $('#readMsg').replaceChildren(d);
  }
  $('#stop').onclick = () => busy?.abort();

  // ---------------- Claude ile okuma ----------------
  let sample = null,
    imgLimits = null;
  function claudePrompt(n) {
    const keys = Object.entries(FINDINGS)
      .map(([k, v]) => `  ${k}: ${v.tr}${v.help ? ' (' + v.help + ')' : ''}`)
      .join('\n');
    return `You are a careful clinical data extractor for an emergency physician in Turkey deciding on urgent dialysis (renal replacement therapy). The ${n} attached image(s) are screenshots or photos of a hospital information system (HBYS): laboratory tables (biochemistry, blood gas) and/or free-text notes (anamnez, öykü, fizik muayene, EKG, vital bulgular, tedavi). Consecutive images may be overlapping parts of one long screenshot: never list the same row twice.

Reply with ONLY one JSON object of this shape:
{"labs":[{"test":"POTASYUM (ACİL)","key":"potassium","value":"4.38","unit":"mmol/L","ref":"3.6 - 5.2","prev":"6.91 / 5.84","sample":"serum","img":1,"unsure":false,"flags":[]}],
 "notes":"…","findings":[{"key":"pulmonary_edema","state":"present","quote":"bilateral bazallerde ral"}],
 "age":64,"sex":"E","group":"maintenance_HD","vitals":{"SBP":85,"DBP":50,"HR":118,"RR":28,"SpO2":86,"FiO2":null,"GCS":null},
 "urine":{"ml":null,"hours":null},"weightKg":null,"toxins":[],"hemolysis":false,"sampleTime":null,"identifiersSeen":false}

Lab rules:
- One entry per test row that has a CURRENT result (column "Sonuç"/"Result"). Never take a number from reference ranges ("Normal Değerler", "Referans"), previous results ("Önceki Sonuç"), dates, times, codes or barcodes.
- value: copy exactly as printed (keep decimal comma or point, keep < or >). If you cannot read it with certainty set "unsure": true.
- unit: copy exactly as printed, "" if none.
- key must be one of: potassium, sodium, chloride, calcium, ionized_calcium, magnesium, phosphate, urea, BUN, creatinine, eGFR, glucose, pH, pCO2, pO2, bicarbonate, base_excess, lactate, hemoglobin. Skip all other tests. Potasyum/K/K+/cK+ = potassium; Üre = urea; BUN/Kan üre azotu = BUN; for a label like "ÜRE (SERUM ÜRE AZOTU BUN)" decide from the reference range (upper limit above 30 = urea, otherwise BUN); HCO3/HCO3-/cHCO3/SBC/Bikarbonat = bicarbonate; BE/ABE/SBE/Baz açığı = base_excess; Laktat/Lac = lactate; Kreatinin/Crea/Cr = creatinine.
- sample: "arterial" or "venous" for blood gas when the report says arteriyel/AKG or venöz/VKG; "serum" for biochemistry; otherwise "unknown". img: 1-based image number.
- flags (optional list, only when printed next to that result): "hemolysis" (hemolizli), "unverified" (doğrulanmamış), "stale" (eski / güncel değil), "pretreatment" (tedavi öncesi örnek), "other_patient" (the document is marked as not belonging to this patient).

Notes and findings rules:
- notes: transcribe ALL free-text clinical text verbatim in the original Turkish (complaints, history, exam, ECG comment, vitals, treatments given and the response, urine output, dialysis schedule). Keep negations ("yok", "saptanmadı", "-") and uncertainty ("şüphesi", "?") exactly. Replace personal identifiers (patient or staff names, TC kimlik no, protocol/file numbers, phone, address, birth date) with [X]. Do not copy lab table rows into notes.
- findings: only what the notes state explicitly; never infer from lab values. state: "present", "absent" (explicitly negated: "yok", "saptanmadı", "-"), "not_documented" (the text only says it was not recorded: "kaydedilmemiş", "kaydı yok", "belirtilmemiş" — this is NOT "absent"), "unknown" (the text says it is unknown or was not assessed: "bilinmiyor", "bilgi eksik") or "possible" (suspected, "?", "şüphesi", "ekarte edilmeli"). quote: the shortest exact phrase (de-identified). Allowed keys:
${keys}
- Other fields only if stated, otherwise null. group: AKI | AKI_on_CKD | maintenance_HD | advanced_CKD | peritoneal_dialysis | transplant | pregnancy (maintenance_HD when the patient is on regular hemodialysis). FiO2 as a fraction 0-1. toxins: substance names when poisoning/overdose is mentioned. hemolysis: true only if the report says the sample is hemolysed. identifiersSeen: true if any image showed personal identifiers.`;
  }
  // Uzun ekran görüntülerini üst üste binen parçalara böl (platform her görseli ~1,2 MP’ye küçültür).
  async function claudeImages(maxCount) {
    const out = [],
      owner = [];
    for (const [i, im] of images.entries()) {
      const c = masked(im, 3000);
      const { width: w, height: h } = c;
      const tileH = Math.round(w * 1.35);
      if (h <= tileH * 1.15) {
        out.push(await toBlob(c, 0.9));
        owner.push(i + 1);
        continue;
      }
      const step = Math.round(tileH * 0.88);
      for (let y = 0; y < h; y += step) {
        const hh = Math.min(tileH, h - y);
        if (hh < tileH * 0.25 && y > 0) break;
        const t = document.createElement('canvas');
        t.width = w;
        t.height = hh;
        t.getContext('2d').drawImage(c, 0, y, w, hh, 0, 0, w, hh);
        out.push(await toBlob(t, 0.9));
        owner.push(i + 1);
        if (y + hh >= h) break;
      }
    }
    if (out.length > maxCount) {
      // Sınır aşıldı: bölmeden gönder
      const whole = [];
      for (const im of images.slice(0, maxCount)) whole.push(await toBlob(masked(im, 3000), 0.9));
      return { blobs: whole, owner: whole.map((_, i) => i + 1), cut: images.length > maxCount };
    }
    return { blobs: out, owner, cut: false };
  }
  const CLAUDE_ERR = {
    not_granted: 'Claude ile okumaya izin verilmedi. Metni Canlı Metin ile yapıştırabilirsiniz.',
    sampling_disabled: 'Bu hesapta Claude ile okuma kullanılamıyor.',
    not_declared: 'Bu sayfa sürümünde Claude ile okuma açık değil.',
    capability_disabled: 'Bu görünümde Claude ile okuma kullanılamıyor.',
    capability_removed: 'Bu uygulama sürümü Claude ile okumayı desteklemiyor.',
    images_unavailable: 'Bu görünümde Claude’a görüntü gönderilemiyor. Metni yapıştırın.',
    rate_limited: 'Kullanım sınırına ulaşıldı. Biraz sonra tekrar deneyin veya metni yapıştırın.',
    session_expired: 'Claude oturumunun süresi doldu; yeniden giriş yapın.',
    image_rejected: 'Görüntü kabul edilmedi (tür veya boyut). Başka bir ekran görüntüsü seçin.',
    refused: 'Claude bu görüntüleri işlemedi. Metni yapıştırmayı deneyin.',
    empty_completion: 'Yanıt boş geldi. Tekrar deneyin.',
    invalid_json: 'Yanıt çözümlenemedi. Tekrar deneyin.',
    upstream_error: 'Bağlantı hatası. Tekrar deneyin.',
  };
  const HIDE = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed', 'images_unavailable'];
  async function readWithClaude() {
    if (!sample || !images.length) return;
    S.pasteText = $('#paste').value;
    busy = new AbortController();
    setBusy(true);
    try {
      const maxCount = imgLimits?.maxCount ?? 5;
      progress('Görüntüler hazırlanıyor…', 0.05);
      const { blobs, owner, cut } = await claudeImages(maxCount);
      progress('Claude okuyor… (ilk kullanımda izin penceresi açılır)', 0.2);
      let got = 0;
      const json = await sample.json(claudePrompt(blobs.length), {
        images: blobs,
        signal: busy.signal,
        modelTier: 'default',
        onText: ({ text }) => {
          got = text.length;
          progress('Yanıt geliyor… ' + got + ' karakter', Math.min(0.95, 0.3 + got / 6000));
        },
      });
      const c = fromClaude(json);
      for (const l of c.labs) l.img = l.img != null ? owner[l.img - 1] ?? null : null;
      const allText = [c.text, S.pasteText].filter(Boolean).join('\n');
      const fromText = extractClinical(allText);
      const doc = docFacts(allText);
      for (const l of c.labs) {
        if (doc.identity) l.foreign = true;
        if (l.key === 'potassium') {
          if (doc.kUnverified) l.unverified = true;
          if (doc.kStale) l.stale = true;
          if (doc.kPretreatment) l.pretreatment = true;
        }
      }
      const notes = [];
      const findings = mergeFindings(mergeFindings({}, c.findings, notes), fromText.findings, notes);
      const extra = S.pasteText ? labsFromText(S.pasteText, 'paste') : [];
      applyExtraction({
        labs: [...c.labs, ...extra],
        findings,
        hints: fromText.hints,
        suspected: { ...fromText.suspected, ...c.suspected },
        age: c.age ?? fromText.age,
        sex: c.sex ?? fromText.sex,
        group: c.group ?? fromText.group,
        groupNote: fromText.notes.find((n) => n.startsWith('KBH')) ?? null,
        vitals: { ...fromText.vitals, ...c.vitals },
        urineMl: c.urineMl ?? fromText.urineMl,
        urineHours: c.urineHours ?? fromText.urineHours,
        weightKg: c.weightKg ?? fromText.weightKg,
        baselineCr: fromText.baselineCr,
        toxins: [...new Set([...c.toxins, ...fromText.toxins])],
        hemolysis: c.hemolysis ?? fromText.hemolysis,
        issues: fromText.issues,
        text: c.text,
        msgs: [
          ...notes,
          ...fromText.notes,
          ...(c.identifiers ? ['Görüntülerde kimlik bilgisi vardı; bir dahaki sefere göndermeden önce karartın.'] : []),
          ...(cut ? [`Bir okumada en çok ${maxCount} görüntü gönderilebiliyor; ilk ${maxCount} görüntü okundu.`] : []),
          ...(c.sampleTime ? ['Numune zamanı (görüntüde): ' + c.sampleTime] : []),
        ],
        engine: 'Claude',
      });
      images.forEach((im) => (im.status = 'Claude okudu'));
      renderThumbs();
      flash(`Claude ${c.labs.length} laboratuvar değeri ve ${Object.keys(findings).length} klinik bulgu çıkardı. Aşağıda kontrol edin.`, 'info');
    } catch (e) {
      if (e?.code === 'cancelled') flash('Okuma durduruldu.', 'info');
      else {
        flash(CLAUDE_ERR[e?.code] ?? 'Claude ile okuma başarısız: ' + (e?.message || e?.code || e), 'warn');
        if (HIDE.includes(e?.code)) hideClaude(CLAUDE_ERR[e.code]);
      }
    } finally {
      setBusy(false);
      progressDone();
    }
  }
  function hideClaude(why) {
    sample = null;
    $('#readClaude').disabled = true;
    $('#claudeSub').textContent = why || 'Bu görünümde kullanılamıyor.';
  }

  // ---------------- telefonda okuma (Tesseract; görüntü cihazdan çıkmaz) ----------------
  async function readOnDevice() {
    if (!images.length || busy) return;
    S.pasteText = $('#paste').value;
    busy = new AbortController();
    setBusy(true);
    try {
      const canvases = images.map((im) => {
        const { width: w, height: h } = im.canvas;
        const k = scaleFor(w, h);
        const c = masked(im);
        if (Math.abs(k - 1) < 0.02) return c;
        const t = document.createElement('canvas');
        t.width = Math.round(w * k);
        t.height = Math.round(h * k);
        const g = t.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(c, 0, 0, t.width, t.height);
        return t;
      });
      const res = await readImages(canvases, (f, t) => progress(t, f), busy.signal);
      const allText = [...res.map((r) => r.lines.join('\n')), S.pasteText].filter((t) => t && t.trim()).join('\n');
      const labs = [];
      res.forEach((r, i) => {
        // Tablo bulunduysa değerler tablo satırlarından okunur (sayfa metni aynı değerleri tekrar etmesin).
        const rows = r.grid.length ? r.grid : r.lines;
        for (const l of labsFromText(rows.join('\n'), 'ocr', allText)) labs.push({ ...l, img: i + 1 });
        images[i].status = r.grid.length ? 'Tablo okundu' : 'Okundu';
      });
      if (S.pasteText.trim()) labs.push(...labsFromText(S.pasteText, 'paste', allText));
      const x = extractClinical(allText);
      applyExtraction({
        labs,
        findings: x.findings,
        hints: x.hints,
        suspected: x.suspected,
        age: x.age, sex: x.sex, group: x.group,
        groupNote: x.notes.find((n) => n.startsWith('KBH')) ?? null,
        vitals: x.vitals, urineMl: x.urineMl, urineHours: x.urineHours, weightKg: x.weightKg, baselineCr: x.baselineCr,
        toxins: x.toxins, hemolysis: x.hemolysis,
        issues: x.issues,
        text: allText,
        msgs: [...x.notes, 'Telefonda okunan değerleri görüntüyle karşılaştırın: yazı tanıma rakamları karıştırabilir.'],
        engine: 'Telefonda okuma',
      });
      renderThumbs();
      flash(`Telefonda ${labs.length} laboratuvar değeri ve ${Object.keys(x.findings).length} klinik bulgu okundu. Değerleri görüntüyle karşılaştırın.`, 'info');
    } catch (e) {
      flash(e?.name === 'AbortError' ? 'Okuma durduruldu.' : 'Telefonda okuma başarısız: ' + (e?.message || e) + ' Metni yapıştırmayı deneyin.', 'warn');
    } finally {
      setBusy(false);
      progressDone();
    }
  }

  // ---------------- yapıştırılan metin (cihazda, ör. iPhone Canlı Metin) ----------------
  function readPasted() {
    const text = S.pasteText;
    const labs = labsFromText(text, 'paste');
    const x = extractClinical(text);
    applyExtraction({
      labs,
      findings: x.findings,
      hints: x.hints,
      suspected: x.suspected,
      age: x.age, sex: x.sex, group: x.group,
      groupNote: x.notes.find((n) => n.startsWith('KBH')) ?? null,
      vitals: x.vitals, urineMl: x.urineMl, urineHours: x.urineHours, weightKg: x.weightKg, baselineCr: x.baselineCr,
      toxins: x.toxins, hemolysis: x.hemolysis,
      issues: x.issues,
      text,
      msgs: [...x.notes, ...(x.identity ? ['Metinde kimlik bilgisi olabilir (ad, TC, protokol no).'] : [])],
      engine: 'Yapıştırılan metin',
    });
    const names = text.split(/\n/).filter((l) => l.trim()).length;
    flash(
      `Metinden ${labs.length} laboratuvar değeri ve ${Object.keys(x.findings).length} klinik bulgu çıkarıldı.` +
        (labs.length === 0 && names > 3 ? ' Tablo sütun sütun kopyalanmış olabilir; laboratuvar için görüntüyü Claude ile okuyun veya değerleri elle girin.' : ''),
      'info',
    );
  }

  function setBusy(on) {
    if (!on) busy = null;
    $('#stop').hidden = !on;
    updateReadButtons();
  }
  function updateReadButtons() {
    $('#readText').disabled = !!busy || !S.pasteText.trim();
    $('#readClaude').disabled = !!busy || !sample || !images.length;
    $('#readDevice').disabled = !!busy || !images.length;
    $('#deviceSub').textContent = images.length ? 'Görüntüler bu telefonda okunur, hiçbir yere gönderilmez. İlk kullanımda okuma dosyaları indirilir.' : 'Önce görüntü ekleyin.';
    if (sample) $('#claudeSub').textContent = images.length ? 'Laboratuvar tablosu ve anamnez birlikte okunur. Görüntü Claude’a gönderilir; ad/TC alanlarını önce karartın.' : 'Önce görüntü ekleyin.';
  }

  // ---------------- çıkarımı forma uygula ----------------
  function applyExtraction(x) {
    S.labs = S.labs.filter((l) => l.src === 'manual' && l.value != null);
    for (const l of x.labs) S.labs.push({ id: nid(), ...l, hemolysis: l.key === 'potassium' && (l.hemolysis || x.hemolysis === true) });
    for (const k of Object.keys(FINDINGS)) {
      if (S.F[k]?.src === 'user') continue;
      const st = findingState(x.findings[k]);
      if (st) S.F[k] = st;
      else delete S.F[k];
    }
    S.hints = x.hints || {};
    S.suspected = x.suspected || {};
    if (x.age != null && S.ageSrc !== 'user') (S.age = x.age), (S.ageSrc = 'auto');
    if (x.sex) S.sex = x.sex;
    if (x.group && S.groupSrc !== 'user') (S.group = x.group), (S.groupSrc = 'auto'), (S.groupNote = x.groupNote);
    for (const [k, v] of Object.entries(x.vitals || {}))
      if (S.vitalsSrc[k] !== 'user') (S.vitals[k] = v), (S.vitalsSrc[k] = 'auto');
    for (const k of ['urineMl', 'urineHours', 'weightKg', 'baselineCr']) if (x[k] != null && S[k + 'Src'] !== 'user') (S[k] = x[k]), (S[k + 'Src'] = 'auto');
    if (x.toxins?.length && !S.toxin) S.toxin = x.toxins.join(', ');
    S.notesText = x.text || '';
    S.msgs = [...new Set(x.msgs || [])];
    S.issues = (x.issues || []).map((i) => ({ ...i, id: nid() }));
    S.engine = x.engine;
    S.readCount++;
    S.confirmed = false;
    $('#confirmBox').checked = false;
    renderAll();
    $('#review').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  // Laboratuvar ve vital bulgulardan otomatik öneriler (hekim onayına tabi). Değişen anahtarları döndürür.
  function labDerived() {
    const before = {};
    for (const [k, f] of Object.entries(S.F))
      if (f.lab && f.src === 'auto') {
        before[k] = f.state + '|' + f.quote;
        if (f.was) S.F[k] = f.was;
        else delete S.F[k];
      }
    const live = { ...S, issues: S.issues.filter((i) => !i.dismissed) };
    for (const [k, d] of Object.entries(derivedFindings(live))) {
      const cur = S.F[k];
      if (cur && !(cur.nd && cur.src === 'auto')) continue; // hekim veya metin kararı önceliklidir
      S.F[k] = { state: d.state, src: 'auto', quote: d.quote, notes: [d.note], lab: true, was: cur };
    }
    const changed = [];
    const keys = new Set([...Object.keys(before), ...Object.entries(S.F).filter(([, f]) => f.lab && f.src === 'auto').map(([k]) => k)]);
    for (const k of keys) {
      const now = S.F[k]?.lab && S.F[k]?.src === 'auto' ? S.F[k].state + '|' + S.F[k].quote : undefined;
      if (now !== before[k]) changed.push(k);
    }
    return changed;
  }

  // ---------------- olgu ve değerlendirme ----------------
  function buildCase() {
    const F = {};
    for (const [k, v] of Object.entries(S.F)) F[k] = v.state;
    return {
      age: S.age,
      group: S.group,
      confirmed: S.confirmed,
      labs: S.labs.filter((l) => l.value != null),
      F,
      suspected: S.suspected,
      vitals: S.vitals,
      urineMl: S.urineMl,
      urineHours: S.urineHours,
      weightKg: S.weightKg,
      baselineCr: S.baselineCr,
      toxin: S.toxin,
      issues: S.issues.filter((i) => !i.dismissed),
    };
  }
  let R = null,
    lastBulk = '';
  function run() {
    for (const k of labDerived()) {
      const row = document.getElementById('fnd-' + k);
      if (row) row.outerHTML = findingRow(k);
    }
    R = evaluate(buildCase());
    const bh = bulkHtml();
    if ($('#bulkBox') && bh !== lastBulk) $('#bulkBox').innerHTML = lastBulk = bh;
    renderStrip();
    renderResult();
    renderDock();
    try {
      window.claude?.hot?.snapshot?.(snapshot);
    } catch {}
  }

  // ---------------- çizim: hasta, lab, vital ----------------
  const hasData = () => S.readCount > 0 || S.labs.some((l) => l.value != null) || Object.keys(S.F).length > 0;
  function renderAll() {
    $('#review').hidden = !hasData() && !S.manual;
    $('#result').hidden = $('#review').hidden;
    $('#dock').hidden = $('#review').hidden;
    labDerived();
    renderMsgs();
    renderPatient();
    renderLabs();
    renderVitals();
    renderFindings();
    $('#textOut').textContent = S.notesText || '— (serbest metin okunmadı)';
    $('#textBox').hidden = !S.notesText;
    run();
  }
  function renderMsgs() {
    $('#msgs').innerHTML =
      S.issues
        .filter((i) => !i.dismissed)
        .map(
          (i) => `<div class="alert"><b>Veri sorunu.</b> ${esc(i.text)}${i.quote ? `<div class="ev">“${esc(i.quote)}”</div>` : ''}
          <div class="acts"><button class="btn" type="button" data-act="issue-ok" data-i="${i.id}">Kontrol ettim, sorun yok</button></div></div>`,
        )
        .join('') + S.msgs.map((m) => `<div class="alert warn">${esc(m)}</div>`).join('');
  }
  const fld = (id, label, value, opts = '') =>
    `<div class="fld ${opts.includes('auto') ? 'auto' : ''}"><label for="${id}">${label}</label><input id="${id}" inputmode="decimal" autocomplete="off" value="${esc(value ?? '')}"></div>`;
  function renderPatient() {
    $('#patient').innerHTML = `<h3 style="margin:0 0 10px">Hasta</h3>
      <div class="row">
        ${fld('f-age', 'Yaş', S.age, S.ageSrc === 'auto' ? 'auto' : '')}
        <div class="fld ${S.groupSrc === 'auto' ? 'auto' : ''}" style="grid-column:span 2"><label for="f-group">Klinik grup</label>
          <select id="f-group">${Object.entries(GROUPS).map(([k, v]) => `<option value="${k}" ${S.group === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      </div>
      <div class="row" style="margin-top:10px">
        ${fld('f-weightKg', 'Kilo (kg)', S.weightKg, S.weightKgSrc === 'auto' ? 'auto' : '')}
        ${fld('f-baselineCr', 'Bazal kreatinin (mg/dL)', S.baselineCr, S.baselineCrSrc === 'auto' ? 'auto' : '')}
      </div>
      ${S.groupNote ? `<p class="note">${esc(S.groupNote)}</p>` : ''}
      ${S.group === 'unknown' ? '<p class="note">Grup seçilmeden diyaliz değerlendirmesi “veri yetersiz” kalır.</p>' : ''}`;
  }
  function unitOptions(key, unit) {
    const a = ANALYTES[key];
    const list = [...a.units];
    if (unit && !list.includes(unit)) list.push(unit);
    return list.map((u) => `<option ${u === (unit || a.def) ? 'selected' : ''}>${esc(u)}</option>`).join('');
  }
  function ensureKeyRows() {
    for (const k of KEY_ANALYTES) if (!S.labs.some((l) => l.key === k)) S.labs.push({ id: nid(), key: k, value: null, raw: '', unit: ANALYTES[k].def, src: 'empty' });
  }
  function labRow(l) {
    const a = ANALYTES[l.key];
    const auto = l.src && !['manual', 'empty'].includes(l.src);
    const bad = l.raw && l.value == null;
    const tags = [
      auto ? `<span class="tag a">${l.src === 'claude' ? 'Claude' : l.src === 'ocr' ? 'Telefon' : 'Metin'}${l.img ? ' · G' + l.img : ''}</span>` : '',
      l.unitAssumed ? '<span class="tag y">birim varsayıldı</span>' : '',
      l.hemolysis ? '<span class="tag r">hemoliz</span>' : '',
      l.stale ? '<span class="tag r">eski</span>' : '',
      l.unverified ? '<span class="tag r">doğrulanmadı</span>' : '',
      l.foreign ? '<span class="tag r">başka belge</span>' : '',
      l.pretreatment ? '<span class="tag y">tedavi öncesi</span>' : '',
      l.sample && l.sample !== 'unknown' && l.sample !== 'serum' ? `<span class="tag">${l.sample === 'arterial' ? 'arter' : 'ven'}</span>` : '',
      l.value != null && !plaus(l) ? '<span class="tag r">olağan dışı</span>' : '',
    ].join('');
    const meta = [l.line && `Kaynak: “${esc(l.line)}”`, l.ref && `Ref: ${esc(l.ref)}`, l.prev && `Önceki: ${esc(l.prev)}`, l.note && esc(l.note)].filter(Boolean).join(' · ');
    return `<div class="lab ${auto ? 'auto' : ''} ${bad ? 'bad' : ''}" data-id="${l.id}">
      <div class="lab-main">
        <span class="ln">${esc(a.tr)}</span>
        <input data-f="raw" inputmode="decimal" autocomplete="off" aria-label="${esc(a.tr)} değeri" placeholder="değer" value="${esc(l.raw ?? '')}">
        ${l.key === 'pH' ? '<span class="un">birimsiz</span>' : `<select data-f="unit" aria-label="${esc(a.tr)} birimi">${unitOptions(l.key, l.unit)}</select>`}
        <button class="more" type="button" data-act="lab-more" aria-label="${esc(a.tr)} seçenekleri">⋯</button>
      </div>
      ${tags || meta ? `<div class="meta">${tags}${meta}</div>` : ''}
      <div class="opts" ${l.open ? '' : 'hidden'}>
        <div class="fld" style="flex:1 1 100%"><label>Test türü</label><select data-f="key" aria-label="Test türü">${Object.entries(ANALYTES).map(([k, v]) => `<option value="${k}" ${k === l.key ? 'selected' : ''}>${v.tr}</option>`).join('')}</select></div>
        ${l.key === 'potassium' ? `<button type="button" data-act="lab-hem" aria-pressed="${!!l.hemolysis}">Hemolizli numune</button>` : ''}
        <button type="button" data-act="lab-stale" aria-pressed="${!!l.stale}">Eski / güncel değil</button>
        <button type="button" data-act="lab-unv" aria-pressed="${!!l.unverified}">Doğrulanmadı</button>
        <button type="button" data-act="lab-for" aria-pressed="${!!l.foreign}">Hastaya ait değil</button>
        ${l.key === 'potassium' ? `<button type="button" data-act="lab-pre" aria-pressed="${!!l.pretreatment}">Tedavi öncesi</button>` : ''}
        <button type="button" data-act="lab-del">Sil</button>
      </div></div>`;
  }
  const plaus = (l) => {
    const v = toDefault(l.key, l.value, l.unit || ANALYTES[l.key].def);
    return v != null && v >= ANALYTES[l.key].range[0] && v <= ANALYTES[l.key].range[1];
  };
  function renderLabs() {
    ensureKeyRows();
    const order = Object.keys(ANALYTES);
    S.labs.sort((x, y) => order.indexOf(x.key) - order.indexOf(y.key));
    $('#labs').innerHTML = `<h3 style="margin:0 0 6px">Laboratuvar</h3>
      ${S.labs.map(labRow).join('')}
      <div class="acts" style="margin-top:8px"><button class="btn" type="button" data-act="lab-add">+ Test ekle</button></div>`;
  }
  function renderVitals() {
    const V = S.vitals,
      a = (k) => (S.vitalsSrc[k] === 'auto' ? 'auto' : '');
    $('#vitals').innerHTML = `<h3 style="margin:0 0 10px">Vital bulgular ve idrar</h3>
      <div class="row4">
        ${fld('v-SBP', 'Sist. TA', V.SBP, a('SBP'))}${fld('v-DBP', 'Diyast. TA', V.DBP, a('DBP'))}
        ${fld('v-HR', 'Nabız', V.HR, a('HR'))}${fld('v-RR', 'Solunum', V.RR, a('RR'))}
        ${fld('v-SpO2', 'SpO₂ %', V.SpO2, a('SpO2'))}${fld('v-FiO2', 'FiO₂', V.FiO2, a('FiO2'))}
        ${fld('f-urineMl', 'İdrar mL', S.urineMl, S.urineMlSrc === 'auto' ? 'auto' : '')}${fld('f-urineHours', 'Süre (sa)', S.urineHours, S.urineHoursSrc === 'auto' ? 'auto' : '')}
      </div>
      <p class="note">Sistolik TA &lt;90 instabilite, idrar &lt;0,5 mL/kg/sa (≥6 sa) oligüri olarak önerilir; onay sizdedir.</p>`;
  }

  // ---------------- çizim: AEIOU bulguları ----------------
  const PGROUPS = [
    ['E', 'Elektrolit — hiperkalemi'],
    ['A', 'Asidoz'],
    ['O', 'Volüm yükü ve idrar'],
    ['U', 'Üremi'],
    ['I', 'İntoksikasyon'],
    ['G', 'Genel'],
  ];
  function pillarValue(p) {
    const v = R?.values ?? {};
    const show = (k, d = 2) => (v[k] ? `${ANALYTES[k].short} ${fmt(v[k].value, d)}` : null);
    if (p === 'E') return show('potassium');
    if (p === 'A') return [show('pH'), show('bicarbonate', 1)].filter(Boolean).join(' · ');
    if (p === 'U') return [show('BUN', 0), show('creatinine')].filter(Boolean).join(' · ');
    if (p === 'O') return S.vitals.SpO2 != null ? 'SpO₂ %' + S.vitals.SpO2 : '';
    return '';
  }
  function findingRow(k) {
    const d = FINDINGS[k];
    const f = S.F[k];
    const st = f?.state ?? 'unknown';
    const tri = ['present', 'absent', 'unknown']
      .map((v) => `<button type="button" data-v="${v}" aria-pressed="${st === v}">${v === 'present' ? 'Var' : v === 'absent' ? 'Yok' : '?'}</button>`)
      .join('');
    const ev = f?.quote ? `<div class="ev">“${esc(f.quote)}”${f.src === 'auto' ? ' · <b>otomatik</b>' : ''}${f.notes?.length ? ' · ' + esc(f.notes.join(' ')) : ''}</div>` : '';
    const sus = S.suspected[k] && st === 'unknown' ? `<div class="ev hint">Şüphe: “${esc(S.suspected[k])}” — değerlendirip Var/Yok seçin.</div>` : '';
    const hints = (S.hints[k] || []).filter((h) => !f?.quote || !f.quote.includes(h)).map((h) => `<div class="ev hint">İpucu: “${esc(h)}”</div>`).join('');
    const tox = k === 'toxin_suspicion' && st === 'present' ? `<div class="fld" style="margin-top:8px"><label for="f-toxin">Madde</label><input id="f-toxin" value="${esc(S.toxin)}" autocomplete="off"></div>` : '';
    return `<div class="fnd ${f?.src === 'auto' ? 'auto' : ''}" data-k="${k}" id="fnd-${k}">
      <div class="fh"><span class="fn">${esc(d.tr)}</span><span class="tri" role="group" aria-label="${esc(d.tr)}">${tri}</span></div>
      ${d.help ? `<div class="help">${esc(d.help)}</div>` : ''}${ev}${sus}${hints}${tox}</div>`;
  }
  // Toplu “Yok”: ipucu, şüphe veya laboratuvar kanıtı olan bulgular hariç (bunlar tek tek değerlendirilir).
  function acidLabs() {
    const v = R?.values ?? {};
    return v.pH && v.bicarbonate && v.pH.value < 7.35 && v.bicarbonate.value < 22;
  }
  function bulkEligible() {
    return bulkKeys(S, R);
  }
  function bulkHtml() {
    const all = CORE.filter((k) => (S.F[k]?.state ?? 'unknown') === 'unknown').length;
    const n = bulkEligible().length;
    if (!all) return '<span class="mut small">Tüm çekirdek bulgular değerlendirildi.</span>';
    const rest = all - n;
    return (
      (n
        ? `<button class="btn" type="button" data-act="bulk">Kalan ${n} bilinmeyen / kaydedilmemiş bulguyu “Yok” yap</button>
           <div id="bulkAsk" hidden class="alert info">Değerlendirmediğiniz bulguyu “Yok” yapmayın. ${n} bulgu “Yok” olacak.
           <div class="acts"><button class="btn solid" type="button" data-act="bulk-yes">Değerlendirdim, “Yok” yap</button><button class="btn" type="button" data-act="bulk-no">Vazgeç</button></div></div>`
        : '') + (rest ? `<p class="note">${rest} bulguda metin ipucu, şüphe, “bilinmiyor” ifadesi veya laboratuvar kanıtı var; bunları tek tek seçin.</p>` : '')
    );
  }
  function renderFindings() {
    $('#findings').innerHTML =
      PGROUPS.map(
        ([p, title]) => `<div class="pillar"><div class="ph"><b>${p === 'G' ? '+' : p}</b><span class="t">${title}</span><span class="v" data-pv="${p}">${esc(pillarValue(p))}</span></div>
        ${Object.keys(FINDINGS).filter((k) => FINDINGS[k].p === p).map(findingRow).join('')}</div>`,
      ).join('') +
      `<div class="card" id="bulkBox">${(lastBulk = bulkHtml())}</div>`;
  }

  // ---------------- çizim: sonuç ----------------
  const LEVEL = { potential: 'Olası acil diyaliz kriteri', urgent: 'Acil klinik uyarı', priority: 'Uzman değerlendirmesi' };
  const STATUS = { crit: 'Kriter', warn: 'Dikkat', ok: 'Uygun', todo: 'Kontrol', unk: 'Veri yok' };
  function renderStrip() {
    for (const t of document.querySelectorAll('#strip .tile')) {
      const s = R?.stage === 'final' ? R.aeiou[t.dataset.p] || 'unk' : 'unk';
      t.className = 'tile ' + (s === 'unk' || s === 'todo' ? '' : s);
      t.querySelector('i').textContent = R?.stage === 'final' ? STATUS[s] : '—';
    }
    for (const el of document.querySelectorAll('[data-pv]')) el.textContent = pillarValue(el.dataset.pv);
  }
  function srcLinks(list) {
    return `<div class="src">Kaynak: ${list.map((s) => `<a href="${SOURCES[s].url}" target="_blank" rel="noopener" title="${esc(SOURCES[s].name)}">${esc(SOURCES[s].short)}</a>`).join('')}</div>`;
  }
  function renderResult() {
    if (!R) return;
    const t = RRT_TEXT[R.rrt];
    const crit = R.critical.map((c) => `<div class="alert">${esc(c)}</div>`).join('');
    if (R.stage === 'pending') {
      $('#resultBody').innerHTML = `<div class="res PENDING"><h3>${t.t}</h3><p>${t.s}</p></div>${crit}
        <div class="acts"><button class="btn solid" type="button" data-act="go-confirm">Onay kutusuna git</button></div>`;
      return;
    }
    const order = { potential: 0, urgent: 1, priority: 2 };
    const flags = [...R.flags].sort((a, b) => order[a.level] - order[b.level]);
    const why = flags.length
      ? `<ul class="why">${flags
          .map(
            (f) => `<li class="${f.level}"><div class="lvl ${f.level}">${LEVEL[f.level]} · ${esc(f.ruleName)}</div><b>${esc(f.title)}</b>
            ${f.evidence.length ? `<ul>${f.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}${srcLinks(f.src)}</li>`,
          )
          .join('')}</ul>`
      : '';
    const miss = R.missing.length
      ? `<div class="card"><h3 style="margin:0 0 6px">Eksik / değerlendirilmemiş (${R.missing.length})</h3><ul class="miss">${R.missing
          .map((m) => `<li><button type="button" data-goto="${m.key}">${esc(m.text)}</button></li>`)
          .join('')}</ul>${R.rrt === 'INSUFFICIENT' ? '<p class="note">Bunlar tamamlanmadan “kriter yok” sonucu verilmez.</p>' : ''}</div>`
      : '';
    const pend = R.pending?.length
      ? `<div class="alert info"><b>Tedavi yanıtını belirtin:</b> ${R.pending.map((p) => `<button type="button" class="linkish" data-goto="${p.key}" style="border:0;background:none;text-decoration:underline;color:inherit;padding:2px 4px;font-size:15px">${esc(p.text)}</button>`).join(' ')}</div>`
      : '';
    const warns = R.warnings.map((w) => `<div class="alert warn">${esc(w.text)}</div>`).join('');
    const info = R.info.map((i) => `<div class="alert info"><b>${esc(i.title)}.</b> ${esc(i.text)}${srcLinks(i.src)}</div>`).join('');
    const extra =
      R.rrt === 'POTENTIAL'
        ? '<p class="note">Karar öncesi: hasta/aile tercihleri ve bakım hedefleri, damar yolu, hemodinami ve modaliteyi nefroloji/yoğun bakım ile birlikte değerlendirin.</p>'
        : R.rrt === 'OUT_OF_SCOPE' && S.F.toxin_suspicion?.state === 'present'
          ? `<p class="note">Zehirlenmede diyaliz kararı maddeye özgüdür: <a href="${SOURCES.S6.url}" target="_blank" rel="noopener">EXTRIP önerileri</a>; Ulusal Zehir Danışma Merkezi (UZEM) 114.</p>`
          : '';
    $('#resultBody').innerHTML = `<div class="res ${R.rrt}"><h3>${t.t}</h3><p>${t.s}</p><div class="u">Klinik aciliyet: ${URGENCY_TEXT[R.urgency]}</div></div>
      ${crit}${extra}${why}${pend}${warns}${miss}${info}
      <div class="acts"><button class="btn solid" type="button" data-act="copy">Özeti kopyala</button><button class="btn" type="button" data-act="new">Yeni hasta</button></div>
      <div id="copyOut"></div>
      <details class="card" style="margin-top:14px"><summary>Kaynaklar ve kurallar</summary><ul class="refs">${Object.entries(SOURCES)
        .map(([k, s]) => `<li>${k}: <a href="${s.url}" target="_blank" rel="noopener">${esc(s.name)}</a></li>`)
        .join('')}</ul>
        <p class="small mut">Acil kriter: hayatı tehdit eden veya medikal tedaviye dirençli hiperkalemi (K ≥6,0 + direnç, ya da hekim kararı), idame HD + K ≥6,5; hayatı tehdit eden/dirençli metabolik asidoz; hayatı tehdit eden/diüretiğe dirençli volüm yükü; üremik perikardit veya ensefalopati. pH ≤7,20 / HCO₃ ≤12, K 6,0–6,4, oligüri, süren ABH, ileri KBH ve ABH’de BUN >112 mg/dL (üre >40 mmol/L) uzman değerlendirmesi sinyalidir. Yüksek üre/kreatinin tek başına acil kriter değildir.</p></details>`;
  }
  function renderDock() {
    if (!R) return;
    const color = { POTENTIAL: 'var(--crit)', SPECIALIST: 'var(--warn)', NO_CRITERION: 'var(--ok)', OUT_OF_SCOPE: '#6b4fc0', INSUFFICIENT: 'var(--unk)', PENDING: 'var(--unk)' }[R.rrt];
    $('#dockDot').style.background = color;
    $('#dockText').textContent = R.stage === 'pending' ? (R.critical.length ? 'Olası kritik değer — onay bekleniyor' : 'Onay bekleniyor') : RRT_TEXT[R.rrt].t;
  }
  function summaryText() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const v = R.values;
    const labs = Object.keys(ANALYTES)
      .filter((k) => v[k])
      .map((k) => `${ANALYTES[k].short} ${fmt(v[k].value, k === 'pH' ? 2 : 2)}${ANALYTES[k].def !== '—' ? ' ' + ANALYTES[k].def : ''}${v[k].derived ? ' (üreden)' : ''}`)
      .join('; ');
    const ae = Object.entries(R.aeiou).map(([k, s]) => `${k} ${STATUS[s].toLowerCase()}`).join(' · ');
    const lines = [
      `DİYALİZ KARAR DESTEK ÖZETİ (${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())})`,
      `Sonuç: ${RRT_TEXT[R.rrt].t} · Klinik aciliyet: ${URGENCY_TEXT[R.urgency]}`,
      `Hasta: ${S.age ?? '?'} yaş, ${GROUPS[S.group]}`,
      labs && `Lab: ${labs}`,
      `AEIOU: ${ae}`,
      R.flags.length && 'Gerekçeler:',
      ...R.flags.map((f) => `- ${f.title}${f.evidence.length ? ': ' + f.evidence.join('; ') : ''}`),
      R.critical.length && 'Kritik uyarı: ' + R.critical.join(' '),
      R.missing.length && 'Eksik: ' + R.missing.map((m) => m.text).join(', '),
      S.issues.some((i) => !i.dismissed) && 'Veri sorunu: ' + S.issues.filter((i) => !i.dismissed).map((i) => i.text).join(' '),
      'Not: Karar destek çıktısıdır; klinik değerlendirmenin yerini almaz. Kurallar: KDIGO 2012, NICE NG148, UKKA 2026, SRLF-GFRUP 2025, Meersch-Dini 2026, CSCCM 2026, STARRT-AKI, AKIKI 2.',
    ];
    return lines.filter(Boolean).join('\n');
  }

  // ---------------- olaylar ----------------
  $('#file').addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    await addFiles(files);
  });
  $('#thumbs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.closest('.th').dataset.id;
    const im = images.find((x) => x.id === id);
    if (b.dataset.act === 'mask') openMask(im);
    if (b.dataset.act === 'del') {
      images = images.filter((x) => x.id !== id);
      renderThumbs();
    }
  });
  $('#paste').addEventListener(
    'input',
    debounce((e) => {
      S.pasteText = e.target.value;
      updateReadButtons();
    }, 150),
  );
  $('#readClaude').onclick = readWithClaude;
  $('#readDevice').onclick = readOnDevice;
  $('#readText').onclick = () => {
    S.pasteText = $('#paste').value;
    if (!S.pasteText.trim()) return flash('Önce metni yapıştırın.', 'warn');
    readPasted();
  };
  $('#confirmBox').addEventListener('change', (e) => {
    S.confirmed = e.target.checked;
    run();
    if (S.confirmed) $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#dockGo').onclick = () => $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });

  const numField = (raw) => {
    const n = readNumber(String(raw).replace(/\s/g, ''));
    return n && !n.cmp ? n.value : null;
  };
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'f-age') (S.age = numField(t.value)), (S.ageSrc = 'user');
    else if (t.id === 'f-weightKg') (S.weightKg = numField(t.value)), (S.weightKgSrc = 'user');
    else if (t.id === 'f-baselineCr') (S.baselineCr = numField(t.value)), (S.baselineCrSrc = 'user');
    else if (t.id === 'f-urineMl') (S.urineMl = numField(t.value)), (S.urineMlSrc = 'user');
    else if (t.id === 'f-urineHours') (S.urineHours = numField(t.value)), (S.urineHoursSrc = 'user');
    else if (t.id === 'f-toxin') S.toxin = t.value;
    else if (t.id?.startsWith('v-')) {
      const k = t.id.slice(2);
      let n = numField(t.value);
      if (k === 'FiO2' && n > 1) n = n / 100;
      S.vitals[k] = n;
      S.vitalsSrc[k] = 'user';
    } else if (t.dataset.f === 'raw') {
      const l = S.labs.find((x) => x.id === t.closest('.lab').dataset.id);
      l.raw = t.value;
      l.value = numField(t.value);
      if (l.src === 'empty') l.src = 'manual';
      t.closest('.lab').classList.toggle('bad', !!t.value && l.value == null);
    } else return;
    run();
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'f-group') {
      S.group = t.value;
      S.groupSrc = 'user';
      renderPatient();
      run();
      return;
    }
    if (t.dataset.f === 'key' || t.dataset.f === 'unit') {
      const l = S.labs.find((x) => x.id === t.closest('.lab').dataset.id);
      if (t.dataset.f === 'key') {
        l.key = t.value;
        l.unit = ANALYTES[l.key].def;
        l.open = false;
      } else l.unit = t.value;
      l.unitAssumed = false;
      if (l.src === 'empty') l.src = 'manual';
      renderLabs();
      run();
    }
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.act;
    const tri = b.closest('.tri');
    if (tri) {
      const k = b.closest('.fnd').dataset.k;
      const v = b.dataset.v;
      const prev = S.F[k] || {};
      S.F[k] = { ...prev, state: v, src: 'user', nd: v === 'unknown' && prev.nd, notes: prev.nd ? [] : prev.notes };
      if (v === 'unknown' && !S.F[k].quote) delete S.F[k];
      const row = b.closest('.fnd');
      row.outerHTML = findingRow(k);
      refreshBulk();
      run();
      return;
    }
    if (b.dataset.goto) {
      const k = b.dataset.goto;
      const el = document.getElementById('fnd-' + k) || (k === 'group' ? $('#f-group') : k === 'age' ? $('#f-age') : document.querySelector(`.lab [aria-label^="${ANALYTES[k]?.tr ?? '§'}"]`));
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus?.({ preventScroll: true });
      return;
    }
    const lab = b.closest('.lab');
    const l = lab && S.labs.find((x) => x.id === lab.dataset.id);
    if (act === 'lab-more') {
      l.open = !l.open;
      lab.querySelector('.opts').hidden = !l.open;
    }
    else if (act === 'lab-hem') (l.hemolysis = !l.hemolysis), renderLabs(), run();
    else if (act === 'lab-stale') (l.stale = !l.stale), renderLabs(), run();
    else if (act === 'lab-unv') (l.unverified = !l.unverified), renderLabs(), run();
    else if (act === 'lab-for') (l.foreign = !l.foreign), renderLabs(), run();
    else if (act === 'lab-pre') (l.pretreatment = !l.pretreatment), renderLabs(), run();
    else if (act === 'lab-del') (S.labs = S.labs.filter((x) => x !== l)), renderLabs(), run();
    else if (act === 'lab-add') {
      const id = nid();
      S.labs.push({ id, key: 'creatinine', value: null, raw: '', unit: 'mg/dL', src: 'manual', open: true });
      renderLabs();
      document.querySelector(`.lab[data-id="${id}"] select[data-f=key]`)?.focus();
    } else if (act === 'manual') {
      S.manual = true;
      renderAll();
      $('#review').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (act === 'bulk') $('#bulkAsk').hidden = false;
    else if (act === 'bulk-no') $('#bulkAsk').hidden = true;
    else if (act === 'issue-ok') {
      const it = S.issues.find((i) => i.id === b.dataset.i);
      if (it) it.dismissed = true;
      renderMsgs();
      run();
    } else if (act === 'bulk-yes') {
      for (const k of bulkEligible()) S.F[k] = { ...(S.F[k] || {}), state: 'absent', src: 'user', nd: false, notes: [] };
      renderFindings();
      run();
    } else if (act === 'go-confirm') $('#confirmBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
    else if (act === 'copy') {
      const text = summaryText();
      const show = () => {
        $('#copyOut').innerHTML = '<p class="note">Kopyalanamadı; metni seçip kopyalayın:</p><textarea readonly></textarea>';
        $('#copyOut textarea').value = text;
      };
      try {
        navigator.clipboard.writeText(text).then(() => ($('#copyOut').innerHTML = '<p class="note">Özet panoya kopyalandı (kimlik bilgisi içermez).</p>'), show);
      } catch {
        show();
      }
    } else if (act === 'new' || b.id === 'newCase') {
      $('#newConfirm').hidden = false;
      $('#newConfirm').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (act === 'new-no') $('#newConfirm').hidden = true;
    else if (act === 'new-yes') reset();
  });
  function refreshBulk() {
    $('#bulkBox').innerHTML = lastBulk = bulkHtml();
  }
  function reset() {
    busy?.abort();
    S = blank();
    images = [];
    $('#paste').value = '';
    $('#confirmBox').checked = false;
    $('#readMsg').innerHTML = '';
    $('#newConfirm').hidden = true;
    renderThumbs();
    renderAll();
    scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------------- başlangıç ----------------
  function start(data) {
    if (data && typeof data === 'object' && data.labs) {
      S = { ...blank(), ...data };
      $('#paste').value = S.pasteText || '';
      $('#confirmBox').checked = !!S.confirmed;
    }
    $('#ver').textContent = 'Sürüm ' + VERSION;
    renderThumbs();
    renderAll();
  }
  const hot = window.claude?.hot;
  hot?.ready ? hot.ready(start) : start(hot?.data ?? {});

  (async () => {
    try {
      const s = await window.claude?.use?.('sample');
      if (!s) return hideClaude('Bu görünümde kullanılamıyor: sayfayı Claude uygulamasında açın veya metni yapıştırın.');
      const lim = await s.limits().catch(() => null);
      if (!lim?.images) return hideClaude('Bu görünümde Claude’a görüntü gönderilemiyor. Metni yapıştırın.');
      sample = s;
      imgLimits = lim.images;
      updateReadButtons();
    } catch {
      hideClaude('Bu görünümde kullanılamıyor. Metni yapıştırın.');
    }
  })();
  if (!window.claude?.use) {
    // Claude dışında (ör. GitHub Pages): görüntüler telefonda okunur.
    sample = null;
    $('#readClaude').hidden = true;
    $('#readDevice').hidden = false;
    $('#privacy').textContent = 'Görüntüler ve metin yalnızca bu cihazda işlenir; hiçbir sunucuya gönderilmez.';
    updateReadButtons();
    // Ana ekrana eklenebilir uygulama: simge ve bildirim dosyası yalnız bu sürümde var.
    for (const [rel, href] of [['manifest', 'manifest.webmanifest'], ['apple-touch-icon', 'icons/apple-touch-icon.png']]) {
      const link = document.createElement('link');
      link.rel = rel;
      link.href = href;
      document.head.append(link);
    }
    if ('serviceWorker' in navigator && window.isSecureContext)
      navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
