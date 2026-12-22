# DialysisAI: 5000 olguluk veri setiyle eğitim ve sınama raporu

22.12.2026 · Uygulama sürümü 1.1 · Veri: `DialysisAI_5000_Anamnezli.csv`

## Özet

- Veri setinin tamamı **sentetik**: 25 senaryo × 200 olgu. Beklenen kararlar DialysisAI v0.2 kurallarından üretilmiş (v0.2 kontrol sütunu 5000/5000 olguda “geçti”).
- Bu yüzden veri seti yazılıma yeni klinik bilgi öğretemez; ama yazılımı **sınamak ve hatalarını bulmak** için çok değerli. Onu bu amaçla kullandım.
- **Metinden okuma (anamnez + lab notu):** önceki sürüm “kaydedilmemiş” gibi ifadeleri “var” okuyordu; yapıştırılan metinden doğru karar %8,0 idi. Düzeltmelerden sonra %92,0 (hekim onayıyla), tek dokunuşla “kalanları Yok yap” sonrası %96,0.
- **Karar motoru** yapılandırılmış verilerle: %88,0 → %100,0 (5000/5000).
- **Makine öğrenmesi denemesi:** rastgele bölmede model %99,9 doğru görünüyor; ama bir senaryo türü eğitimden çıkarılınca o türde yalnız %8,0 (lojistik regresyon) ve %23,9 (gradyan artırma) doğru. Model kuralları değil, veri üreticisini ezberliyor. Bu nedenle sentetik veriyle eğitilmiş bir model uygulamaya **konmadı**.

![Senaryo bazında sonuçlar](sonuc_figuru.png)

Şekil. Her satır bir senaryo (200 olgu). **a**, olguların Türkçe metinleri (başvuru, anamnez, muayene, laboratuvar notu, tedavi öyküsü, veri kalitesi) uygulamanın metin okuma yoluna yapıştırıldı; nokta, hem klinik aciliyet hem RRT sınıfının beklenenle aynı olduğu olgu yüzdesi. “Hekim onayı”: okunan veriler değiştirilmeden onaylandı. “Tek dokunuş”: ayrıca “kalan bilinmeyen / kaydedilmemiş bulguları Yok yap” düğmesine basıldı. **b**, yapılandırılmış alanlarla eğitilen iki model; her senaryo sırayla eğitimden çıkarılıp o senaryonun 200 olgusunda sınandı. Gösterge başlığı, aynı modellerin rastgele 5 katlı bölmedeki doğruluğu. Bir satırdaki noktalar, üst üste binmesin diye dikeyde kaydırıldı.

## 1. Metinden okuma: ne düzeldi

| Alan | v1.0 | v1.1 |
|---|---|---|
| Laboratuvar değerleri (K, pH, HCO₃, kreatinin, BUN, PaCO₂, laktat, Na) | %100 | %100 |
| Klinik grup (ABH / KBH üzerine ABH / HD / çocuk) | %50,9 | %100,0 |
| Sistolik TA (“SKB 129 mmHg”) | %0,0 | %100,0 |
| İdrar miktarı (“379,0 mL”) | %0,0 | %100,0 |
| K işaretleri: doğrulanmamış / eski / tedavi öncesi (200’er olgu) | 0 / 0 / 0 | 200 / 200 / 200 |
| Hastayla eşleşmeyen belge (200 olgu) | 0 | 200 |
| Tedavi zamanı çelişkisi (200 olgu) | 0 | 200 |
| Yanlış “var” okunan bulgu: EKG toksisitesi / zehirlenme | 4800 / 4800 | 0 / 0 |
| Yanlış “var”: metabolik asidoz / instabilite / oligüri | 4600 / 4600 / 4600 | 0 / 0 / 0 |
| Yakalanan: süren/kötüleşen ABH (200 olgu) | %0,0 | %100,0 |
| Yakalanan: tedaviye dirençli K / asidoz / volüm (200’er olgu) | %0 / %0 / %0 | %100 / %100 / %100 |

Var olan bulguların tamamı (EKG, hayatı tehdit eden hiperkalemi, asidoz, pulmoner ödem, perikardit, ensefalopati, instabilite, zehirlenme, oligüri) iki sürümde de yakalandı; v1.0’ın sorunu “yok”u “var” okumasıydı. Alan bazında sayılar `okuma_dogrulugu_alanlar.csv` ve `okuma_dogrulugu_bulgular.csv` dosyalarında.

**Önemli tasarım kararı.** Veri seti “Pulmoner ödem kaydı yok”, “… kaydedilmemiş” gibi cümleleri “yok” sayıyor. Uygulama bunları **“kayıtta yok”** olarak gösteriyor ve “yok” saymıyor (projenizin SPEC’indeki *eksik ≠ negatif* ilkesi). Hekim bunları tek tek ya da tek dokunuşla “Yok” yapabilir; o zamana kadar uygulama “acil kriter yok” demez. Senaryo 1 ve 2’de (sorunsuz olgular) uyumun onaylı durumda %0 görünmesinin nedeni bu: araç doğru şekilde “veri yetersiz” diyor. Tek dokunuştan sonra kalan 202 olguda eksik kalan tek bulgu “süren/kötüleşen ABH” idi: başvuru yakınması “kreatinin yüksekliği / böbrek fonksiyon bozulması” olduğu için araç bunu hekime ayrıca soruyor.

