const socket = io();

const $ = (id) => document.getElementById(id);

const intro = $('intro');
const composer = $('composer');
const messagesEl = $('messages');
const chatEl = $('chat');
const typingEl = $('typing');
const phoneInput = $('phoneInput');
const phoneError = $('phoneError');
const messageInput = $('messageInput');
const startBtn = $('startBtn');
const peerStatus = $('peerStatus');
const sessionCode = $('sessionCode');
const menu = $('menu');
const menuBtn = $('menuBtn');
const scrollBtn = $('scrollBtn');
const offlineBanner = $('offlineBanner');
const emojiPicker = $('emojiPicker');

let currentSessionId = localStorage.getItem('red_chat_session') || null;
let savedPhone = localStorage.getItem('red_chat_phone') || '';
let starting = false;
let sessionStatus = 'open';
let lastDay = null;
let lastRole = null;
let replyToId = null;
let replyToMessage = null;
const messageStore = new Map();
let soundEnabled = localStorage.getItem('red_chat_sound') !== 'off';
let typingTimer = null;
let reactionTargetId = null;
let operatorPresence = { online: false, lastSeen: 0 };
let operatorTyping = false;
let operatorTypingTimer = null;
let statuses = [];
let statusIndex = 0;
let statusTimer = null;
let seenStatuses = [];
try {
  seenStatuses = JSON.parse(localStorage.getItem('red_status_seen') || '[]');
  if (!Array.isArray(seenStatuses)) seenStatuses = [];
} catch {
  seenStatuses = [];
}

const EMOJIS = [
  '😀', '😂', '🥰', '😍', '😎', '🤔', '👍', '👎',
  '🙏', '👏', '💪', '❤️', '🔥', '✨', '✅', '❌',
  '⚡', '🎉', '😊', '😅', '🤝', '💯', '📞', '💬',
];

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit' });
}

function dayLabel(timestamp) {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return 'Bugün';
  if (date.toDateString() === yesterday.toDateString()) return 'Dünən';
  return date.toLocaleDateString('az-AZ', { day: 'numeric', month: 'long' });
}

const STICKERS = [
  '😀', '😂', '🥰', '😍', '😎', '🤔', '👍', '❤️',
  '🔥', '✨', '🎉', '💯', '🙏', '👏', '💪', '🤣',
  '😊', '😅', '🤝', '🤩', '😘', '😜', '🤪', '🤫',
];

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isNearBottom() {
  return chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 150;
}

function scrollToBottom(force = false) {
  if (force || isNearBottom()) chatEl.scrollTop = chatEl.scrollHeight;
  scrollBtn.classList.toggle('hidden', isNearBottom());
}

function tickText(status) {
  return status === 'sent' ? '✓' : '✓✓';
}

