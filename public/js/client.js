import {
  TROOPER_COLORS,
  PLAYER_EYE_OFFSET_Y,
  MODES,
  RESPAWN_TIME,
  FRAG_RACE_RESPAWN_TIME,
} from '/shared/constants.js';
import { WEAPONS } from '/shared/weapons.js';
import { GameRenderer } from './renderer.js';
import { SoundEngine } from './audio.js';
import { createTransport } from './transport.js';

const $ = (id) => document.getElementById(id);

const canvas = $('gameCanvas');
const renderer = new GameRenderer(canvas);
const sound = new SoundEngine();

const state = {
  transport: null,
  connected: false,
  playerId: null,
  sessionToken: null,
  lobby: null,
  snapshot: null,
  matchMeta: null,
  inMatch: false,
  tabHeld: false,
  scoreboardPinned: false,
  lastScoreboardFocus: null,
  spectateIndex: 0,
  deathInfo: null,
  careerRecorded: false,
  mouseScreen: { x: window.innerWidth * 0.65, y: window.innerHeight * 0.5 },
  keys: new Set(),
  mouseDown: false,
  pendingShoot: false,
  pendingReload: false,
  pendingGrenade: false,
  pendingSwitch: false,
  pendingMelee: false,
  killFeed: [],
  bannerTimer: 0,
  lastFrameTime: performance.now(),
  lastPointerType: window.matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse',
  touchInput: {
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    aimEngaged: false,
    fire: false,
    jetHold: false,
  },
};

const MODE_LABELS = {
  [MODES.DEATHMATCH]: 'Deathmatch',
  [MODES.FRAG_RACE]: 'Frag Race 30',
  [MODES.ARMS_RACE]: 'Arms Race',
  [MODES.TEAM_2V2]: '2v2 Squads',
  [MODES.TEAM_3V3]: '3v3 Squads',
  [MODES.COOP]: 'Co-op Waves',
};

function loadCareerStats() {
  try {
    const raw = localStorage.getItem('outpost-career-stats');
    if (raw) return JSON.parse(raw);
  } catch {}
  return { matches: 0, wins: 0, kills: 0, deaths: 0, bestStreak: 0 };
}

function saveCareerStats(stats) {
  try { localStorage.setItem('outpost-career-stats', JSON.stringify(stats)); } catch {}
}

function renderCareerStats() {
  const s = loadCareerStats();
  if ($('careerMatches')) $('careerMatches').textContent = String(s.matches || 0);
  if ($('careerWins')) $('careerWins').textContent = String(s.wins || 0);
  if ($('careerKills')) $('careerKills').textContent = String(s.kills || 0);
  const kd = s.deaths > 0 ? (s.kills / s.deaths).toFixed(1) : String(s.kills || 0);
  if ($('careerKd')) $('careerKd').textContent = kd;
  if ($('careerStreak')) $('careerStreak').textContent = String(s.bestStreak || 0);
}

function recordMatchOutcome(snap) {
  if (state.careerRecorded) return;
  const me = snap.troopers.find((t) => t.id === state.playerId);
  if (!me) return;
  state.careerRecorded = true;

  const stats = loadCareerStats();
  stats.matches = (stats.matches || 0) + 1;
  stats.kills = (stats.kills || 0) + (me.kills || 0);
  stats.deaths = (stats.deaths || 0) + (me.deaths || 0);
  stats.bestStreak = Math.max(stats.bestStreak || 0, me.bestStreak || 0);

  let won = false;
  if (snap.mode === MODES.COOP) {
    won = Boolean(snap.victory);
  } else if (snap.mode === MODES.TEAM_2V2 || snap.mode === MODES.TEAM_3V3) {
    won = snap.winner?.id === me.team;
  } else {
    won = snap.winner?.id === me.id;
  }
  if (won) stats.wins = (stats.wins || 0) + 1;

  saveCareerStats(stats);
  renderCareerStats();
}

function initAppearance() {
  const select = $('appearanceSelect');
  if (!select) return;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  let pref = 'system';
  try {
    const saved = localStorage.getItem('outpost-appearance');
    if (saved === 'light' || saved === 'dark' || saved === 'system') pref = saved;
  } catch {}
  select.value = pref;

  const applyTheme = (mode) => {
    const isDark = mode === 'dark' || (mode === 'system' && media.matches);
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.setAttribute('content', isDark ? '#0B0B0C' : '#F4EFE6');
    });
  };
  applyTheme(pref);

  media.addEventListener('change', () => {
    if (select.value === 'system') applyTheme('system');
  });

  select.addEventListener('change', () => {
    const val = select.value;
    try { localStorage.setItem('outpost-appearance', val); } catch {}
    applyTheme(val);
  });
}

function setConnectionState(mode) {
  state.connected = mode === 'online';
  const pill = $('connStatusPill');
  if (pill) {
    pill.classList.remove('conn-online', 'conn-connecting', 'conn-offline');
    if (mode === 'online') {
      pill.classList.add('conn-online');
      pill.textContent = state.transport?.mode === 'p2p' ? 'P2P Ready' : 'Online';
    } else if (mode === 'connecting') {
      pill.classList.add('conn-connecting');
      pill.textContent = 'Connecting…';
    } else {
      pill.classList.add('conn-offline');
      pill.textContent = 'Reconnecting…';
    }
  }
  const disabled = !state.connected;
  $('createRoomBtn').disabled = disabled;
  $('joinRoomBtn').disabled = disabled;
  $('refreshRoomsBtn').disabled = disabled;
  if ($('inviteJoinBtn')) $('inviteJoinBtn').disabled = disabled;
}

function showError(msg) {
  const el = $('errorBanner');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 4500);
}

function showCenterBanner(text, duration = 2.4) {
  const el = $('centerBanner');
  el.textContent = text;
  el.classList.remove('hidden');
  state.bannerTimer = duration;
}

