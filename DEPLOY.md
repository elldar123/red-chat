# RED Chat — linki dostuna göndərmək

## ⚠️ Əvvəlcə bunu et

`red-chat\.env` faylında `BOT_TOKEN` və `TELEGRAM_CHAT_ID` dolu olmalıdır.
Əks halda dostun yazdığı mesajlar serverə yazılır, amma sənə Telegram-a gəlmir.

---

## Variant 1 — Render (tövsiyə, pulsuz, daimi link)

1. GitHub-da yeni repo yarat: `red-chat` (public və ya private fərq etməz).
2. `red-chat-deploy.zip` arxivinin **içindəkiləri** repo-ya upload et → **Commit changes**.
3. https://dashboard.render.com → **New → Web Service** → yeni repo-nu seç.
4. Ayarlar:
   - **Name:** `red-chat`
   - **Runtime:** `Node`
   - **Plan:** `Free`
   - **Region:** `Frankfurt`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
5. **Environment → Add Environment Variable** ilə üç dəyişən əlavə et:

   | Key | Value |
   | --- | --- |
   | `BOT_TOKEN` | @BotFather-dan gələn token |
   | `TELEGRAM_CHAT_ID` | Sənin və ya qrupun ID-si |
   | `TELEGRAM_FORUM` | Qrupda Topics açıqsa `true`, əks halda `false` |
   | `ADMIN_KEY` | İxtiyari uzun açar |
   | `ADMIN_PASSWORD` | `/admin` panelinə giriş parolu |

6. **Create Web Service** bas. 2–5 dəqiqə sonra link hazır olur:
   `https://red-chat.onrender.com`

7. Həmin linki dostuna göndər. Telegram-da mesaj gələndə cavabı **reply** ilə yaz — dostunun ekranında görünər.

> Qeyd: Render pulsuz planında ilk açılışda 30–50 saniyə gözləmə ola bilər (server "oyanır"). Sonra normal işləyir.

---

## Variant 2 — Tez sınaq (komputerin açıq qalmalıdır)

Terminaldə:

```powershell
cd "C:\Users\Lenovo\Desktop\ÖDENİS SİSTEMİ\red-chat"
npm start
```

Ayrı terminalda tunel aç (Cloudflare — tövsiyə, parola sorğusu yoxdur):

```powershell
npx cloudflared tunnel --url http://localhost:3000
```

Çıxan `https://xxxx.trycloudflare.com` linkini dostuna göndər.

Alternativ (localtunnel — bəzən "Enter your password" sorğusu gəlir, ora komputerinin IP-ni yazmaq lazımdır: https://ipinfo.io/ip ):

```powershell
npx localtunnel --port 3000
```

> Qeyd: Tunel linki müvəqqətidir və komputer/server açıq qalmalıdır. Daimi link üçün Variant 1 (Render) daha yaxşıdır.

---

## Yoxlama

Linki telefonda aç → nömrəni yaz → "Söhbətə başla" → mesaj göndər.
Telegram-a mesaj düşməlidirsə, hər şey hazırdır.
