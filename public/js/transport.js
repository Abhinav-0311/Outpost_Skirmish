// Unified client transport supporting dedicated WebSockets (server.js)
// and serverless WebRTC P2P host-in-browser (Cloudflare Pages + Trystero MQTT).

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];
const TRYSTERO_NOSTR_URL = 'https://esm.sh/trystero@0.21.0/nostr';
const TRYSTERO_MQTT_URL = 'https://esm.sh/trystero@0.21.0/mqtt';
const HEALTHY_NOSTR_RELAYS = [
  'wss://nostr.stakey.net',
  'wss://nos.lol',
  'wss://nostr.mom',
  'wss://relay.primal.net',
  'wss://yabu.me/v2',
];

function randomId(prefix = 'p') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

function sanitizeName(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^\w\s\-]/g, '')
    .slice(0, 16);
  return cleaned || `Trooper${Math.floor(100 + Math.random() * 899)}`;
}

export class WsTransport {
  constructor(options = {}) {
    this.mode = 'ws';
    this.url =
      options.url ||
      `${typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss:' : 'ws:'}//${
        typeof location !== 'undefined' ? location.host : 'localhost:3000'
      }`;
    this.ws = null;
    this.closed = false;
    this.listeners = { status: [], message: [] };
  }

  on(event, fn) {
    if (this.listeners[event]) this.listeners[event].push(fn);
  }

  _emit(event, payload) {
    for (const fn of this.listeners[event] || []) fn(payload);
  }

  connect() {
    this.closed = false;
    this._emit('status', this.ws ? 'offline' : 'connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.closed) return;
      this._emit('status', 'online');
    });

    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      this._emit('message', msg);
    });

    ws.addEventListener('close', () => {
      if (this.closed) return;
      this._emit('status', 'offline');
      setTimeout(() => {
        if (!this.closed && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) {
          this.connect();
        }
      }, 1500);
    });
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  close() {
    this.closed = true;
    this.ws?.close();
    this.ws = null;
  }
}

export class P2PTransport {
  constructor(options = {}) {
    this.mode = 'p2p';
    this.appId = options.appId || 'outpost-skirmish-p2p-v1';
    this.joinRoomFn = options.joinRoomFn || null;
    this.getRelaySocketsFn = null;
    this.usingNostr = false;
    this.gameRoomClass = options.gameRoomClass || null;
    this.tickRate = options.tickRate || 30;
    this.snapshotRate = options.snapshotRate || 15;
    this.joinTimeoutMs = options.joinTimeoutMs || 15000;

    this.listeners = { status: [], message: [] };
    this.playerId = randomId('p');
    this.token = randomId('tok');
    this.peerSeq = 1;

    this.trysteroRoom = null;
    this.sendPkt = null;
    this.role = null; // 'host' | 'guest'
    this.hostRoom = null; // GameRoom instance when host
    this.hostPeers = new Map(); // peerId -> { playerId, token }
    this.remoteHostPeerId = null;
    this.simTimer = null;
    this.joinTimer = null;
    this.joinRetryTimer = null;
    this.tickCounter = 0;
  }

  on(event, fn) {
    if (this.listeners[event]) this.listeners[event].push(fn);
  }

  _emit(event, payload) {
    for (const fn of this.listeners[event] || []) fn(payload);
  }

  async _ensureDeps() {
    if (!this.joinRoomFn) {
      try {
        const mod = await import(TRYSTERO_NOSTR_URL);
        this.joinRoomFn = mod.joinRoom;
        this.getRelaySocketsFn = mod.getRelaySockets || null;
        this.usingNostr = true;
      } catch {
        const mod = await import(TRYSTERO_MQTT_URL);
        this.joinRoomFn = mod.joinRoom;
        this.getRelaySocketsFn = mod.getRelaySockets || null;
        this.usingNostr = false;
      }
    }
    if (!this.gameRoomClass) {
      const mod = await import('/server/GameRoom.js');
      this.gameRoomClass = mod.GameRoom;
    }
  }

  _buildRoomConfig() {
    const cfg = {
      appId: this.appId,
      rtcConfig: { iceServers: DEFAULT_ICE_SERVERS },
    };
    if (this.usingNostr) {
      cfg.relayUrls = HEALTHY_NOSTR_RELAYS;
    }
    return cfg;
  }

  connect() {
    this._emit('status', 'online');
    this._emit('message', {
      type: 'welcome',
      playerId: this.playerId,
      token: this.token,
      rooms: [],
      transport: 'p2p',
    });
  }

