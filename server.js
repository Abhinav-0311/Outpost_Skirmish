import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { attachWebSocketServer } from './server/wsServer.js';
import { GameRoom } from './server/GameRoom.js';
import { TICK_RATE, TICK_DT, SNAPSHOT_RATE } from './shared/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(rooms) {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-5);
}

function sanitizeName(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^\w\s\-]/g, '')
    .slice(0, 16);
  return cleaned || `Trooper${Math.floor(100 + Math.random() * 899)}`;
}

export function createGameServer(options = {}) {
  const rooms = new Map(); // code -> GameRoom
  const clientSessions = new Map(); // client -> { playerId, token, name, roomCode, ip, rateStart, rateCount }
  const ipCounts = new Map(); // ip -> active socket count
  const disconnectTimers = new Map(); // `${code}:${playerId}` -> Timeout
  const reconnectGraceMs = Number.isFinite(options.reconnectGraceMs) ? options.reconnectGraceMs : 20000;
  const maxRooms = Number.isFinite(options.maxRooms) ? options.maxRooms : 40;
  const maxConnectionsPerIp = Number.isFinite(options.maxConnectionsPerIp) ? options.maxConnectionsPerIp : 8;
  const lobbyIdleMs = Number.isFinite(options.lobbyIdleMs) ? options.lobbyIdleMs : 15 * 60 * 1000;
  const lobbySweepMs = Number.isFinite(options.lobbySweepMs) ? options.lobbySweepMs : 30000;
  const maxMessagesPerSec = Number.isFinite(options.maxMessagesPerSec) ? options.maxMessagesPerSec : 50;
  const snapshotDivider = Math.max(1, Math.round(TICK_RATE / SNAPSHOT_RATE));
  let tickCounter = 0;
  let nextPlayerId = 1;

  const publicDir = path.join(__dirname, 'public');
  const sharedDir = path.join(__dirname, 'shared');

  const httpServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    let pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }

    if (pathname === '/net-config.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end("window.OUTPOST_NET = { transport: 'ws' };\n");
      return;
    }

    let filePath;
    if (pathname === '/server/GameRoom.js') {
      filePath = path.join(__dirname, 'server', 'GameRoom.js');
    } else if (pathname.startsWith('/shared/')) {
      const rel = path.normalize(pathname.slice('/shared/'.length));
      filePath = path.join(sharedDir, rel);
      if (!filePath.startsWith(sharedDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
    } else {
      if (pathname === '/') pathname = '/index.html';
      const rel = path.normalize(pathname.slice(1));
      filePath = path.join(publicDir, rel);
      if (!filePath.startsWith(publicDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });

  function broadcastLobby(room) {
    const payload = { type: 'lobby_state', lobby: room.getLobbyState() };
    for (const h of room.humans.values()) {
      if (h.client) h.client.sendJSON(payload);
    }
  }

  function broadcastRoom(room, payload) {
    for (const h of room.humans.values()) {
      if (h.client) h.client.sendJSON(payload);
    }
  }

  function getPublicRoomList() {
    const list = [];
    for (const room of rooms.values()) {
      if (!room.isPublic) continue;
      list.push({
        code: room.code,
        mode: room.mode,
        mapId: room.mapId,
        status: room.status,
        playerCount: room.humans.size,
      });
    }
    return list;
  }

  function clearDisconnectTimer(code, playerId) {
    const key = `${code}:${playerId}`;
    const timer = disconnectTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      disconnectTimers.delete(key);
    }
  }

  function leaveCurrentRoom(client) {
    const session = clientSessions.get(client);
    if (!session || !session.roomCode) return;
    const room = rooms.get(session.roomCode);
    session.roomCode = null;
    if (!room) return;

    clearDisconnectTimer(room.code, session.playerId);
    room.removeHuman(session.playerId);
    if (room.humans.size === 0) {
      rooms.delete(room.code);
    } else {
      broadcastLobby(room);
    }
  }

  attachWebSocketServer(httpServer, (client, req) => {
    const forwarded = req?.headers?.['x-forwarded-for'];
    const ip =
      (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) ||
      req?.socket?.remoteAddress ||
      'unknown';

    const currentIpCount = ipCounts.get(ip) || 0;
    if (currentIpCount >= maxConnectionsPerIp) {
      client.sendJSON({
        type: 'error',
        message: 'Too many open connections from your network. Close extra tabs and retry.',
      });
      client.close(1008);
      return;
    }
    ipCounts.set(ip, currentIpCount + 1);

    const playerId = `p_${nextPlayerId++}`;
    const token = crypto.randomBytes(12).toString('hex');
    clientSessions.set(client, {
      playerId,
      token,
      name: 'Trooper',
      roomCode: null,
      ip,
      rateStart: Date.now(),
      rateCount: 0,
    });

    client.sendJSON({ type: 'welcome', playerId, token, rooms: getPublicRoomList() });

    client.on('message', (raw) => {
      const session = clientSessions.get(client);
      if (!session) return;

      const now = Date.now();
      if (now - session.rateStart >= 1000) {
        session.rateStart = now;
        session.rateCount = 0;
      }
      session.rateCount++;
      if (session.rateCount > maxMessagesPerSec) {
        if (session.rateCount === maxMessagesPerSec + 1) {
          client.sendJSON({ type: 'error', message: 'Sending messages too fast. Slow down.' });
        }
        return;
      }

      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'ping': {
          client.sendJSON({ type: 'pong', t: msg.t });
          break;
        }
        case 'list_rooms': {
          client.sendJSON({ type: 'room_list', rooms: getPublicRoomList() });
          break;
        }
        case 'create_room': {
          if (!session.roomCode && rooms.size >= maxRooms) {
            client.sendJSON({
              type: 'error',
              message: `Server is at capacity (${maxRooms}/${maxRooms} active rooms). Join an invite or try shortly.`,
            });
            return;
          }
          leaveCurrentRoom(client);
          session.name = sanitizeName(msg.name);
          const code = generateRoomCode(rooms);
          const room = new GameRoom(
            code,
            { id: session.playerId, name: session.name, token: session.token, client },
            {
              mode: msg.mode,
              mapId: msg.mapId,
              isPublic: Boolean(msg.isPublic),
              botCount: msg.botCount,
              botFill: msg.botFill,
              targetKills: msg.targetKills,
            }
          );
          rooms.set(code, room);
          session.roomCode = code;
          client.sendJSON({
            type: 'room_joined',
            playerId: session.playerId,
            token: session.token,
            lobby: room.getLobbyState(),
          });
          break;
        }
        case 'join_room': {
          const code = String(msg.code || '').trim().toUpperCase();
          if (!/^[A-Z0-9]{4,8}$/.test(code)) {
            client.sendJSON({ type: 'error', message: 'Enter a valid room code (e.g. X7K9P).' });
            return;
          }
          const room = rooms.get(code);
          if (!room) {
            client.sendJSON({
              type: 'error',
              message: `Room "${code}" not found (it may have ended or the server restarted).`,
            });
            return;
          }
          if (room.humans.size >= 8) {
            client.sendJSON({ type: 'error', message: `Room "${code}" is full (8/8).` });
            return;
          }
          leaveCurrentRoom(client);
          session.name = sanitizeName(msg.name);
          room.addHuman({ id: session.playerId, name: session.name, token: session.token, client });
          session.roomCode = code;

          client.sendJSON({
            type: 'room_joined',
            playerId: session.playerId,
            token: session.token,
            lobby: room.getLobbyState(),
          });
          broadcastLobby(room);

          if (room.status === 'playing' || room.status === 'gameover') {
            client.sendJSON({
              type: 'match_started',
              ...room.getMatchStartInfo(),
            });
            client.sendJSON(room.getSnapshot({ compact: false }));
          }
          break;
        }
        case 'rejoin_room': {
          const code = String(msg.code || '').trim().toUpperCase();
          const tok = String(msg.token || '').trim();
          const room = rooms.get(code);
          if (!room || !tok) {
            client.sendJSON({
              type: 'rejoin_failed',
              message: 'Your previous room ended (server restarted or timed out).',
            });
            return;
          }
          const attached = room.reattachHuman(tok, client);
          if (!attached) {
            client.sendJSON({
              type: 'rejoin_failed',
              message: 'Session expired or already replaced.',
            });
            return;
          }
          const { human, previousClient } = attached;
          if (previousClient && previousClient !== client) {
            const oldSession = clientSessions.get(previousClient);
            if (oldSession) oldSession.roomCode = null;
            previousClient.close();
          }
          clearDisconnectTimer(room.code, human.id);
          session.playerId = human.id;
          session.name = human.name;
          session.token = tok;
          session.roomCode = room.code;

          client.sendJSON({
            type: 'room_joined',
            playerId: human.id,
            token: tok,
            lobby: room.getLobbyState(),
          });
          broadcastLobby(room);

          if (room.status === 'playing' || room.status === 'gameover') {
            client.sendJSON({
              type: 'match_started',
              ...room.getMatchStartInfo(),
            });
            client.sendJSON(room.getSnapshot({ compact: false }));
          }
          break;
        }
        case 'update_settings': {
          const room = rooms.get(session.roomCode);
          if (!room) return;
          if (room.updateSettings(session.playerId, msg.settings || {})) {
            broadcastLobby(room);
          }
          break;
        }
        case 'switch_team': {
          const room = rooms.get(session.roomCode);
          if (!room) return;
          if (room.switchHumanTeam(session.playerId, msg.team)) {
            broadcastLobby(room);
          }
          break;
        }
        case 'start_match': {
          const room = rooms.get(session.roomCode);
          if (!room || room.hostId !== session.playerId) return;
          room.startMatch();
          broadcastRoom(room, {
            type: 'match_started',
            ...room.getMatchStartInfo(),
          });
          broadcastRoom(room, room.getSnapshot({ compact: true }));
          break;
        }
        case 'return_lobby': {
          const room = rooms.get(session.roomCode);
          if (!room || room.hostId !== session.playerId) return;
          room.returnToLobby();
          broadcastLobby(room);
          break;
        }
        case 'leave_room': {
          leaveCurrentRoom(client);
          client.sendJSON({ type: 'left_room', rooms: getPublicRoomList() });
          break;
        }
        case 'input': {
          const room = rooms.get(session.roomCode);
          if (!room || room.status !== 'playing') return;
          room.setPlayerInput(session.playerId, msg.input);
          break;
        }
      }
    });

    client.on('close', () => {
      const session = clientSessions.get(client);
      clientSessions.delete(client);
      if (session?.ip) {
        const nextCount = (ipCounts.get(session.ip) || 1) - 1;
        if (nextCount <= 0) ipCounts.delete(session.ip);
        else ipCounts.set(session.ip, nextCount);
      }
      if (!session || !session.roomCode) return;
      const room = rooms.get(session.roomCode);
      if (!room) return;

      const shouldHoldGrace = reconnectGraceMs > 0 && room.status !== 'lobby';
      if (!shouldHoldGrace) {
        room.removeHuman(session.playerId);
        if (room.humans.size === 0) {
          rooms.delete(room.code);
        } else {
          broadcastLobby(room);
        }
        return;
      }

      room.detachHuman(session.playerId);
      const timerKey = `${room.code}:${session.playerId}`;
      const timer = setTimeout(() => {
        disconnectTimers.delete(timerKey);
        const targetRoom = rooms.get(room.code);
        if (!targetRoom) return;
        const human = targetRoom.humans.get(session.playerId);
        if (human && human.client === null) {
          targetRoom.removeHuman(session.playerId);
          if (targetRoom.humans.size === 0) {
            rooms.delete(targetRoom.code);
          } else {
            broadcastLobby(targetRoom);
          }
        }
      }, reconnectGraceMs);
      disconnectTimers.set(timerKey, timer);
    });
  });

  const tickTimer = setInterval(() => {
    tickCounter++;
    const shouldBroadcast = tickCounter % snapshotDivider === 0;
    for (const room of rooms.values()) {
      if (room.status === 'playing') {
        room.step(TICK_DT);
        if (shouldBroadcast || room.status === 'gameover') {
          const snap = room.getSnapshot({ compact: true });
          broadcastRoom(room, snap);
        }
      }
    }
  }, 1000 / TICK_RATE);

  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      if (room.status !== 'playing' && now - room.lastActivityAt > lobbyIdleMs) {
        broadcastRoom(room, {
          type: 'room_expired',
          message: 'Room closed due to inactivity.',
        });
        for (const h of room.humans.values()) {
          if (h.client) {
            const sess = clientSessions.get(h.client);
            if (sess) sess.roomCode = null;
          }
        }
        rooms.delete(code);
      }
    }
  }, lobbySweepMs);

  return {
    httpServer,
    rooms,
    close() {
      clearInterval(tickTimer);
      clearInterval(sweepTimer);
      for (const timer of disconnectTimers.values()) {
        clearTimeout(timer);
      }
      disconnectTimers.clear();
      for (const client of clientSessions.keys()) {
        client.close();
      }
      return new Promise((resolve) => httpServer.close(resolve));
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const gameServer = createGameServer();
  gameServer.httpServer.listen(port, () => {
    console.log(`Outpost Skirmish server running at http://localhost:${port}`);
  });
}
