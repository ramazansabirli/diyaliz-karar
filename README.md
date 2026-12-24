# Diyaliz kararı (araştırma sürümü)

Acil serviste akut diyaliz (renal replasman tedavisi, RRT) gereksinimini değerlendirmek için karar destek aracı. Laboratuvar ve anamnez ekran görüntülerini telefonda okur ya da yapıştırılan metni ayrıştırır. Hekim okunan değerleri onayladıktan sonra AEIOU ölçütlerini (asidoz, elektrolit, intoksikasyon, volüm yükü, üremi) kılavuz eşikleriyle değerlendirir.

**Uyarı.** Araştırma amaçlıdır. Klinik olarak doğrulanmamıştır ve tıbbi cihaz olarak onaylı değildir. Klinik değerlendirmenin, nefroloji veya yoğun bakım görüşünün ve kurum protokolünün yerini almaz. Acil tedaviyi geciktirmeyin.

## Kullanım

- Sayfa (GitHub Pages açıldıktan sonra): https://ramazansabirli.github.io/diyaliz-karar/
- iPhone'da Safari ile açın, **Paylaş → Ana Ekrana Ekle**. İlk açılıştan sonra internet olmadan da çalışır.
- Akış: görüntü ekle → **Telefonda oku** (ya da metni yapıştır) → değerleri ve bulguları kontrol et → onay kutusunu işaretle → sonuç.
- Denemek için sentetik görüntüler: `docs/ornekler/`.

## Gizlilik

Sunucu yoktur. Görüntüler, okunan metin ve hasta verileri yalnızca kullanılan cihazda işlenir ve sayfa kapanınca silinir. Yazı tanıma (Tesseract) tarayıcıda çalışır; ilk kullanımda okuma dosyaları (sıkıştırılmış olarak yaklaşık 6 MB) indirilir ve cihazda saklanır. GitHub, Pages sitelerini ziyaret edenlerin IP adresini güvenlik amacıyla kaydeder.

Sayfa arama motorlarına kapalıdır (`noindex`), ancak bağlantıyı bilen herkes açabilir.

## Nasıl karar veriyor

- Kurallar DialysisAI v0.2 taslağından türetildi ve 24.12.2026'da güncel kılavuzlarla güncellendi: KDIGO 2012, NICE NG148, UKKA hiperkalemi kılavuzu (Temmuz 2026), SRLF-GFRUP 2025, Meersch-Dini ve ark. 2026, Çin Yoğun Bakım Derneği 2026, STARRT-AKI, AKIKI 2, BICARICU-2, EXTRIP. KDIGO 2026 ABH/ABD kılavuzu henüz taslak olduğu için yalnız bilgi notu olarak geçer. Her uyarının yanında kaynağı gösterilir; değişiklikler `DEGISIKLIKLER.md` dosyasında.
- Eksik bilgi olumsuz sonuç sayılmaz: “kaydedilmemiş / kaydı yok” yazan bulgu “yok” değil, “kayıtta yok” olarak gösterilir ve hekim onaylamadan “acil kriter yok” sonucu verilmez.
- Doğrulanmamış, eski (güncel olmayan) ya da başka hastaya ait olduğu belirtilen değerler karar için kullanılmaz; kritik düzeydeyse ayrıca uyarı verilir.
- Makine öğrenmesi modeli içermez. Sentetik veriyle eğitilen model, görmediği senaryo türlerinde başarısız olduğu için eklenmedi (`degerlendirme/REPORT.md`). Gerçek yoğun bakım verisiyle (eICU-CRD, MIMIC-IV) kural sınaması ve deneysel model eğitimi için betikler: `tools/veri/`.

## Sınama

- `npm test`: 76 birim testi (Node.js 22).
- 5000 olguluk sentetik veri setiyle değerlendirme: `degerlendirme/` (rapor, şekil, tablolar). Veri seti depoda yoktur. Koşturucu: `tools/run_dataset.mjs`.
- Tarayıcı denemesi (telefon boyutu, metin yapıştırma ve telefonda okuma): `tools/e2e_v12.py`.
- Gerçek veri: `tools/veri/README.md`.

## Geliştirme

- `docs/`: sitenin kendisi (GitHub Pages kaynağı: `main` dalı, `/docs` klasörü).
  - `engine.js` karar kuralları, `parse.js` metin ayrıştırma, `pipeline.js` metinden karara akış, `app.js` arayüz, `ocr.js` + `ocr-worker.js` telefonda yazı tanıma.
- Yazı tanıma işçisini yeniden üretmek: `npm install && npm run build:worker`. Tablo okuma kodu (`src/ocr/`) DialysisAI projesinden alınmıştır.
- Yeni sürüm yayımlarken `docs/sw.js` içindeki `CACHE` adını değiştirin; yoksa telefonlar eski dosyaları önbellekten gösterebilir.

## Lisans

Bu depodaki kod için henüz lisans belirlenmedi (tüm hakları saklıdır). Üçüncü taraf bileşenler için `NOTICE.md` dosyasına bakın.
