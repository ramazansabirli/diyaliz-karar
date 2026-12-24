# Gerçek veriyle sınama ve deneysel model (eICU-CRD, MIMIC-IV)

Bu klasördeki betikler, karar motorunun kurallarını açık yoğun bakım veri tabanlarında sınar ve
72 saat içinde böbrek yerine koyma tedavisi (RRT) başlamasını öngören deneysel modeller eğitir.
Model uygulamaya gömülü değildir; çıktılar yalnız araştırma amaçlıdır.

## Gereksinimler

- Python 3.10 ya da üstü: `pip install -r requirements.txt`
- Kuralları sınamak için Node.js 18 ya da üstü (motor `docs/engine.js`, koşturucu `tools/run_dataset.mjs`).
  Node yoksa kural bölümü atlanır, modeller yine eğitilir.

## Veri erişimi

| Veri | Erişim | Not |
|---|---|---|
| eICU-CRD Demo 2.0.1 | Açık (ODbL), physionet.org | 20 hastane, yaklaşık 2.500 yatış; olay sayısı sınırlı |
| eICU-CRD 2.0 (tam) | PhysioNet kimlikli erişim: CITI eğitimi + veri kullanım sözleşmesi | 208 hastane |
| MIMIC-IV (tam) | PhysioNet kimlikli erişim | Tek merkez; çapraz doğrulama dönem grubuna göre |
| MIMIC-IV Demo | Açık (ODbL) | 100 hasta |

Kimlikli erişimli veriler yalnız kendi bilgisayarınızda işlenmelidir. PhysioNet veri kullanım sözleşmesi
verinin üçüncü taraflarla paylaşılmasına izin vermez; bu veriyi çevrim içi yapay zekâ hizmetlerine yüklemeyin.
Betikler hasta düzeyinde tahmin dosyası yazmaz; `kohort.csv` ise yatış kimliklerini içerir, paylaşmayın.

## Çalıştırma

```bash
# eICU-CRD (demo ya da tam; .csv.gz dosyalarının bulunduğu klasör)
python tools/veri/eicu_kohort.py --veri ~/veri/eicu-crd --cikti cikti/eicu_kohort
python tools/veri/model_egit.py  --kohort cikti/eicu_kohort --cikti cikti/eicu_sonuc

# MIMIC-IV (içinde hosp/ ve icu/ olan klasör)
python tools/veri/mimic_kohort.py --veri ~/veri/mimiciv/3.1 --cikti cikti/mimic_kohort
python tools/veri/model_egit.py   --kohort cikti/mimic_kohort --cikti cikti/mimic_sonuc

# Betikleri sentetik veriyle denemek için (klinik anlamı yoktur)
python tools/veri/sentetik_test_verisi.py --cikti /tmp/sentetik
python tools/veri/eicu_kohort.py --veri /tmp/sentetik/eicu --cikti /tmp/sentetik/eicu_kohort
python tools/veri/model_egit.py --kohort /tmp/sentetik/eicu_kohort --cikti /tmp/sentetik/eicu_sonuc --tekrar 300
```

Tam sürümlerde lab, intakeOutput, labevents ve chartevents tabloları çok büyüktür; parça parça okunur
ve uzun sürebilir. eICU'da invaziv arter basıncı (`vitalPeriodic`) yalnız `--tum-vitaller` ile okunur.

## Tanımlar

- **Karar anı:** yoğun bakıma kabulden en çok 24 saat önce ile taburculuk arasında, kreatininle ilk KDIGO evre ≥2 anı
  (kabul öncesine düşerse kabul anı).
- **Bazal kreatinin:** önceki 7 günün ölçülmüş en düşük değeri; yoksa ve KBH öyküsü yoksa, eGFR 75 mL/dk/1,73 m²
  varsayımıyla ırk içermeyen CKD-EPI 2021 denkleminden geri hesap. Kaç olguda tahmini bazal kullanıldığı
  `kohort_bilgi.json` dosyasına yazılır.
- **Dışlama:** hastanın ilk yoğun bakım yatışı dışındakiler, 18 yaş altı, kronik diyaliz (eICU: geçmiş öykü,
  tanı, "kronik böbrek yetmezliği için diyaliz" kaydı; MIMIC-IV: ICD N18.6, Z99.2, Z49, 585.6, V45.11, V56),
  karar anında ya da öncesinde RRT.
- **Hedef:** karar anından sonraki 72 saatte ilk RRT kaydı (`--ufuk` ile değiştirilebilir). Bu sürede yoğun
  bakımdan çıkan ya da ölen hastalar RRT almamış sayılır.
- **Özellikler (karar anından önceki 24 saat):** son K, pH, HCO₃, BUN; karar anı kreatinini; 12 saatlik idrar
  hızı (mL/kg/sa); en düşük sistolik TA; yaş.
- **Kural sınaması:** her olgu karar motoruna verilir. EKG, pulmoner ödem, üremik bulgu, zehirlenme ve tedavi
  yanıtı yapılandırılmış veride yoktur; bunlar "bilinmiyor" kalır. Bu yüzden motor bu veride "olası acil RRT
  kriteri" sonucunu nadiren verebilir; değerlendirme laboratuvar ve idrar sinyalleri üzerinden yapılır.

## Çıktılar

`eicu_kohort.py` / `mimic_kohort.py`: `kohort.csv`, `kohort_vakalar.jsonl`, `akis.csv` (dışlama akışı),
`kohort_bilgi.json`, denetim dosyaları (`denetim_idrar.csv`, `denetim_rrt.csv`, MIMIC'te `denetim_ogeler.csv`).
İlk çalıştırmada denetim dosyalarındaki eşleşen ve eşleşmeyen kayıt türlerini gözden geçirin.

`model_egit.py`: `ozellikler.csv` (RRT olan/olmayan medyan ve çeyrekler, eksik oranı), `kural_sonuclari.csv`
(duyarlılık, özgüllük, PPD, NPD ve Wilson %95 GA), `model_sonuclari.csv` (AUROC ve AUPRC ile bootstrap %95 GA,
Brier, kalibrasyon kesişimi ve eğimi), `lr_katsayilar.csv`, `karar_egrisi.csv`, `roc.png`, `kalibrasyon.png`,
`karar_egrisi.png`, `ozet.json`.

## Sınırlar

Veriler yoğun bakım hastalarındandır; araç acil serviste kullanılmak üzere tasarlandı. RRT kararı merkezlerin
uygulama alışkanlıklarını da yansıtır; model "RRT endikasyonunu" değil, "RRT başlatılmasını" öngörür.
Geriye dönük veride tedavi yanıtı ve klinik bulgular eksiktir. Sonuçlar dış doğrulama olmadan klinik kullanıma
uygun değildir; raporlama TRIPOD+AI kontrol listesine göre yapılmalıdır.