function appendMessage(message) {
  if (messagesEl.querySelector(`[data-id="${message.id}"]`)) return;

  const day = new Date(message.at).toDateString();
  if (day !== lastDay) {
    const separator = document.createElement('div');
    separator.className = 'date-sep';
    separator.textContent = dayLabel(message.at);
    messagesEl.appendChild(separator);
    lastDay = day;
    lastRole = null;
  }

  const grouped = lastRole === message.role;
  const wrap = document.createElement('div');
  wrap.className = `message ${message.role}${grouped ? ' grouped' : ''}`;
  wrap.dataset.id = message.id;
  wrap.dataset.at = message.at;

  if (message.role === 'operator') {
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.textContent = 'R';
    wrap.appendChild(avatar);
  }

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  if (message.replyTo) {
    const quotedMsg = messageStore.get(message.replyTo);
    const quoted = document.createElement('div');
    quoted.className = 'quoted';
    const qName = document.createElement('div');
    qName.className = 'quoted-name';
    qName.textContent = quotedMsg ? (quotedMsg.role === 'visitor' ? 'Siz' : 'RED Dəstək') : 'Mesaj';
    const qText = document.createElement('div');
    qText.className = 'quoted-text';
    qText.textContent = quotedMsg ? (quotedMsg.sticker ? quotedMsg.text : (quotedMsg.text || quotedMsg.fileName || 'Media')) : '...';
    quoted.append(qName, qText);
    bubble.appendChild(quoted);
  }

  if (message.sticker) {
    const media = document.createElement('div');
    media.className = 'bubble-media sticker';
    media.textContent = message.text;
    bubble.appendChild(media);
  } else if (message.type && message.type !== 'text' && message.mediaUrl) {
    const media = document.createElement('div');
    media.className = `bubble-media ${message.type}`;

    if (message.type === 'image' || message.type === 'sticker') {
      const img = document.createElement('img');
      img.src = message.mediaUrl;
      img.alt = message.fileName || '';
      img.loading = 'lazy';
      img.addEventListener('click', () => openLightbox(message.mediaUrl));
      media.appendChild(img);
      if (message.type === 'sticker' && message.text) {
        const stickerText = document.createElement('div');
        stickerText.className = 'bubble-text';
        stickerText.textContent = message.text;
        media.appendChild(stickerText);
      }
    } else if (message.type === 'audio') {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.src = message.mediaUrl;
      media.appendChild(audio);
      if (message.text) {
        const caption = document.createElement('div');
        caption.className = 'bubble-text';
        caption.textContent = message.text;
        media.appendChild(caption);
      }
    } else {
      const link = document.createElement('a');
      link.className = 'file-card';
      link.href = message.mediaUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      link.download = message.fileName || '';
      const icon = document.createElement('div');
      icon.className = 'file-icon';
      icon.textContent = '📄';
      const info = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'file-name';
      name.textContent = message.fileName || 'Fayl';
      const size = document.createElement('div');
      size.className = 'file-size';
      size.textContent = formatSize(message.fileSize);
      info.append(name, size);
      link.append(icon, info);
      media.appendChild(link);
      if (message.text) {
        const caption = document.createElement('div');
        caption.className = 'bubble-text';
        caption.textContent = message.text;
        media.appendChild(caption);
      }
    }

    bubble.appendChild(media);
  } else if (message.text) {
    const text = document.createElement('div');
    text.className = 'bubble-text';
    const fullText = message.text;
    if (fullText.length > 220) {
      const shortText = fullText.slice(0, 220) + '…';
      text.textContent = shortText;
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'more-btn';
      moreBtn.textContent = 'Daha çox';
      let expanded = false;
      moreBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        expanded = !expanded;
        text.textContent = expanded ? fullText : shortText;
        moreBtn.textContent = expanded ? 'Daha az' : 'Daha çox';
      });
      bubble.appendChild(text);
      bubble.appendChild(moreBtn);
    } else {
      text.textContent = fullText;
      bubble.appendChild(text);
    }
  }

  const meta = document.createElement('div');
  meta.className = 'bubble-meta';

  const time = document.createElement('span');
  time.textContent = formatTime(message.at);
  meta.appendChild(time);

  if (message.role === 'visitor') {
    const ticksEl = document.createElement('span');
    ticksEl.className = `ticks${message.status === 'read' ? ' read' : ''}`;
    ticksEl.textContent = tickText(message.status);
    meta.appendChild(ticksEl);
  }

  bubble.appendChild(meta);

  const reactionsEl = document.createElement('div');
  reactionsEl.className = 'reactions';
  renderReactionPills(reactionsEl, message.id, message.reactions || {});
  bubble.appendChild(reactionsEl);

  wrap.appendChild(bubble);
  messagesEl.appendChild(wrap);

  lastRole = message.role;
  scrollToBottom(message.role === 'visitor');

  bubble.addEventListener('dblclick', () => setReplyTo(message));
  bubble.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    reactionTargetId = message.id;
    const picker = $('reactionPicker');
    picker.style.left = `${Math.min(event.clientX - 120, window.innerWidth - 220)}px`;
    picker.style.top = `${Math.max(10, event.clientY - 60)}px`;
    picker.style.bottom = 'auto';
    picker.classList.remove('hidden');
  });

  messageStore.set(message.id, message);

  if (message.role === 'operator') playBeep();
}

function addSystemNote(text) {
  const note = document.createElement('div');
  note.className = 'system';
  note.textContent = text;
  messagesEl.appendChild(note);
  lastRole = null;
  scrollToBottom();
}

