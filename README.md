# Birlikte İzle 💜

Uzaktan birlikte film, dizi veya video izlemek için küçük bir web uygulaması.
Biriniz ekranını (sekmesini) paylaşır, diğeriniz canlı izler. Netflix, YouTube,
yerel video dosyaları… fark etmez.

**Nasıl çalışır?** Görüntü ve ses WebRTC ile doğrudan iki tarayıcı arasında
(P2P) akar. Python sunucusu yalnızca oda yönetimi ve sinyalleşme
(offer / answer / ICE) yapar; yayını sunucu taşımaz.

## Özellikler

- Tek tıkla oda oluşturma, 6 haneli oda kodu ve davet linki
- Ekran / sekme / pencere paylaşımı (sekme sesi desteği)
- İzleyici tarafında tam ekran
- Otomatik yeniden bağlanma akışı: ev sahibi paylaşımı yeniden başlatabilir
- Sohbet yok, hesap yok — sadece izleme
- Mobil tarayıcılarda da izleyici olarak çalışır

## Yerelde çalıştırma

### Seçenek A — uv (Python kurulumu gerekmez)

```powershell
cd birlikte-izle
uv venv
uv pip install -r requirements.txt
uv run uvicorn app.main:app --reload
```

### Seçenek B — klasik Python

```powershell
cd birlikte-izle
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Ardından <http://localhost:8000> adresini aç.

`localhost` güvenli bağlam sayıldığı için ekran paylaşımı HTTPS olmadan da
çalışır.

## Tek komutla başlatma (sunucu + geçici tünel)

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

Betik; sunucuyu başlatır, `cloudflared` yoksa indirir, tüneli açar ve
`https://....trycloudflare.com` linkini ekrana yazar (panoya da kopyalar,
`link.txt` dosyasına da kaydeder). Link her başlatmada değişir ve bilgisayar
açık kaldığı sürece çalışır. Durdurmak için:

```powershell
powershell -ExecutionPolicy Bypass -File .\stop.ps1
```

> **Önemli:** Oda oluşturmak için siteyi **tünel linki üzerinden** açın.
> Böylece “Linki Kopyala” düğmesi, sevgilinize doğrudan gönderebileceğiniz
> genel linki kopyalar. Localhost üzerinden oda açarsanız kopyalanan link
> `localhost` içerir; bu durumda oda kodunu elle paylaşın.

## Sevgilinle deploy öncesi test

Bilgisayarında çalıştırıp dışarıya açmak için:

```powershell
# Cloudflare Tunnel (kurulum: winget install Cloudflare.cloudflared)
cloudflared tunnel --url http://localhost:8000

# veya ngrok
ngrok http 8000
```

Çıkan `https://...` linkini paylaşabilirsin.

## Render'a yayınlama (ücretsiz)

1. Projeyi bir GitHub deposuna yükle:
   ```powershell
   cd birlikte-izle
   git init
   git add .
   git commit -m "Birlikte İzle"
   git branch -M main
   git remote add origin https://github.com/KULLANICI/birlikte-izle.git
   git push -u origin main
   ```
2. [render.com](https://render.com) → **New + → Blueprint** → depoyu seç.
   `render.yaml` otomatik algılanır. (Blueprint istemezsen **Web Service**
   seçip build komutunu `pip install -r requirements.txt`, start komutunu
   aşağıdaki gibi gir.)
3. Deploy bitince verilen `https://...onrender.com` linkini sevgiline gönder.

**Ücretsiz plan notları:**

- 15 dakika boşta kalınca servis uyur; ilk açılış 30–60 sn sürebilir.
- Video trafiği sunucuya binmez (P2P), bu yüzden ücretsiz plan rahat yeter.
- Render WebSocket destekler; ek ayar gerekmez.

Başlatma komutu:

```bash
uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

## TURN sunucusu hakkında

Farklı ağlarda (ör. biri evde, biri mobil veride) P2P bağlantı bazen NAT
yüzünden kurulamaz. TURN sunucusu bu durumda trafiği aktarır.

- Uygulama, ücretsiz **Open Relay** TURN sunucusunu kullanacak şekilde
  ayarlıdır (`app/static/app.js` içindeki `ICE_SERVERS`).
- Open Relay kotası dolarsa / çalışmazsa ücretsiz bir [Metered](https://www.metered.ca/stun-turn)
  hesabı açıp kendi `username` / `credential` bilgilerini aynı yere yaz.
- TURN trafiği yalnızca yedektir; bağlantı çoğu zaman doğrudan kurulur.

## Kullanım ipuçları

- **Chrome veya Edge** önerilir. Sekme paylaşırken **“Sekme sesini de
  paylaş”** kutusunu mutlaka işaretle — ses ancak böyle gider.
- **Netflix / Disney+ vb.:** platformu bir sekmede aç, o sekmeyi paylaş.
  Bazı içeriklerde DRM nedeniyle izleyende siyah ekran olabilir.
- **Yerel film:** dosyayı tarayıcıda aç (yeni sekme), o sekmeyi paylaş.
- Ses duyulmuyorsa izleyici tarafta **“İzlemeye Başla” / “Sesi Aç”**
  düğmesine bas (tarayıcı otomatik oynatmayı engellemiş olabilir).
- Tüm ekran yerine **sekme** paylaşmak hem daha akıcı hem daha gizlidir.

## Dosya yapısı

```
birlikte-izle/
├── app/
│   ├── main.py            # FastAPI + WebSocket sinyalleşme + odalar
│   └── static/
│       ├── index.html     # arayüz
│       ├── style.css      # tema
│       └── app.js         # WebRTC istemci mantığı
├── requirements.txt
├── render.yaml            # Render blueprint
└── README.md
```

## Sınırlar

- Oda başına 1 ev sahibi + 1 izleyici (tam olarak iki kişilik).
- Sunucu belleği yeniden başlarsa odalar silinir (Render ücretsiz planda
  uyku sonrası da oda kaybolur).
- Ekran yakalama tarayıcı desteğine bağlıdır; Safari/iOS'ta yayın başlatma
  sınırlıdır, izleme genellikle çalışır.