function send(obj) {
  if (state.transport) {
    state.transport.send(obj);
  }
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case 'welcome': {
      const savedRoom = sessionStorage.getItem('skirmish_room');
      const savedToken = sessionStorage.getItem('skirmish_token');
      state.playerId = msg.playerId;
      state.sessionToken = msg.token || null;
      renderRoomList(msg.rooms || []);
      if (state.transport?.mode === 'p2p') {
        const pubField = $('createVisibilitySelect')?.closest('.field');
        pubField?.classList.add('hidden');
      }
      if (savedRoom && savedToken && state.transport?.mode !== 'p2p') {
        send({ type: 'rejoin_room', code: savedRoom, token: savedToken });
      }
      break;
    }

    case 'room_list':
      renderRoomList(msg.rooms || []);
      break;

    case 'pong': {
      const el = $('hudPingVal');
      if (el && typeof msg.t === 'number') {
        el.textContent = `${Math.max(1, Date.now() - msg.t)}ms`;
      }
      break;
    }

    case 'room_joined':
      state.playerId = msg.playerId;
      if (msg.token) state.sessionToken = msg.token;
      if (msg.lobby?.code && state.sessionToken) {
        sessionStorage.setItem('skirmish_room', msg.lobby.code);
        sessionStorage.setItem('skirmish_token', state.sessionToken);
      }
      state.lobby = msg.lobby;
      state.matchMeta = null;
      state.inMatch = false;
      showRoomLobby();
      break;

    case 'rejoin_failed':
    case 'room_expired':
      sessionStorage.removeItem('skirmish_room');
      sessionStorage.removeItem('skirmish_token');
      state.lobby = null;
      state.snapshot = null;
      state.matchMeta = null;
      state.inMatch = false;
      showHomeMenu();
      if (msg.message) showError(msg.message);
      break;

    case 'lobby_state':
      state.lobby = msg.lobby;
      if (msg.lobby.status === 'lobby') {
        state.inMatch = false;
        showRoomLobby();
      }
      break;

    case 'left_room':
      sessionStorage.removeItem('skirmish_room');
      sessionStorage.removeItem('skirmish_token');
      state.lobby = null;
      state.snapshot = null;
      state.inMatch = false;
      state.deathInfo = null;
      state.scoreboardPinned = false;
      state.tabHeld = false;
      document.body.classList.remove('dead-state');
      renderer.ctx.clearRect(0, 0, renderer.viewW, renderer.viewH);
      showHomeMenu();
      renderRoomList(msg.rooms || []);
      break;

    case 'match_started': {
      state.inMatch = true;
      state.deathInfo = null;
      state.careerRecorded = false;
      state.scoreboardPinned = false;
      state.tabHeld = false;
      state.killFeed = [];
      state.matchMeta = {
        code: msg.code || state.lobby?.code || '',
        hostId: msg.hostId || state.lobby?.hostId || null,
        mode: msg.mode,
        mapId: msg.mapId || state.lobby?.mapId || 'outpost_alpha',
        targetKills: msg.targetKills ?? state.lobby?.targetKills ?? 15,
        targetWaves: msg.targetWaves ?? 5,
        roster: msg.roster || {},
        pickups: (msg.pickups || []).map((p) => ({ ...p })),
        crates: (msg.crates || []).map((c) => ({ ...c })),
      };
      document.body.classList.remove('dead-state');
      $('killFeed').innerHTML = '';
      $('menuOverlay').classList.add('hidden');
      $('hudOverlay').classList.remove('hidden');
      $('scoreboardModal').classList.add('hidden');
      $('gameoverActions').classList.add('hidden');
      document.body.classList.add('playing');
      const banners = {
        [MODES.COOP]: 'CO-OP SURVIVAL — HOLD THE OUTPOST',
        [MODES.FRAG_RACE]: 'FRAG RACE — FIRST TO 30 KILLS',
        [MODES.ARMS_RACE]: 'ARMS RACE — CLIMB ALL 6 WEAPONS',
        [MODES.TEAM_2V2]: '2v2 SQUADS — ALPHA VS BRAVO',
        [MODES.TEAM_3V3]: '3v3 SQUADS — ALPHA VS BRAVO',
        [MODES.DEATHMATCH]: 'DEATHMATCH — FIGHT',
      };
      showCenterBanner(banners[msg.mode] || 'FIGHT!', 2.6);
      break;
    }

    case 'snapshot':
      handleSnapshot(msg);
      break;

    case 'error':
      showError(msg.message);
      break;
  }
}

function connectTransport() {
  const transport = createTransport();
  state.transport = transport;
  transport.on('status', (mode) => setConnectionState(mode));
  transport.on('message', (msg) => handleServerMessage(msg));
  transport.connect();
}

function renderRoomList(rooms) {
  const container = $('activeRoomsList');
  if (!rooms.length) {
    container.innerHTML =
      state.transport?.mode === 'p2p'
        ? '<div class="empty-rooms">Serverless P2P mode: create a room and share your Invite Link or Room Code directly.</div>'
        : '<div class="empty-rooms">No public rooms listed right now. Create a room or join via invite link.</div>';
    return;
  }
  container.innerHTML = '';
  for (const r of rooms) {
    const row = document.createElement('div');
    row.className = 'room-item';
    const modeLabel = MODE_LABELS[r.mode] || 'Deathmatch';
    row.innerHTML = `
      <div>
        <strong>${r.code}</strong>
        <span> &bull; ${modeLabel} &bull; ${r.playerCount}/8</span>
      </div>
    `;
    const btn = document.createElement('button');
    btn.className = 'btn-secondary';
    btn.style.minHeight = '30px';
    btn.style.padding = '0 10px';
    btn.style.fontSize = '12px';
    btn.textContent = r.status === 'playing' ? 'Join Live' : 'Join';
    btn.addEventListener('click', () => {
      sound.unlock();
      send({
        type: 'join_room',
        code: r.code,
        name: getEnteredName(),
      });
    });
    row.appendChild(btn);
    container.appendChild(row);
  }
}

function getEnteredName(preferredInputId) {
  const activeInvite = $('inviteJoinView') && !$('inviteJoinView').classList.contains('hidden');
  const input =
    (preferredInputId && $(preferredInputId)) ||
    (activeInvite ? $('inviteNameInput') : $('playerNameInput'));
  const val = input ? input.value.trim() : '';
  if (val) {
    localStorage.setItem('skirmish_name', val);
    if ($('playerNameInput') && $('playerNameInput') !== input) $('playerNameInput').value = val;
    if ($('inviteNameInput') && $('inviteNameInput') !== input) $('inviteNameInput').value = val;
  }
  return val || 'Trooper';
}

function showHomeMenu() {
  document.body.classList.remove('playing');
  $('menuOverlay').classList.remove('hidden');
  $('hudOverlay').classList.add('hidden');
  $('scoreboardModal').classList.add('hidden');
  $('homePanel').classList.remove('hidden');
  $('roomLobbyPanel').classList.add('hidden');
  $('landingNavLinks')?.classList.remove('hidden');
}