  _cleanupRoom(notifyGuests = false) {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
    if (this.joinTimer) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    if (this.joinRetryTimer) {
      clearInterval(this.joinRetryTimer);
      this.joinRetryTimer = null;
    }
    if (notifyGuests && this.role === 'host' && this.sendPkt && this.hostPeers.size > 0) {
      for (const peerId of this.hostPeers.keys()) {
        try {
          this.sendPkt({ type: 'room_expired', message: 'Host closed the room.' }, peerId);
        } catch {}
      }
    }
    if (this.trysteroRoom) {
      try {
        this.trysteroRoom.leave();
      } catch {}
    }
    this.trysteroRoom = null;
    this.sendPkt = null;
    this.role = null;
    this.hostRoom = null;
    this.hostPeers.clear();
    this.remoteHostPeerId = null;
    this.tickCounter = 0;
  }

  _broadcastToGuests(payload) {
    if (!this.sendPkt || this.hostPeers.size === 0) return;
    for (const peerId of this.hostPeers.keys()) {
      this.sendPkt(payload, peerId);
    }
  }

  _broadcastLobby() {
    if (!this.hostRoom) return;
    const payload = { type: 'lobby_state', lobby: this.hostRoom.getLobbyState() };
    this._emit('message', payload);
    this._broadcastToGuests(payload);
  }

  _startHostLoop() {
    if (this.simTimer) clearInterval(this.simTimer);
    const tickDt = 1 / this.tickRate;
    const divider = Math.max(1, Math.round(this.tickRate / this.snapshotRate));
    let lastTime = Date.now();
    let accumMs = 0;
    const stepMs = 1000 / this.tickRate;

    this.simTimer = setInterval(() => {
      if (!this.hostRoom || this.hostRoom.status !== 'playing') {
        lastTime = Date.now();
        accumMs = 0;
        return;
      }
      const now = Date.now();
      accumMs = Math.min(stepMs * 3, accumMs + (now - lastTime));
      lastTime = now;

      let steps = 0;
      while (accumMs >= stepMs && steps < 3) {
        accumMs -= stepMs;
        steps++;
        this.tickCounter++;
        this.hostRoom.step(tickDt);
        const shouldBroadcast = this.tickCounter % divider === 0 || this.hostRoom.status === 'gameover';
        if (shouldBroadcast) {
          const snap = this.hostRoom.getSnapshot({ compact: true });
          this._emit('message', snap);
          this._broadcastToGuests(snap);
        }
        if (this.hostRoom.status === 'gameover') break;
      }
    }, stepMs);
  }

  async _createHostRoom(msg) {
    this._emit('status', 'connecting');
    try {
      await this._ensureDeps();
    } catch {
      this._emit('status', 'online');
      this._emit('message', {
        type: 'error',
        message: 'Could not load WebRTC P2P signaling module. Check your internet connection.',
      });
      return;
    }

    this._cleanupRoom(true);
    this.role = 'host';
    const code = generateRoomCode();
    const hostName = sanitizeName(msg.name);

    this.hostRoom = new this.gameRoomClass(
      code,
      { id: this.playerId, name: hostName },
      { mode: msg.mode, mapId: msg.mapId, isPublic: false }
    );

    const room = this.joinRoomFn(this._buildRoomConfig(), `room-${code}`);
    this.trysteroRoom = room;
    const [sendPkt, onPkt] = room.makeAction('pkt');
    this.sendPkt = sendPkt;

    room.onPeerJoin((peerId) => {
      try {
        sendPkt({ type: 'host_ready', code }, peerId);
      } catch {}
    });

    room.onPeerLeave((peerId) => {
      const info = this.hostPeers.get(peerId);
      if (!info || !this.hostRoom) return;
      this.hostPeers.delete(peerId);
      this.hostRoom.removeHuman(info.playerId);
      this._broadcastLobby();
    });

    onPkt((pkt, peerId) => {
      if (!this.hostRoom || !pkt || typeof pkt !== 'object') return;
      switch (pkt.type) {
        case 'join_room': {
          let existing = this.hostPeers.get(peerId);
          if (!existing) {
            if (this.hostRoom.humans.size >= 8) {
              sendPkt({ type: 'error', message: 'Room is full (8/8 players).' }, peerId);
              return;
            }
            const guestId = `p_g_${this.peerSeq++}`;
            const guestToken = randomId('gt');
            this.hostRoom.addHuman({ id: guestId, name: sanitizeName(pkt.name) });
            existing = { playerId: guestId, token: guestToken };
            this.hostPeers.set(peerId, existing);
          }

          sendPkt(
            {
              type: 'room_joined',
              playerId: existing.playerId,
              token: existing.token,
              lobby: this.hostRoom.getLobbyState(),
            },
            peerId
          );
          if (this.hostRoom.status === 'playing') {
            sendPkt(
              { type: 'match_started', ...this.hostRoom.getMatchStartInfo() },
              peerId
            );
            sendPkt(this.hostRoom.getSnapshot({ compact: false }), peerId);
          }
          this._broadcastLobby();
          break;
        }

        case 'leave_room': {
          const info = this.hostPeers.get(peerId);
          if (!info) return;
          this.hostPeers.delete(peerId);
          this.hostRoom.removeHuman(info.playerId);
          this._broadcastLobby();
          break;
        }

        case 'switch_team': {
          const info = this.hostPeers.get(peerId);
          if (!info) return;
          if (this.hostRoom.switchHumanTeam(info.playerId, pkt.team)) {
            this._broadcastLobby();
          }
          break;
        }

        case 'input': {
          const info = this.hostPeers.get(peerId);
          if (!info || !pkt.input || typeof pkt.input !== 'object') return;
          this.hostRoom.setPlayerInput(info.playerId, pkt.input);
          break;
        }

        case 'ping':
          sendPkt({ type: 'pong', t: pkt.t }, peerId);
          break;
      }
    });

    this._startHostLoop();
    this._emit('status', 'online');
    this._emit('message', {
      type: 'room_joined',
      playerId: this.playerId,
      token: this.token,
      lobby: this.hostRoom.getLobbyState(),
    });
  }

