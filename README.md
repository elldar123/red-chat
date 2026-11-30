# RED · Canlı Dəstək Chatı

Telefon nömrəsi ilə açılan, mesajları silinməyən, hər müştərini ayrı saxlayan canlı dəstək proqramı. Mesajlar **Telegram-a şəxsi mesaj kimi** düşür; cavabı Telegram-dan və ya veb admin panelindən verirsiniz.

> Bu, RED brendi ilə hazırlanmış öz dəstək kanalıdır; WhatsApp brendi və mesajları istifadə olunmur.

## Xüsusiyyətlər

- **Şəxsi söhbət:** müştəri yalnız nömrəsini yazır. Eyni nömrə ilə qayıdanda köhnə mesajlarla davam edir — kod tələb olunmur.
- **Telegram şəxsi mesaj rejimi:** qrupda Forum Topics açıq olduqda hər müştərinin öz ayrı topic-i (adı telefon nömrəsidir) yaranır. Orada yazdığınız cavab birbaşa ona gedir.
- **Status / Story:** admin panelindən 24 saatlıq status (mətn + şəkil) yayınlayın; müştərilər chatın üstündəki halqa ilə baxır, baxış sayı panelə qaytarılır.
- **Onlayn / son görülmə:** müştəri operatorun "onlayn", "son görülmə ..." və "yazır..." statusunu görür; admin isə müştərinin onlayn/oflayn və yazır vəziyyətini görür.
- **Ox işarələri:** göndərildi (✓) → çatdırıldı (✓✓ boz) → oxundu (✓✓ mavi). Hər iki tərəfdə sinxron.
- **Səsli mesaj:** müştəri mikrofon düyməsi ilə, admin panelində 🎙 düyməsi ilə, operator isə Telegram-da səsli mesaj (voice/audio) göndərərək cavab verə bilər. Müştərinin səsi Telegram-da da səsli görünür.
- **Mesajlaşma:** real-time (Socket.IO), cavab (reply), emoji reaksiyaları, sitat, emoji/stiker paneli, şəkil/audio/fayl (20 MB-a qədər), işıq qutusu, səs bildirişi.
- **Qorunan tarixçə:** mesajlar `data/sessions.json` və `data/sessions.backup.json` fayllarında dərhal saxlanılır, heç vaxt avtomatik silinmir.
- **Admin paneli** (`/admin`): hər müştəri ayrı kart, axtarış, aktiv/bağlı filtri, tez cavablar, media cavabı, JSON yedəyi.
- **Telegram əmrləri:** `/forum`, `/chatid`, `/status`, `/typing` (topic daxilində), `✅ Söhbəti bağla` düyməsi.

## Quraşdırma

```powershell
cd "C:\Users\Lenovo\Desktop\ÖDENİS SİSTEMİ\red-chat"
npm install
copy .env.example .env
npm start
```

`.env` nümunəsi:

```env
PORT=3000
BOT_TOKEN=123456789:AAF...
TELEGRAM_CHAT_ID=7994907177
TELEGRAM_FORUM=false
ADMIN_KEY=uzun-ve-tehlukeli-acar
ADMIN_PASSWORD=guclu-parol
ALLOWED_ORIGIN=
```

Sayt: `http://localhost:3000` · Admin: `http://localhost:3000/admin`

## Telegram qurulumu

### 1. Bot

1. @BotFather → `/newbot` → token-i `BOT_TOKEN` olaraq yazın.
2. Botun şəxsi chat ID-si bot `/start` yazdıqda görünür (və ya `GET /api/health` / `getUpdates` ilə).
3. Adi rejimdə bütün müştərilər bu şəxsi chatda gəlir; mesaja **Reply** edib cavab verirsiniz.

### 2. Hər müştəri üçün ayrı şəxsi mesaj (Forum Topics) — tövsiyə olunur

1. Telegram-da **qrup** yaradın, botu əlavə edib **admin** hüququ verin (topic yaratmaq üçün lazımdır).
2. Qrup ayarlarında **Topics** rejimini açın.
3. Qrupda bot-a **`/forum`** yazın. Qrup administratoru olduğunuzu bot yoxlayır və həmin qrupu avtomatik olaraq hədəf kimi saxlayır (`data/telegram-target.json`) — `.env` redaktə etməyə ehtiyac yoxdur.
4. Artıq hər müştəri üçün `👤 +994 ...` adlı ayrı topic açılır. Topic-də yazdığınız hər mesaj yalnız o müştəriyə gedir; admin panelindən verilən cavab da orada əks olunur.

`/chatid` əmri qrup ID-sini göstərir; `.env`-də `TELEGRAM_CHAT_ID=-100...` və `TELEGRAM_FORUM=true` yazaraq bu rejimi əvvəlcədən də təyin etmək olar.

Topic yaratmaq mümkün olmasa (məsələn, adi şəxsi chat), sistem avtomatik olaraq reply rejiminə qayıdır.

## Status yayınlamaq

Admin panelinin solunda **Status · 24 saat** bölməsi var:

- Mətn yazıb **Yayınla** düyməsinə basın və ya 📎 ilə şəkil əlavə edin.
- Status 24 saatdan sonra avtomatik yox olur; silmək üçün `×` düyməsi.
- Müştəri chatında `RED Status` halqası görünür. Görmədiyi status varsa halqa rəngli olur; baxış sayı admin panelində görünür.

## API

- `GET /api/health` — bot, Telegram, forum, onlayn operator və status sayı
- `GET /api/status` — aktiv statuslar
- `POST /api/admin/status` · `DELETE /api/admin/status/:id` — admin cookie ilə
- `POST /api/upload` — fayl yükləmə
- `POST /api/reply` — `ADMIN_KEY` ilə test cavabı

## Test

```powershell
node test-multi.js      # müştəri ayrımı
node test-admin.js      # admin paneli və ayrım
node test-history.js    # tarixçənin qorunması
node test-media.js      # media və stiker
node test-resume.js     # nömrə ilə qayıtma
node test-pro.js        # status, onlayn, typing, ox işarələri
node test-lastseen.js   # yazır göstəricisi və son görülmə
node test-voice.js      # səsli mesaj axını
```

## Qeydlər

- `ADMIN_PASSWORD` və `BOT_TOKEN`-i heç vaxt frontend-ə və ya GitHub-a yazmayın; ictimai paylaşımda default parolu dəyişdirin.
- Bot yalnız təyin edilmiş chatdan/qrupdan gələn əmrləri qəbul edir; `/forum` yalnız qrup administratoruna icazə verir.
- Surge statik versiyası yalnız demo işləyir; canlı Telegram, media və status üçün bu Node serveri lazımdır.