function renderMessages(list) {
  messagesEl.innerHTML = '';
  lastDay = null;
  lastRole = null;

  if (!list || list.length === 0) {
    addSystemNote('👋 Salam! Mesajınızı yazın — dəstək komandası sizə qayıdacaq.');
  } else {
    list.forEach(appendMessage);
  }
  scrollToBottom(true);
}

function markRead(upTo) {
  messagesEl.querySelectorAll('.message.visitor').forEach((node) => {
    if (Number(node.dataset.at) <= upTo) {
      const ticksEl = node.querySelector('.ticks');
      if (ticksEl) {
        ticksEl.textContent = '✓✓';
        ticksEl.classList.add('read');
      }
    }
  });
}

const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function renderReactionPills(container, messageId, reactions) {
  container.innerHTML = '';
  Object.entries(reactions || {}).forEach(([emoji, users]) => {
    const count = Array.isArray(users) ? users.length : Number(users) || 0;
    if (!count) return;
    const pill = document.createElement('span');
    pill.className = 'reaction-pill';
    pill.textContent = emoji;
    const countEl = document.createElement('span');
    countEl.className = 'count';
    countEl.textContent = count > 1 ? count : '';
    pill.appendChild(countEl);
    pill.addEventListener('click', () => {
      socket.emit('chat:react', { messageId, emoji });
    });
    container.appendChild(pill);
  });
}

function setReplyTo(message) {
  if (!message) return;
  replyToId = message.id;
  replyToMessage = message;
  $('replyPreviewName').textContent = message.role === 'visitor' ? 'Siz' : 'RED Dəstək';
  $('replyPreviewText').textContent = message.sticker
    ? message.text
    : message.text || message.fileName || 'Media';
  $('replyPreview').classList.remove('hidden');
  messageInput.focus();
}

function clearReplyTo() {
  replyToId = null;
  replyToMessage = null;
  $('replyPreview').classList.add('hidden');
}

function playBeep() {
  if (!soundEnabled) return;
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.07, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.16);
  } catch {}
}

function lastSeenLabel(timestamp) {
  if (!timestamp) return 'oflayn · tezliklə cavab verər';
  const diff = Date.now() - timestamp;
  if (diff < 60 * 1000) return 'son görülmə bir az əvvəl';
  if (diff < 60 * 60 * 1000) return `son görülmə ${Math.floor(diff / 60000)} dəq əvvəl`;
  if (diff < 24 * 60 * 60 * 1000) return `son görülmə ${Math.floor(diff / 3600000)} saat əvvəl`;
  return `son görülmə ${dayLabel(timestamp)}`;
}

function updateStatus() {
  peerStatus.classList.toggle('online', operatorPresence.online);
  peerStatus.classList.toggle('is-typing', operatorTyping);

  if (sessionStatus === 'closed') {
    peerStatus.textContent = 'Söhbət bağlandı';
  } else if (operatorTyping) {
    peerStatus.textContent = 'yazır...';
  } else if (!socket.connected) {
    peerStatus.textContent = 'Bağlanır...';
  } else if (operatorPresence.online) {
    peerStatus.textContent = 'onlayn · adətən tez cavab verir';
  } else {
    peerStatus.textContent = lastSeenLabel(operatorPresence.lastSeen);
  }
}

/* --------------------------- Status / Story --------------------------- */

function seenKey() {
  localStorage.setItem('red_status_seen', JSON.stringify(seenStatuses));
}

function renderStatusStrip() {
  const strip = $('statusStrip');
  strip.innerHTML = '';
  if (!statuses.length) {
    strip.classList.add('hidden');
    return;
  }

  strip.classList.remove('hidden');
  const unseen = statuses.filter((item) => !seenStatuses.includes(item.id)).length;
  const ring = document.createElement('button');
  ring.type = 'button';
  ring.className = `status-ring${unseen ? ' unseen' : ''}`;
  ring.innerHTML = '<span class="status-ring-inner">R</span>';
  ring.addEventListener('click', () => openStatusViewer(0));
  strip.appendChild(ring);

  const label = document.createElement('button');
  label.type = 'button';
  label.className = 'status-strip-label';
  label.textContent = `RED Status${unseen ? ` · ${unseen} yeni` : ''} · ${statuses.length}`;
  label.addEventListener('click', () => openStatusViewer(0));
  strip.appendChild(label);
}

