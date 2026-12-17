import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { GameRoom, COOP_TARGET_WAVES } from '../server/GameRoom.js';
import { createGameServer } from '../server.js';
import { P2PTransport } from '../public/js/transport.js';
import { buildPagesDist } from '../scripts/build-pages.mjs';
import {
  MODES,
  SCORE_RULES,
  TICK_DT,
  ARMS_RACE_LADDER,
  FRAG_RACE_TARGET_KILLS,
  FRAG_RACE_RESPAWN_TIME,
  TEAM_2V2_TARGET_KILLS,
} from '../shared/constants.js';

test('GameRoom Deathmatch scoring, kill streak, and targetKills victory', () => {
  const room = new GameRoom(
    'ABC12',
    { id: 'p1', name: 'Alpha' },
    { mode: MODES.DEATHMATCH, botCount: 0, targetKills: 3 }
  );
  room.addHuman({ id: 'p2', name: 'Bravo' });
  room.startMatch();

  const p1 = room.troopers.get('p1');
  const p2 = room.troopers.get('p2');
  assert.ok(p1 && p2);

  // Place p1 and p2 facing each other on open ground with invuln cleared
  p1.x = 500;
  p1.y = 1000;
  p1.invulnTimer = 0;
  p2.x = 640;
  p2.y = 1000;
  p2.invulnTimer = 0;

  for (let i = 0; i < 3; i++) {
    p2.dead = false;
    p2.hp = 15;
    p2.invulnTimer = 0;
    room._applyDamage(p2, 20, p1, 'rifle', 140);
  }

  assert.equal(p1.kills, 3);
  assert.equal(p1.streak, 3);
  assert.equal(p2.deaths, 3);
  // 3 kills (300) + 3x streak bonus (25) + Double Kill (25) + Triple Kill (50) = 400
  assert.equal(p1.score, SCORE_RULES.KILL * 3 + SCORE_RULES.STREAK_BONUS + 25 + 50);
  assert.equal(room.status, 'gameover');
  assert.equal(room.winner.id, 'p1');
});

test('GameRoom Co-op wave progression, friendly-fire off, and team score', () => {
  const room = new GameRoom(
    'COOP1',
    { id: 'p1', name: 'Ranger' },
    { mode: MODES.COOP }
  );
  room.addHuman({ id: 'p2', name: 'Viper' });
  room.startMatch();

  assert.equal(room.wave, 1);
  const p1 = room.troopers.get('p1');
  const p2 = room.troopers.get('p2');
  assert.equal(p1.team, 'players');
  assert.equal(p2.team, 'players');

  // Friendly grenade explosion should NOT damage teammate p2
  p2.invulnTimer = 0;
  p2.hp = 100;
  room._explode(p2.x + 10, p2.y, 130, 90, 'p1', 'players', 'grenade');
  assert.equal(p2.hp, 100);

  // Step until first wave raiders spawn, then eliminate them to clear wave
  for (let i = 0; i < 200; i++) {
    room.step(TICK_DT);
  }
  const raiders = Array.from(room.troopers.values()).filter((t) => t.isBot && !t.dead);
  assert.ok(raiders.length > 0);

  for (const r of raiders) {
    r.invulnTimer = 0;
    room._applyDamage(r, 999, p1, 'sniper', 700);
  }
  room.enemiesToSpawn = [];
  room.step(TICK_DT);

  assert.ok(room.teamScore > SCORE_RULES.WAVE_CLEAR);
  assert.ok(room.waveCooldown > 0);
  assert.equal(COOP_TARGET_WAVES, 5);
});

