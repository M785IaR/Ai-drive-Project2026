(() => {
  'use strict';

  const maxRooms = Number(document.body?.dataset.maxRooms || 5);
  const maxMembers = Number(document.body?.dataset.maxMembers || 5);

  const errorEl = document.getElementById('global-error');
  const infoEl = document.getElementById('global-info');
  const lobbyViewEl = document.getElementById('lobby-view');
  const fullViewEl = document.getElementById('full-view');
  const fullViewMessageEl = document.getElementById('full-view-message');
  const backFromFullBtn = document.getElementById('back-from-full-btn');
  const roomViewEl = document.getElementById('room-view');

  const roomCountBadgeEl = document.getElementById('room-count-badge');
  const roomsEmptyEl = document.getElementById('rooms-empty');
  const roomsListEl = document.getElementById('rooms-list');
  const refreshRoomsBtn = document.getElementById('refresh-rooms-btn');
  const createRoomForm = document.getElementById('create-room-form');
  const newRoomNameInput = document.getElementById('new-room-name');
  const newRoomPasswordInput = document.getElementById('new-room-password');
  const createRoomBtn = document.getElementById('create-room-btn');

  const activeRoomTitleEl = document.getElementById('active-room-title');
  const activeUserNameEl = document.getElementById('active-user-name');
  const activeSeatBadgeEl = document.getElementById('active-seat-badge');
  const activeSocketStatusEl = document.getElementById('active-socket-status');
  const leaveRoomBtn = document.getElementById('leave-room-btn');

  const messagesEmptyEl = document.getElementById('messages-empty');
  const messagesListEl = document.getElementById('messages-list');
  const sendMessageForm = document.getElementById('send-message-form');
  const messageInput = document.getElementById('message-input');
  const messageCharCountEl = document.getElementById('message-char-count');
  const sendMessageBtn = document.getElementById('send-message-btn');

  let isCreating = false;
  let isJoining = false;
  let isSending = false;
  let currentSession = null; // { roomId, roomName, memberToken, userName }
  let heartbeatTimerId = null;
  let syncTimerId = null;
  const messageMap = new Map(); // key: message.id, value: message

  function setError(message) {
    if (!errorEl) return;
    if (message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    } else {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
  }

  function setInfo(message) {
    if (!infoEl) return;
    if (message) {
      infoEl.textContent = message;
      infoEl.hidden = false;
    } else {
      infoEl.textContent = '';
      infoEl.hidden = true;
    }
  }

  function switchView(viewName) {
    if (lobbyViewEl) lobbyViewEl.hidden = viewName !== 'lobby';
    if (fullViewEl) fullViewEl.hidden = viewName !== 'full';
    if (roomViewEl) roomViewEl.hidden = viewName !== 'room';
  }

  function updateSeatBadge(count, max) {
    if (activeSeatBadgeEl) {
      activeSeatBadgeEl.textContent = `${count} / ${max} 人`;
    }
  }

  function updateCharCount() {
    if (!messageInput || !messageCharCountEl) return;
    const len = Array.from(messageInput.value.trim()).length;
    messageCharCountEl.textContent = `${len} / 500`;
  }

  function clearRoomMessages() {
    messageMap.clear();
    if (messagesListEl) messagesListEl.textContent = '';
    if (messagesEmptyEl) messagesEmptyEl.hidden = false;
  }

  function stopHeartbeat() {
    if (heartbeatTimerId !== null) {
      clearInterval(heartbeatTimerId);
      heartbeatTimerId = null;
    }
    if (syncTimerId !== null) {
      clearInterval(syncTimerId);
      syncTimerId = null;
    }
  }

  function handleSessionExpired(reasonMessage) {
    stopHeartbeat();
    currentSession = null;
    sessionStorage.removeItem('chat_v2_session');
    clearRoomMessages();
    setInfo('');
    setError(
      reasonMessage ||
        '入室セッションまたはルームの有効期限が切れました。一覧から再度入室してください。'
    );
    switchView('lobby');
    fetchRooms();
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimerId = setInterval(() => {
      if (!currentSession || !socket.connected) return;
      socket.emit(
        'v2:heartbeat',
        {
          roomId: currentSession.roomId,
          memberToken: currentSession.memberToken,
        },
        (ack) => {
          if (ack && !ack.ok && ack.code === 'SESSION_EXPIRED') {
            handleSessionExpired(ack.message);
          } else if (ack && ack.ok) {
            updateSeatBadge(ack.memberCount, ack.maxMembers);
          }
        }
      );
    }, 20000);

    // 複数インスタンス環境（Redis未使用時・Vercelサーバーレス等）のフォールバック差分同期
    syncTimerId = setInterval(async () => {
      if (!currentSession) return;
      const target = currentSession;
      await fetchRoomHistory(target);
      try {
        const res = await fetch('/api/chat/v2/rooms');
        const data = await res.json();
        if (res.ok && data.success && Array.isArray(data.rooms) && currentSession) {
          const room = data.rooms.find((r) => Number(r.id) === Number(target.roomId));
          if (room) {
            updateSeatBadge(room.memberCount, room.maxMembers);
          }
        }
      } catch (_e) {
        // ポーリング時の一時的な通信エラーは無視
      }
    }, 3000);
  }

  function mergeAndRenderMessages(items) {
    if (!messagesListEl || !messagesEmptyEl) return;
    for (const item of items) {
      if (item && typeof item.id === 'number') {
        if (currentSession && Number(item.roomId) !== Number(currentSession.roomId)) {
          continue;
        }
        messageMap.set(item.id, item);
      }
    }

    const sorted = Array.from(messageMap.values())
      .sort((a, b) => a.id - b.id)
      .slice(-20);

    messagesListEl.textContent = '';
    if (sorted.length === 0) {
      messagesEmptyEl.hidden = false;
      return;
    }

    messagesEmptyEl.hidden = true;
    for (const msg of sorted) {
      const li = document.createElement('li');
      li.className = 'chat-v2-message-item';

      const meta = document.createElement('div');
      meta.className = 'chat-v2-message-meta';

      const author = document.createElement('span');
      author.className = 'chat-v2-message-author';
      author.textContent = msg.userName;

      const time = document.createElement('span');
      time.textContent = new Date(msg.createdAt).toLocaleString('ja-JP');

      meta.appendChild(author);
      meta.appendChild(time);

      const body = document.createElement('p');
      body.className = 'chat-v2-message-body';
      body.textContent = msg.message;

      li.appendChild(meta);
      li.appendChild(body);
      messagesListEl.appendChild(li);
    }

    const box = messagesListEl.parentElement;
    if (box) {
      box.scrollTop = box.scrollHeight;
    }
  }

  async function fetchRoomHistory(session) {
    if (!session) return;
    try {
      const res = await fetch(`/api/chat/v2/rooms/${session.roomId}/messages`, {
        headers: { 'X-Chat-Member-Token': session.memberToken },
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (res.status === 403 || data?.error?.code === 'NOT_JOINED') {
          handleSessionExpired(data?.error?.message);
          return;
        }
        throw new Error(data?.error?.message || '履歴の取得に失敗しました。');
      }
      if (currentSession && Number(currentSession.roomId) === Number(session.roomId)) {
        mergeAndRenderMessages(data.messages || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '履歴の取得に失敗しました。');
    }
  }

  // Socket.IO 初期化（リスナーは1回だけ登録）
  const socket = io({ transports: ['polling', 'websocket'] });

  socket.on('connect', () => {
    if (currentSession) {
      const targetSession = currentSession;
      if (activeSocketStatusEl) activeSocketStatusEl.textContent = '入室同期中...';
      if (sendMessageBtn) sendMessageBtn.disabled = false;
      socket.emit(
        'v2:join',
        { roomId: targetSession.roomId, memberToken: targetSession.memberToken },
        (ack) => {
          if (ack && ack.ok) {
            if (activeSocketStatusEl) activeSocketStatusEl.textContent = '入室中（接続済み）';
            updateSeatBadge(ack.memberCount, ack.maxMembers);
            startHeartbeat();
            fetchRoomHistory(targetSession);
          } else {
            handleSessionExpired(ack?.message);
          }
        }
      );
    }
  });

  socket.on('disconnect', () => {
    stopHeartbeat();
    if (currentSession) {
      if (activeSocketStatusEl) {
        activeSocketStatusEl.textContent = '切断されました（再接続待機中...）';
      }
      if (sendMessageBtn) sendMessageBtn.disabled = true;
    }
  });

  socket.on('v2:presence', (data) => {
    if (!currentSession || !data || Number(data.roomId) !== Number(currentSession.roomId)) {
      return;
    }
    updateSeatBadge(data.memberCount, data.maxMembers);
  });

  socket.on('v2:message', (msg) => {
    if (!currentSession || !msg || Number(msg.roomId) !== Number(currentSession.roomId)) {
      return;
    }
    mergeAndRenderMessages([msg]);
  });

  async function enterRoomUI(sessionData, memberCount, maxMem) {
    clearRoomMessages();
    if (messageInput) {
      messageInput.value = '';
      updateCharCount();
    }

    currentSession = {
      roomId: sessionData.roomId,
      roomName: sessionData.roomName,
      memberToken: sessionData.memberToken,
      userName: sessionData.userName,
    };
    sessionStorage.setItem('chat_v2_session', JSON.stringify(currentSession));

    if (activeRoomTitleEl) activeRoomTitleEl.textContent = currentSession.roomName;
    if (activeUserNameEl) activeUserNameEl.textContent = currentSession.userName;
    updateSeatBadge(memberCount, maxMem || maxMembers);
    switchView('room');
    startHeartbeat();

    await fetchRoomHistory(currentSession);

    if (socket.connected) {
      socket.emit(
        'v2:join',
        { roomId: currentSession.roomId, memberToken: currentSession.memberToken },
        (ack) => {
          if (ack && ack.ok) {
            if (activeSocketStatusEl) activeSocketStatusEl.textContent = '入室中（接続済み）';
            if (sendMessageBtn) sendMessageBtn.disabled = false;
            updateSeatBadge(ack.memberCount, ack.maxMembers);
          } else {
            handleSessionExpired(ack?.message);
          }
        }
      );
    }
  }

  async function joinRoom(roomId, userName, password) {
    if (isJoining) return;
    setError('');
    setInfo('');

    const trimmedUser = userName.trim();
    if (Array.from(trimmedUser).length < 1 || Array.from(trimmedUser).length > 20) {
      setError('表示名は前後空白を除き1〜20文字で入力してください。');
      return;
    }
    if (!password || password.length === 0) {
      setError('パスワードを入力してください。');
      return;
    }

    isJoining = true;
    try {
      const res = await fetch(`/api/chat/v2/rooms/${roomId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: trimmedUser, password }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        if (data?.error?.code === 'ROOM_FULL') {
          if (fullViewMessageEl) {
            fullViewMessageEl.textContent = data.error.message;
          }
          switchView('full');
          return;
        }
        throw new Error(data?.error?.message || '入室に失敗しました。');
      }

      await enterRoomUI(data, data.memberCount, data.maxMembers);
    } catch (err) {
      setError(err instanceof Error ? err.message : '入室に失敗しました。');
    } finally {
      isJoining = false;
    }
  }

  async function tryRestoreSession() {
    const raw = sessionStorage.getItem('chat_v2_session');
    if (!raw) {
      await fetchRooms();
      return;
    }

    let saved = null;
    try {
      saved = JSON.parse(raw);
    } catch (_e) {
      sessionStorage.removeItem('chat_v2_session');
      await fetchRooms();
      return;
    }

    if (!saved || !saved.roomId || !saved.memberToken) {
      sessionStorage.removeItem('chat_v2_session');
      await fetchRooms();
      return;
    }

    try {
      const res = await fetch(`/api/chat/v2/rooms/${saved.roomId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberToken: saved.memberToken }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        sessionStorage.removeItem('chat_v2_session');
        setError(data?.error?.message || '以前の入室セッションは期限切れです。一覧から入り直してください。');
        switchView('lobby');
        await fetchRooms();
        return;
      }

      await enterRoomUI(data, data.memberCount, data.maxMembers);
    } catch (_err) {
      sessionStorage.removeItem('chat_v2_session');
      switchView('lobby');
      await fetchRooms();
    }
  }

  async function leaveCurrentRoom() {
    stopHeartbeat();
    if (!currentSession) {
      clearRoomMessages();
      switchView('lobby');
      fetchRooms();
      return;
    }
    const leaving = currentSession;
    currentSession = null;
    sessionStorage.removeItem('chat_v2_session');
    clearRoomMessages();

    try {
      socket.emit('v2:leave', { roomId: leaving.roomId, memberToken: leaving.memberToken });
      await fetch(`/api/chat/v2/rooms/${leaving.roomId}/leave`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberToken: leaving.memberToken }),
      });
    } catch (_e) {
      // 退室時の通信エラーは無視して一覧へ戻る
    }

    setError('');
    setInfo('ルームから退室しました。');
    switchView('lobby');
    await fetchRooms();
  }

  if (messageInput) {
    messageInput.addEventListener('input', updateCharCount);
  }

  if (sendMessageForm) {
    sendMessageForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (isSending || !currentSession || !messageInput) return;

      setError('');
      const trimmed = messageInput.value.trim();
      const len = Array.from(trimmed).length;

      if (len < 1 || len > 500) {
        setError('コメントは前後空白を除き1〜500文字で入力してください。');
        messageInput.focus();
        return;
      }

      if (!socket.connected) {
        setError('サーバーと切断されているため送信できません。再接続をお待ちください。');
        return;
      }

      isSending = true;
      if (sendMessageBtn) sendMessageBtn.disabled = true;

      socket.emit(
        'v2:send',
        {
          roomId: currentSession.roomId,
          memberToken: currentSession.memberToken,
          message: trimmed,
        },
        (ack) => {
          isSending = false;
          if (sendMessageBtn) sendMessageBtn.disabled = false;

          if (ack && ack.ok) {
            messageInput.value = '';
            updateCharCount();
            if (ack.item) {
              mergeAndRenderMessages([ack.item]);
            }
          } else if (ack?.code === 'NOT_JOINED') {
            handleSessionExpired(ack.message);
          } else {
            setError(ack?.message || 'メッセージの送信に失敗しました。');
          }
        }
      );
    });
  }

  function renderRooms(rooms) {
    if (!roomsListEl || !roomsEmptyEl) return;
    roomsListEl.textContent = '';

    const list = Array.isArray(rooms) ? rooms : [];
    if (roomCountBadgeEl) {
      roomCountBadgeEl.textContent = `${list.length} / ${maxRooms} 部屋`;
    }
    if (createRoomBtn) {
      createRoomBtn.disabled = list.length >= maxRooms || isCreating;
    }

    if (list.length === 0) {
      roomsEmptyEl.hidden = false;
      return;
    }

    roomsEmptyEl.hidden = true;
    for (const room of list) {
      const li = document.createElement('li');
      li.className = 'chat-v2-room-card';

      const top = document.createElement('div');
      top.className = 'chat-v2-room-top';

      const nameEl = document.createElement('span');
      nameEl.className = 'chat-v2-room-name';
      nameEl.textContent = room.roomName;

      const seatEl = document.createElement('span');
      seatEl.className = room.isFull
        ? 'chat-v2-seat-badge is-full'
        : 'chat-v2-seat-badge';
      seatEl.textContent = room.isFull
        ? `満席 (${room.memberCount} / ${room.maxMembers} 人)`
        : `${room.memberCount} / ${room.maxMembers} 人`;

      top.appendChild(nameEl);
      top.appendChild(seatEl);
      li.appendChild(top);

      const joinForm = document.createElement('form');
      joinForm.className = 'chat-v2-join-form';
      joinForm.noValidate = true;

      const userInput = document.createElement('input');
      userInput.type = 'text';
      userInput.placeholder = 'あなたの表示名 (1〜20文字)';
      userInput.maxLength = 40;

      const passInput = document.createElement('input');
      passInput.type = 'password';
      passInput.placeholder = 'ルームパスワード';
      passInput.maxLength = 64;

      const joinBtn = document.createElement('button');
      joinBtn.type = 'submit';
      joinBtn.className = 'chat-v2-btn';
      joinBtn.textContent = room.isFull ? '満席 (確認)' : '入室する';

      joinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        joinRoom(room.id, userInput.value, passInput.value);
      });

      joinForm.appendChild(userInput);
      joinForm.appendChild(passInput);
      joinForm.appendChild(joinBtn);
      li.appendChild(joinForm);

      roomsListEl.appendChild(li);
    }
  }

  async function fetchRooms() {
    try {
      const res = await fetch('/api/chat/v2/rooms');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error?.message || 'ルーム一覧の取得に失敗しました。');
      }
      renderRooms(data.rooms);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ルーム一覧の取得に失敗しました。');
    }
  }

  if (refreshRoomsBtn) {
    refreshRoomsBtn.addEventListener('click', () => {
      setError('');
      setInfo('');
      fetchRooms();
    });
  }

  if (backFromFullBtn) {
    backFromFullBtn.addEventListener('click', () => {
      setError('');
      setInfo('');
      switchView('lobby');
      fetchRooms();
    });
  }

  if (leaveRoomBtn) {
    leaveRoomBtn.addEventListener('click', () => {
      leaveCurrentRoom();
    });
  }

  if (createRoomForm) {
    createRoomForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isCreating || !newRoomNameInput || !newRoomPasswordInput) return;

      setError('');
      setInfo('');

      const trimmedName = newRoomNameInput.value.trim();
      const rawPassword = newRoomPasswordInput.value;
      const nameLen = Array.from(trimmedName).length;
      const passLen = Array.from(rawPassword).length;

      if (nameLen < 1 || nameLen > 30) {
        setError('ルーム名は前後空白を除き1〜30文字で入力してください。');
        newRoomNameInput.focus();
        return;
      }
      if (rawPassword.trim().length === 0 || passLen < 4 || passLen > 32) {
        setError('パスワードは空白のみ不可・4〜32文字で入力してください。');
        newRoomPasswordInput.focus();
        return;
      }

      isCreating = true;
      if (createRoomBtn) createRoomBtn.disabled = true;

      try {
        const res = await fetch('/api/chat/v2/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomName: trimmedName, password: rawPassword }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data?.error?.message || 'ルームの作成に失敗しました。');
        }

        newRoomNameInput.value = '';
        newRoomPasswordInput.value = '';
        setInfo(`ルーム「${data.room.roomName}」を作成しました。`);
        await fetchRooms();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'ルームの作成に失敗しました。');
      } finally {
        isCreating = false;
        if (createRoomBtn) createRoomBtn.disabled = false;
      }
    });
  }

  tryRestoreSession();
})();