function showRoomLobby() {
  if (!state.lobby) return;
  document.body.classList.remove('playing');
  $('menuOverlay').classList.remove('hidden');
  $('hudOverlay').classList.add('hidden');
  $('scoreboardModal').classList.add('hidden');
  $('homePanel').classList.add('hidden');
  $('roomLobbyPanel').classList.remove('hidden');
  $('landingNavLinks')?.classList.add('hidden');

  const lobby = state.lobby;
  const isHost = lobby.hostId === state.playerId;
  const isTeamMode = lobby.mode === MODES.TEAM_2V2 || lobby.mode === MODES.TEAM_3V3;

  $('lobbyRoomCode').textContent = lobby.code;
  $('lobbyPlayerCount').textContent = String(lobby.players.length);
  $('switchTeamBtn').classList.toggle('hidden', !isTeamMode);

  const list = $('lobbyPlayerList');
  list.innerHTML = '';
  for (const p of lobby.players) {
    const li = document.createElement('li');
    const pal = TROOPER_COLORS[p.colorIndex % TROOPER_COLORS.length];
    const squadBadge = isTeamMode
      ? `<span class="squad-pill ${p.squad === 'bravo' ? 'squad-bravo' : 'squad-alpha'}">${p.squad === 'bravo' ? 'BRAVO' : 'ALPHA'}</span>`
      : '';
    li.innerHTML = `
      <span><span class="player-swatch" style="background:${pal.body}"></span>${escapeHtml(p.name)}</span>
      <span style="display:flex;gap:6px;align-items:center;">
        ${squadBadge}
        ${p.isHost ? '<span class="host-pill">HOST</span>' : ''}
      </span>
    `;
    list.appendChild(li);
  }

  $('lobbyModeSelect').value = lobby.mode;
  $('lobbyMapSelect').value = lobby.mapId;
  $('lobbyTargetKillsSelect').value = String(lobby.targetKills);
  $('lobbyBotsSelect').value = String(lobby.botCount);
  if ($('lobbyVisibilitySelect')) {
    const isP2P = state.transport?.mode === 'p2p';
    $('lobbyVisibilitySelect').closest('.field')?.classList.toggle('hidden', isP2P);
    $('lobbyVisibilitySelect').value = lobby.isPublic ? 'public' : 'private';
    $('lobbyVisibilitySelect').disabled = !isHost;
  }

  $('lobbyModeSelect').disabled = !isHost;
  $('lobbyMapSelect').disabled = !isHost;
  $('lobbyTargetKillsSelect').disabled = !isHost;
  $('lobbyBotsSelect').disabled = !isHost;

  const showFfaSettings = lobby.mode === MODES.DEATHMATCH || lobby.mode === MODES.FRAG_RACE || lobby.mode === MODES.ARMS_RACE;
  $('dmOnlySettings').classList.toggle('hidden', !showFfaSettings);
  const showTargetKills = lobby.mode === MODES.DEATHMATCH;
  $('targetKillsField').classList.toggle('hidden', !showTargetKills);

  const infoBox = $('modeInfoBox');
  const infoByMode = {
    [MODES.FRAG_RACE]: 'Frag Race: First to 30 kills wins. 1.8s fast respawns and 8s weapon crates.',
    [MODES.ARMS_RACE]: 'Arms Race: Progress through 6 weapons (SMG → AR → Shotgun → Rail → Bazooka → Knife).',
    [MODES.TEAM_2V2]: '2v2 Squads: Team Alpha (Orange) vs Team Bravo (Cream). Empty slots auto-fill with bots.',
    [MODES.TEAM_3V3]: '3v3 Squads: Team Alpha (Orange) vs Team Bravo (Cream). Empty slots auto-fill with bots.',
    [MODES.COOP]: 'Co-op Survival: Hold 5 Raider waves together. Friendly fire is off; squad shares 8 lives.',
  };
  if (infoByMode[lobby.mode]) {
    infoBox.textContent = infoByMode[lobby.mode];
    infoBox.classList.remove('hidden');
  } else {
    infoBox.classList.add('hidden');
  }

  $('startMatchBtn').classList.toggle('hidden', !isHost);
  $('waitingHostNote').classList.toggle('hidden', isHost);
}

function hydrateSnapshot(rawSnap) {
  if (!rawSnap.compact) {
    const roster = {};
    for (const t of rawSnap.troopers || []) {
      roster[t.id] = {
        name: t.name,
        isBot: Boolean(t.isBot),
        botTier: t.botTier,
        team: t.team,
        colorIndex: t.colorIndex,
        maxHp: t.maxHp,
        armsTotalTiers: t.armsTotalTiers,
        armsKillsRequired: t.armsKillsRequired,
      };
    }
    state.matchMeta = {
      code: rawSnap.code,
      hostId: rawSnap.hostId,
      mode: rawSnap.mode,
      mapId: rawSnap.mapId,
      targetKills: rawSnap.targetKills,
      targetWaves: rawSnap.targetWaves,
      roster,
      pickups: (rawSnap.pickups || []).map((p) => ({ ...p })),
      crates: (rawSnap.crates || []).map((c) => ({ ...c })),
    };
    return rawSnap;
  }

  if (!state.matchMeta) {
    state.matchMeta = {
      code: state.lobby?.code || '',
      hostId: state.lobby?.hostId || null,
      mode: state.lobby?.mode || MODES.DEATHMATCH,
      mapId: state.lobby?.mapId || 'outpost',
      targetKills: state.lobby?.targetKills ?? 15,
      targetWaves: 5,
      roster: {},
      pickups: [],
      crates: [],
    };
  }
  const meta = state.matchMeta;
  if (rawSnap.roster) {
    meta.roster = { ...meta.roster, ...rawSnap.roster };
  }
  if (rawSnap.hostId) {
    meta.hostId = rawSnap.hostId;
  }
  if (rawSnap.pickups) {
    const patchById = new Map(rawSnap.pickups.map((p) => [p.id, p]));
    meta.pickups = meta.pickups.map((p) => {
      const patch = patchById.get(p.id);
      if (!patch) return p;
      return {
        ...p,
        active: patch.active,
        respawnTimer: patch.respawnTimer || 0,
        ...(patch.weaponId ? { weaponId: patch.weaponId } : {}),
      };
    });
  }
  if (rawSnap.crates) {
    const patchById = new Map(rawSnap.crates.map((c) => [c.id, c]));
    meta.crates = meta.crates.map((c) => {
      const patch = patchById.get(c.id);
      return patch ? { ...c, hp: patch.hp, destroyed: patch.destroyed } : c;
    });
  }

  const troopers = (rawSnap.troopers || []).map((t) => {
    const r = meta.roster[t.id] || {};
    return {
      name: r.name || 'Trooper',
      isBot: Boolean(r.isBot),
      botTier: r.botTier || 'trooper',
      team: r.team || t.id,
      colorIndex: r.colorIndex ?? 0,
      maxHp: r.maxHp || 100,
      armsTotalTiers: r.armsTotalTiers || 6,
      armsKillsRequired: r.armsKillsRequired || 2,
      grounded: false,
      jetpacking: false,
      dead: false,
      respawnTimer: 0,
      invuln: false,
      reloading: false,
      reloadProgress: 0,
      ...t,
    };
  });

  return {
    ...rawSnap,
    code: rawSnap.code ?? meta.code,
    hostId: rawSnap.hostId ?? meta.hostId,
    mode: rawSnap.mode ?? meta.mode,
    mapId: rawSnap.mapId ?? meta.mapId,
    targetKills: rawSnap.targetKills ?? meta.targetKills,
    targetWaves: rawSnap.targetWaves ?? meta.targetWaves,
    troopers,
    projectiles: rawSnap.projectiles || [],
    grenades: rawSnap.grenades || [],
    pickups: meta.pickups,
    crates: meta.crates,
    events: rawSnap.events || [],
  };
}