function renderStatusCard() {
  const item = statuses[statusIndex];
  if (!item) return closeStatusViewer();

  const card = $('statusCard');
  card.innerHTML = '';

  const progress = document.createElement('div');
  progress.className = 'status-progress';
  const fill = document.createElement('i');
  progress.appendChild(fill);
  card.appendChild(progress);

  const head = document.createElement('div');
  head.className = 'status-card-head';
  const avatar = document.createElement('span');
  avatar.className = 'status-avatar';
  avatar.textContent = 'R';
  const info = document.createElement('span');
  const name = document.createElement('b');
  name.textContent = 'RED Dəstək';
  const time = document.createElement('small');
  time.textContent = formatTime(item.at);
  info.append(name, time);
  head.append(avatar, info);
  card.appendChild(head);

  if (item.mediaUrl && item.mediaType === 'image') {
    const img = document.createElement('img');
    img.className = 'status-card-img';
    img.src = item.mediaUrl;
    img.alt = '';
    card.appendChild(img);
  }

  if (item.text) {
    const text = document.createElement('div');
    text.className = 'status-card-text';
    text.textContent = item.text;
    card.appendChild(text);
  }

  $('statusPrev').classList.toggle('hidden', statuses.length < 2);
  $('statusNext').classList.toggle('hidden', statuses.length < 2);

  if (!seenStatuses.includes(item.id)) {
    seenStatuses.push(item.id);
    seenKey();
    renderStatusStrip();
  }
  socket.emit('status:view', { id: item.id });

  clearTimeout(statusTimer);
  requestAnimationFrame(() => {
    fill.style.transition = 'width 6s linear';
    fill.style.width = '100%';
  });
  statusTimer = setTimeout(() => {
    if (statusIndex < statuses.length - 1) {
      statusIndex += 1;
      renderStatusCard();
    } else {
      closeStatusViewer();
    }
  }, 6000);
}

function openStatusViewer(index = 0) {
  if (!statuses.length) return;
  statusIndex = Math.max(0, Math.min(index, statuses.length - 1));
  $('statusViewer').classList.remove('hidden');
  renderStatusCard();
}

function closeStatusViewer() {
  $('statusViewer').classList.add('hidden');
  clearTimeout(statusTimer);
}

$('statusClose').addEventListener('click', closeStatusViewer);
$('statusNext').addEventListener('click', () => {
  if (statusIndex < statuses.length - 1) {
    statusIndex += 1;
    renderStatusCard();
  } else closeStatusViewer();
});
$('statusPrev').addEventListener('click', () => {
  if (statusIndex > 0) {
    statusIndex -= 1;
    renderStatusCard();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeStatusViewer();
});

function normalizePhone(raw) {
  const value = String(raw || '').trim();
  if (value.startsWith('+')) return value;
  const digits = value.replace(/\D/g, '');
  return digits.length <= 9 ? `+994 ${value}` : value;
}

/* -------------------------- Başlatma ekranı -------------------------- */

function startChat(rawPhone) {
  if (starting) return;
  if (!socket) {
    addSystemNote('⚠️ Serverə qoşulma hələ tamamlanmayıb. Bir saniyə sonra yenidən cəhd edin.');
    return;
  }

  const phone = normalizePhone(rawPhone);
  const validChars = /^[+()\d\s-]+$/.test(phone);
  const digitCount = phone.replace(/\D/g, '').length;

  if (!validChars || digitCount < 7) {
    phoneError.classList.remove('hidden');
    phoneInput.focus();
    return;
  }

  phoneError.classList.add('hidden');
  starting = true;
  startBtn.disabled = true;
  startBtn.textContent = 'Qoşulur...';
  socket.emit('chat:start', { phone, sessionId: currentSessionId });
}

startBtn.addEventListener('click', () => startChat(phoneInput.value));

// Qayıdan müştəri üçün nömrəni xatırla (eyni nömrə = eyni söhbət).
if (savedPhone && !phoneInput.value) phoneInput.value = savedPhone;

phoneInput.addEventListener('input', () => phoneError.classList.add('hidden'));
phoneInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') startBtn.click();
});

/* ------------------------------ Mesajlar ------------------------------ */