  async _joinGuestRoom(msg) {
    const rawCode = String(msg.code || '').trim();
    const urlMatch = rawCode.match(/room=([A-Za-z0-9]+)/i);
    const code = (urlMatch ? urlMatch[1] : rawCode).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) {
      this._emit('message', { type: 'error', message: 'Enter a valid room code.' });
      return;
    }

    this._emit('status', 'connecting');
    try {
      await this._ensureDeps();
    } catch {
      this._emit('status', 'online');
      this._emit('message', {
        type: 'error',
        message: 'Could not load WebRTC P2P signaling module. Check your internet connection.',
      });
      return;
    }

    this._cleanupRoom(false);
    this.role = 'guest';
    const guestName = sanitizeName(msg.name);

    const room = this.joinRoomFn(this._buildRoomConfig(), `room-${code}`);
    this.trysteroRoom = room;
    const [sendPkt, onPkt] = room.makeAction('pkt');
    this.sendPkt = sendPkt;

    let joined = false;
    let sawPeer = false;
    const stopJoinTimers = () => {
      if (this.joinTimer) {
        clearTimeout(this.joinTimer);
        this.joinTimer = null;
      }
      if (this.joinRetryTimer) {
        clearInterval(this.joinRetryTimer);
        this.joinRetryTimer = null;
      }
    };

    this.joinTimer = setTimeout(() => {
      if (joined) return;
      stopJoinTimers();
      let openRelays = null;
      if (typeof this.getRelaySocketsFn === 'function') {
        try {
          const sockets = Object.values(this.getRelaySocketsFn() || {});
          openRelays = sockets.filter((s) => s && s.readyState === 1).length;
        } catch {}
      }
      this._cleanupRoom(false);
      this._emit('status', 'online');
      const message =
        openRelays === 0
          ? 'Could not reach P2P signaling relays (check network/firewall).'
          : sawPeer
          ? `Found room ${code}, but direct P2P WebRTC was blocked by your network NAT/firewall.`
          : `No host answered for room ${code} (check code, or host network blocked WebRTC).`;
      this._emit('message', { type: 'error', message });
    }, this.joinTimeoutMs);

    const sendHello = (peerId) => {
      if (joined) return;
      try {
        sendPkt({ type: 'join_room', name: guestName }, peerId);
      } catch {}
    };

    const getConnectedPeerIds = () => {
      if (typeof room.getPeers !== 'function') return [];
      const existingPeers = room.getPeers();
      return Array.isArray(existingPeers)
        ? existingPeers
        : Object.keys(existingPeers || {});
    };

    room.onPeerJoin((peerId) => {
      sawPeer = true;
      sendHello(peerId);
    });