function handleSnapshot(rawSnap) {
  const snap = hydrateSnapshot(rawSnap);
  state.snapshot = snap;
  if (!state.inMatch && snap.status === 'playing') {
    state.inMatch = true;
    $('menuOverlay').classList.add('hidden');
    $('hudOverlay').classList.remove('hidden');
    document.body.classList.add('playing');
  }

  // Process sound & visual events
  for (const ev of snap.events || []) {
    if (ev.type === 'shoot') {
      renderer.spawnShootFX(ev);
      if (ev.shooterId === state.playerId) {
        sound.playShot(ev.weaponId);
        renderer.addShake(ev.weaponId === 'bazooka' ? 6 : ev.weaponId === 'shotgun' ? 4 : 1.5);
      } else {
        sound.playShot(ev.weaponId);
      }
    } else if (ev.type === 'explosion') {
      renderer.spawnExplosionFX(ev.x, ev.y, ev.radius);
      sound.playExplosion();
    } else if (ev.type === 'impact') {
      renderer.spawnImpactFX(ev.x, ev.y, ev.color);
    } else if (ev.type === 'hit') {
      renderer.spawnBloodOrSparkFX(ev.x, ev.y);
      renderer.spawnFloatingText(ev.x, ev.y - 12, `-${ev.damage}`, '#fca5a5', 14);
      if (ev.attackerId === state.playerId) {
        sound.playHit();
        renderer.triggerHitmarker(false);
      }
      if (ev.targetId === state.playerId) {
        renderer.triggerDamageFlash();
      }
    } else if (ev.type === 'kill') {
      addKillFeed(ev);
      renderer.spawnDeathFX(ev.x, ev.y);
      if (ev.killerId === state.playerId) {
        sound.playKill();
        renderer.triggerHitmarker(true);
        renderer.spawnFloatingText(ev.x, ev.y - 36, `+${ev.points} PTS`, '#ff6a1a', 16);
        if (ev.streak >= 3) {
          showCenterBanner(`${ev.streak}x KILL STREAK!`, 1.8);
        }
      }
      if (ev.victimId === state.playerId) {
        state.mouseDown = false;
        state.deathInfo = {
          killerId: ev.killerId,
          killerName: ev.killerName || 'World',
          weaponId: ev.weaponId,
          x: ev.x,
          y: ev.y,
          time: performance.now(),
        };
      }
    } else if (ev.type === 'tier_up') {
      if (ev.trooperId === state.playerId) {
        sound.playWave();
        showCenterBanner(`TIER ${ev.tier}/${ev.totalTiers} — ${ev.label.toUpperCase()}`, 2.2);
      }
    } else if (ev.type === 'pickup') {
      if (ev.trooperId === state.playerId) {
        sound.playPickup();
        const label =
          ev.pickupType === 'medkit'
            ? '+50 HP'
            : ev.pickupType === 'fuel'
            ? 'FUEL FULL'
            : ev.pickupType === 'grenade'
            ? '+2 FRAGS'
            : (WEAPONS[ev.weaponId]?.name || 'WEAPON');
        renderer.spawnFloatingText(ev.x, ev.y - 24, label, '#fcf9f2', 14);
      }
    } else if (ev.type === 'melee') {
      sound.playMelee();
      renderer.spawnSlashFX(ev.x, ev.y, ev.angle);
      renderer.spawnImpactFX(ev.x, ev.y, '#fcf9f2');
    } else if (ev.type === 'jumppad') {
      renderer.spawnJumpPadFX(ev.x, ev.y);
      if (ev.trooperId === state.playerId) sound.playJumpPad();
    } else if (ev.type === 'crate_break') {
      renderer.spawnCrateBreakFX(ev.x, ev.y);
      sound.playCrateBreak();
    } else if (ev.type === 'medal') {
      if (ev.trooperId === state.playerId) {
        sound.playWave();
        showCenterBanner(`${ev.medal} (+${ev.bonus} PTS)`, 2.0);
      }
    } else if (ev.type === 'wave_start') {
      sound.playWave();
      showCenterBanner(`WAVE ${ev.wave} — ${ev.count} RAIDERS INCOMING!`, 2.5);
    } else if (ev.type === 'wave_clear') {
      sound.playKill();
      showCenterBanner(`WAVE ${ev.wave} CLEARED! +250 TEAM BONUS`, 2.4);
    }
  }

  updateHUD(snap);
}

function addKillFeed(ev) {
  const killer = escapeHtml(ev.killerName || 'World');
  const victim = escapeHtml(ev.victimName || 'Trooper');
  const weaponLabel = ev.weaponId === 'grenade' ? 'Frag' : ev.weaponId === 'melee' ? 'Melee' : (WEAPONS[ev.weaponId]?.shortName || ev.weaponId);
  state.killFeed.unshift(`${killer} [${weaponLabel}] ${victim}`);
  if (state.killFeed.length > 5) state.killFeed.pop();

  const container = $('killFeed');
  container.innerHTML = '';
  for (const line of state.killFeed) {
    const div = document.createElement('div');
    div.className = 'kill-entry';
    div.textContent = line;
    container.appendChild(div);
  }
}