composer.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = messageInput.value.trim();
  if (!text && !replyToId) return;

  socket.emit('chat:message', { text, replyTo: replyToId });
  messageInput.value = '';
  clearReplyTo();
  messageInput.focus();
  $('sendBtn').disabled = true;
  emojiPicker.classList.add('hidden');
  $('stickerPicker').classList.add('hidden');
  if (socket && currentSessionId) socket.emit('chat:typing', { active: false });
});

messageInput.addEventListener('input', () => {
  $('sendBtn').disabled = !messageInput.value.trim();
  if (socket && currentSessionId) {
    socket.emit('chat:typing', { active: true });
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => socket.emit('chat:typing', { active: false }), 1800);
  }
});

chatEl.addEventListener('scroll', () => {
  scrollBtn.classList.toggle('hidden', isNearBottom());
});

scrollBtn.addEventListener('click', () => scrollToBottom(true));

/* ------------------------------- Media ------------------------------- */

function openLightbox(src) {
  const lightbox = $('lightbox');
  $('lightboxImg').src = src;
  lightbox.classList.remove('hidden');
}

$('lightboxClose').addEventListener('click', () => {
  $('lightbox').classList.add('hidden');
  $('lightboxImg').src = '';
});

$('lightbox').addEventListener('click', (event) => {
  if (event.target === $('lightbox')) {
    $('lightbox').classList.add('hidden');
    $('lightboxImg').src = '';
  }
});

async function uploadFile(file, typeOverride = null) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('sessionId', currentSessionId || '');
  if (typeOverride) formData.append('type', typeOverride);

  const response = await fetch('/api/upload', { method: 'POST', body: formData });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error || 'Yükləmə xətası');
  return data;
}

$('attachBtn').addEventListener('click', () => $('fileInput').click());

$('fileInput').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  try {
    const media = await uploadFile(file);
    socket.emit('chat:message', { text: '', media });
  } catch (error) {
    addSystemNote(`⚠️ ${error.message}`);
  }
});

STICKERS.forEach((emoji) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = emoji;
  button.addEventListener('click', () => {
    socket.emit('chat:message', { text: emoji, sticker: true });
    $('stickerPicker').classList.add('hidden');
  });
  $('stickerPicker').appendChild(button);
});

$('stickerBtn').addEventListener('click', (event) => {
  event.stopPropagation();
  $('stickerPicker').classList.toggle('hidden');
  emojiPicker.classList.add('hidden');
});

document.addEventListener('click', (event) => {
  if (!$('stickerPicker').contains(event.target) && event.target !== $('stickerBtn')) {
    $('stickerPicker').classList.add('hidden');
  }
});

/* --------------------------- Səsli mesaj --------------------------- */

let mediaRecorder = null;
let activeStream = null;
let audioChunks = [];
let recordTimer = null;
let recordStart = 0;
let recordCancelled = false;

function pickAudioMime() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac'];
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function micErrorMessage(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'Mikrofon icazəsi verilmədi. Brauzer icazəsini açın.';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'Mikrofon tapılmadı.';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'Mikrofon başqa proqram tərəfindən istifadə olunur.';
  if (!window.isSecureContext) return 'Mikrofon üçün HTTPS və ya localhost lazımdır.';
  return error?.message || 'Səs yazmaq mümkün olmadı.';
}

async function sendVoiceBlob(blob) {
  if (blob.size < 300) {
    addSystemNote('⚠️ Çox qısa səs yazısı. Yenidən cəhd edin.');
    return;
  }
  const ext = (blob.type || '').includes('mp4') ? 'm4a' : (blob.type || '').includes('ogg') ? 'ogg' : 'webm';
  const file = new File([blob], `voice.${ext}`, { type: blob.type || 'audio/webm' });
  try {
    const media = await uploadFile(file, 'audio');
    socket.emit('chat:message', { text: '', media });
  } catch (error) {
    addSystemNote(`⚠️ ${error.message}`);
  }
}