function connectWsClient(port) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      const key = crypto.randomBytes(16).toString('base64');
      sock.write(
        `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const messages = [];
    const waiters = [];

    const deliver = (txt) => {
      const msg = JSON.parse(txt);
      if (waiters.length > 0) {
        const w = waiters.shift();
        w(msg);
      } else {
        messages.push(msg);
      }
    };

    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        upgraded = true;
        buf = buf.subarray(idx + 4);
        resolve({
          sock,
          send(obj) {
            const payload = Buffer.from(JSON.stringify(obj), 'utf8');
            const mask = crypto.randomBytes(4);
            const len = payload.length;
            const header =
              len < 126
                ? Buffer.from([0x81, 0x80 | len])
                : Buffer.from([0x81, 0x80 | 126, (len >> 8) & 0xff, len & 0xff]);
            const masked = Buffer.allocUnsafe(len);
            for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
            sock.write(Buffer.concat([header, mask, masked]));
          },
          nextMessage() {
            if (messages.length > 0) return Promise.resolve(messages.shift());
            return new Promise((resMsg) => waiters.push(resMsg));
          },
          async nextOfType(type) {
            while (true) {
              const m = await this.nextMessage();
              if (m.type === type) return m;
            }
          },
        });
      }
      while (upgraded && buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) break;
          len = buf.readUInt16BE(2);
          off = 4;
        } else if (len === 127) {
          if (buf.length < 10) break;
          len = Number(buf.readBigUInt64BE(2));
          off = 10;
        }
        if (buf.length < off + len) break;
        const payload = buf.subarray(off, off + len);
        buf = buf.subarray(off + len);
        if (opcode === 0x1) {
          deliver(payload.toString('utf8'));
        }
      }
    });
    sock.on('error', reject);
  });
}

test('Live server HTTP + WebSocket room creation and room-code join', async () => {
  const srv = createGameServer();
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = srv.httpServer.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const health = await res.json();
    assert.equal(health.ok, true);

    const c1 = await connectWsClient(port);
    const c2 = await connectWsClient(port);

    const w1 = await c1.nextMessage();
    assert.equal(w1.type, 'welcome');
    assert.ok(w1.token);
    const w2 = await c2.nextMessage();
    assert.equal(w2.type, 'welcome');

    c1.send({ type: 'create_room', name: 'HostAce', mode: 'coop', mapId: 'canyon_spire' });
    const joined1 = await c1.nextMessage();
    assert.equal(joined1.type, 'room_joined');
    const roomCode = joined1.lobby.code;
    assert.equal(roomCode.length, 5);

    c2.send({ type: 'join_room', code: roomCode, name: 'Partner' });
    const joined2 = await c2.nextMessage();
    assert.equal(joined2.type, 'room_joined');
    assert.equal(joined2.lobby.players.length, 2);
    assert.equal(joined2.lobby.mode, 'coop');
    assert.equal(joined2.lobby.mapId, 'canyon_spire');

    c1.sock.destroy();
    c2.sock.destroy();
  } finally {
    await srv.close();
  }
});

test('GameRoom reload input buffering triggers reload across subsequent tick', () => {
  const room = new GameRoom(
    'REL01',
    { id: 'p1', name: 'Reloader' },
    { mode: MODES.DEATHMATCH, botCount: 0 }
  );
  room.startMatch();
  const p1 = room.troopers.get('p1');
  p1.weapons[0].ammo = 10;

  room.setPlayerInput('p1', { reload: true });
  // Even if a subsequent non-reload packet arrives before step(), buffered reload persists
  room.setPlayerInput('p1', { reload: false });
  room.step(TICK_DT);

  assert.ok(p1.reloadTimer > 0);
});

test('Live server disconnect grace allows rejoin_room with preserved score and rejects invalid tokens', async () => {
  const srv = createGameServer({ reconnectGraceMs: 120 });
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = srv.httpServer.address();

  try {
    const c1 = await connectWsClient(port);
    const w1 = await c1.nextMessage();
    const token1 = w1.token;

    c1.send({ type: 'create_room', name: 'Ace', mode: 'deathmatch', botCount: 1 });
    const joined = await c1.nextOfType('room_joined');
    const code = joined.lobby.code;

    c1.send({ type: 'start_match' });
    await c1.nextOfType('match_started');

    // Mutate score directly on server room to verify preservation across reconnect
    const room = srv.rooms.get(code);
    room.troopers.get(w1.playerId).score = 450;

    // Simulate network drop mid-match
    c1.sock.destroy();
    await new Promise((r) => setTimeout(r, 40));

    // Reconnect with saved token + room code
    const c2 = await connectWsClient(port);
    await c2.nextMessage();
    c2.send({ type: 'rejoin_room', code, token: token1 });
    const rejoined = await c2.nextOfType('room_joined');
    assert.equal(rejoined.playerId, w1.playerId);
    const snap = await c2.nextOfType('snapshot');
    const me = snap.troopers.find((t) => t.id === w1.playerId);
    assert.equal(me.score, 450);

    // Invalid token should fail cleanly
    const c3 = await connectWsClient(port);
    await c3.nextMessage();
    c3.send({ type: 'rejoin_room', code, token: 'bad_token' });
    const failed = await c3.nextOfType('rejoin_failed');
    assert.equal(failed.type, 'rejoin_failed');

    // Let grace expire after c2 disconnects
    c2.sock.destroy();
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(srv.rooms.has(code), false);

    c3.sock.destroy();
  } finally {
    await srv.close();
  }
});

test('GameRoom Arms Race climbs all 6 weapon tiers and wins on final knife kill', () => {
  const room = new GameRoom(
    'ARM01',
    { id: 'p1', name: 'Climber' },
    { mode: MODES.ARMS_RACE, botCount: 0 }
  );
  room.addHuman({ id: 'p2', name: 'Dummy' });
  room.startMatch();

  const p1 = room.troopers.get('p1');
  const p2 = room.troopers.get('p2');
  assert.equal(p1.weapons[0].id, ARMS_RACE_LADDER[0].weaponId);

  // Eliminate p2 10 times (2 kills per tier x 5 ranged tiers) -> reaches tier 5 (melee)
  for (let i = 0; i < 10; i++) {
    p2.dead = false;
    p2.hp = 10;
    p2.invulnTimer = 0;
    room._applyDamage(p2, 50, p1, p1.weapons[0].id, 100);
  }
  assert.equal(p1.armsTier, ARMS_RACE_LADDER.length - 1);
  assert.equal(p1.weapons[0].id, 'melee');
  assert.equal(room.status, 'playing');

  // Final knife kill wins Arms Race
  p2.dead = false;
  p2.hp = 10;
  p2.invulnTimer = 0;
  room._applyDamage(p2, 75, p1, 'melee', 40);
  assert.equal(room.status, 'gameover');
  assert.equal(room.winner.id, 'p1');
});

test('GameRoom Frag Race defaults to 30 kills and fast 1.8s respawn', () => {
  const room = new GameRoom(
    'FRG30',
    { id: 'p1', name: 'Runner' },
    { mode: MODES.FRAG_RACE, botCount: 0 }
  );
  room.addHuman({ id: 'p2', name: 'Target' });
  assert.equal(room.targetKills, FRAG_RACE_TARGET_KILLS);
  assert.equal(room.targetKills, 30);

  room.startMatch();
  const p1 = room.troopers.get('p1');
  const p2 = room.troopers.get('p2');
  for (let i = 0; i < 29; i++) {
    p2.dead = false;
    p2.hp = 10;
    p2.invulnTimer = 0;
    room._applyDamage(p2, 20, p1, 'rifle', 100);
  }
  assert.equal(p2.respawnTimer, FRAG_RACE_RESPAWN_TIME);
  assert.equal(room.status, 'playing');

  p2.dead = false;
  p2.hp = 10;
  p2.invulnTimer = 0;
  room._applyDamage(p2, 20, p1, 'rifle', 100);
  assert.equal(p1.kills, 30);
  assert.equal(room.status, 'gameover');
});

test('GameRoom 2v2 and 3v3 squads balance teams, fill bots, disable friendly fire, and score team victory', () => {
  const room2v2 = new GameRoom(
    'SQD22',
    { id: 'p1', name: 'A1' },
    { mode: MODES.TEAM_2V2 }
  );
  room2v2.addHuman({ id: 'p2', name: 'B1' });
  room2v2.addHuman({ id: 'p3', name: 'A2' });
  assert.equal(room2v2.humans.get('p1').squad, 'alpha');
  assert.equal(room2v2.humans.get('p2').squad, 'bravo');
  assert.equal(room2v2.humans.get('p3').squad, 'alpha');

  assert.equal(room2v2.switchHumanTeam('p3', 'bravo'), true);
  assert.equal(room2v2.humans.get('p3').squad, 'bravo');

  room2v2.startMatch();
  assert.equal(room2v2.troopers.size, 4); // 2v2 total
  assert.equal(room2v2.targetKills, TEAM_2V2_TARGET_KILLS);

  // Friendly fire between Alpha teammates via grenade should deal 0 damage
  const p1 = room2v2.troopers.get('p1');
  const alphaMate = Array.from(room2v2.troopers.values()).find(
    (t) => t.team === 'alpha' && t.id !== 'p1'
  );
  alphaMate.invulnTimer = 0;
  alphaMate.hp = 100;
  room2v2._explode(alphaMate.x + 5, alphaMate.y, 120, 90, 'p1', 'alpha', 'grenade');
  assert.equal(alphaMate.hp, 100);

  // Team Alpha reaches 20 kills -> wins
  const enemy = Array.from(room2v2.troopers.values()).find((t) => t.team === 'bravo');
  for (let i = 0; i < TEAM_2V2_TARGET_KILLS; i++) {
    enemy.dead = false;
    enemy.hp = 10;
    enemy.invulnTimer = 0;
    room2v2._applyDamage(enemy, 30, p1, 'rifle', 100);
  }
  assert.equal(room2v2.teamAlphaKills, 20);
  assert.equal(room2v2.status, 'gameover');
  assert.equal(room2v2.winner.id, 'alpha');

  // Verify 3v3 fills to 6 fighters
  const room3v3 = new GameRoom('SQD33', { id: 'p1', name: 'Lead' }, { mode: MODES.TEAM_3V3 });
  room3v3.startMatch();
  assert.equal(room3v3.troopers.size, 6);
});

test('Forge Reactor jump-pads, destructible crates, melee lunge, and multi-kill medals', () => {
  const room = new GameRoom(
    'FRG01',
    { id: 'p1', name: 'Striker' },
    { mode: MODES.DEATHMATCH, mapId: 'forge_foundry', botCount: 0, targetKills: 10 }
  );
  room.addHuman({ id: 'p2', name: 'Target' });
  room.startMatch();

  assert.equal(room.crates.length, 4);
  const p1 = room.troopers.get('p1');
  const p2 = room.troopers.get('p2');

  // 1. Jump-pad launches trooper skyward and grants fuel
  p1.x = 490;
  p1.y = 1152;
  p1.vy = 0;
  p1.fuel = 40;
  room.step(TICK_DT);
  assert.ok(p1.vy < -600);
  assert.ok(p1.fuel >= 60);

  // 2. Destructible crate takes damage and breaks
  const crate = room.crates[0];
  room._damageCrate(crate, 80);
  assert.equal(crate.destroyed, true);
  assert.ok(room.pendingEvents.some((e) => e.type === 'crate_break'));

  // 3. Melee lunge applies forward impulse and emits melee event
  p1.vx = 0;
  p1.aimAngle = 0;
  room._performMelee(p1, false);
  assert.ok(p1.vx > 100);
  assert.ok(room.pendingEvents.some((e) => e.type === 'melee'));

  // 4. Rapid double-kill awards DOUBLE KILL medal
  p2.dead = false;
  p2.hp = 10;
  p2.invulnTimer = 0;
  room._applyDamage(p2, 20, p1, 'rifle', 100);
  p2.dead = false;
  p2.hp = 10;
  p2.invulnTimer = 0;
  room._applyDamage(p2, 20, p1, 'rifle', 100);
  const medalEv = room.pendingEvents.find((e) => e.type === 'medal');
  assert.equal(medalEv?.medal, 'DOUBLE KILL');
});

test('Compact snapshots slash routine wire bytes and track dirty roster/pickups/crates', () => {
  const room = new GameRoom(
    'CMP01',
    { id: 'p1', name: 'One' },
    { mode: MODES.DEATHMATCH, mapId: 'forge_foundry', botCount: 2 }
  );
  room.addHuman({ id: 'p2', name: 'Two' });
  room.startMatch();

  const startInfo = room.getMatchStartInfo();
  assert.equal(Object.keys(startInfo.roster).length, 4);
  assert.ok(Array.isArray(startInfo.pickups) && startInfo.pickups.length > 0);
  assert.ok(Array.isArray(startInfo.crates) && startInfo.crates.length > 0);

  const fullBytes = Buffer.byteLength(JSON.stringify(room.getSnapshot({ compact: false })));
  const firstCompact = room.getSnapshot({ compact: true });
  // Second compact tick (with no dirty pickup/crate/roster/event state) omits empty collections
  const steadyCompact = room.getSnapshot({ compact: true });
  const steadyBytes = Buffer.byteLength(JSON.stringify(steadyCompact));

  assert.equal(steadyCompact.compact, true);
  assert.equal(steadyCompact.roster, undefined);
  assert.equal(steadyCompact.pickups, undefined);
  assert.equal(steadyCompact.crates, undefined);
  assert.equal(steadyCompact.events, undefined);
  assert.ok(
    steadyBytes < fullBytes * 0.5,
    `Expected compact snapshot (${steadyBytes}B) to be <50% of full snapshot (${fullBytes}B)`
  );

  // Consuming a pickup triggers pickup patch in next compact snapshot
  room.pickups[0].active = false;
  room.pickups[0].respawnTimer = 10;
  const afterPickup = room.getSnapshot({ compact: true });
  assert.ok(Array.isArray(afterPickup.pickups));
  assert.equal(afterPickup.pickups[0].active, false);
  assert.equal(firstCompact.compact, true);
});

test('Invite-only rooms stay hidden from public list while server guardrails enforce limits and expiry', async () => {
  const srv = createGameServer({
    maxRooms: 2,
    maxConnectionsPerIp: 4,
    maxMessagesPerSec: 12,
    lobbyIdleMs: 90,
    lobbySweepMs: 40,
  });
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = srv.httpServer.address();

  const sockets = [];
  try {
    const c1 = await connectWsClient(port);
    sockets.push(c1.sock);
    await c1.nextOfType('welcome');

    // Default room creation is invite-only (isPublic: false) -> hidden from public room list
    c1.send({ type: 'create_room', name: 'HostPriv', mode: 'deathmatch' });
    const privJoin = await c1.nextOfType('room_joined');
    assert.equal(privJoin.lobby.isPublic, false);

    const c2 = await connectWsClient(port);
    sockets.push(c2.sock);
    const w2 = await c2.nextOfType('welcome');
    assert.equal(w2.rooms.length, 0);

    // Public room appears in public list
    c2.send({ type: 'create_room', name: 'HostPub', mode: 'deathmatch', isPublic: true });
    const pubJoin = await c2.nextOfType('room_joined');
    assert.equal(pubJoin.lobby.isPublic, true);

    c1.send({ type: 'list_rooms' });
    const listed = await c1.nextOfType('room_list');
    assert.equal(listed.rooms.length, 1);
    assert.equal(listed.rooms[0].code, pubJoin.lobby.code);

    // Third room rejected at maxRooms = 2
    const c3 = await connectWsClient(port);
    sockets.push(c3.sock);
    await c3.nextOfType('welcome');
    c3.send({ type: 'create_room', name: 'Overflow', mode: 'deathmatch' });
    const fullErr = await c3.nextOfType('error');
    assert.match(fullErr.message, /capacity|full|limit/i);

    // Ping/pong works
    c3.send({ type: 'ping', t: 123456 });
    const pong = await c3.nextOfType('pong');
    assert.equal(pong.t, 123456);

    // Rate limiting triggers after >12 messages/sec
    for (let i = 0; i < 16; i++) c3.send({ type: 'ping', t: i });
    const rateErr = await c3.nextOfType('error');
    assert.match(rateErr.message, /fast|rate/i);

    // Abandoned lobby expires via sweep timer
    const expired = await c1.nextOfType('room_expired');
    assert.equal(expired.type, 'room_expired');
  } finally {
    for (const s of sockets) s.destroy();
    await srv.close();
  }
});

test('P2PTransport runs GameRoom in host browser, syncs guest over signaling, and handles host leave', async () => {
  const channels = new Map(); // roomId -> Map<peerId, { joinCb, leaveCb, pktCb }>
  let nextPeerIdx = 1;

  function makeMockJoinRoom() {
    const myPeerId = `peer_${nextPeerIdx++}`;
    return (_config, roomId) => {
      if (!channels.has(roomId)) channels.set(roomId, new Map());
      const peers = channels.get(roomId);
      const entry = { joinCb: null, leaveCb: null, pktCb: null };
      peers.set(myPeerId, entry);

      queueMicrotask(() => {
        for (const [otherId, other] of peers.entries()) {
          if (otherId === myPeerId) continue;
          other.joinCb?.(myPeerId);
          entry.joinCb?.(otherId);
        }
      });

      return {
        makeAction() {
          const send = (data, targetPeerId) => {
            const targets = targetPeerId ? [targetPeerId] : [...peers.keys()].filter((id) => id !== myPeerId);
            for (const tid of targets) {
              const target = peers.get(tid);
              if (target?.pktCb) queueMicrotask(() => target.pktCb(structuredClone(data), myPeerId));
            }
          };
          const on = (cb) => { entry.pktCb = cb; };
          return [send, on];
        },
        onPeerJoin(cb) { entry.joinCb = cb; },
        onPeerLeave(cb) { entry.leaveCb = cb; },
        getPeers() { return [...peers.keys()].filter((id) => id !== myPeerId); },
        leave() {
          peers.delete(myPeerId);
          for (const other of peers.values()) {
            queueMicrotask(() => other.leaveCb?.(myPeerId));
          }
        },
      };
    };
  }

  const hostMsgs = [];
  const guestMsgs = [];
  const waitMsg = (arr, type) =>
    new Promise((resolve, reject) => {
      const deadline = Date.now() + 2000;
      const poll = () => {
        const idx = arr.findIndex((m) => m.type === type);
        if (idx !== -1) return resolve(arr.splice(idx, 1)[0]);
        if (Date.now() > deadline) return reject(new Error(`Timed out waiting for ${type}`));
        setTimeout(poll, 10);
      };
      poll();
    });

  const host = new P2PTransport({ joinRoomFn: makeMockJoinRoom(), gameRoomClass: GameRoom });
  const guest = new P2PTransport({ joinRoomFn: makeMockJoinRoom(), gameRoomClass: GameRoom });
  host.on('message', (m) => hostMsgs.push(m));
  guest.on('message', (m) => guestMsgs.push(m));

  try {
    host.connect();
    guest.connect();
    await waitMsg(hostMsgs, 'welcome');
    await waitMsg(guestMsgs, 'welcome');

    host.send({ type: 'create_room', name: 'P2PHost', mode: 'deathmatch', mapId: 'outpost_alpha' });
    const hJoined = await waitMsg(hostMsgs, 'room_joined');
    const code = hJoined.lobby.code;
    assert.equal(code.length, 5);

    guest.send({ type: 'join_room', code, name: 'P2PGuest' });
    const gJoined = await waitMsg(guestMsgs, 'room_joined');
    assert.equal(gJoined.lobby.players.length, 2);

    host.send({ type: 'start_match' });
    const hStart = await waitMsg(hostMsgs, 'match_started');
    const gStart = await waitMsg(guestMsgs, 'match_started');
    assert.equal(hStart.code, code);
    assert.equal(gStart.code, code);

    const gSnap1 = await waitMsg(guestMsgs, 'snapshot');
    assert.equal(gSnap1.compact, true);

    guest.send({ type: 'ping', t: 424242 });
    const pong = await waitMsg(guestMsgs, 'pong');
    assert.equal(pong.t, 424242);

    guest.send({ type: 'input', input: { right: true, shoot: false, aimAngle: 0 } });
    await new Promise((r) => setTimeout(r, 90));
    const gSnap2 = await waitMsg(guestMsgs, 'snapshot');
    assert.ok(Array.isArray(gSnap2.troopers) && gSnap2.troopers.length >= 2);

    host.close();
    const expired = await waitMsg(guestMsgs, 'room_expired');
    assert.equal(expired.type, 'room_expired');
  } finally {
    host.close();
    guest.close();
  }
});

test('Cloudflare Pages build generates static dist bundle and server serves net-config & GameRoom safely', async () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'outpost-pages-'));
  try {
    buildPagesDist(tmpOut);
    assert.equal(fs.existsSync(path.join(tmpOut, 'index.html')), true);
    assert.equal(fs.existsSync(path.join(tmpOut, 'shared', 'constants.js')), true);
    assert.equal(fs.existsSync(path.join(tmpOut, 'server', 'GameRoom.js')), true);
    assert.equal(fs.existsSync(path.join(tmpOut, 'js', 'transport.js')), true);
    assert.match(fs.readFileSync(path.join(tmpOut, 'net-config.js'), 'utf8'), /transport:\s*'p2p'/);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }

  const srv = createGameServer();
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = srv.httpServer.address();
  try {
    const netCfg = await fetch(`http://127.0.0.1:${port}/net-config.js`);
    assert.equal(netCfg.status, 200);
    assert.match(await netCfg.text(), /transport:\s*'ws'/);

    const gameRoomRes = await fetch(`http://127.0.0.1:${port}/server/GameRoom.js`);
    assert.equal(gameRoomRes.status, 200);

    const blockedRes = await fetch(`http://127.0.0.1:${port}/server/wsServer.js`);
    assert.equal(blockedRes.status, 404);
  } finally {
    await srv.close();
  }
});
