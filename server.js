require('dotenv').config();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Telegraf, Markup } = require('telegraf');
const multer = require('multer');

const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const TELEGRAM_FORUM = String(process.env.TELEGRAM_FORUM || '').toLowerCase() === 'true';
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const DATA_FILE = path.join(__dirname, 'data', 'sessions.json');
const BACKUP_FILE = path.join(__dirname, 'data', 'sessions.backup.json');
const STATUS_FILE = path.join(__dirname, 'data', 'statuses.json');
const PRESENCE_FILE = path.join(__dirname, 'data', 'presence.json');
const TARGET_FILE = path.join(__dirname, 'data', 'telegram-target.json');
const DAY_MS = 24 * 60 * 60 * 1000;

const app = express();
const server = http.createServer(app);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

// Surge/landing kimi başqa domenlərdən açılan canlı frontend üçün REST CORS.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.length) {
    if (origin && ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, cookie');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : true,
    methods: ['GET', 'POST'],
  },
});

app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use(
  '/uploads',
  express.static(UPLOAD_DIR, {
    setHeaders: (res) => {
      // Yüklənən fayl HTML kimi açılsa belə skript işləməsin.
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    },
  })
);

const uploadStorage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().slice(0, 10);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`);
  },
});
const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 20 * 1024 * 1024 },
});

/* ------------------------------ Saxlanılır ------------------------------ */

function loadSessions() {
  for (const file of [DATA_FILE, BACKUP_FILE]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Növbəti fayla keç.
    }
  }
  return {};
}

let sessions = loadSessions();

function readJson(file, fallback) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? value : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  } catch (err) {
    console.error('[storage] yazma xətası:', file, err.message);
  }
}

/* ------------------------------ Analitika ------------------------------ */

const ANALYTICS_FILE = path.join(__dirname, 'data', 'analytics.json');
const ANALYTICS_EVENTS = new Set([
  'page_view',
  'chat_open',
  'message_sent',
  'install_prompt',
  'pwa_installed',
  'share_click',
  'qr_download',
]);
const ANALYTICS_KEEP_DAYS = 90;

function emptyAnalytics() {
  return { totals: {}, days: {}, pages: {}, firstAt: Date.now(), updatedAt: Date.now() };
}

let analytics = readJson(ANALYTICS_FILE, emptyAnalytics());
if (!analytics || typeof analytics !== 'object') analytics = emptyAnalytics();
if (!analytics.totals || typeof analytics.totals !== 'object') analytics.totals = {};
if (!analytics.days || typeof analytics.days !== 'object') analytics.days = {};
if (!analytics.pages || typeof analytics.pages !== 'object') analytics.pages = {};
if (!analytics.firstAt) analytics.firstAt = Date.now();

let analyticsTimer = null;

function saveAnalytics() {
  analytics.updatedAt = Date.now();
  writeJson(ANALYTICS_FILE, analytics);
}

function trackEvent(name, pathName = '') {
  if (!ANALYTICS_EVENTS.has(name)) return false;

  const day = new Date().toISOString().slice(0, 10);
  analytics.totals[name] = (Number(analytics.totals[name]) || 0) + 1;

  if (!analytics.days[day] || typeof analytics.days[day] !== 'object') {
    analytics.days[day] = {};
  }
  analytics.days[day][name] = (Number(analytics.days[day][name]) || 0) + 1;

  if (name === 'page_view' && pathName) {
    const cleanPath = String(pathName).split('?')[0].slice(0, 80) || '/';
    analytics.pages[cleanPath] = (Number(analytics.pages[cleanPath]) || 0) + 1;
  }

  // Köhnə günləri təmizlə.
  const days = Object.keys(analytics.days).sort();
  while (days.length > ANALYTICS_KEEP_DAYS) {
    delete analytics.days[days.shift()];
  }

  analytics.updatedAt = Date.now();
  clearTimeout(analyticsTimer);
  analyticsTimer = setTimeout(saveAnalytics, 1200);
  return true;
}

// Statuslar 24 saat saxlanılır, sonra avtomatik gizlənir.
let statuses = readJson(STATUS_FILE, []);
if (!Array.isArray(statuses)) statuses = [];

function activeStatuses() {
  const now = Date.now();
  return statuses
    .filter((item) => item && item.expiresAt > now)
    .map((item) => ({ ...item, views: Array.isArray(item.views) ? item.views : [] }));
}

function saveStatuses() {
  statuses = statuses.filter((item) => item && item.expiresAt > Date.now());
  writeJson(STATUS_FILE, statuses);
}

// Operatorın son görülmə vaxtı server yenidən başlayanda da itməsin.
let operatorLastSeen = Number(readJson(PRESENCE_FILE, {}).operatorLastSeen) || 0;
const adminSockets = new Set();
const visitorSockets = new Map();
// Yazıyor göstəricisi asılı qalmasın deyə aktiv otaqları izləyirik.
const operatorTypingRooms = new Set();
const visitorTypingRooms = new Set();

function savePresence() {
  writeJson(PRESENCE_FILE, { operatorLastSeen });
}

// Mesajlar hər dəyişiklikdə dərhal yazılır; əsas fayl zədələnsə ehtiyat nüsxə qalır.
function saveSessions() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const payload = JSON.stringify(sessions, null, 2);
    fs.writeFileSync(DATA_FILE, payload);
    fs.writeFileSync(BACKUP_FILE, payload);
  } catch (err) {
    console.error('[storage] yazma xətası:', err.message);
  }
}

function newSessionId() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function createSession(phone) {
  let id;
  do {
    id = newSessionId();
  } while (sessions[id]);

  sessions[id] = {
    id,
    phone: String(phone || '').trim().slice(0, 30) || 'Qeyd olunmayıb',
    createdAt: Date.now(),
    status: 'open',
    messages: [],
  };
  saveSessions();
  return sessions[id];
}

function findSessionByPhone(phone) {
  const clean = String(phone || '').trim();
  if (!clean) return null;
  const candidates = Object.values(sessions).filter((item) => (item.phone || '') === clean);
  if (!candidates.length) return null;
  candidates.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return candidates[0];
}

function cleanMedia(media) {
  if (!media || typeof media !== 'object') return null;
  const type = ['image', 'audio', 'file', 'sticker'].includes(media.type) ? media.type : null;
  const url = typeof media.url === 'string' && media.url.startsWith('/uploads/') ? media.url : null;
  if (!type || !url) return null;
  return {
    type,
    url,
    fileName: typeof media.fileName === 'string' ? media.fileName.slice(0, 200) : '',
    fileSize: Number.isFinite(media.fileSize) ? media.fileSize : 0,
    mimeType: typeof media.mimeType === 'string' ? media.mimeType.slice(0, 120) : '',
  };
}

function addMessage(sessionId, role, text, media = null, isSticker = false, replyTo = null) {
  const session = sessions[sessionId];
  if (!session) return null;

  const safeMedia = cleanMedia(media);
  const message = {
    id: Math.random().toString(36).slice(2, 10),
    role,
    text: String(text || '').trim().slice(0, 2000),
    type: safeMedia ? safeMedia.type : 'text',
    sticker: isSticker,
    replyTo: replyTo || null,
    reactions: {},
    mediaUrl: safeMedia ? safeMedia.url : null,
    fileName: safeMedia ? safeMedia.fileName : null,
    fileSize: safeMedia ? safeMedia.fileSize : null,
    mimeType: safeMedia ? safeMedia.mimeType : null,
    at: Date.now(),
    status: role === 'visitor' ? 'sent' : 'delivered',
  }

  session.messages.push(message);
  if (session.messages.length > 500) {
    session.messages = session.messages.slice(-500);
  }
  saveSessions();
  return message;
}

function markVisitorMessagesRead(sessionId) {
  const session = sessions[sessionId];
  if (!session) return;

  let changed = false;
  session.messages.forEach((item) => {
    if (item.role === 'visitor' && item.status !== 'read') {
      item.status = 'read';
      changed = true;
    }
  });

  if (changed) {
    saveSessions();
    io.to(room(sessionId)).emit('chat:read', { upTo: Date.now() });
  }
}

function markOperatorMessagesRead(sessionId) {
  const session = sessions[sessionId];
  if (!session) return;

  let changed = false;
  session.messages.forEach((item) => {
    if (item.role === 'operator' && item.status !== 'read') {
      item.status = 'read';
      changed = true;
      io.to('admins').emit('admin:message-status', {
        sessionId,
        id: item.id,
        status: 'read',
      });
    }
  });
  if (changed) saveSessions();
}

function setMessageStatus(sessionId, messageId, status) {
  const session = sessions[sessionId];
  if (!session) return;
  const message = session.messages.find((item) => item.id === messageId);
  if (message && message.status === 'read' && status !== 'read') return;
  if (message) {
    message.status = status;
    saveSessions();
  }
  io.to(room(sessionId)).emit('chat:message-status', { id: messageId, status });
}

function room(sessionId) {
  return `session:${sessionId}`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleString('az-AZ', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/* ------------------------------ Admin panel ----------------------------- */

const ADMIN_DIR = path.join(__dirname, 'private', 'admin');

function adminSecret() {
  return process.env.ADMIN_PASSWORD || process.env.ADMIN_KEY || 'red-chat-admin';
}

function adminToken() {
  return crypto.createHmac('sha256', adminSecret()).update('red-admin-session').digest('hex');
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((part) => {
        const index = part.indexOf('=');
        if (index === -1) return ['', ''];
        return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
      })
      .filter(([key]) => key)
  );
}

function isAdminRequest(req) {
  return parseCookies(req.headers.cookie).red_admin === adminToken();
}

function isAdminSocket(socket) {
  return parseCookies(socket.handshake.headers.cookie || '').red_admin === adminToken();
}

function lastAt(session) {
  const last = session.messages[session.messages.length - 1];
  return last ? last.at : session.createdAt;
}

function sessionSummary(session) {
  const last = session.messages[session.messages.length - 1];
  return {
    id: session.id,
    phone: session.phone || session.name || '—',
    status: session.status,
    lastText: last ? last.text : '',
    lastAt: lastAt(session),
    count: session.messages.length,
  };
}

function allSummaries() {
  return Object.values(sessions)
    .sort((a, b) => lastAt(b) - lastAt(a))
    .map(sessionSummary);
}

function syncAdmins() {
  io.to('admins').emit('admin:sync', { sessions: allSummaries() });
}

/* -------------------------- Onlayn / son görülmə -------------------------- */

function operatorPresencePayload() {
  return { online: adminSockets.size > 0, lastSeen: operatorLastSeen };
}

function broadcastOperatorPresence() {
  const payload = operatorPresencePayload();
  io.emit('presence:operator', payload);
  io.to('admins').emit('admin:presence-operator', payload);
}

function visitorPresencePayload(sessionId) {
  const session = sessions[sessionId];
  if (!session) return null;
  return {
    sessionId,
    online: (visitorSockets.get(sessionId)?.size || 0) > 0,
    lastSeen: session.visitorLastSeen || session.createdAt || 0,
  };
}

function broadcastVisitorPresence(sessionId) {
  const payload = visitorPresencePayload(sessionId);
  if (payload) io.to('admins').emit('presence:visitor', payload);
}

/* ------------------------------- Telegram ------------------------------- */

let bot = null;
const telegramMessageToSession = new Map();

// Qrup ID-si bot tərəfindən /forum əmri ilə də təyin edilə bilər.
let telegramTargetId = TELEGRAM_CHAT_ID;
let forumEnabled = TELEGRAM_FORUM;
const savedTarget = readJson(TARGET_FILE, {});
if (savedTarget.chatId) telegramTargetId = String(savedTarget.chatId);
if (typeof savedTarget.forum === 'boolean') forumEnabled = savedTarget.forum;

function saveTelegramTarget() {
  writeJson(TARGET_FILE, { chatId: telegramTargetId, forum: forumEnabled });
}

function telegramAllowed(chatId) {
  if (!telegramTargetId) return false;
  return String(chatId) === String(telegramTargetId);
}

function rememberTelegramMessage(messageId, session) {
  telegramMessageToSession.set(messageId, session.id);
  session.telegramMessageIds = [...(session.telegramMessageIds || []), messageId].slice(-100);
  saveSessions();
  if (telegramMessageToSession.size > 1000) {
    const oldest = telegramMessageToSession.keys().next().value;
    telegramMessageToSession.delete(oldest);
  }
}

// Cavab hansı müştəriyə aid olduğunu üç yolla tapır:
// 1) Telegram mesaj ID-si (xəritə), 2) saxlanılan ID-lər, 3) mesajdakı söhbət kodu.
function findSessionByTelegramMessage(replyTo) {
  if (!replyTo) return null;

  const messageId = replyTo.message_id;
  if (telegramMessageToSession.has(messageId)) {
    return sessions[telegramMessageToSession.get(messageId)] || null;
  }

  const saved = Object.values(sessions).find((item) =>
    (item.telegramMessageIds || []).includes(messageId)
  );
  if (saved) {
    rememberTelegramMessage(messageId, saved);
    return saved;
  }

  const codeMatch = String(replyTo.text || replyTo.caption || '').match(
    /<code>([A-Z0-9]{6})<\/code>/
  );
  if (codeMatch && sessions[codeMatch[1]]) return sessions[codeMatch[1]];

  return null;
}

function findSessionByThread(threadId) {
  if (!threadId) return null;
  return Object.values(sessions).find((item) => item.telegramTopicId === threadId) || null;
}

async function ensureForumTopic(session) {
  if (!bot || !forumEnabled || !telegramTargetId) return null;
  if (session.telegramTopicId) return session.telegramTopicId;

  // Müştəriyə yalnız telefon nömrəsi görünür — söhbət kodu göstərilmir.
  const name = `👤 ${session.phone || session.name || 'Müştəri'}`.slice(0, 128);
  try {
    const topic = await bot.telegram.createForumTopic(telegramTargetId, name);
    session.telegramTopicId = topic.message_thread_id;
    saveSessions();
    console.log('[telegram] yeni topic:', name, '→', session.telegramTopicId);
    return session.telegramTopicId;
  } catch (err) {
    console.warn('[telegram] topic yaradılmadı, adi mesaja keçildi:', err.message);
    return null;
  }
}

function telegramFileSource(media) {
  return { source: path.join(UPLOAD_DIR, path.basename(media.url || '')) };
}

function safeCaption(value) {
  const clean = String(value || '').trim();
  // Telegram caption limiti 1024 simvoldur.
  return clean ? clean.slice(0, 1024) : undefined;
}

// Media növünə uyğun ən yaxşı Telegram göndərmə üsulunu seçir.
// Uyğunsuz format olduqda avtomatik növbəti üsula (səs → audio → sənəd) keçir.
async function sendTelegramMedia(media, caption, extra = {}) {
  if (!bot || !telegramTargetId || !media?.url) return null;

  const src = telegramFileSource(media);
  const withCaption = {
    caption: safeCaption(caption),
    parse_mode: 'HTML',
    ...extra,
  };
  const withoutCaption = { ...extra };

  async function attempt(label, send) {
    try {
      return await send();
    } catch (err) {
      console.warn(`[telegram] ${label} alınmadı:`, err.message);
      return null;
    }
  }

  if (media.type === 'image') {
    return (
      (await attempt('sendPhoto', () => bot.telegram.sendPhoto(telegramTargetId, src, withCaption))) ||
      (await attempt('sendDocument', () => bot.telegram.sendDocument(telegramTargetId, src, withCaption)))
    );
  }

  if (media.type === 'audio') {
    return (
      (await attempt('sendVoice', () => bot.telegram.sendVoice(telegramTargetId, src, withCaption))) ||
      (await attempt('sendAudio', () => bot.telegram.sendAudio(telegramTargetId, src, withCaption))) ||
      (await attempt('sendDocument', () => bot.telegram.sendDocument(telegramTargetId, src, withCaption)))
    );
  }

  if (media.type === 'sticker') {
    const isWebp =
      String(media.mimeType || '').includes('webp') || /\.webp$/i.test(String(media.url || ''));
    if (isWebp) {
      const sent = await attempt('sendSticker', () =>
        bot.telegram.sendSticker(telegramTargetId, src, withoutCaption)
      );
      if (sent) return sent;
    }
    return (
      (await attempt('sendPhoto', () => bot.telegram.sendPhoto(telegramTargetId, src, withCaption))) ||
      (await attempt('sendDocument', () => bot.telegram.sendDocument(telegramTargetId, src, withCaption)))
    );
  }

  return attempt('sendDocument', () =>
    bot.telegram.sendDocument(telegramTargetId, src, withCaption)
  );
}

async function notifyTelegram(session, text, media = null) {
  if (!bot || !telegramTargetId) return;

  const body =
    `💬 <b>Yeni şəxsi mesaj</b>\n` +
    `📞 <b>Nömrə:</b> ${escapeHtml(session.phone || session.name || '—')}\n` +
    `🕒 <b>Vaxt:</b> ${formatTime(Date.now())}\n\n` +
    `${escapeHtml(text)}\n\n` +
    `<i>Cavab üçün bu mesaja reply edin və ya topic-də yazın.</i>`;

  try {
    const threadId = await ensureForumTopic(session);
    const extra = {
      parse_mode: 'HTML',
      reply_markup: Markup.inlineKeyboard([
        Markup.button.callback('✅ Söhbəti bağla', `close:${session.id}`),
      ]),
    };
    if (threadId) extra.message_thread_id = threadId;

    let sent = null;
    const caption =
      `💬 ${escapeHtml(session.phone || '—')}\n` +
      (text ? `${escapeHtml(text)}\n` : '') +
      (media ? `📎 ${escapeHtml(media.fileName || media.type)}` : '');

    if (media) {
      // Səs → voice, uyğun deyilsə audio, o da alınmasa sənəd kimi göndərilir.
      sent = await sendTelegramMedia(media, caption, extra);
    }

    // Media göndərilməsə belə operator mətni görsün.
    if (!sent) {
      sent = await bot.telegram.sendMessage(telegramTargetId, body, extra);
    }

    if (sent) rememberTelegramMessage(sent.message_id, session);
  } catch (err) {
    console.error('[telegram] mesaj göndərilmədi:', err.message);
  }
}

// Telegram-dan gələn səsli mesajı serverə endirib veb-chat üçün media obyektinə çevirir.
async function downloadTelegramVoice(fileId, fileName = '') {
  const link = await bot.telegram.getFileLink(fileId);
  const response = await fetch(String(link));
  if (!response.ok) throw new Error('Səs faylı endirilmədi');

  const buffer = Buffer.from(await response.arrayBuffer());
  const ext = path.extname(fileName || '').toLowerCase().slice(1, 10) || 'oga';
  const storedName = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, storedName), buffer);

  return {
    url: `/uploads/${storedName}`,
    type: 'audio',
    fileName: fileName || `voice.${ext}`,
    fileSize: buffer.length,
    mimeType: ext === 'mp3' ? 'audio/mpeg' : 'audio/ogg',
  };
}

// Admin panelindən / API-dən göndərilən cavab Telegram topic-də də görünsün.
async function notifyTelegramReply(session, message) {
  if (!bot || !telegramTargetId || !session.telegramTopicId) return;

  const label =
    message.text ||
    (message.type === 'audio' ? '🎙 Səsli mesaj' : message.fileName ? `📎 ${message.fileName}` : '📎 Media');
  const extra = { parse_mode: 'HTML', message_thread_id: session.telegramTopicId };

  try {
    // Operatorun səs/foto/fayl cavabı da Telegram-da görünsün.
    if (message.mediaUrl && message.type !== 'text') {
      const sent = await sendTelegramMedia(
        {
          url: message.mediaUrl,
          type: message.type,
          fileName: message.fileName,
          mimeType: message.mimeType,
        },
        `↩️ <b>Siz cavab verdiniz</b>${message.text ? `\n\n${escapeHtml(message.text)}` : ''}`,
        extra
      );
      if (sent) return;
    }

    await bot.telegram.sendMessage(
      telegramTargetId,
      `↩️ <b>Siz cavab verdiniz</b>\n\n${escapeHtml(label)}`,
      extra
    );
  } catch (err) {
    console.warn('[telegram] cavab əks etdirilmədi:', err.message);
  }
}

function sendOperatorReply(sessionId, text, media, isSticker, replyTo, ctx) {
  const session = sessions[sessionId];
  if (!session) {
    if (ctx) ctx.reply('⚠️ Bu söhbət artıq mövcud deyil və ya bağlanıb.').catch(() => {});
    return;
  }

  const message = addMessage(sessionId, 'operator', text, media, isSticker, replyTo);
  if (!message) return;

  markVisitorMessagesRead(sessionId);
  io.to(room(sessionId)).emit('chat:message', message);
  io.to(room(sessionId)).emit('chat:typing', { active: false });

  io.to('admins').emit('admin:message', {
    sessionId,
    message,
    phone: session.phone || session.name || '—',
  });
  syncAdmins();

  // Telegram-dan gəlməyibsə, cavab həmin şəxsi topic-də də görünür.
  if (!ctx) notifyTelegramReply(session, message);

  if (session.status !== 'open') {
    session.status = 'open';
    saveSessions();
    io.to(room(sessionId)).emit('chat:status', { status: 'open' });
  }

  if (ctx) {
    ctx.reply('✅ Cavab göndərildi').catch(() => {});
  }
}

function setupTelegram() {
  if (!BOT_TOKEN) {
    console.log('[telegram] BOT_TOKEN boşdur — Telegram rejimi qapalı, test API işləyir.');
    return;
  }

  bot = new Telegraf(BOT_TOKEN);

  bot.start((ctx) => {
    if (!telegramTargetId) {
      console.log('[telegram] /start — chat ID:', ctx.chat.id);
      return ctx.reply(
        `👋 Bot işləyir.\n\nSizin <b>chat ID</b>: <code>${ctx.chat.id}</code>\n` +
          'Şəxsi mesaj rejimi üçün bu chatda yazın və ya qrupda <code>/forum</code> əmrini göndərin.',
        { parse_mode: 'HTML' }
      );
    }
    if (!telegramAllowed(ctx.chat.id)) return;
    ctx.reply(
      '👋 RED Dəstək botuna xoş gəlmisiniz.\n\n' +
        (forumEnabled
          ? 'Hər müştərinin öz <b>şəxsi topic</b>-i var. Cavab üçün o topic-də yazın — birbaşa müştəriyə gedər.\n\n'
          : 'Ziyarətçi mesaj yazanda buraya düşər. Cavab üçün həmin mesaja <b>reply</b> edin.\n\n') +
        'Səsli cavab üçün topic-də mikrofona basıb səs göndərin — müştəriyə çatar.\n\n' +
        'Əmrlər:\n' +
        '• /forum — bu qrupu şəxsi mesaj rejiminə keçir\n' +
        '• /status — aktiv söhbətlər\n' +
        '• /chatid — bu chatin ID-si',
      { parse_mode: 'HTML' }
    );
  });

  // Qrup Topics rejimində bu əmr kifayətdir — .env redaktə etməyə ehtiyac yoxdur.
  bot.command('forum', async (ctx) => {
    const chat = ctx.chat;
    if (chat.type !== 'supergroup' && chat.type !== 'group') {
      return ctx.reply('Forum rejimi üçün botu bir qrupa əlavə edib, orada /forum yazın.');
    }
    try {
      const admins = await bot.telegram.getChatAdministrators(chat.id);
      const isAdmin = admins.some((member) => member.user.id === ctx.from?.id);
      if (!isAdmin) return ctx.reply('❌ Bu əmri yalnız qrup administratoru işlədə bilər.');
    } catch {
      return ctx.reply('❌ Botun administrator siyahısını oxumaq icazəsi yoxdur.');
    }
    telegramTargetId = String(chat.id);
    forumEnabled = true;
    saveTelegramTarget();
    await ctx.reply(
      '✅ <b>Şəxsi mesaj rejimi aktiv</b>\n\n' +
        'Hər müştəri üçün ayrı topic açılacaq. Müştəri nömrəsi topic-in adında görünür. ' +
        'Cavab üçün topic-də yazın — birbaşa ona gedər.',
      { parse_mode: 'HTML' }
    );
  });

  bot.command('chatid', (ctx) => {
    ctx.reply(
      `Bu chatin ID-si: <code>${ctx.chat.id}</code>\n` +
        'Şəxsi mesaj rejimi üçün qrupda <code>/forum</code> yazın.',
      { parse_mode: 'HTML' }
    );
  });

  bot.command('status', (ctx) => {
    if (!telegramAllowed(ctx.chat.id)) return;
    const active = Object.values(sessions).filter((item) => item.status === 'open');
    if (!active.length) return ctx.reply('Aktiv söhbət yoxdur.');
    const lines = active.map(
      (item) =>
        `• ${escapeHtml(item.phone || item.name || '—')} ` +
        `(${item.messages.length} mesaj, ${formatTime(item.createdAt)})`
    );
    ctx.reply(`Aktiv söhbətlər:\n${lines.join('\n')}`, { parse_mode: 'HTML' });
  });

  // Topic-də /typing yazsaq müştəri "yazır..." görər — kod tələb olunmur.
  bot.command('typing', (ctx) => {
    if (!telegramAllowed(ctx.chat.id)) return;
    const session = findSessionByThread(ctx.message.message_thread_id);
    if (!session) return ctx.reply('Əvvəlcə müştərinin topic-ində yazın.');
    io.to(room(session.id)).emit('chat:typing', { active: true });
    ctx.reply('Yazıyor göstəricisi 5 saniyə görünəcək.').catch(() => {});
    setTimeout(() => {
      io.to(room(session.id)).emit('chat:typing', { active: false });
    }, 5000);
  });

  bot.action(/^close:(.+)$/, async (ctx) => {
    if (!telegramAllowed(ctx.chat.id)) return ctx.answerCbQuery('❌ İcazə yoxdur.');
    const sessionId = ctx.match[1];
    const session = sessions[sessionId];
    if (!session) return ctx.answerCbQuery('Söhbət tapılmadı.');
    session.status = 'closed';
    saveSessions();
    io.to(room(sessionId)).emit('chat:status', { status: 'closed' });
    syncAdmins();
    await ctx.answerCbQuery('✅ Söhbət bağlandı');
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
  });

  // Telegramdan səsli mesaj (voice / audio) göndərsəniz, müştəriyə avtomatik çatır.
  bot.on(['voice', 'audio'], async (ctx) => {
    if (!telegramAllowed(ctx.chat.id)) return;

    const message = ctx.message;
    const session =
      findSessionByThread(message.message_thread_id) ||
      findSessionByTelegramMessage(message.reply_to_message);

    if (!session) {
      return ctx.reply('Səs göndərmək üçün müştərinin topic-ində yazın və ya mesaja reply edin.');
    }

    try {
      const file = message.voice || message.audio;
      const media = await downloadTelegramVoice(
        file.file_id,
        message.voice ? 'voice.oga' : file.file_name || 'audio.mp3'
      );
      sendOperatorReply(session.id, '', media, false, null, ctx);
    } catch (err) {
      ctx.reply(`⚠️ Səs göndərilmədi: ${err.message}`).catch(() => {});
    }
  });

  bot.on('text', (ctx) => {
    if (!telegramAllowed(ctx.chat.id)) return;

    const threadSession = findSessionByThread(ctx.message.message_thread_id);
    if (threadSession) {
      sendOperatorReply(threadSession.id, ctx.message.text, null, false, null, ctx);
      return;
    }

    const session = findSessionByTelegramMessage(ctx.message.reply_to_message);
    if (session) {
      sendOperatorReply(session.id, ctx.message.text, null, false, null, ctx);
      return;
    }

    ctx.reply(
      'Cavab vermək üçün müştərinin <b>topic</b>-ində yazın və ya mesaja <b>reply</b> edin.',
      { parse_mode: 'HTML' }
    );
  });

  if (!telegramTargetId) {
    console.log('⚠️  Telegram hədəfi təyin olunmayıb — bot mesajlarını qəbul etməyəcək.');
  }

  bot
    .launch()
    .then(() => console.log('[telegram] bot işə salındı'))
    .catch((err) => console.error('[telegram] başlatma xətası:', err.message));

  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));
}

/* -------------------------------- Socket -------------------------------- */

io.on('connection', (socket) => {
  socket.on('chat:start', async ({ phone, sessionId } = {}) => {
    try {
      const cleanPhone = String(phone || '').trim().slice(0, 30);
      if (cleanPhone.replace(/\D/g, '').length < 7) {
        socket.emit('chat:error', { message: 'Düzgün telefon nömrəsi daxil edin.' });
        return;
      }

      let session;
      if (sessionId && sessions[sessionId]) {
        session = sessions[sessionId];
      } else {
        const byPhone = findSessionByPhone(cleanPhone);
        session = byPhone || createSession(cleanPhone);
      }

      if (session.status === 'closed') {
        // Müştəri qayıdanda köhnə mesajlar silinməsin — söhbət yenidən açılır.
        session.status = 'open';
        saveSessions();
        syncAdmins();
        io.to(room(session.id)).emit('chat:status', { status: 'open' });
      }

      socket.data.sessionId = session.id;
      socket.join(room(session.id));

      if (!visitorSockets.has(session.id)) visitorSockets.set(session.id, new Set());
      visitorSockets.get(session.id).add(socket.id);
      broadcastVisitorPresence(session.id);

      socket.emit('chat:ready', {
        sessionId: session.id,
        phone: session.phone,
        status: session.status,
        messages: session.messages,
        resumed: session.messages.length > 0,
        presence: operatorPresencePayload(),
      });
      socket.emit('presence:operator', operatorPresencePayload());
      markOperatorMessagesRead(session.id);
      trackEvent('chat_open');
    } catch (err) {
      console.error('[socket] chat:start xətası:', err.message);
      socket.emit('chat:error', { message: 'Söhbət başladılmadı.' });
    }
  });

  socket.on('chat:message', async ({ text, media, sticker, replyTo } = {}) => {
    const sessionId = socket.data.sessionId;
    if (!sessionId || !sessions[sessionId]) return;

    const clean = String(text || '')
      .replace(/\u0000/g, '')
      .trim()
      .slice(0, 2000);
    const safeMedia = cleanMedia(media);
    const isSticker = Boolean(sticker) && !safeMedia;

    if (!clean && !safeMedia && !isSticker) return;

    const message = addMessage(sessionId, 'visitor', clean, safeMedia, isSticker, replyTo);
    if (!message) return;

    io.to(room(sessionId)).emit('chat:message', message);
    io.to('admins').emit('admin:message', {
      sessionId,
      message,
      phone: sessions[sessionId].phone || sessions[sessionId].name || '—',
    });
    syncAdmins();

    await notifyTelegram(sessions[sessionId], clean, safeMedia);
    setMessageStatus(sessionId, message.id, 'delivered');
    trackEvent('message_sent');
  });

  socket.on('admin:join', () => {
    if (!isAdminSocket(socket)) {
      socket.emit('admin:error', { message: 'Admin icazəsi yoxdur.' });
      return;
    }
    socket.join('admins');
    adminSockets.add(socket.id);
    socket.data.isAdmin = true;
    operatorLastSeen = Date.now();
    savePresence();
    broadcastOperatorPresence();
    socket.emit('admin:sync', { sessions: allSummaries() });
    socket.emit('admin:presence-operator', operatorPresencePayload());
    Object.keys(sessions).forEach((id) => {
      const payload = visitorPresencePayload(id);
      if (payload) socket.emit('presence:visitor', payload);
    });
    socket.emit('admin:statuses', { statuses: activeStatuses() });
  });

  socket.on('admin:select', ({ sessionId } = {}) => {
    if (!isAdminSocket(socket)) return;
    const session = sessions[String(sessionId || '')];
    if (!session) return socket.emit('admin:error', { message: 'Söhbət tapılmadı.' });
    markVisitorMessagesRead(session.id);
    socket.emit('admin:conversation', {
      id: session.id,
      phone: session.phone || session.name || '—',
      status: session.status,
      messages: session.messages,
    });
  });

  socket.on('admin:reply', ({ sessionId, text, media, sticker, replyTo } = {}) => {
    if (!isAdminSocket(socket)) {
      return socket.emit('admin:error', { message: 'İcazə yoxdur.' });
    }
    const clean = String(text || '').trim().slice(0, 2000);
    const safeMedia = cleanMedia(media);
    const isSticker = Boolean(sticker) && !safeMedia;
    const id = String(sessionId || '');
    if ((!clean && !safeMedia && !isSticker) || !sessions[id]) return;
    sendOperatorReply(id, clean, safeMedia, isSticker, replyTo, null);
  });

  socket.on('admin:close', ({ sessionId } = {}) => {
    if (!isAdminSocket(socket)) return;
    const session = sessions[String(sessionId || '')];
    if (!session) return;
    session.status = 'closed';
    saveSessions();
    io.to(room(session.id)).emit('chat:status', { status: 'closed' });
    syncAdmins();
    socket.emit('admin:conversation', {
      id: session.id,
      phone: session.phone || session.name || '—',
      status: session.status,
      messages: session.messages,
    });
  });

  socket.on('admin:typing', ({ sessionId, active } = {}) => {
    if (!isAdminSocket(socket)) return;
    const id = String(sessionId || '');
    if (!sessions[id]) return;
    if (active) operatorTypingRooms.add(id);
    else operatorTypingRooms.delete(id);
    io.to(room(id)).emit('chat:typing', { active: Boolean(active) });
  });

  socket.on('chat:seen', () => {
    const sessionId = socket.data.sessionId;
    if (sessionId) markOperatorMessagesRead(sessionId);
  });

  socket.on('status:list', () => {
    socket.emit('status:list', { statuses: activeStatuses() });
  });

  socket.on('status:view', ({ id } = {}) => {
    const item = statuses.find((status) => status.id === id);
    if (!item) return;
    item.views = Array.isArray(item.views) ? item.views : [];
    const viewer = socket.data.sessionId || `anon:${socket.id}`;
    if (!item.views.includes(viewer)) {
      item.views.push(viewer);
      saveStatuses();
      io.to('admins').emit('admin:statuses', { statuses: activeStatuses() });
    }
  });

  socket.on('chat:typing', ({ active } = {}) => {
    const sessionId = socket.data.sessionId;
    if (!sessionId || !sessions[sessionId]) return;
    if (active) visitorTypingRooms.add(sessionId);
    else visitorTypingRooms.delete(sessionId);
    io.to('admins').emit('admin:typing', { sessionId, active: Boolean(active) });
  });

  socket.on('chat:react', ({ messageId, emoji } = {}) => {
    const sessionId = socket.data.sessionId;
    if (!sessionId || !sessions[sessionId] || !messageId || !emoji) return;
    const session = sessions[sessionId];
    const message = session.messages.find((item) => item.id === messageId);
    if (!message) return;

    message.reactions = message.reactions || {};
    message.reactions[emoji] = message.reactions[emoji] || [];
    const index = message.reactions[emoji].indexOf('visitor');
    if (index === -1) message.reactions[emoji].push('visitor');
    else message.reactions[emoji].splice(index, 1);
    if (!message.reactions[emoji].length) delete message.reactions[emoji];

    saveSessions();
    io.to(room(sessionId)).emit('chat:reaction', { messageId, reactions: message.reactions });
    io.to('admins').emit('admin:reaction', { sessionId, messageId, reactions: message.reactions });
  });

  socket.on('admin:react', ({ sessionId, messageId, emoji } = {}) => {
    if (!isAdminSocket(socket)) return;
    const session = sessions[String(sessionId || '')];
    if (!session || !messageId || !emoji) return;
    const message = session.messages.find((item) => item.id === messageId);
    if (!message) return;

    message.reactions = message.reactions || {};
    message.reactions[emoji] = message.reactions[emoji] || [];
    const index = message.reactions[emoji].indexOf('operator');
    if (index === -1) message.reactions[emoji].push('operator');
    else message.reactions[emoji].splice(index, 1);
    if (!message.reactions[emoji].length) delete message.reactions[emoji];

    saveSessions();
    io.to(room(session.id)).emit('chat:reaction', { messageId, reactions: message.reactions });
    io.to('admins').emit('admin:reaction', { sessionId: session.id, messageId, reactions: message.reactions });
  });

  socket.on('disconnect', () => {
    if (socket.data.isAdmin) {
      adminSockets.delete(socket.id);
      if (adminSockets.size === 0) {
        operatorLastSeen = Date.now();
        savePresence();
      }
      broadcastOperatorPresence();

      // Operator yazarkən paneli bağlasa, müştəridə "yazır..." asılı qalmasın.
      operatorTypingRooms.forEach((id) => io.to(room(id)).emit('chat:typing', { active: false }));
      operatorTypingRooms.clear();
    }

    const sessionId = socket.data.sessionId;
    if (sessionId && visitorSockets.has(sessionId)) {
      const sockets = visitorSockets.get(sessionId);
      sockets.delete(socket.id);
      if (!sockets.size) {
        visitorSockets.delete(sessionId);
        visitorTypingRooms.delete(sessionId);
        io.to('admins').emit('admin:typing', { sessionId, active: false });
        if (sessions[sessionId]) {
          sessions[sessionId].visitorLastSeen = Date.now();
          saveSessions();
        }
      }
      broadcastVisitorPresence(sessionId);
    }
    // Söhbət və mesajlar saxlanılır; müştəri nömrəsi ilə qayıdıb davam edir.
  });
});

/* ---------------------------------- API --------------------------------- */

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    bot: Boolean(bot),
    telegram: Boolean(bot && telegramTargetId),
    forum: forumEnabled,
    operatorsOnline: adminSockets.size,
    statuses: activeStatuses().length,
    activeSessions: Object.values(sessions).filter((item) => item.status === 'open').length,
  });
});

/* ------------------------------ Analitika API ------------------------------ */

app.post('/api/analytics/event', (req, res) => {
  const event = String(req.body?.event || '').trim();
  const pathName = String(req.body?.path || '').trim();
  if (!trackEvent(event, pathName)) {
    return res.status(400).json({ ok: false, error: 'Naməlum hadisə' });
  }
  res.json({ ok: true });
});

app.get('/api/admin/analytics', (req, res) => {
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'İcazə yoxdur' });

  const today = new Date().toISOString().slice(0, 10);
  const days = Object.keys(analytics.days)
    .sort()
    .slice(-14)
    .map((day) => ({ day, ...analytics.days[day] }));

  const pages = Object.entries(analytics.pages || {})
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 10)
    .map(([pathName, count]) => ({ path: pathName, count: Number(count) || 0 }));

  res.json({
    ok: true,
    totals: analytics.totals,
    today: analytics.days[today] || {},
    days,
    pages,
    updatedAt: analytics.updatedAt || 0,
  });
});

app.get('/api/status', (_req, res) => {
  res.json({ statuses: activeStatuses() });
});

app.post('/api/admin/status', (req, res) => {
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'İcazə yoxdur' });

  const text = String(req.body?.text || '').trim().slice(0, 500);
  const media = cleanMedia(req.body?.media);
  if (!text && !media) return res.status(400).json({ error: 'Status mətni və ya media lazımdır' });

  const now = Date.now();
  const item = {
    id: Math.random().toString(36).slice(2, 10),
    text,
    mediaUrl: media ? media.url : null,
    mediaType: media ? media.type : null,
    fileName: media ? media.fileName : null,
    at: now,
    expiresAt: now + DAY_MS,
    views: [],
  };
  statuses.push(item);
  saveStatuses();
  io.emit('status:new', item);
  io.to('admins').emit('admin:statuses', { statuses: activeStatuses() });
  res.json({ ok: true, status: item });
});

app.delete('/api/admin/status/:id', (req, res) => {
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'İcazə yoxdur' });
  const id = String(req.params.id || '');
  statuses = statuses.filter((item) => item.id !== id);
  saveStatuses();
  io.emit('status:removed', { id });
  io.to('admins').emit('admin:statuses', { statuses: activeStatuses() });
  res.json({ ok: true });
});

app.get('/admin', (req, res) => {
  const file = isAdminRequest(req) ? 'index.html' : 'login.html';
  res.sendFile(path.join(ADMIN_DIR, file));
});

app.use('/admin-assets', express.static(ADMIN_DIR));

app.post('/api/admin/login', (req, res) => {
  const expected = process.env.ADMIN_PASSWORD || process.env.ADMIN_KEY || '';
  const password = String(req.body?.password || '');
  if (!expected || password !== expected) {
    return res.status(401).json({ error: 'Parol yanlışdır' });
  }
  res.setHeader(
    'Set-Cookie',
    `red_admin=${adminToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`
  );
  res.json({ ok: true });
});

app.post('/api/admin/logout', (_req, res) => {
  res.setHeader('Set-Cookie', 'red_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/admin/export', (req, res) => {
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'İcazə yoxdur' });

  const payload = JSON.stringify(
    { exportedAt: new Date().toISOString(), sessions: Object.values(sessions) },
    null,
    2
  );
  const date = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="red-chat-yedek-${date}.json"`);
  res.send(payload);
});