$('micBtn').addEventListener('click', async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    addSystemNote('⚠️ Bu brauzer səs yazmasını dəstəkləmir. Fayl olaraq audio göndərin.');
    $('fileInput').setAttribute('accept', 'audio/*');
    $('fileInput').click();
    return;
  }
  if (!window.isSecureContext) {
    addSystemNote('⚠️ Mikrofon üçün HTTPS və ya localhost lazımdır.');
    return;
  }

  try {
    activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = pickAudioMime();
    mediaRecorder = mimeType
      ? new MediaRecorder(activeStream, { mimeType })
      : new MediaRecorder(activeStream);
    audioChunks = [];
    recordCancelled = false;

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) audioChunks.push(event.data);
    };

    mediaRecorder.onerror = (event) => {
      addSystemNote(`⚠️ Səs yazarkən xəta: ${event.error?.message || 'naməlum xəta'}`);
    };

    mediaRecorder.onstop = async () => {
      activeStream?.getTracks().forEach((track) => track.stop());
      activeStream = null;
      clearInterval(recordTimer);
      $('recordBar').classList.add('hidden');

      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || mimeType || 'audio/webm' });
      audioChunks = [];
      if (recordCancelled) return;
      await sendVoiceBlob(blob);
    };

    mediaRecorder.start();
    $('recordBar').classList.remove('hidden');
    recordStart = Date.now();
    $('recordTime').textContent = '0:00';
    recordTimer = setInterval(() => {
      const seconds = Math.floor((Date.now() - recordStart) / 1000);
      $('recordTime').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }, 300);
  } catch (error) {
    activeStream?.getTracks().forEach((track) => track.stop());
    activeStream = null;
    addSystemNote(`⚠️ ${micErrorMessage(error)}`);
  }
});

$('recordCancel').addEventListener('click', () => {
  recordCancelled = true;
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.ondataavailable = null;
    mediaRecorder.onstop = null;
    mediaRecorder.stop();
  }
  activeStream?.getTracks().forEach((track) => track.stop());
  activeStream = null;
  audioChunks = [];
  clearInterval(recordTimer);
  $('recordBar').classList.add('hidden');
});

$('recordSend').addEventListener('click', () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
  clearInterval(recordTimer);
});

function updateComposerButtons() {
  const hasText = !!messageInput.value.trim();
  $('sendBtn').classList.toggle('hidden', !hasText);
  $('micBtn').classList.toggle('hidden', hasText);
}

messageInput.addEventListener('input', updateComposerButtons);
updateComposerButtons();

/* -------------------------------- Emoji -------------------------------- */

EMOJIS.forEach((emoji) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = emoji;
  button.addEventListener('click', () => {
    const start = messageInput.selectionStart ?? messageInput.value.length;
    const end = messageInput.selectionEnd ?? messageInput.value.length;
    messageInput.value =
      messageInput.value.slice(0, start) + emoji + messageInput.value.slice(end);
    const position = start + emoji.length;
    messageInput.setSelectionRange(position, position);
    messageInput.focus();
    $('sendBtn').disabled = false;
  });
  emojiPicker.appendChild(button);
});

REACTIONS.forEach((emoji) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = emoji;
  button.addEventListener('click', () => {
    if (reactionTargetId) socket.emit('chat:react', { messageId: reactionTargetId, emoji });
    $('reactionPicker').classList.add('hidden');
  });
  $('reactionPicker').appendChild(button);
});

document.addEventListener('click', (event) => {
  if (!$('reactionPicker').contains(event.target)) $('reactionPicker').classList.add('hidden');
});

$('replyCancel').addEventListener('click', clearReplyTo);

$('emojiBtn').addEventListener('click', () => {
  emojiPicker.classList.toggle('hidden');
});

document.addEventListener('click', (event) => {
  if (!emojiPicker.contains(event.target) && event.target !== $('emojiBtn')) {
    emojiPicker.classList.add('hidden');
  }
});

/* ------------------------------- Menyu -------------------------------- */

menuBtn.addEventListener('click', () => {
  const willOpen = menu.classList.contains('hidden');
  menu.classList.toggle('hidden', !willOpen);
  menuBtn.setAttribute('aria-expanded', String(willOpen));
});

document.addEventListener('click', (event) => {
  if (!menu.contains(event.target) && event.target !== menuBtn && !menuBtn.contains(event.target)) {
    menu.classList.add('hidden');
    menuBtn.setAttribute('aria-expanded', 'false');
  }
});

function updateSoundLabel() {
  $('soundToggleBtn').textContent = `Səs: ${soundEnabled ? 'açıq' : 'bağlı'}`;
}

