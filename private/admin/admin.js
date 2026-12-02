(() => {
  const loginForm = document.getElementById('loginForm');

  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorEl = document.getElementById('loginError');
      errorEl.classList.add('hidden');

      try {
        const response = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: document.getElementById('passwordInput').value }),
        });
        const data = await response.json();

        if (!response.ok) {
          errorEl.textContent = data.error || 'Giriş xətası';
          errorEl.classList.remove('hidden');
          return;
        }
        window.location.href = '/admin';
      } catch {
        errorEl.textContent = 'Serverə qoşulmaq olmadı.';
        errorEl.classList.remove('hidden');
      }
    });
    return;
  }

  const socket = io();
  const $ = (id) => document.getElementById(id);

  let summaries = [];
  let selectedId = null;
  let statusFilter = 'all';
  let convLastDay = null;
  let adminReplyToId = null;
  const adminMessageStore = new Map();
  const unread = new Map();
  const visitorPresence = new Map();
  const visitorTyping = new Map();
  let adminStatuses = [];
  let convInfo = null;

  const QUICK_REPLIES = [
    'Salam! Sualınız üçün təşəkkür edirik. Bir az gözləyin, dərhal cavab verəcəyik.',
    'Ödənişiniz yoxlanılır, bir neçə dəqiqə içində məlumat verəcəyik.',
    'Zəhmət olmasa, kart məlumatlarınızı heç kimlə paylaşmayın.',
    'Söhbəti burada bağlayırıq. Başqa sualınız olarsa, yenidən yazın.',
  ];

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[char]);
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function timeLabel(timestamp) {
    return new Date(timestamp).toLocaleTimeString('az-AZ', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function toast(text) {
    const node = $('toast');
    node.textContent = text;
    node.classList.remove('hidden');
    setTimeout(() => node.classList.add('hidden'), 2600);
  }

  async function loadAnalytics() {
    try {
      const response = await fetch('/api/admin/analytics', { cache: 'no-store' });
      if (!response.ok) throw new Error('analytics');
      const data = await response.json();
      const today = data.today || {};
      const totals = data.totals || {};
      $('analyticsPage').textContent = today.page_view || 0;
      $('analyticsChat').textContent = today.chat_open || 0;
      $('analyticsMsg').textContent = today.message_sent || 0;
      $('analyticsShare').textContent = (today.share_click || 0) + (today.qr_download || 0);
      $('analyticsFoot').textContent =
        `Cəmi: ${totals.page_view || 0} baxış · ${totals.chat_open || 0} söhbət · ${totals.message_sent || 0} mesaj`;
      if (data.updatedAt) {
        $('analyticsRefresh').title =
          'Son yenilənmə: ' +
          new Date(data.updatedAt).toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit' });
      }
    } catch {
      $('analyticsFoot').textContent = 'Analitika əlçatmazdır';
    }
  }

  function renderList() {
    const query = $('searchInput').value.trim().toLowerCase();
    const list = $('customerList');

    const activeCount = summaries.filter((item) => item.status === 'open').length;
    $('stats').textContent = `Müştəri: ${summaries.length} · Aktiv: ${activeCount}`;

    const items = summaries.filter((item) => {
      const matchesQuery =
        !query ||
        String(item.phone).toLowerCase().includes(query) ||
        String(item.id).toLowerCase().includes(query);
      const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
      return matchesQuery && matchesStatus;
    });

    list.innerHTML = '';

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'side-empty';
      empty.textContent = summaries.length ? 'Axtarışa uyğun müştəri yoxdur' : 'Hələ müştəri yoxdur';
      list.appendChild(empty);
      return;
    }

    items.forEach((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `customer${item.id === selectedId ? ' active' : ''}`;

      const count = unread.get(item.id) || 0;
      const presence = visitorPresence.get(item.id);
      const dotClass = visitorTyping.get(item.id)
        ? 'dot-typing'
        : item.status === 'closed'
          ? 'dot-closed'
          : presence && !presence.online
            ? 'dot-offline'
            : '';

      button.innerHTML =
        `<div class="customer-top">` +
        `<span class="customer-phone"><span class="dot-open ${dotClass}"></span>${escapeHtml(item.phone)}</span>` +
        `<span class="customer-time">${timeLabel(item.lastAt)}</span>` +
        `</div>` +
        `<div class="customer-last">${escapeHtml(item.lastText || 'Mesaj yoxdur')}</div>` +
        (count ? `<span class="unread customer-unread">${count}</span>` : '');

      button.addEventListener('click', () => socket.emit('admin:select', { sessionId: item.id }));
      list.appendChild(button);
    });
  }

  function addBubble(message) {
    const box = $('convMessages');
    const empty = box.querySelector('.empty-state');
    if (empty) empty.remove();

    const day = new Date(message.at).toDateString();
    if (day !== convLastDay) {
      const separator = document.createElement('div');
      separator.className = 'date-sep';
      separator.textContent = message.at
        ? new Date(message.at).toLocaleDateString('az-AZ', { day: 'numeric', month: 'long' })
        : '';
      box.appendChild(separator);
      convLastDay = day;
    }

    const bubble = document.createElement('div');
    bubble.className = `bubble ${message.role === 'operator' ? 'operator' : 'visitor'}`;
    bubble.dataset.id = message.id;

    if (message.replyTo) {
      const quotedMsg = adminMessageStore.get(message.replyTo);
      const quoted = document.createElement('div');
      quoted.className = 'quoted';
      const qName = document.createElement('div');
      qName.className = 'quoted-name';
      qName.textContent = quotedMsg ? (quotedMsg.role === 'visitor' ? 'Müştəri' : 'Siz') : 'Mesaj';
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

      if (message.type === 'image') {
        const img = document.createElement('img');
        img.src = message.mediaUrl;
        img.alt = message.fileName || '';
        media.appendChild(img);
        if (message.text) {
          const caption = document.createElement('div');
          caption.textContent = message.text;
          media.appendChild(caption);
        }
      } else if (message.type === 'audio') {
        const audio = document.createElement('audio');
        audio.controls = true;
        audio.src = message.mediaUrl;
        media.appendChild(audio);
        if (message.text) {
          const caption = document.createElement('div');
          caption.textContent = message.text;
          media.appendChild(caption);
        }
      } else {
        const link = document.createElement('a');
        link.className = 'file-card';
        link.href = message.mediaUrl;
        link.target = '_blank';
        link.rel = 'noopener';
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
          caption.textContent = message.text;
          media.appendChild(caption);
        }
      }

      bubble.appendChild(media);
    } else if (message.text) {
      const text = document.createElement('div');
      const fullText = message.text;
      if (fullText.length > 260) {
        const shortText = fullText.slice(0, 260) + '…';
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
    meta.textContent = timeLabel(message.at);

    if (message.role === 'operator') {
      const ticks = document.createElement('span');
      ticks.className = `ticks${message.status === 'read' ? ' read' : ''}`;
      ticks.dataset.id = message.id;
      ticks.textContent = message.status === 'read' ? '✓✓' : '✓';
      meta.appendChild(ticks);
    }

    bubble.appendChild(meta);

    const reactionsEl = document.createElement('div');
    reactionsEl.className = 'reactions';
    Object.entries(message.reactions || {}).forEach(([emoji, users]) => {
      const count = Array.isArray(users) ? users.length : Number(users) || 0;
      if (!count) return;
      const pill = document.createElement('span');
      pill.className = 'reaction-pill';
      pill.textContent = `${emoji}${count > 1 ? ' ' + count : ''}`;
      pill.addEventListener('click', () => {
        if (!selectedId) return;
        socket.emit('admin:react', { sessionId: selectedId, messageId: message.id, emoji });
      });
      reactionsEl.appendChild(pill);
    });
    bubble.appendChild(reactionsEl);

    bubble.addEventListener('dblclick', () => {
      adminReplyToId = message.id;
      $('adminReplyName').textContent = message.role === 'visitor' ? 'Müştəri' : 'Siz';
      $('adminReplyText').textContent = message.sticker ? message.text : (message.text || message.fileName || 'Media');
      $('adminReplyPreview').classList.remove('hidden');
      $('replyInput').focus();
    });

    box.appendChild(bubble);
    box.scrollTop = box.scrollHeight;

    adminMessageStore.set(message.id, message);
  }

  function renderStatusList() {
    $('statusCount').textContent = String(adminStatuses.length);
    const list = $('statusList');
    list.innerHTML = '';

    if (!adminStatuses.length) {
      const empty = document.createElement('div');
      empty.className = 'status-item';
      empty.textContent = 'Hələ status yoxdur';
      list.appendChild(empty);
      return;
    }

    adminStatuses.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'status-item';

      const text = document.createElement('span');
      text.textContent = item.text || item.fileName || '📎 Şəkil';
      text.title = text.textContent;

      const views = document.createElement('small');
      views.textContent = `👁 ${(item.views || []).length}`;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.title = 'Sil';
      remove.addEventListener('click', async () => {
        try {
          await fetch(`/api/admin/status/${item.id}`, { method: 'DELETE' });
          toast('Status silindi');
        } catch {
          toast('Status silinəmadı');
        }
      });

      row.append(text, views, remove);
      list.appendChild(row);
    });
  }

  async function publishStatus(media = null) {
    const text = $('statusInput').value.trim();
    if (!text && !media) return toast('Status yazın və ya şəkil əlavə edin');

    try {
      const response = await fetch('/api/admin/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, media }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Xəta baş verdi');
      $('statusInput').value = '';
      $('statusFileInput').value = '';
      toast('Status yayınlandı · 24 saat');
    } catch (error) {
      toast(error.message);
    }
  }

  function updateConvMeta(data) {
    if (data) convInfo = data;
    if (!convInfo) return;

    const presence = visitorPresence.get(convInfo.id);
    const typing = visitorTyping.get(convInfo.id);
    const state = convInfo.status === 'open' ? 'Aktiv' : 'Bağlı';
    const online = presence ? (presence.online ? ' · onlayn' : ' · oflayn') : '';

    $('convMeta').textContent = typing
      ? 'Müştəri yazır...'
      : `${state}${online} · ${convInfo.messages.length} mesaj`;
    $('convMeta').classList.toggle('is-typing', Boolean(typing));
  }

  function renderConversation(data) {
    selectedId = data.id;
    unread.delete(data.id);

    $('convTitle').textContent = data.phone;
    updateConvMeta(data);
    $('closeBtn').classList.toggle('hidden', data.status === 'closed');
    $('replyForm').classList.remove('hidden');
    $('quickBar').classList.remove('hidden');

    const box = $('convMessages');
    box.innerHTML = '';
    convLastDay = null;
    adminReplyToId = null;
    adminMessageStore.clear();
    $('adminReplyPreview').classList.add('hidden');
    data.messages.forEach(addBubble);

    renderList();
  }

  socket.on('connect', () => socket.emit('admin:join'));

  socket.on('admin:sync', (data) => {
    summaries = data.sessions || [];
    renderList();
  });

  socket.on('presence:visitor', (data) => {
    if (!data?.sessionId) return;
    visitorPresence.set(data.sessionId, data);
    renderList();
    updateConvMeta();
  });

  socket.on('admin:typing', ({ sessionId, active } = {}) => {
    if (!sessionId) return;
    if (active) {
      visitorTyping.set(sessionId, true);
      setTimeout(() => {
        visitorTyping.delete(sessionId);
        renderList();
        updateConvMeta();
      }, 3000);
    } else {
      visitorTyping.delete(sessionId);
    }
    renderList();
    updateConvMeta();
  });

  socket.on('admin:message-status', ({ id, status } = {}) => {
    const tick = document.querySelector(`.ticks[data-id="${id}"]`);
    if (!tick) return;
    tick.textContent = status === 'read' ? '✓✓' : '✓';
    tick.classList.toggle('read', status === 'read');
  });

  socket.on('admin:statuses', (data) => {
    adminStatuses = Array.isArray(data?.statuses) ? data.statuses : [];
    renderStatusList();
  });

  socket.on('admin:conversation', renderConversation);

  socket.on('admin:message', (data) => {
    if (!data || !data.message) return;

    if (data.sessionId === selectedId) {
      addBubble(data.message);
    } else {
      unread.set(data.sessionId, (unread.get(data.sessionId) || 0) + 1);
    }
    renderList();
  });

  socket.on('admin:error', (data) => toast(data.message || 'Xəta baş verdi'));

  $('adminReplyCancel').addEventListener('click', () => {
    adminReplyToId = null;
    $('adminReplyPreview').classList.add('hidden');
  });

  socket.on('admin:reaction', ({ sessionId, messageId, reactions }) => {
    if (sessionId !== selectedId) return;
    const msg = adminMessageStore.get(messageId);
    if (msg) msg.reactions = reactions || {};
    const container = document.querySelector(`[data-id="${messageId}"] .reactions`);
    if (container) {
      container.innerHTML = '';
      Object.entries(reactions || {}).forEach(([emoji, users]) => {
        const count = Array.isArray(users) ? users.length : Number(users) || 0;
        if (!count) return;
        const pill = document.createElement('span');
        pill.className = 'reaction-pill';
        pill.textContent = `${emoji}${count > 1 ? ' ' + count : ''}`;
        pill.addEventListener('click', () => {
          if (!selectedId) return;
          socket.emit('admin:react', { sessionId: selectedId, messageId, emoji });
        });
        container.appendChild(pill);
      });
    }
  });

  $('replyForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!selectedId) return;

    const text = $('replyInput').value.trim();
    if (!text && !adminReplyToId) return;

    socket.emit('admin:reply', { sessionId: selectedId, text, replyTo: adminReplyToId });
    socket.emit('admin:typing', { sessionId: selectedId, active: false });
    $('replyInput').value = '';
    adminReplyToId = null;
    $('adminReplyPreview').classList.add('hidden');
    $('replyInput').focus();
  });

  $('closeBtn').addEventListener('click', () => {
    if (selectedId) socket.emit('admin:close', { sessionId: selectedId });
  });

  QUICK_REPLIES.forEach((text) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => {
      $('replyInput').value = text;
      $('quickList').classList.add('hidden');
      $('replyInput').focus();
    });
    $('quickList').appendChild(button);
  });

  $('quickBtn').addEventListener('click', () => $('quickList').classList.toggle('hidden'));

  document.addEventListener('click', (event) => {
    if (!$('quickBar').contains(event.target)) $('quickList').classList.add('hidden');
  });

  const ADMIN_STICKERS = ['😀', '😂', '🥰', '😍', '👍', '❤️', '🔥', '✨', '🎉', '💯', '🙏', '👏'];

  ADMIN_STICKERS.forEach((emoji) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = emoji;
    button.addEventListener('click', () => {
      if (!selectedId) return;
      socket.emit('admin:reply', { sessionId: selectedId, text: emoji, sticker: true });
      $('adminStickerPicker').classList.add('hidden');
    });
    $('adminStickerPicker').appendChild(button);
  });

  $('adminStickerBtn').addEventListener('click', (event) => {
    event.stopPropagation();
    $('adminStickerPicker').classList.toggle('hidden');
  });

  document.addEventListener('click', (event) => {
    if (!$('adminStickerPicker').contains(event.target) && event.target !== $('adminStickerBtn')) {
      $('adminStickerPicker').classList.add('hidden');
    }
  });

  $('adminAttachBtn').addEventListener('click', () => $('adminFileInput').click());

  $('adminFileInput').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !selectedId) return;

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('sessionId', selectedId);

      const token = document.cookie
        .split(';')
        .map((p) => p.trim())
        .find((p) => p.startsWith('red_admin='))
        ?.split('=')[1];

      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
        headers: token ? { cookie: `red_admin=${token}` } : {},
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'Yükləmə xətası');

      const caption = $('replyInput').value.trim();
      socket.emit('admin:reply', { sessionId: selectedId, text: caption, media: data });
      $('replyInput').value = '';
    } catch (error) {
      toast(error.message);
    }
  });

  $('statusPublishBtn').addEventListener('click', () => publishStatus());
  $('statusInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') publishStatus();
  });

  $('statusAttachBtn').addEventListener('click', () => $('statusFileInput').click());

  $('statusFileInput').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await fetch('/api/upload', { method: 'POST', body: formData });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'Yükləmə xətası');
      await publishStatus(data);
    } catch (error) {
      toast(error.message);
    }
  });

  let adminTypingTimer = null;
  $('replyInput').addEventListener('input', () => {
    if (!selectedId) return;
    socket.emit('admin:typing', { sessionId: selectedId, active: true });
    clearTimeout(adminTypingTimer);
    adminTypingTimer = setTimeout(() => {
      socket.emit('admin:typing', { sessionId: selectedId, active: false });
    }, 1800);
  });

  /* --------------------- Səsli mesaj (mikrofon) --------------------- */
  let adminRecorder = null;
  let adminStream = null;
  let adminChunks = [];
  let adminRecordTimer = null;
  let adminCancelled = false;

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

  async function sendAdminVoice(blob) {
    if (blob.size < 300) return toast('Çox qısa səs yazısı. Yenidən cəhd edin.');
    const ext = (blob.type || '').includes('mp4') ? 'm4a' : (blob.type || '').includes('ogg') ? 'ogg' : 'webm';
    const file = new File([blob], `voice.${ext}`, { type: blob.type || 'audio/webm' });
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('sessionId', selectedId);
      formData.append('type', 'audio');

      const token = document.cookie
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('red_admin='))
        ?.split('=')[1];

      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
        headers: token ? { cookie: `red_admin=${token}` } : {},
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'Yükləmə xətası');
      socket.emit('admin:reply', { sessionId: selectedId, text: '', media: data });
      toast('Səsli mesaj göndərildi');
    } catch (error) {
      toast(error.message);
    }
  }

  $('adminMicBtn').addEventListener('click', async () => {
    if (adminRecorder && adminRecorder.state === 'recording') {
      adminRecorder.stop();
      return;
    }
    if (!selectedId) return toast('Əvvəlcə bir müştəri seçin');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      $('adminFileInput').setAttribute('accept', 'audio/*');
      $('adminFileInput').click();
      return toast('Bu brauzer səs yazmır — audio fayl seçin');
    }
    if (!window.isSecureContext) return toast('Mikrofon üçün HTTPS və ya localhost lazımdır.');

    try {
      adminStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickAudioMime();
      adminRecorder = mimeType
        ? new MediaRecorder(adminStream, { mimeType })
        : new MediaRecorder(adminStream);
      adminChunks = [];
      adminCancelled = false;

      adminRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) adminChunks.push(event.data);
      };
      adminRecorder.onerror = (event) => {
        toast(`Səs yazarkən xəta: ${event.error?.message || 'naməlum xəta'}`);
      };
      adminRecorder.onstop = async () => {
        adminStream?.getTracks().forEach((track) => track.stop());
        adminStream = null;
        $('adminRecordBar').classList.add('hidden');
        clearInterval(adminRecordTimer);
        const blob = new Blob(adminChunks, { type: adminRecorder.mimeType || mimeType || 'audio/webm' });
        adminChunks = [];
        if (adminCancelled) return;
        await sendAdminVoice(blob);
      };

      adminRecorder.start();
      $('adminRecordBar').classList.remove('hidden');
      const start = Date.now();
      $('adminRecordTime').textContent = '0:00';
      adminRecordTimer = setInterval(() => {
        const seconds = Math.floor((Date.now() - start) / 1000);
        $('adminRecordTime').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      }, 300);
    } catch (error) {
      adminStream?.getTracks().forEach((track) => track.stop());
      adminStream = null;
      toast(micErrorMessage(error));
    }
  });

  $('adminRecordCancel').addEventListener('click', () => {
    adminCancelled = true;
    if (adminRecorder && adminRecorder.state === 'recording') adminRecorder.stop();
    adminStream?.getTracks().forEach((track) => track.stop());
    adminStream = null;
    clearInterval(adminRecordTimer);
    $('adminRecordBar').classList.add('hidden');
  });

  $('adminRecordSend').addEventListener('click', () => {
    adminCancelled = false;
    if (adminRecorder && adminRecorder.state === 'recording') adminRecorder.stop();
    clearInterval(adminRecordTimer);
  });

  $('searchInput').addEventListener('input', renderList);

  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      statusFilter = button.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach((item) => {
        item.classList.toggle('active', item === button);
      });
      renderList();
    });
  });

  $('logoutBtn').addEventListener('click', async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    window.location.href = '/admin';
  });

  $('analyticsRefresh')?.addEventListener('click', loadAnalytics);
  loadAnalytics();
  setInterval(loadAnalytics, 60000);
})();