function updateHUD(snap) {
  $('hudRoomCode').textContent = snap.code;
  const me = snap.troopers.find((t) => t.id === state.playerId);

  const mins = Math.floor(snap.timeRemaining / 60);
  const secs = String(snap.timeRemaining % 60).padStart(2, '0');
  const clockText = `${mins}:${secs}`;

  if (snap.mode === MODES.COOP) {
    $('hudModeTitle').textContent = 'CO-OP SURVIVAL';
    $('hudTimerOrWave').textContent = `WAVE ${snap.wave}/${snap.targetWaves}`;
    $('hudSubInfo').textContent = `Hostiles: ${snap.enemiesRemaining}  |  Lives: ${snap.teamLives}  |  Team: ${snap.teamScore}`;
  } else if (snap.mode === MODES.TEAM_2V2 || snap.mode === MODES.TEAM_3V3) {
    $('hudModeTitle').textContent = snap.mode === MODES.TEAM_2V2 ? '2v2 SQUADS' : '3v3 SQUADS';
    $('hudTimerOrWave').textContent = `ALPHA ${snap.teamAlphaKills} — ${snap.teamBravoKills} BRAVO`;
    $('hudSubInfo').textContent = `${clockText}  |  First to ${snap.targetKills} Kills`;
  } else if (snap.mode === MODES.ARMS_RACE) {
    $('hudModeTitle').textContent = 'ARMS RACE';
    const tierStr = me ? `TIER ${me.armsTier}/${me.armsTotalTiers}` : clockText;
    $('hudTimerOrWave').textContent = tierStr;
    const leader = [...snap.troopers].sort((a, b) => b.armsTier - a.armsTier || b.armsKillsInTier - a.armsKillsInTier)[0];
    const progress = me ? `${me.armsKillsInTier}/${me.armsKillsRequired} tier kills` : '';
    $('hudSubInfo').textContent = `${clockText}  |  ${progress}  |  Leader: ${leader ? `${leader.name} (T${leader.armsTier})` : '-'}`;
  } else {
    $('hudModeTitle').textContent = snap.mode === MODES.FRAG_RACE ? 'FRAG RACE 30' : 'DEATHMATCH';
    $('hudTimerOrWave').textContent = clockText;
    const leader = [...snap.troopers].sort((a, b) => b.kills - a.kills)[0];
    $('hudSubInfo').textContent = `First to ${snap.targetKills}  |  Leader: ${leader ? `${leader.name} (${leader.kills})` : '-'}`;
  }

  if (me) {
    $('hudMyScore').textContent = String(me.score);
    $('hpBarFill').style.width = `${Math.max(0, (me.hp / me.maxHp) * 100)}%`;
    $('hpText').textContent = String(Math.max(0, me.hp));
    $('fuelBarFill').style.width = `${Math.max(0, me.fuel)}%`;
    $('fuelText').textContent = String(Math.max(0, me.fuel));

    const wDef = WEAPONS[me.weaponId] || WEAPONS.rifle;
    $('hudWeaponName').textContent = me.reloading ? `${wDef.name} (Reloading…)` : wDef.name;
    $('hudAmmo').textContent = wDef.isMeleeOnly ? 'MELEE' : String(me.ammo);
    $('hudReserve').textContent = wDef.isMeleeOnly ? '∞' : snap.mode === MODES.ARMS_RACE ? '∞' : String(me.reserve);
    $('hudAltWrap').classList.toggle('hidden', snap.mode === MODES.ARMS_RACE);
    $('hudAltWeapon').textContent = me.otherWeaponId ? (WEAPONS[me.otherWeaponId]?.shortName || '-') : '-';
    $('hudGrenades').textContent = String(me.grenades);
    if ($('touchFragCount')) $('touchFragCount').textContent = String(me.grenades);
    if ($('touchSwapBtn')) $('touchSwapBtn').classList.toggle('hidden', snap.mode === MODES.ARMS_RACE);

    if (me.jetpacking) sound.playJetpackTick();

    if (me.dead && snap.status === 'playing') {
      document.body.classList.add('dead-state');
      resetTouchControls();
      const noLives = snap.mode === MODES.COOP && snap.teamLives <= 0;
      const maxRespawn =
        snap.mode === MODES.FRAG_RACE || snap.mode === MODES.ARMS_RACE
          ? FRAG_RACE_RESPAWN_TIME
          : RESPAWN_TIME;
      $('respawnBanner').classList.remove('hidden');
      $('deathLabel').textContent = noLives ? 'OUT OF TEAM LIVES' : 'ELIMINATED';
      $('respawnSeconds').textContent = noLives ? 'SPECTATING' : `${me.respawnTimer.toFixed(1)}s`;

      const killerName = state.deathInfo?.killerName || 'Combat';
      const wId = state.deathInfo?.weaponId;
      const wLabel = wId === 'grenade' ? 'Frag Grenade' : wId === 'melee' ? 'Melee' : (WEAPONS[wId]?.name || '');
      $('deathByLine').textContent = state.deathInfo
        ? (state.deathInfo.killerId === state.playerId
            ? `Self-elimination${wLabel ? ` · ${wLabel}` : ''}`
            : `Eliminated by ${killerName}${wLabel ? ` · ${wLabel}` : ''}`)
        : 'Waiting for respawn…';

      const pct = noLives ? 0 : Math.max(0, Math.min(100, (me.respawnTimer / maxRespawn) * 100));
      $('respawnProgressFill').style.width = `${pct}%`;

      const livingOthers = snap.troopers.filter((t) => !t.dead && t.id !== state.playerId);
      if (livingOthers.length > 0) {
        const idx = ((state.spectateIndex % livingOthers.length) + livingOthers.length) % livingOthers.length;
        $('spectateControls').classList.remove('hidden');
        $('spectateTargetName').textContent = `Spectating: ${livingOthers[idx].name}`;
      } else {
        $('spectateControls').classList.add('hidden');
      }
    } else {
      document.body.classList.remove('dead-state');
      state.deathInfo = null;
      $('respawnBanner').classList.add('hidden');
      $('spectateControls').classList.add('hidden');
    }
  }

  if (snap.status === 'gameover') {
    document.body.classList.remove('dead-state');
    resetTouchControls();
    $('respawnBanner').classList.add('hidden');
    recordMatchOutcome(snap);
  }

  const isGameOver = snap.status === 'gameover';
  const showScoreboard = isGameOver || state.tabHeld || state.scoreboardPinned;
  const modal = $('scoreboardModal');
  const wasHidden = modal.classList.contains('hidden');
  modal.classList.toggle('hidden', !showScoreboard);
  if (showScoreboard) {
    renderScoreboard(snap, isGameOver);
    if (wasHidden && state.scoreboardPinned && !isGameOver) {
      state.lastScoreboardFocus = document.activeElement;
      $('closeScoreboardBtn').focus();
    }
  } else if (!wasHidden && state.lastScoreboardFocus) {
    if (typeof state.lastScoreboardFocus.focus === 'function') {
      state.lastScoreboardFocus.focus();
    }
    state.lastScoreboardFocus = null;
  }
}