$('soundToggleBtn').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  localStorage.setItem('red_chat_sound', soundEnabled ? 'on' : 'off');
  updateSoundLabel();
});

updateSoundLabel();

$('restartBtn').addEventListener('click', () => {
  localStorage.removeItem('red_chat_session');
  localStorage.removeItem('red_chat_phone');
  savedPhone = '';
  window.location.reload();
});

/* ------------------------------- Socket ------------------------------- */

socket.on('connect', () => {
  offlineBanner.classList.add('hidden');
  socket.emit('status:list');
  updateStatus();

  // Səhifə yenilənibsə və nömrə yadda qalıbsa, söhbət avtomatik bərpa olunur.
  if (!starting && savedPhone && currentSessionId && composer.classList.contains('hidden')) {
    startChat(savedPhone);
  }
});

socket.on('presence:operator', (data) => {
  if (data) operatorPresence = data;
  updateStatus();
});

socket.on('status:list', (data) => {
  statuses = Array.isArray(data?.statuses) ? data.statuses : [];
  renderStatusStrip();
});

socket.on('status:new', (item) => {
  if (!statuses.some((status) => status.id === item.id)) statuses.push(item);
  renderStatusStrip();
});

socket.on('status:removed', ({ id } = {}) => {
  statuses = statuses.filter((status) => status.id !== id);
  renderStatusStrip();
});

socket.on('disconnect', () => {
  offlineBanner.classList.remove('hidden');
  starting = false;
  updateStatus();
});

socket.on('chat:ready', (data) => {
  currentSessionId = data.sessionId;
  savedPhone = data.phone || savedPhone;
  starting = false;
  sessionStatus = data.status;
  if (data.presence) operatorPresence = data.presence;
  operatorTyping = false;
  clearTimeout(operatorTypingTimer);
  typingEl.classList.add('hidden');
  localStorage.setItem('red_chat_session', data.sessionId);
  if (savedPhone) localStorage.setItem('red_chat_phone', savedPhone);
  if (!phoneInput.value && savedPhone) phoneInput.value = savedPhone;
  $('menuPhone').textContent = data.phone || '—';

  renderMessages(data.messages);
  if (data.resumed) addSystemNote('🔄 Köhnə söhbətiniz bərpa edildi.');
  updateStatus();

  intro.classList.add('hidden');
  composer.classList.remove('hidden');
  scrollBtn.classList.add('hidden');
  $('sendBtn').disabled = true;
  messageInput.focus();
  scrollToBottom(true);
});

socket.on('chat:message', (message) => {
  appendMessage(message);
  if (message.role === 'operator') socket.emit('chat:seen');
});

socket.on('chat:read', ({ upTo }) => markRead(upTo));

socket.on('chat:reaction', ({ messageId, reactions }) => {
  const msg = messageStore.get(messageId);
  if (msg) msg.reactions = reactions || {};
  const container = messagesEl.querySelector(`[data-id="${messageId}"] .reactions`);
  if (container) renderReactionPills(container, messageId, reactions || {});
});

socket.on('chat:message-status', ({ id, status }) => {
  if (status === 'delivered') {
    const node = messagesEl.querySelector(`[data-id="${id}"] .ticks`);
    if (node && !node.classList.contains('read')) {
      node.textContent = '✓✓';
    }
  }
});

socket.on('chat:typing', ({ active }) => {
  operatorTyping = Boolean(active);
  clearTimeout(operatorTypingTimer);
  if (operatorTyping) {
    // Əgər "yazır" dayandırma siqnalı gəlməsə, özümüz 8 saniyə sonra təmizləyirik.
    operatorTypingTimer = setTimeout(() => {
      operatorTyping = false;
      typingEl.classList.add('hidden');
      updateStatus();
    }, 8000);
  }
  typingEl.classList.toggle('hidden', !operatorTyping);
  updateStatus();
  if (active) scrollToBottom();
});

socket.on('chat:status', ({ status }) => {
  sessionStatus = status;
  updateStatus();
});

socket.on('chat:error', ({ message }) => {
  starting = false;
  startBtn.disabled = false;
  startBtn.textContent = 'Söhbətə başla';
  addSystemNote(`⚠️ ${message || 'Bir xəta baş verdi.'}`);
});

updateStatus();