    for (const peerId of getConnectedPeerIds()) {
      sawPeer = true;
      sendHello(peerId);
    }

    // Retry handshake periodically across connected peers in case initial DataChannel open races onPkt
    this.joinRetryTimer = setInterval(() => {
      if (joined) {
        stopJoinTimers();
        return;
      }
      const peerIds = getConnectedPeerIds();
      if (peerIds.length > 0) sawPeer = true;
      for (const peerId of peerIds) sendHello(peerId);
    }, 1200);

    room.onPeerLeave((peerId) => {
      if (this.remoteHostPeerId && peerId === this.remoteHostPeerId) {
        stopJoinTimers();
        this._cleanupRoom(false);
        this._emit('message', {
          type: 'room_expired',
          message: 'Host disconnected or closed the room.',
        });
      }
    });

    onPkt((pkt, peerId) => {
      if (!pkt || typeof pkt !== 'object') return;
      if (pkt.type === 'host_ready' && !joined) {
        sawPeer = true;
        sendHello(peerId);
        return;
      }
      if (pkt.type === 'room_joined') {
        joined = true;
        stopJoinTimers();
        this.remoteHostPeerId = peerId;
        this.playerId = pkt.playerId;
        this._emit('status', 'online');
        this._emit('message', pkt);
        return;
      }
      if (pkt.type === 'error' && !joined) {
        joined = true;
        stopJoinTimers();
        this._cleanupRoom(false);
        this._emit('status', 'online');
        this._emit('message', pkt);
        return;
      }
      if (this.remoteHostPeerId && peerId !== this.remoteHostPeerId) return;
      if (pkt.type === 'room_expired') {
        this._cleanupRoom(false);
        this._emit('message', pkt);
        return;
      }
      this._emit('message', pkt);
    });
  }

  send(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'create_room') {
      this._createHostRoom(msg);
      return;
    }

    if (msg.type === 'join_room') {
      this._joinGuestRoom(msg);
      return;
    }

    if (msg.type === 'rejoin_room') {
      // Static P2P rooms do not persist across browser refreshes when no server exists
      this._emit('message', {
        type: 'rejoin_failed',
        message: 'Previous room session ended on reload. Enter or paste a room link to join.',
      });
      return;
    }

    if (msg.type === 'list_rooms') {
      this._emit('message', { type: 'room_list', rooms: [] });
      return;
    }

    if (msg.type === 'leave_room') {
      if (this.role === 'guest' && this.sendPkt && this.remoteHostPeerId) {
        try {
          this.sendPkt({ type: 'leave_room' }, this.remoteHostPeerId);
        } catch {}
      }
      this._cleanupRoom(true);
      this._emit('status', 'online');
      this._emit('message', { type: 'left_room', rooms: [] });
      return;
    }

    if (this.role === 'host' && this.hostRoom) {
      switch (msg.type) {
        case 'update_settings':
          this.hostRoom.updateSettings(msg.settings);
          this._broadcastLobby();
          break;
        case 'switch_team':
          if (this.hostRoom.switchHumanTeam(this.playerId, msg.team)) {
            this._broadcastLobby();
          }
          break;
        case 'start_match': {
          if (this.hostRoom.status === 'playing') return;
          this.hostRoom.startMatch();
          const payload = { type: 'match_started', ...this.hostRoom.getMatchStartInfo() };
          this._emit('message', payload);
          this._broadcastToGuests(payload);
          break;
        }
        case 'return_lobby':
          this.hostRoom.returnToLobby();
          this._broadcastLobby();
          break;
        case 'input':
          if (msg.input && typeof msg.input === 'object') {
            this.hostRoom.setPlayerInput(this.playerId, msg.input);
          }
          break;
        case 'ping':
          this._emit('message', { type: 'pong', t: msg.t });
          break;
      }
      return;
    }

    if (this.role === 'guest' && this.sendPkt && this.remoteHostPeerId) {
      if (['input', 'ping', 'switch_team'].includes(msg.type)) {
        this.sendPkt(msg, this.remoteHostPeerId);
      }
    }
  }

  close() {
    this._cleanupRoom(true);
  }
}

export function createTransport(options = {}) {
  const params =
    typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const forced = params.get('transport');
  const configured =
    forced ||
    (typeof window !== 'undefined' && window.OUTPOST_NET?.transport) ||
    'ws';
  if (configured === 'p2p') {
    return new P2PTransport(options);
  }
  return new WsTransport(options);
}