// Bəzi brauzerlər fayl adını latin1 kimi göndərir — UTF-8-ə çeviririk.
function decodeUploadName(name) {
  const value = String(name || '').trim();
  if (!value) return '';
  try {
    const utf8 = Buffer.from(value, 'latin1').toString('utf8');
    if (!utf8.includes('\uFFFD') && /[^\x00-\x7F]/.test(utf8)) return utf8;
  } catch {
    // Olduğu kimi saxla.
  }
  return value;
}

app.post(
  '/api/upload',
  (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (!err) return next();
      console.warn('[upload] xəta:', err.code || err.message);
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'Fayl çox böyükdür (maksimum 20 MB).' });
      }
      return res.status(400).json({ error: 'Fayl yüklənmədi. Yenidən cəhd edin.' });
    });
  },
  (req, res) => {
    const sessionId = String(req.body?.sessionId || '');
    const session = sessions[sessionId];
    const isAdmin = isAdminRequest(req);

    if (!isAdmin && !session) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Söhbət tapılmadı' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Fayl tapılmadı' });
    }

    const requestedType = ['image', 'audio', 'file', 'sticker'].includes(req.body?.type)
      ? req.body.type
      : null;
    const mimeType = req.file.mimetype || '';
    let type = requestedType;
    if (!type) {
      if (mimeType.startsWith('image/')) type = 'image';
      else if (mimeType.startsWith('audio/')) type = 'audio';
      else type = 'file';
    }
    if (type === 'sticker' && !mimeType.startsWith('image/')) type = 'file';

    const fileName =
      decodeUploadName(req.file.originalname).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200) ||
      req.file.filename;

    res.json({
      ok: true,
      url: `/uploads/${req.file.filename}`,
      type,
      fileName,
      fileSize: req.file.size,
      mimeType,
    });
  }
);

app.post('/api/reply', (req, res) => {
  if (!ADMIN_KEY || req.body?.key !== ADMIN_KEY) {
    return res.status(401).json({ error: 'İcazə yoxdur' });
  }

  const { sessionId, text } = req.body || {};
  const id = String(sessionId || '').toUpperCase();
  const clean = String(text || '').trim();
  const safeMedia = cleanMedia(req.body?.media);

  if (!sessions[id] || (!clean && !safeMedia)) {
    return res.status(400).json({ error: 'Söhbət və ya mesaj tapılmadı' });
  }

  const replyTo = req.body?.replyTo || null;
  sendOperatorReply(id, clean, safeMedia, false, replyTo, null);
  res.json({ ok: true });
});

/* -------------------------------- Başlat -------------------------------- */

setupTelegram();

server.listen(PORT, () => {
  console.log(`RED Chat hazırdır: http://localhost:${PORT}`);
});