function renderScoreboard(snap, isGameOver) {
  const isHost = snap.hostId === state.playerId;
  if (isGameOver) {
    document.body.classList.remove('playing');
    if (snap.mode === MODES.COOP) {
      $('scoreboardTitle').textContent = snap.victory
        ? 'MISSION ACCOMPLISHED!'
        : `SQUAD WIPED — WAVE ${snap.wave}`;
    } else {
      $('scoreboardTitle').textContent = snap.winner
        ? `VICTORY: ${snap.winner.name}`
        : 'MATCH COMPLETE';
    }
    $('gameoverActions').classList.remove('hidden');
    $('closeScoreboardBtn').classList.add('hidden');
    $('playAgainBtn').classList.toggle('hidden', !isHost);
    $('backToLobbyBtn').classList.toggle('hidden', !isHost);
    if ($('guestWaitingRestart')) {
      $('guestWaitingRestart').classList.toggle('hidden', isHost);
    }
  } else {
    $('scoreboardTitle').textContent = 'LIVE SCOREBOARD';
    $('gameoverActions').classList.add('hidden');
    $('closeScoreboardBtn').classList.remove('hidden');
  }

  $('scoreboardMeta').textContent = `Room ${snap.code} · ${MODE_LABELS[snap.mode] || snap.mode.toUpperCase()}`;
  const teamBadge = $('scoreboardTeamScore');
  const isTeamMode = snap.mode === MODES.TEAM_2V2 || snap.mode === MODES.TEAM_3V3;
  const isArmsRace = snap.mode === MODES.ARMS_RACE;

  if (snap.mode === MODES.COOP) {
    teamBadge.classList.remove('hidden');
    teamBadge.textContent = `TEAM SCORE: ${snap.teamScore}`;
  } else if (isTeamMode) {
    teamBadge.classList.remove('hidden');
    teamBadge.textContent = `ALPHA ${snap.teamAlphaKills} — ${snap.teamBravoKills} BRAVO`;
  } else {
    teamBadge.classList.add('hidden');
  }

  $('thTierOrTeam').classList.toggle('hidden', !isTeamMode && !isArmsRace);
  if (isTeamMode) $('thTierOrTeam').textContent = 'Squad';
  if (isArmsRace) $('thTierOrTeam').textContent = 'Tier';

  const rows = snap.troopers
    .filter((t) => !(snap.mode === MODES.COOP && t.isBot))
    .sort((a, b) =>
      isArmsRace
        ? b.armsTier - a.armsTier || b.armsKillsInTier - a.armsKillsInTier || b.kills - a.kills
        : b.score - a.score || b.kills - a.kills || a.deaths - b.deaths
    );

  const highlightsEl = $('matchHighlights');
  if (isGameOver && rows.length > 0) {
    const mvp = rows[0];
    const topFrag = [...rows].sort((a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt)[0];
    const topStreak = [...rows].sort((a, b) => b.bestStreak - a.bestStreak || b.kills - a.kills)[0];
    highlightsEl.innerHTML = `
      <div class="highlight-card"><span>Match MVP</span><strong>${escapeHtml(mvp.name)}</strong><small>${mvp.score} pts</small></div>
      <div class="highlight-card"><span>Top Eliminator</span><strong>${escapeHtml(topFrag.name)}</strong><small>${topFrag.kills} kills</small></div>
      <div class="highlight-card"><span>Best Streak</span><strong>${escapeHtml(topStreak.name)}</strong><small>${topStreak.bestStreak}x streak</small></div>
    `;
    highlightsEl.classList.remove('hidden');
  } else {
    highlightsEl.classList.add('hidden');
  }

  const tbody = $('scoreboardBody');
  tbody.innerHTML = '';
  rows.forEach((t, idx) => {
    const tr = document.createElement('tr');
    if (t.id === state.playerId) tr.className = 'me-row';
    const extraCell = isTeamMode
      ? `<td>${t.team === 'alpha' ? 'ALPHA' : 'BRAVO'}</td>`
      : isArmsRace
      ? `<td>T${t.armsTier}/${t.armsTotalTiers} (${t.armsKillsInTier}/${t.armsKillsRequired})</td>`
      : '';
    tr.innerHTML = `
      <td>#${idx + 1}</td>
      <td>${escapeHtml(t.name)}</td>
      ${extraCell}
      <td>${t.kills}</td>
      <td>${t.deaths}</td>
      <td>${t.assists}</td>
      <td>${t.bestStreak}</td>
      <td>${t.damageDealt}</td>
      <td style="color:var(--accent-ink)">${t.score}</td>
    `;
    tbody.appendChild(tr);
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

// Input & Main Render Loop
function computeAimAngle() {
  const snap = state.snapshot;
  const me = snap?.troopers?.find((t) => t.id === state.playerId);
  if (!me) return 0;
  if (state.lastPointerType === 'touch') {
    if (state.touchInput.aimEngaged) return state.touchInput.aimAngle;
    return me.facing >= 0 ? 0 : Math.PI;
  }
  const worldMouseX = state.mouseScreen.x + renderer.camX;
  const worldMouseY = state.mouseScreen.y + renderer.camY;
  return Math.atan2(worldMouseY - (me.y + PLAYER_EYE_OFFSET_Y), worldMouseX - me.x);
}

function resetTouchControls() {
  state.touchInput.moveX = 0;
  state.touchInput.moveY = 0;
  state.touchInput.aimEngaged = false;
  state.touchInput.fire = false;
  state.touchInput.jetHold = false;
  $('touchMovePad')?.classList.remove('is-active');
  $('touchAimPad')?.classList.remove('is-active', 'is-firing');
  $('touchJetBtn')?.classList.remove('is-active');
  if ($('touchMoveKnob')) $('touchMoveKnob').style.transform = 'translate3d(0px, 0px, 0px)';
  if ($('touchAimKnob')) $('touchAimKnob').style.transform = 'translate3d(0px, 0px, 0px)';
}

setInterval(() => {
  if (!state.inMatch || !state.snapshot || state.snapshot.status !== 'playing') return;
  const t = state.touchInput;
  send({
    type: 'input',
    input: {
      left: state.keys.has('KeyA') || state.keys.has('ArrowLeft') || t.moveX < -0.25,
      right: state.keys.has('KeyD') || state.keys.has('ArrowRight') || t.moveX > 0.25,
      up: state.keys.has('KeyW') || state.keys.has('ArrowUp') || t.moveY < -0.35 || t.jetHold,
      down: state.keys.has('KeyS') || state.keys.has('ArrowDown') || t.moveY > 0.48,
      jump: state.keys.has('Space') || t.moveY < -0.35 || t.jetHold,
      shoot: state.mouseDown || state.pendingShoot || t.fire,
      aimAngle: computeAimAngle(),
      reload: state.pendingReload || state.keys.has('KeyR'),
      throwGrenade: state.pendingGrenade,
      switchWeapon: state.pendingSwitch,
      melee: state.pendingMelee,
    },
  });
  state.pendingShoot = false;
  state.pendingReload = false;
  state.pendingGrenade = false;
  state.pendingSwitch = false;
  state.pendingMelee = false;
}, 1000 / 30);

function frame(now) {
  const dt = Math.min(0.05, (now - state.lastFrameTime) / 1000);
  state.lastFrameTime = now;

  if (state.bannerTimer > 0) {
    state.bannerTimer -= dt;
    if (state.bannerTimer <= 0) {
      $('centerBanner').classList.add('hidden');
    }
  }

  if (state.inMatch && state.snapshot) {
    if (state.lastPointerType === 'touch') {
      const me = state.snapshot.troopers?.find((tr) => tr.id === state.playerId);
      if (me && !me.dead) {
        const ang = state.touchInput.aimEngaged
          ? state.touchInput.aimAngle
          : me.facing >= 0
          ? 0
          : Math.PI;
        state.mouseScreen.x = me.x - renderer.camX + Math.cos(ang) * 145;
        state.mouseScreen.y = me.y + PLAYER_EYE_OFFSET_Y - renderer.camY + Math.sin(ang) * 145;
      }
    }
    renderer.render(
      state.snapshot,
      state.playerId,
      state.mouseScreen,
      dt,
      now / 1000,
      state.spectateIndex,
      state.deathInfo
    );
  }
  requestAnimationFrame(frame);
}

// Event Listeners
window.addEventListener('resize', () => renderer.resize());
renderer.resize();

window.addEventListener('keydown', (e) => {
  if (document.activeElement && ['INPUT', 'SELECT'].includes(document.activeElement.tagName)) return;
  state.keys.add(e.code);
  if (e.code === 'Tab' && state.inMatch) {
    e.preventDefault();
    state.tabHeld = true;
    if (state.snapshot) updateHUD(state.snapshot);
  }
  if (e.code === 'Escape' && state.scoreboardPinned) {
    state.scoreboardPinned = false;
    if (state.snapshot) updateHUD(state.snapshot);
  }
  if (e.code === 'KeyR' && state.inMatch) state.pendingReload = true;
  if (e.code === 'KeyG' && state.inMatch) state.pendingGrenade = true;
  if ((e.code === 'KeyQ' || e.code === 'KeyE') && state.inMatch) state.pendingSwitch = true;
  if (e.code === 'KeyF' && state.inMatch) state.pendingMelee = true;
  if (state.inMatch && (e.code === 'KeyA' || e.code === 'ArrowLeft')) state.spectateIndex--;
  if (state.inMatch && (e.code === 'KeyD' || e.code === 'ArrowRight')) state.spectateIndex++;
  if (e.code === 'Space' && state.inMatch) e.preventDefault();
});

window.addEventListener('keyup', (e) => {
  state.keys.delete(e.code);
  if (e.code === 'Tab') {
    state.tabHeld = false;
    if (state.snapshot) updateHUD(state.snapshot);
  }
});

window.addEventListener(
  'pointerdown',
  (e) => {
    if (e.pointerType === 'touch') {
      document.documentElement.classList.add('has-touch');
      state.lastPointerType = 'touch';
    } else if (e.pointerType === 'mouse') {
      state.lastPointerType = 'mouse';
    }
  },
  { passive: true }
);

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  state.lastPointerType = 'mouse';
  state.mouseScreen.x = e.clientX;
  state.mouseScreen.y = e.clientY;
});

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') return;
  sound.unlock();
  if (!state.inMatch) return;
  state.lastPointerType = 'mouse';
  if (e.button === 0) {
    state.mouseDown = true;
    state.pendingShoot = true;
  }
  if (e.button === 2) state.pendingGrenade = true;
});