## 2. Karar motoru

Yapılandırılmış sütunlar (lab değerleri ve işaretleri, 14 bulgu, tedavi yanıtı ve zamanları, vital bulgular, grup, yaş) doğrudan motora verildi. v1.0, 600 olguda beklenenden farklıydı: doğrulanmamış K (senaryo 18), yanlış hastaya ait belge (21) ve çelişkili tedavi zamanı (22). v1.1’de üçü de eklendi; 5000 olgunun tamamı beklenen kararla aynı. Bu, motorun veri setindeki v0.2 kurallarıyla **tutarlı** olduğunu gösterir; kuralların klinik doğruluğunu göstermez.

## 3. Makine öğrenmesi: neden uygulamaya konmadı

Lojistik regresyon ve gradyan artırma, yapılandırılmış alanlardan kararı tahmin etmeyi öğrendi. Rastgele 5 katlı bölmede doğruluk %99,88 ve %99,98. Ama her senaryo türü sırayla eğitimden çıkarılınca, çıkarılan türde doğruluk %8,0 ve %23,9 oldu; lojistik regresyon 22, gradyan artırma 19 senaryoda hiç doğru bilemedi (örneğin stabil ABH’yi “olası acil diyaliz” saydı). Yani yüksek doğruluk, aynı 25 kalıbın tekrar görülmesinden geliyor. Gerçek klinik bilgi, ancak etik kurul onaylı, kimliksizleştirilmiş gerçek olgular ve gerçek sonuçlarla (ör. 24–48 saat içinde RRT) öğrenilebilir.

## 4. Yazılımda değişenler (sürüm 1.1)

- “Kaydedilmemiş / kaydı yok / belirtilmemiş / bilgi verilmemiş” → “kayıtta yok” (tek dokunuşla Yok yapılabilir). “Bilinmiyor / bilgi eksik” → açıkça bilinmiyor (tek dokunuşa dahil değil). “Kaydedilmiş / işaretlenmiş / bildirilmiş” → var.
- “EKG toksisitesi” EKG bulgusu olarak okunuyor, zehirlenme sanılmıyor; “madde maruziyeti şüphesi” zehirlenme şüphesi.
- Süren/kötüleşen ABH için izlemde süreklilik veya ilerleme ifadesi gerekiyor; başvurudaki kreatinin yüksekliği yalnız ipucu.
- “SKB 129 mmHg” okunuyor; ondalık virgüllü idrar hacmi hatası giderildi (379,0 mL “0 mL” okunup yalancı oligüri yazıyordu).
- Laboratuvar değerine özgü işaretler: hemolizli, doğrulanmamış, eski, tedavi öncesi; örnek zamanı müdahale zamanından önceyse K “tedavi öncesi”. Doğrulanmamış, eski veya başka hastaya ait değer kararda kullanılmıyor; kritik düzeydeyse kırmızı uyarı veriliyor. Her işaret laboratuvar satırının “⋯” menüsünden kaldırılabiliyor.
- Veri sorunu uyarıları: hastayla eşleşmeyen belge ve çelişkili tedavi zamanı. Hekim “Kontrol ettim” diyene kadar sonuç “veri yetersiz” kalıyor.
- Tedaviye direnç: konu önceki cümleden alınıyor (“Hiperkalemi için müdahale … Hekim kaydında tedaviye direnç bildirilmiş”). Zaman çelişkisi, tedavi sonrası K yokluğu veya “doğrulanmamış” varsa direnç kabul edilmiyor. Motor da dirençli hiperkalemi için tedavi sonrası K (veya süren EKG değişikliği) istiyor.
- Claude ile okuma: aynı ayrımlar (kayıtta yok / bilinmiyor) ve değer işaretleri Claude’dan da isteniyor; Claude’un “emin değilim” dediği değer doğrulanmamış sayılıyor.
- Sınama: 58 birim testi (16’sı yeni; bir kısmı veri setinde geçmeyen ifadelerle) ve tarayıcıda uçtan uca denemeler geçti.

## 5. Sınırlar

- Metinler kalıptan üretilmiş: muayene 19, laboratuvar notu 19, anamnez yaklaşık 180 cümle kalıbı. Buradaki %100 okuma, gerçek hekim notlarının da böyle okunacağı anlamına gelmez.
- Beklenen kararlar kuralların kendisinden üretildiği için bu sınama tutarlılık sınamasıdır, klinik doğrulama değildir.
- Ekran görüntüsünden (OCR / Claude) okuma bu veri setiyle sınanmadı; veri seti metin içeriyor.

Senaryo bazında tüm oranlar `senaryo_sonuclari.csv` dosyasında.