window.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch') return;
  if (e.button === 0) state.mouseDown = false;
});

window.addEventListener('blur', () => {
  state.keys.clear();
  state.mouseDown = false;
  resetTouchControls();
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

function bindVirtualStick(padEl, knobEl, onUpdate, onRelease) {
  if (!padEl || !knobEl) return;
  let activePointerId = null;

  const updateFromPointer = (e) => {
    const rect = padEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxRadius = Math.max(24, rect.width * 0.36);
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(maxRadius, dist);
    const angle = Math.atan2(dy, dx);
    const kx = Math.cos(angle) * clamped;
    const ky = Math.sin(angle) * clamped;
    knobEl.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0px)`;
    onUpdate(kx / maxRadius, ky / maxRadius, clamped / maxRadius, angle);
  };

  padEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sound.unlock();
    document.documentElement.classList.add('has-touch');
    state.lastPointerType = 'touch';
    if (activePointerId !== null) return;
    activePointerId = e.pointerId;
    padEl.setPointerCapture?.(e.pointerId);
    padEl.classList.add('is-active');
    updateFromPointer(e);
  });

  padEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault();
    updateFromPointer(e);
  });

  const release = (e) => {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;
    padEl.classList.remove('is-active', 'is-firing');
    knobEl.style.transform = 'translate3d(0px, 0px, 0px)';
    onRelease();
  };

  padEl.addEventListener('pointerup', release);
  padEl.addEventListener('pointercancel', release);
}

function initTouchControls() {
  bindVirtualStick(
    $('touchMovePad'),
    $('touchMoveKnob'),
    (nx, ny) => {
      state.touchInput.moveX = nx;
      state.touchInput.moveY = ny;
    },
    () => {
      state.touchInput.moveX = 0;
      state.touchInput.moveY = 0;
    }
  );

  bindVirtualStick(
    $('touchAimPad'),
    $('touchAimKnob'),
    (_nx, _ny, ratio, angle) => {
      if (ratio > 0.14) {
        state.touchInput.aimAngle = angle;
        state.touchInput.aimEngaged = true;
      }
      const firing = ratio >= 0.38;
      state.touchInput.fire = firing;
      $('touchAimPad')?.classList.toggle('is-firing', firing);
    },
    () => {
      state.touchInput.fire = false;
    }
  );

  const jetBtn = $('touchJetBtn');
  if (jetBtn) {
    let jetPointerId = null;
    jetBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sound.unlock();
      state.lastPointerType = 'touch';
      jetPointerId = e.pointerId;
      jetBtn.setPointerCapture?.(e.pointerId);
      jetBtn.classList.add('is-active');
      state.touchInput.jetHold = true;
    });
    const endJet = (e) => {
      if (e.pointerId !== jetPointerId) return;
      jetPointerId = null;
      jetBtn.classList.remove('is-active');
      state.touchInput.jetHold = false;
    };
    jetBtn.addEventListener('pointerup', endJet);
    jetBtn.addEventListener('pointercancel', endJet);
  }

  const tapActions = [
    ['touchFragBtn', () => { state.pendingGrenade = true; }],
    ['touchReloadBtn', () => { state.pendingReload = true; }],
    ['touchSwapBtn', () => { state.pendingSwitch = true; }],
    ['touchMeleeBtn', () => { state.pendingMelee = true; }],
  ];
  for (const [id, fn] of tapActions) {
    const btn = $(id);
    if (!btn) continue;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sound.unlock();
      state.lastPointerType = 'touch';
      fn();
    });
  }

  const syncPadBtn = () => {
    const btn = $('touchToggleBtn');
    if (!btn) return;
    const isCoarse = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    const isOff = document.documentElement.classList.contains('touch-off');
    const isOn = !isOff && (isCoarse || document.documentElement.classList.contains('has-touch'));
    btn.textContent = isOn ? 'PAD: ON' : 'PAD: OFF';
  };
  syncPadBtn();
  $('touchToggleBtn')?.addEventListener('click', () => {
    const isCoarse = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    const isOff = document.documentElement.classList.contains('touch-off');
    const currentlyShown = !isOff && (isCoarse || document.documentElement.classList.contains('has-touch'));
    if (currentlyShown) {
      document.documentElement.classList.remove('has-touch');
      document.documentElement.classList.add('touch-off');
      state.lastPointerType = 'mouse';
      resetTouchControls();
    } else {
      document.documentElement.classList.remove('touch-off');
      document.documentElement.classList.add('has-touch');
      state.lastPointerType = 'touch';
    }
    syncPadBtn();
  });
}

// UI Controls
const savedPlayerName = localStorage.getItem('skirmish_name') || '';
$('playerNameInput').value = savedPlayerName;
if ($('inviteNameInput')) $('inviteNameInput').value = savedPlayerName;

const urlParams = new URLSearchParams(location.search);
const inviteRoomCode = (urlParams.get('room') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
if (inviteRoomCode) {
  $('joinCodeInput').value = inviteRoomCode;
  if ($('inviteCodeBadge')) $('inviteCodeBadge').textContent = inviteRoomCode;
  $('inviteJoinView')?.classList.remove('hidden');
  $('standardLobbyView')?.classList.add('hidden');
  setTimeout(() => $('inviteNameInput')?.focus(), 40);
}

if ($('inviteJoinBtn')) {
  $('inviteJoinBtn').addEventListener('click', () => {
    sound.unlock();
    const code = ($('inviteCodeBadge')?.textContent || inviteRoomCode).trim().toUpperCase();
    if (!code) {
      showError('Invalid invite room code.');
      return;
    }
    send({
      type: 'join_room',
      code,
      name: getEnteredName('inviteNameInput'),
    });
  });
}

if ($('inviteNameInput')) {
  $('inviteNameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('inviteJoinBtn')?.click();
    }
  });
}

if ($('showFullLobbyBtn')) {
  $('showFullLobbyBtn').addEventListener('click', () => {
    if ($('inviteNameInput')?.value.trim()) {
      $('playerNameInput').value = $('inviteNameInput').value.trim();
    }
    $('inviteJoinView')?.classList.add('hidden');
    $('standardLobbyView')?.classList.remove('hidden');
  });
}

$('createRoomBtn').addEventListener('click', () => {
  sound.unlock();
  send({
    type: 'create_room',
    name: getEnteredName('playerNameInput'),
    mode: $('createModeSelect').value,
    mapId: $('createMapSelect').value,
    isPublic: $('createVisibilitySelect') ? $('createVisibilitySelect').value === 'public' : false,
  });
});

$('joinRoomBtn').addEventListener('click', () => {
  sound.unlock();
  const code = $('joinCodeInput').value.trim().toUpperCase();
  if (!code) {
    showError('Enter a room code to join.');
    return;
  }
  send({
    type: 'join_room',
    code,
    name: getEnteredName('playerNameInput'),
  });
});

$('joinCodeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('joinRoomBtn').click();
  }
});

$('refreshRoomsBtn').addEventListener('click', () => send({ type: 'list_rooms' }));
$('leaveRoomBtn').addEventListener('click', () => send({ type: 'leave_room' }));
$('hudLeaveBtn').addEventListener('click', () => send({ type: 'leave_room' }));
$('exitMatchBtn').addEventListener('click', () => send({ type: 'leave_room' }));

function buildInviteUrl(code) {
  const extra = urlParams.get('transport') ? `&transport=${encodeURIComponent(urlParams.get('transport'))}` : '';
  return `${location.origin}/?room=${code}${extra}`;
}

$('copyCodeBtn').addEventListener('click', async () => {
  if (!state.lobby) return;
  const text = buildInviteUrl(state.lobby.code);
  try {
    await navigator.clipboard.writeText(state.lobby.code);
    $('copyCodeBtn').textContent = 'Copied!';
    setTimeout(() => ($('copyCodeBtn').textContent = 'Copy Code'), 1500);
  } catch {
    showError(`Room Code: ${state.lobby.code} (${text})`);
  }
});

$('copyLinkBtn').addEventListener('click', async () => {
  if (!state.lobby) return;
  const url = buildInviteUrl(state.lobby.code);
  try {
    await navigator.clipboard.writeText(url);
    $('copyLinkBtn').textContent = 'Link Copied!';
    setTimeout(() => ($('copyLinkBtn').textContent = 'Copy Invite Link'), 1500);
  } catch {
    showError(`Invite Link: ${url}`);
  }
});

const pushLobbySettings = () => {
  send({
    type: 'update_settings',
    settings: {
      mode: $('lobbyModeSelect').value,
      mapId: $('lobbyMapSelect').value,
      targetKills: Number($('lobbyTargetKillsSelect').value),
      botCount: Number($('lobbyBotsSelect').value),
      isPublic: $('lobbyVisibilitySelect') ? $('lobbyVisibilitySelect').value === 'public' : false,
    },
  });
};

$('lobbyModeSelect').addEventListener('change', pushLobbySettings);
$('lobbyMapSelect').addEventListener('change', pushLobbySettings);
$('lobbyTargetKillsSelect').addEventListener('change', pushLobbySettings);
$('lobbyBotsSelect').addEventListener('change', pushLobbySettings);
if ($('lobbyVisibilitySelect')) {
  $('lobbyVisibilitySelect').addEventListener('change', pushLobbySettings);
}
$('switchTeamBtn').addEventListener('click', () => send({ type: 'switch_team' }));

$('startMatchBtn').addEventListener('click', () => {
  sound.unlock();
  send({ type: 'start_match' });
});

$('playAgainBtn').addEventListener('click', () => {
  sound.unlock();
  send({ type: 'start_match' });
});

$('backToLobbyBtn').addEventListener('click', () => {
  send({ type: 'return_lobby' });
});

$('hudScoreboardBtn').addEventListener('click', () => {
  state.scoreboardPinned = !state.scoreboardPinned;
  if (state.snapshot) updateHUD(state.snapshot);
});

$('closeScoreboardBtn').addEventListener('click', () => {
  state.scoreboardPinned = false;
  state.tabHeld = false;
  if (state.snapshot) updateHUD(state.snapshot);
});

$('scoreboardModal').addEventListener('click', (e) => {
  if (e.target === $('scoreboardModal') && state.snapshot?.status !== 'gameover') {
    state.scoreboardPinned = false;
    if (state.snapshot) updateHUD(state.snapshot);
  }
});

$('muteBtn').addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  $('muteBtn').textContent = sound.muted ? 'SFX: OFF' : 'SFX: ON';
});

$('spectatePrevBtn').addEventListener('click', () => {
  state.spectateIndex--;
  if (state.snapshot) updateHUD(state.snapshot);
});

$('spectateNextBtn').addEventListener('click', () => {
  state.spectateIndex++;
  if (state.snapshot) updateHUD(state.snapshot);
});

$('resetCareerBtn').addEventListener('click', () => {
  saveCareerStats({ matches: 0, wins: 0, kills: 0, deaths: 0, bestStreak: 0 });
  renderCareerStats();
});

initAppearance();
initTouchControls();
renderCareerStats();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    state.keys.clear();
    state.mouseDown = false;
    resetTouchControls();
  }
});
connectTransport();
setInterval(() => {
  if (state.connected) {
    send({ type: 'ping', t: Date.now() });
  }
}, 4000);
requestAnimationFrame(frame);
