import {
  TICK_DT,
  WORLD_GRAVITY,
  MAX_FALL_SPEED,
  PLAYER_MOVE_SPEED,
  PLAYER_AIR_ACCEL,
  PLAYER_GROUND_ACCEL,
  PLAYER_JUMP_IMPULSE,
  JETPACK_THRUST,
  JETPACK_MAX_FUEL,
  JETPACK_BURN_RATE,
  JETPACK_RECHARGE_GROUND,
  JETPACK_RECHARGE_AIR,
  JETPACK_AIR_DELAY,
  PLAYER_WIDTH,
  PLAYER_HEIGHT,
  PLAYER_EYE_OFFSET_Y,
  PLAYER_MAX_HP,
  RESPAWN_TIME,
  FRAG_RACE_RESPAWN_TIME,
  SPAWN_INVULN_TIME,
  GRENADE_FUSE,
  GRENADE_THROW_SPEED,
  GRENADE_RADIUS,
  GRENADE_DAMAGE,
  MELEE_RANGE,
  MELEE_DAMAGE,
  MELEE_COOLDOWN,
  MODES,
  SCORE_RULES,
  DEATHMATCH_TARGET_KILLS,
  FRAG_RACE_TARGET_KILLS,
  TEAM_2V2_TARGET_KILLS,
  TEAM_3V3_TARGET_KILLS,
  DEATHMATCH_TIME_LIMIT,
  COOP_MAX_TEAM_LIVES,
  ARMS_RACE_LADDER,
  TROOPER_COLORS,
} from '../shared/constants.js';
import { WEAPONS, PICKUP_WEAPONS, createWeaponState } from '../shared/weapons.js';
import { getMap } from '../shared/maps.js';
import { clamp, dist, aabbOverlap, resolveEntityWorld, raycastPlatforms } from '../shared/physics.js';

export const COOP_TARGET_WAVES = 5;

const VALID_MODES = new Set(Object.values(MODES));
const VALID_MAPS = new Set(['outpost_alpha', 'canyon_spire', 'forge_foundry']);

let nextEntityId = 1;
function uid(prefix = 'e') {
  return `${prefix}_${nextEntityId++}`;
}

export class GameRoom {
  constructor(code, hostPlayer, options = {}) {
    this.code = code;
    this.hostId = hostPlayer.id;
    this.status = 'lobby'; // 'lobby' | 'playing' | 'gameover'
    this.mode = VALID_MODES.has(options.mode) ? options.mode : MODES.DEATHMATCH;
    this.mapId = VALID_MAPS.has(options.mapId) ? options.mapId : 'outpost_alpha';
    this.isPublic = Boolean(options.isPublic);
    this.botCount = clamp(Number(options.botCount ?? 3), 0, 5);
    this.botFill = options.botFill !== undefined ? Boolean(options.botFill) : true;
    this.lastActivityAt = Date.now();
    this._rosterDirty = true;
    this._pickupsDirty = true;
    this._cratesDirty = true;

    this._applyModeDefaults(this.mode);
    if (options.targetKills !== undefined) {
      this.targetKills = clamp(Number(options.targetKills) || this.targetKills, 1, 60);
    }
    if (options.timeLimit !== undefined) {
      this.timeLimit = clamp(Number(options.timeLimit) || this.timeLimit, 60, 600);
    }

    this.humans = new Map();
    this.troopers = new Map();
    this.projectiles = [];
    this.grenades = [];
    this.pickups = [];
    this.crates = [];
    this.pendingEvents = [];

    this.matchTime = 0;
    this.timeRemaining = this.timeLimit;
    this.wave = 0;
    this.waveCooldown = 0;
    this.enemiesToSpawn = [];
    this.enemySpawnTimer = 0;
    this.lastActivityAt = Date.now();
    this._rosterDirty = true;
    this._pickupsDirty = true;
    this._cratesDirty = true;
    this.teamLives = COOP_MAX_TEAM_LIVES;
    this.teamScore = 0;
    this.teamAlphaKills = 0;
    this.teamBravoKills = 0;
    this.teamAlphaScore = 0;
    this.teamBravoScore = 0;
    this.winner = null;
    this.victory = false;
    this.lastColorIdx = 0;

    this.addHuman(hostPlayer);
  }

  isTeamMode() {
    return this.mode === MODES.TEAM_2V2 || this.mode === MODES.TEAM_3V3;
  }

  _applyModeDefaults(mode) {
    if (mode === MODES.FRAG_RACE) {
      this.targetKills = FRAG_RACE_TARGET_KILLS;
      this.timeLimit = 240;
    } else if (mode === MODES.ARMS_RACE) {
      this.targetKills = ARMS_RACE_LADDER.reduce((acc, tier) => acc + tier.killsRequired, 0);
      this.timeLimit = 300;
    } else if (mode === MODES.TEAM_2V2) {
      this.targetKills = TEAM_2V2_TARGET_KILLS;
      this.timeLimit = 240;
    } else if (mode === MODES.TEAM_3V3) {
      this.targetKills = TEAM_3V3_TARGET_KILLS;
      this.timeLimit = 300;
    } else {
      this.targetKills = DEATHMATCH_TARGET_KILLS;
      this.timeLimit = DEATHMATCH_TIME_LIMIT;
    }
  }

  _pickBalancedSquad() {
    let alpha = 0;
    let bravo = 0;
    for (const h of this.humans.values()) {
      if (h.squad === 'bravo') bravo++;
      else alpha++;
    }
    return alpha <= bravo ? 'alpha' : 'bravo';
  }

  addHuman(player) {
    const colorIndex = this.lastColorIdx % TROOPER_COLORS.length;
    this.lastColorIdx++;
    const squad = player.squad === 'bravo' || player.squad === 'alpha'
      ? player.squad
      : this._pickBalancedSquad();
    const human = {
      id: player.id,
      name: player.name,
      client: player.client || null,
      token: player.token || null,
      disconnectedAt: null,
      colorIndex,
      squad,
      input: this._defaultInput(),
    };
    this.humans.set(player.id, human);

    if (this.status === 'playing') {
      const team = this.mode === MODES.COOP ? 'players' : this.isTeamMode() ? human.squad : human.id;
      const trooperColor = this.isTeamMode() ? (human.squad === 'alpha' ? 0 : 1) : human.colorIndex;
      const trooper = this._createTrooper({
        id: human.id,
        name: human.name,
        isBot: false,
        colorIndex: trooperColor,
        team,
      });
      this._spawnTrooper(trooper, false);
      this.troopers.set(trooper.id, trooper);
      this._rosterDirty = true;
    }
    this.lastActivityAt = Date.now();
    return human;
  }

  switchHumanTeam(playerId, squad) {
    if (this.status !== 'lobby' || !this.isTeamMode()) return false;
    const human = this.humans.get(playerId);
    if (!human) return false;
    const nextSquad = squad === 'alpha' || squad === 'bravo'
      ? squad
      : human.squad === 'alpha'
      ? 'bravo'
      : 'alpha';
    human.squad = nextSquad;
    return true;
  }

  removeHuman(playerId) {
    this.humans.delete(playerId);
    this.troopers.delete(playerId);
    this._rosterDirty = true;
    if (this.hostId === playerId && this.humans.size > 0) {
      this.hostId = this.humans.keys().next().value;
    }
  }

  detachHuman(playerId) {
    const human = this.humans.get(playerId);
    if (!human) return null;
    human.client = null;
    human.disconnectedAt = Date.now();
    human.input = this._defaultInput();
    return human;
  }

  reattachHuman(token, newClient) {
    if (!token) return null;
    for (const human of this.humans.values()) {
      if (human.token === token) {
        const previousClient = human.client;
        human.client = newClient;
        human.disconnectedAt = null;
        return { human, previousClient };
      }
    }
    return null;
  }

  activeHumanCount() {
    let count = 0;
    for (const h of this.humans.values()) {
      if (h.client !== null) count++;
    }
    return count;
  }

  updateSettings(playerId, settings) {
    if (playerId !== this.hostId || this.status !== 'lobby') return false;
    if (VALID_MODES.has(settings.mode) && settings.mode !== this.mode) {
      this.mode = settings.mode;
      this._applyModeDefaults(this.mode);
    }
    if (VALID_MAPS.has(settings.mapId)) {
      this.mapId = settings.mapId;
    }
    if (settings.targetKills !== undefined) {
      this.targetKills = clamp(Number(settings.targetKills) || this.targetKills, 1, 60);
    }
    if (settings.timeLimit !== undefined) {
      this.timeLimit = clamp(Number(settings.timeLimit) || this.timeLimit, 60, 600);
    }
    if (settings.botCount !== undefined) {
      this.botCount = clamp(Number(settings.botCount) || 0, 0, 5);
    }
    if (settings.botFill !== undefined) {
      this.botFill = Boolean(settings.botFill);
    }
    if (settings.isPublic !== undefined) {
      this.isPublic = Boolean(settings.isPublic);
    }
    this.lastActivityAt = Date.now();
    return true;
  }

  setPlayerInput(playerId, input) {
    const human = this.humans.get(playerId);
    if (!human || !input) return;
    this.lastActivityAt = Date.now();
    human.input = {
      left: Boolean(input.left),
      right: Boolean(input.right),
      up: Boolean(input.up),
      down: Boolean(input.down),
      jump: Boolean(input.jump),
      shoot: Boolean(input.shoot),
      aimAngle: Number.isFinite(input.aimAngle) ? input.aimAngle : 0,
      reload: Boolean(input.reload) || human.input.reload,
      throwGrenade: Boolean(input.throwGrenade) || human.input.throwGrenade,
      switchWeapon: Boolean(input.switchWeapon) || human.input.switchWeapon,
      melee: Boolean(input.melee) || human.input.melee,
    };
  }

  startMatch() {
    const map = getMap(this.mapId);
    this.status = 'playing';
    this.troopers.clear();
    this.projectiles = [];
    this.grenades = [];
    this.pendingEvents = [];
    this.matchTime = 0;
    this.timeRemaining = this.timeLimit;
    this.winner = null;
    this.victory = false;
    this.teamScore = 0;
    this.teamAlphaKills = 0;
    this.teamBravoKills = 0;
    this.teamAlphaScore = 0;
    this.teamBravoScore = 0;
    this.teamLives = COOP_MAX_TEAM_LIVES;
    this.wave = 0;
    this.waveCooldown = 0;
    this.enemiesToSpawn = [];
    this.enemySpawnTimer = 0;
    this.lastActivityAt = Date.now();
    this._rosterDirty = true;
    this._pickupsDirty = true;
    this._cratesDirty = true;

    this.pickups = map.pickups.map((p, idx) => ({
      id: `pk_${idx}`,
      x: p.x,
      y: p.y,
      type: p.type,
      weaponId: p.weaponId || null,
      active: true,
      respawnTimer: 0,
      maxRespawn: 14,
    }));

    this.crates = map.destructibles.map((c) => ({
      id: c.id,
      x: c.x,
      y: c.y,
      w: c.w,
      h: c.h,
      hp: c.hp,
      maxHp: c.maxHp,
      destroyed: false,
      respawnTimer: 0,
    }));

    for (const human of this.humans.values()) {
      human.input = this._defaultInput();
      const team = this.mode === MODES.COOP ? 'players' : this.isTeamMode() ? human.squad : human.id;
      const trooperColor = this.isTeamMode() ? (human.squad === 'alpha' ? 0 : 1) : human.colorIndex;
      const trooper = this._createTrooper({
        id: human.id,
        name: human.name,
        isBot: false,
        colorIndex: trooperColor,
        team,
      });
      this._spawnTrooper(trooper, false);
      this.troopers.set(trooper.id, trooper);
    }

    if (this.mode === MODES.COOP) {
      this._startNextWave();
    } else if (this.isTeamMode()) {
      const teamSize = this.mode === MODES.TEAM_2V2 ? 2 : 3;
      const alphaHumans = Array.from(this.humans.values()).filter((h) => h.squad !== 'bravo').length;
      const bravoHumans = this.humans.size - alphaHumans;
      const botNames = ['Cinder', 'Ember', 'Ash', 'Sable', 'Pyro', 'Flint'];
      let botIdx = 0;

      if (this.botFill) {
        for (let i = alphaHumans; i < teamSize; i++) {
          const botId = uid('bot');
          const bot = this._createTrooper({
            id: botId,
            name: `${botNames[botIdx++ % botNames.length]} [BOT]`,
            isBot: true,
            botTier: 'rival',
            colorIndex: 0,
            team: 'alpha',
          });
          this._spawnTrooper(bot, false);
          this.troopers.set(botId, bot);
        }
        for (let i = bravoHumans; i < teamSize; i++) {
          const botId = uid('bot');
          const bot = this._createTrooper({
            id: botId,
            name: `${botNames[botIdx++ % botNames.length]} [BOT]`,
            isBot: true,
            botTier: 'rival',
            colorIndex: 1,
            team: 'bravo',
          });
          this._spawnTrooper(bot, false);
          this.troopers.set(botId, bot);
        }
      }
    } else {
      // FFA modes: Deathmatch, Frag Race, Arms Race
      const botNames = ['Ghost', 'Valkyrie', 'Apex', 'Nomad', 'Reaper'];
      for (let i = 0; i < this.botCount; i++) {
        const botId = uid('bot');
        const trooper = this._createTrooper({
          id: botId,
          name: `${botNames[i % botNames.length]} [BOT]`,
          isBot: true,
          botTier: 'rival',
          colorIndex: (this.humans.size + i) % TROOPER_COLORS.length,
          team: botId,
        });
        this._spawnTrooper(trooper, false);
        this.troopers.set(botId, trooper);
      }
    }
  }

  returnToLobby() {
    this.status = 'lobby';
    this.troopers.clear();
    this.projectiles = [];
    this.grenades = [];
    this.pendingEvents = [];
  }

  step(dt = TICK_DT) {
    if (this.status !== 'playing') return;

    const map = getMap(this.mapId);
    this.matchTime += dt;

    if (this.mode === MODES.COOP) {
      this._updateCoopWaves(dt);
      if (this.status !== 'playing') return;
    } else {
      this.timeRemaining = Math.max(0, this.timeRemaining - dt);
      if (this.timeRemaining <= 0) {
        if (this.isTeamMode()) {
          this._finishTeamMatch();
        } else if (this.mode === MODES.ARMS_RACE) {
          this._finishArmsRace(null);
        } else {
          this._finishDeathmatch();
        }
        return;
      }
    }

    this._updatePickups(dt);
    this._updateCrates(dt);
    const activePlatforms = this._getActivePlatforms(map);

    for (const trooper of this.troopers.values()) {
      if (trooper.dead) {
        if (trooper.isBot && this.mode === MODES.COOP) {
          this.troopers.delete(trooper.id);
          continue;
        }
        if (this.mode === MODES.COOP && !trooper.isBot && this.teamLives <= 0) {
          continue;
        }
        trooper.respawnTimer -= dt;
        if (trooper.respawnTimer <= 0) {
          if (this.mode === MODES.COOP && !trooper.isBot) {
            if (this.teamLives > 0) {
              this.teamLives--;
              this._spawnTrooper(trooper, false);
            }
          } else {
            this._spawnTrooper(trooper, false);
          }
        }
        continue;
      }

      trooper.invulnTimer = Math.max(0, trooper.invulnTimer - dt);
      trooper.fireCooldown = Math.max(0, trooper.fireCooldown - dt);
      trooper.meleeCooldown = Math.max(0, trooper.meleeCooldown - dt);
      trooper.jumpPadCooldown = Math.max(0, trooper.jumpPadCooldown - dt);

      if (trooper.reloadTimer > 0) {
        trooper.reloadTimer -= dt;
        if (trooper.reloadTimer <= 0) {
          this._completeReload(trooper);
        }
      }

      const input = trooper.isBot
        ? this._computeBotInput(trooper, map, dt, activePlatforms)
        : (this.humans.get(trooper.id)?.input || this._defaultInput());

      this._consumeOneShotInputs(trooper, input, map);
      this._updateTrooperPhysics(trooper, input, map, dt, activePlatforms);
      this._handleTrooperCombat(trooper, input);
      this._checkTrooperPickups(trooper);
    }

    this._updateProjectiles(map, dt, activePlatforms);
    this._updateGrenades(map, dt, activePlatforms);

    if (this.mode === MODES.COOP) {
      let anyHumanAlive = false;
      for (const t of this.troopers.values()) {
        if (!t.isBot && !t.dead) {
          anyHumanAlive = true;
          break;
        }
      }
      if (!anyHumanAlive && this.teamLives <= 0 && this.humans.size > 0) {
        this.status = 'gameover';
        this.victory = false;
        this.pendingEvents.push({ type: 'gameover', victory: false, wave: this.wave });
      }
    }
  }

  getLobbyState() {
    return {
      code: this.code,
      hostId: this.hostId,
      status: this.status,
      mode: this.mode,
      mapId: this.mapId,
      isPublic: this.isPublic,
      targetKills: this.targetKills,
      timeLimit: this.timeLimit,
      botCount: this.botCount,
      botFill: this.botFill,
      players: Array.from(this.humans.values()).map((h) => ({
        id: h.id,
        name: h.name,
        colorIndex: this.isTeamMode() ? (h.squad === 'alpha' ? 0 : 1) : h.colorIndex,
        squad: h.squad,
        isHost: h.id === this.hostId,
        connected: h.client !== null,
      })),
    };
  }

  _buildRosterMap() {
    const roster = {};
    for (const t of this.troopers.values()) {
      const tierDef = ARMS_RACE_LADDER[t.armsTier] || ARMS_RACE_LADDER[0];
      roster[t.id] = {
        id: t.id,
        name: t.name,
        isBot: t.isBot,
        botTier: t.botTier,
        team: t.team,
        colorIndex: t.colorIndex,
        maxHp: t.maxHp,
        armsTotalTiers: ARMS_RACE_LADDER.length,
        armsKillsRequired: tierDef.killsRequired,
      };
    }
    return roster;
  }

  getMatchStartInfo() {
    return {
      code: this.code,
      hostId: this.hostId,
      mode: this.mode,
      mapId: this.mapId,
      targetKills: this.targetKills,
      targetWaves: COOP_TARGET_WAVES,
      roster: this._buildRosterMap(),
      pickups: this.pickups.map((pk) => ({
        id: pk.id,
        x: pk.x,
        y: pk.y,
        type: pk.type,
        weaponId: pk.weaponId,
        active: pk.active,
        respawnTimer: Math.max(0, Math.round(pk.respawnTimer * 10) / 10),
        maxRespawn: pk.maxRespawn || 14,
      })),
      crates: this.crates.map((c) => ({
        id: c.id,
        x: c.x,
        y: c.y,
        w: c.w,
        h: c.h,
        hp: c.hp,
        maxHp: c.maxHp,
        destroyed: c.destroyed,
      })),
    };
  }

  getSnapshot({ compact = false } = {}) {
    const events = this.pendingEvents;
    this.pendingEvents = [];

    if (!compact) {
      const troopers = [];
      for (const t of this.troopers.values()) {
        const activeWeapon = t.weapons[t.activeSlot];
        const tierDef = ARMS_RACE_LADDER[t.armsTier] || ARMS_RACE_LADDER[0];
        troopers.push({
          id: t.id,
          name: t.name,
          isBot: t.isBot,
          botTier: t.botTier,
          team: t.team,
          colorIndex: t.colorIndex,
          x: Math.round(t.x * 10) / 10,
          y: Math.round(t.y * 10) / 10,
          vx: Math.round(t.vx),
          vy: Math.round(t.vy),
          aimAngle: Math.round(t.aimAngle * 1000) / 1000,
          facing: t.facing,
          hp: Math.ceil(t.hp),
          maxHp: t.maxHp,
          fuel: Math.round(t.fuel),
          grounded: t.grounded,
          jetpacking: t.jetpacking,
          dead: t.dead,
          respawnTimer: Math.max(0, Math.round(t.respawnTimer * 10) / 10),
          invuln: t.invulnTimer > 0,
          weaponId: activeWeapon ? activeWeapon.id : 'rifle',
          ammo: activeWeapon ? activeWeapon.ammo : 0,
          reserve: activeWeapon ? activeWeapon.reserve : 0,
          otherWeaponId: t.weapons[1 - t.activeSlot]?.id || null,
          reloading: t.reloadTimer > 0,
          reloadProgress:
            t.reloadTimer > 0 && activeWeapon && WEAPONS[activeWeapon.id]?.reloadTime
              ? 1 - t.reloadTimer / WEAPONS[activeWeapon.id].reloadTime
              : 0,
          grenades: t.grenades,
          score: t.score,
          kills: t.kills,
          deaths: t.deaths,
          assists: t.assists,
          streak: t.streak,
          bestStreak: t.bestStreak,
          damageDealt: Math.round(t.damageDealt),
          armsTier: t.armsTier + 1,
          armsTotalTiers: ARMS_RACE_LADDER.length,
          armsKillsInTier: t.armsKillsInTier,
          armsKillsRequired: tierDef.killsRequired,
        });
      }

      return {
        type: 'snapshot',
        code: this.code,
        hostId: this.hostId,
        status: this.status,
        mode: this.mode,
        mapId: this.mapId,
        matchTime: Math.round(this.matchTime * 10) / 10,
        timeRemaining: Math.ceil(this.timeRemaining),
        targetKills: this.targetKills,
        wave: this.wave,
        targetWaves: COOP_TARGET_WAVES,
        waveCooldown: Math.max(0, Math.round(this.waveCooldown * 10) / 10),
        enemiesRemaining: this._countRemainingRaiders(),
        teamLives: this.teamLives,
        teamScore: this.teamScore,
        teamAlphaKills: this.teamAlphaKills,
        teamBravoKills: this.teamBravoKills,
        teamAlphaScore: this.teamAlphaScore,
        teamBravoScore: this.teamBravoScore,
        victory: this.victory,
        winner: this.winner,
        troopers,
        projectiles: this.projectiles.map((p) => ({
          id: p.id,
          x: Math.round(p.x),
          y: Math.round(p.y),
          vx: Math.round(p.vx),
          vy: Math.round(p.vy),
          weaponId: p.weaponId,
          color: p.color,
          radius: p.radius,
          isRocket: p.isRocket,
        })),
        grenades: this.grenades.map((g) => ({
          id: g.id,
          x: Math.round(g.x),
          y: Math.round(g.y),
          vx: Math.round(g.vx),
          vy: Math.round(g.vy),
          fuse: Math.round(g.fuse * 100) / 100,
        })),
        pickups: this.pickups.map((pk) => ({
          id: pk.id,
          x: pk.x,
          y: pk.y,
          type: pk.type,
          weaponId: pk.weaponId,
          active: pk.active,
          respawnTimer: Math.max(0, Math.round(pk.respawnTimer * 10) / 10),
          maxRespawn: pk.maxRespawn || 14,
        })),
        crates: this.crates.map((c) => ({
          id: c.id,
          x: c.x,
          y: c.y,
          w: c.w,
          h: c.h,
          hp: c.hp,
          maxHp: c.maxHp,
          destroyed: c.destroyed,
        })),
        events,
      };
    }

    // Compact 15Hz payload: strip static metadata & empty/unchanged collections
    const troopers = [];
    for (const t of this.troopers.values()) {
      const activeWeapon = t.weapons[t.activeSlot];
      const entry = {
        id: t.id,
        x: Math.round(t.x),
        y: Math.round(t.y),
        vx: Math.round(t.vx),
        vy: Math.round(t.vy),
        aimAngle: Math.round(t.aimAngle * 100) / 100,
        facing: t.facing,
        hp: Math.ceil(t.hp),
        fuel: Math.round(t.fuel),
        weaponId: activeWeapon ? activeWeapon.id : 'rifle',
        ammo: activeWeapon ? activeWeapon.ammo : 0,
        reserve: activeWeapon ? activeWeapon.reserve : 0,
        grenades: t.grenades,
        score: t.score,
        kills: t.kills,
        deaths: t.deaths,
        assists: t.assists,
        bestStreak: t.bestStreak,
        damageDealt: Math.round(t.damageDealt),
      };
      if (t.grounded) entry.grounded = true;
      if (t.jetpacking) entry.jetpacking = true;
      if (t.dead) {
        entry.dead = true;
        entry.respawnTimer = Math.max(0, Math.round(t.respawnTimer * 10) / 10);
      }
      if (t.invulnTimer > 0) entry.invuln = true;
      if (t.weapons[1 - t.activeSlot]?.id) entry.otherWeaponId = t.weapons[1 - t.activeSlot].id;
      if (t.reloadTimer > 0 && activeWeapon && WEAPONS[activeWeapon.id]?.reloadTime) {
        entry.reloading = true;
        entry.reloadProgress = Math.round((1 - t.reloadTimer / WEAPONS[activeWeapon.id].reloadTime) * 100) / 100;
      }
      if (this.mode === MODES.ARMS_RACE) {
        entry.armsTier = t.armsTier + 1;
        entry.armsKillsInTier = t.armsKillsInTier;
      }
      troopers.push(entry);
    }

    const snap = {
      type: 'snapshot',
      compact: true,
      status: this.status,
      timeRemaining: Math.ceil(this.timeRemaining),
      troopers,
    };

    if (this._rosterDirty) {
      snap.roster = this._buildRosterMap();
      this._rosterDirty = false;
    }

    if (this.status === 'gameover') {
      snap.victory = this.victory;
      snap.winner = this.winner;
      snap.hostId = this.hostId;
    }

    if (this.mode === MODES.COOP) {
      snap.wave = this.wave;
      snap.enemiesRemaining = this._countRemainingRaiders();
      snap.teamLives = this.teamLives;
      snap.teamScore = this.teamScore;
    } else if (this.isTeamMode()) {
      snap.teamAlphaKills = this.teamAlphaKills;
      snap.teamBravoKills = this.teamBravoKills;
    }

    if (this.projectiles.length > 0) {
      snap.projectiles = this.projectiles.map((p) => ({
        x: Math.round(p.x),
        y: Math.round(p.y),
        vx: Math.round(p.vx),
        vy: Math.round(p.vy),
        color: p.color,
        radius: p.radius,
        ...(p.isRocket ? { isRocket: true } : {}),
      }));
    }
    if (this.grenades.length > 0) {
      snap.grenades = this.grenades.map((g) => ({
        x: Math.round(g.x),
        y: Math.round(g.y),
        fuse: Math.round(g.fuse * 10) / 10,
      }));
    }

    const hasRespawningPickup = this.pickups.some((pk) => !pk.active);
    if (this._pickupsDirty || hasRespawningPickup) {
      snap.pickups = this.pickups.map((pk) => ({
        id: pk.id,
        active: pk.active,
        ...(pk.active ? {} : { respawnTimer: Math.max(0, Math.round(pk.respawnTimer * 10) / 10) }),
        ...(pk.type === 'weapon' ? { weaponId: pk.weaponId } : {}),
      }));
      this._pickupsDirty = false;
    }

    const hasBrokenCrate = this.crates.some((c) => c.destroyed);
    if (this._cratesDirty || hasBrokenCrate) {
      snap.crates = this.crates.map((c) => ({
        id: c.id,
        hp: c.hp,
        destroyed: c.destroyed,
      }));
      this._cratesDirty = false;
    }

    if (events.length > 0) {
      snap.events = events;
    }

    return snap;
  }

  _defaultInput() {
    return {
      left: false,
      right: false,
      up: false,
      down: false,
      jump: false,
      shoot: false,
      aimAngle: 0,
      reload: false,
      throwGrenade: false,
      switchWeapon: false,
      melee: false,
    };
  }

  _createTrooper({ id, name, isBot, botTier = null, colorIndex = 0, team }) {
    let maxHp = PLAYER_MAX_HP;
    let primary = this.mode === MODES.ARMS_RACE ? ARMS_RACE_LADDER[0].weaponId : 'rifle';
    let secondary = this.mode === MODES.ARMS_RACE ? null : 'smg';
    if (isBot && this.mode === MODES.COOP) {
      if (botTier === 'scout') {
        maxHp = 55;
        primary = 'smg';
        secondary = null;
      } else if (botTier === 'rifle') {
        maxHp = 85;
        primary = 'rifle';
        secondary = null;
      } else if (botTier === 'sniper') {
        maxHp = 75;
        primary = 'sniper';
        secondary = null;
      } else if (botTier === 'heavy') {
        maxHp = 180;
        primary = Math.random() < 0.55 ? 'bazooka' : 'shotgun';
        secondary = null;
      }
    }

    return {
      id,
      name,
      isBot,
      botTier,
      team,
      colorIndex,
      x: 400,
      y: 400,
      vx: 0,
      vy: 0,
      w: PLAYER_WIDTH,
      h: PLAYER_HEIGHT,
      aimAngle: 0,
      facing: 1,
      hp: maxHp,
      maxHp,
      fuel: JETPACK_MAX_FUEL,
      airNoThrustTime: 0,
      grounded: false,
      wasGrounded: false,
      jetpacking: false,
      dead: false,
      respawnTimer: 0,
      invulnTimer: SPAWN_INVULN_TIME,
      weapons: [createWeaponState(primary), secondary ? createWeaponState(secondary) : null],
      activeSlot: 0,
      grenades: isBot ? 1 : this.mode === MODES.ARMS_RACE ? 1 : 3,
      fireCooldown: 0,
      reloadTimer: 0,
      meleeCooldown: 0,
      jumpPadCooldown: 0,
      score: 0,
      kills: 0,
      deaths: 0,
      assists: 0,
      streak: 0,
      bestStreak: 0,
      multiKillCount: 0,
      lastKillTime: -99,
      damageDealt: 0,
      armsTier: 0,
      armsKillsInTier: 0,
      damageContrib: new Map(),
      aiState: {
        strafeDir: Math.random() < 0.5 ? -1 : 1,
        strafeTimer: 1.0,
        reactTimer: 0.25,
        jumpPulse: 0,
      },
    };
  }

  _spawnTrooper(trooper, isBotWave = false) {
    const map = getMap(this.mapId);
    const pool = isBotWave ? map.botSpawns : map.playerSpawns;
    let chosen = pool[Math.floor(Math.random() * pool.length)];
    let bestMinDist = -1;
    for (const sp of pool) {
      let minEnemyDist = Infinity;
      for (const other of this.troopers.values()) {
        if (other.dead || other.team === trooper.team) continue;
        const d = dist(sp.x, sp.y, other.x, other.y);
        if (d < minEnemyDist) minEnemyDist = d;
      }
      if (minEnemyDist > bestMinDist) {
        bestMinDist = minEnemyDist;
        chosen = sp;
      }
    }

    trooper.x = chosen.x + (Math.random() * 24 - 12);
    trooper.y = chosen.y;
    trooper.vx = 0;
    trooper.vy = 0;
    trooper.hp = trooper.maxHp;
    trooper.fuel = JETPACK_MAX_FUEL;
    trooper.dead = false;
    trooper.invulnTimer = isBotWave ? 0.6 : SPAWN_INVULN_TIME;
    trooper.reloadTimer = 0;
    trooper.fireCooldown = 0.2;
    trooper.damageContrib.clear();

    if (!isBotWave) {
      if (this.mode === MODES.ARMS_RACE) {
        const tierWeapon = ARMS_RACE_LADDER[trooper.armsTier]?.weaponId || 'smg';
        trooper.weapons = [createWeaponState(tierWeapon), null];
        trooper.activeSlot = 0;
        trooper.grenades = Math.max(trooper.grenades, 1);
      } else {
        trooper.weapons = [createWeaponState('rifle'), createWeaponState('smg')];
        trooper.activeSlot = 0;
        trooper.grenades = Math.max(trooper.grenades, 2);
      }
    }
  }

  _consumeOneShotInputs(trooper, input, map) {
    if (input.switchWeapon) {
      input.switchWeapon = false;
      if (trooper.weapons[1]) {
        trooper.activeSlot = 1 - trooper.activeSlot;
        trooper.reloadTimer = 0;
      }
    }

    if (input.reload) {
      input.reload = false;
      if (trooper.reloadTimer <= 0) {
        const w = trooper.weapons[trooper.activeSlot];
        const def = w && WEAPONS[w.id];
        if (w && def && !def.isMeleeOnly && w.ammo < def.clipSize && w.reserve > 0) {
          trooper.reloadTimer = def.reloadTime;
        }
      }
    }

    if (input.throwGrenade) {
      input.throwGrenade = false;
      if (trooper.grenades > 0) {
        trooper.grenades--;
        const dirX = Math.cos(trooper.aimAngle);
        const dirY = Math.sin(trooper.aimAngle);
        this.grenades.push({
          id: uid('g'),
          ownerId: trooper.id,
          team: trooper.team,
          x: trooper.x + dirX * 18,
          y: trooper.y + PLAYER_EYE_OFFSET_Y + dirY * 18,
          vx: dirX * GRENADE_THROW_SPEED + trooper.vx * 0.35,
          vy: dirY * GRENADE_THROW_SPEED - 110 + trooper.vy * 0.25,
          fuse: GRENADE_FUSE,
        });
        this.pendingEvents.push({
          type: 'grenade_throw',
          x: trooper.x,
          y: trooper.y,
        });
      }
    }

    if (input.melee) {
      input.melee = false;
      if (trooper.meleeCooldown <= 0) {
        trooper.meleeCooldown = MELEE_COOLDOWN;
        const isKnifeTier = this.mode === MODES.ARMS_RACE && trooper.weapons[0]?.id === 'melee';
        this._performMelee(trooper, isKnifeTier);
      }
    }
  }

  _performMelee(trooper, boosted = false) {
    const dirX = Math.cos(trooper.aimAngle);
    const dirY = Math.sin(trooper.aimAngle);
    // Forward combat lunge on swing
    trooper.vx += dirX * (boosted ? 240 : 175);
    trooper.vy += dirY * 140 - 45;

    const hitX = trooper.x + dirX * 26;
    const hitY = trooper.y + dirY * 22;
    const range = boosted ? 72 : MELEE_RANGE;
    const dmg = boosted ? 75 : MELEE_DAMAGE;

    this.pendingEvents.push({
      type: 'melee',
      id: trooper.id,
      x: hitX,
      y: hitY,
      angle: trooper.aimAngle,
    });

    for (const target of this.troopers.values()) {
      if (target.dead || target.id === trooper.id || target.team === trooper.team) continue;
      if (target.invulnTimer > 0) continue;
      if (dist(hitX, hitY, target.x, target.y) <= range) {
        target.vx += dirX * 320;
        target.vy += dirY * 220 - 120;
        this._applyDamage(target, dmg, trooper, 'melee', 0);
      }
    }
  }

  _getActivePlatforms(map) {
    if (!this.crates || this.crates.length === 0) return map.platforms;
    const aliveCrates = this.crates.filter((c) => !c.destroyed);
    return aliveCrates.length > 0 ? map.platforms.concat(aliveCrates) : map.platforms;
  }

  _updateCrates(dt) {
    for (const c of this.crates) {
      if (c.destroyed) {
        c.respawnTimer -= dt;
        if (c.respawnTimer <= 0) {
          c.destroyed = false;
          c.hp = c.maxHp;
          this._cratesDirty = true;
        }
      }
    }
  }

  _damageCrate(crate, amount) {
    if (crate.destroyed || amount <= 0) return;
    crate.hp = Math.max(0, crate.hp - amount);
    this._cratesDirty = true;
    if (crate.hp <= 0) {
      crate.destroyed = true;
      crate.respawnTimer = 22;
      this.pendingEvents.push({
        type: 'crate_break',
        x: Math.round(crate.x + crate.w / 2),
        y: Math.round(crate.y + crate.h / 2),
      });
    }
  }

  _updateTrooperPhysics(trooper, input, map, dt, activePlatforms = map.platforms) {
    trooper.aimAngle = input.aimAngle;
    trooper.facing = Math.cos(trooper.aimAngle) >= 0 ? 1 : -1;

    const isKnifeTier = this.mode === MODES.ARMS_RACE && trooper.weapons[0]?.id === 'melee';
    const speedMult = isKnifeTier ? 1.25 : 1.0;
    const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const targetVx = moveDir * PLAYER_MOVE_SPEED * speedMult;
    const accel = trooper.grounded ? PLAYER_GROUND_ACCEL : PLAYER_AIR_ACCEL;

    if (trooper.vx < targetVx) {
      trooper.vx = Math.min(targetVx, trooper.vx + accel * dt);
    } else if (trooper.vx > targetVx) {
      trooper.vx = Math.max(targetVx, trooper.vx - accel * dt);
    }

    const wantsThrust = input.up || input.jump;
    if (trooper.grounded && wantsThrust) {
      trooper.vy = PLAYER_JUMP_IMPULSE;
      trooper.grounded = false;
    }

    trooper.jetpacking = false;
    if (wantsThrust && !trooper.grounded && trooper.fuel > 0) {
      trooper.vy -= JETPACK_THRUST * dt;
      trooper.fuel = Math.max(0, trooper.fuel - JETPACK_BURN_RATE * dt);
      trooper.jetpacking = true;
      trooper.airNoThrustTime = 0;
    } else {
      trooper.airNoThrustTime += dt;
      if (trooper.grounded) {
        trooper.fuel = Math.min(JETPACK_MAX_FUEL, trooper.fuel + JETPACK_RECHARGE_GROUND * dt);
      } else if (trooper.airNoThrustTime >= JETPACK_AIR_DELAY) {
        trooper.fuel = Math.min(JETPACK_MAX_FUEL, trooper.fuel + JETPACK_RECHARGE_AIR * dt);
      }
    }

    trooper.vy = Math.min(MAX_FALL_SPEED, trooper.vy + WORLD_GRAVITY * dt);
    if (trooper.vy < -640) trooper.vy = -640;

    resolveEntityWorld(trooper, activePlatforms, dt, input.down);

    // Jump-pad launch check
    if (trooper.jumpPadCooldown <= 0 && map.jumpPads.length > 0) {
      const footY = trooper.y + trooper.h / 2;
      for (const jp of map.jumpPads) {
        if (
          trooper.x + trooper.w / 2 > jp.x &&
          trooper.x - trooper.w / 2 < jp.x + jp.w &&
          footY >= jp.y - 8 &&
          footY <= jp.y + 22
        ) {
          trooper.vy = jp.vy;
          trooper.vx += jp.vx;
          trooper.grounded = false;
          trooper.fuel = Math.min(JETPACK_MAX_FUEL, trooper.fuel + 25);
          trooper.jumpPadCooldown = 0.35;
          this.pendingEvents.push({
            type: 'jumppad',
            trooperId: trooper.id,
            x: Math.round(jp.x + jp.w / 2),
            y: jp.y,
          });
          break;
        }
      }
    }

    trooper.x = clamp(trooper.x, 56, map.width - 56);
    trooper.y = clamp(trooper.y, 56, map.height - 56);
  }

  _handleTrooperCombat(trooper, input) {
    if (!input.shoot || trooper.fireCooldown > 0 || trooper.reloadTimer > 0) return;

    const weaponState = trooper.weapons[trooper.activeSlot];
    if (!weaponState) return;
    const def = WEAPONS[weaponState.id];
    if (!def) return;

    if (def.isMeleeOnly) {
      trooper.fireCooldown = def.fireRate;
      this._performMelee(trooper, true);
      return;
    }

    if (weaponState.ammo <= 0) {
      if (weaponState.reserve > 0) {
        trooper.reloadTimer = def.reloadTime;
      }
      return;
    }

    weaponState.ammo--;
    trooper.fireCooldown = def.fireRate;
    if (weaponState.ammo === 0 && weaponState.reserve > 0) {
      trooper.reloadTimer = def.reloadTime;
    }

    const eyeY = trooper.y + PLAYER_EYE_OFFSET_Y;
    const muzzleX = trooper.x + Math.cos(trooper.aimAngle) * def.muzzleLength;
    const muzzleY = eyeY + Math.sin(trooper.aimAngle) * def.muzzleLength;

    for (let i = 0; i < def.pellets; i++) {
      const spreadOffset = (Math.random() - 0.5) * 2 * def.spread;
      const angle = trooper.aimAngle + spreadOffset;
      this.projectiles.push({
        id: uid('p'),
        ownerId: trooper.id,
        team: trooper.team,
        weaponId: def.id,
        x: muzzleX,
        y: muzzleY,
        startX: muzzleX,
        startY: muzzleY,
        vx: Math.cos(angle) * def.speed,
        vy: Math.sin(angle) * def.speed,
        damage: def.damage,
        range: def.range,
        traveled: 0,
        radius: def.bulletRadius,
        color: def.color,
        knockback: def.knockback,
        blastRadius: def.blastRadius,
        isRocket: Boolean(def.isRocket),
        piercing: Boolean(def.piercing),
        hitIds: new Set(),
      });
    }

    this.pendingEvents.push({
      type: 'shoot',
      shooterId: trooper.id,
      weaponId: def.id,
      x: muzzleX,
      y: muzzleY,
      angle: trooper.aimAngle,
    });
  }

  _completeReload(trooper) {
    const w = trooper.weapons[trooper.activeSlot];
    if (!w) return;
    const def = WEAPONS[w.id];
    const needed = def.clipSize - w.ammo;
    const load = Math.min(needed, w.reserve);
    w.ammo += load;
    if (this.mode !== MODES.ARMS_RACE) {
      w.reserve -= load;
    }
  }

  _updateProjectiles(map, dt, activePlatforms = map.platforms) {
    const remaining = [];
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      const stepX = p.vx * dt;
      const stepY = p.vy * dt;
      const nextX = p.x + stepX;
      const nextY = p.y + stepY;

      const wallT = raycastPlatforms(p.x, p.y, nextX, nextY, activePlatforms, true);
      let hitWall = false;
      let hitPosX = nextX;
      let hitPosY = nextY;

      if (wallT !== null) {
        hitWall = true;
        hitPosX = p.x + stepX * wallT;
        hitPosY = p.y + stepY * wallT;
      }

      let destroyed = false;
      for (const target of this.troopers.values()) {
        if (target.dead || target.team === p.team || target.invulnTimer > 0) continue;
        if (p.hitIds.has(target.id)) continue;

        const rx = target.x - target.w / 2 - p.radius;
        const ry = target.y - target.h / 2 - p.radius;
        const rw = target.w + p.radius * 2;
        const rh = target.h + p.radius * 2;
        const hitT = this._segmentHitRect(p.x, p.y, hitPosX, hitPosY, rx, ry, rw, rh);

        if (hitT !== null) {
          const hx = p.x + (hitPosX - p.x) * hitT;
          const hy = p.y + (hitPosY - p.y) * hitT;
          p.hitIds.add(target.id);

          if (p.blastRadius > 0) {
            this._explode(hx, hy, p.blastRadius, p.damage, p.ownerId, p.team, p.weaponId);
            destroyed = true;
            break;
          } else {
            const shooter = this.troopers.get(p.ownerId) || null;
            const shotDist = dist(p.startX, p.startY, hx, hy);
            const speedMag = Math.hypot(p.vx, p.vy) || 1;
            target.vx += (p.vx / speedMag) * p.knockback;
            target.vy += (p.vy / speedMag) * p.knockback * 0.4;
            this._applyDamage(target, p.damage, shooter, p.weaponId, shotDist);

            if (!p.piercing) {
              destroyed = true;
              break;
            }
          }
        }
      }

      if (destroyed) continue;

      if (hitWall) {
        if (p.blastRadius > 0) {
          this._explode(hitPosX, hitPosY, p.blastRadius, p.damage, p.ownerId, p.team, p.weaponId);
        } else {
          // Check if projectile hit an active destructible crate
          for (const c of this.crates) {
            if (!c.destroyed && aabbOverlap(hitPosX - 4, hitPosY - 4, 8, 8, c.x, c.y, c.w, c.h)) {
              this._damageCrate(c, p.damage);
              break;
            }
          }
          this.pendingEvents.push({
            type: 'impact',
            x: Math.round(hitPosX),
            y: Math.round(hitPosY),
            color: p.color,
          });
        }
        continue;
      }

      p.x = nextX;
      p.y = nextY;
      p.traveled += Math.hypot(stepX, stepY);
      if (p.traveled < p.range) {
        remaining.push(p);
      }
    }
    this.projectiles = remaining;
  }

  _segmentHitRect(x1, y1, x2, y2, rx, ry, rw, rh) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    let t0 = 0;
    let t1 = 1;
    const checks = [
      [-dx, x1 - rx],
      [dx, rx + rw - x1],
      [-dy, y1 - ry],
      [dy, ry + rh - y1],
    ];
    for (let i = 0; i < 4; i++) {
      const p = checks[i][0];
      const q = checks[i][1];
      if (Math.abs(p) < 1e-8) {
        if (q < 0) return null;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }
    return t0;
  }

  _updateGrenades(map, dt, activePlatforms = map.platforms) {
    const remaining = [];
    for (const g of this.grenades) {
      g.fuse -= dt;
      g.vy = Math.min(MAX_FALL_SPEED, g.vy + WORLD_GRAVITY * dt);

      const nextX = g.x + g.vx * dt;
      let bouncedX = false;
      for (const p of activePlatforms) {
        if (p.oneWay) continue;
        if (aabbOverlap(nextX - 7, g.y - 7, 14, 14, p.x, p.y, p.w, p.h)) {
          g.vx *= -0.58;
          bouncedX = true;
          break;
        }
      }
      if (!bouncedX) g.x = nextX;

      const nextY = g.y + g.vy * dt;
      let bouncedY = false;
      for (const p of activePlatforms) {
        if (p.oneWay && g.vy < 0) continue;
        if (aabbOverlap(g.x - 7, nextY - 7, 14, 14, p.x, p.y, p.w, p.h)) {
          if (p.oneWay && g.y + 7 > p.y + 6) continue;
          g.vy *= -0.52;
          g.vx *= 0.82;
          bouncedY = true;
          break;
        }
      }
      if (!bouncedY) g.y = nextY;

      if (g.fuse <= 0) {
        this._explode(g.x, g.y, GRENADE_RADIUS, GRENADE_DAMAGE, g.ownerId, g.team, 'grenade');
      } else {
        remaining.push(g);
      }
    }
    this.grenades = remaining;
  }

  _explode(x, y, radius, maxDamage, ownerId, ownerTeam, weaponId) {
    this.pendingEvents.push({
      type: 'explosion',
      x: Math.round(x),
      y: Math.round(y),
      radius,
    });

    for (const c of this.crates) {
      if (c.destroyed) continue;
      const cx = c.x + c.w / 2;
      const cy = c.y + c.h / 2;
      const d = dist(x, y, cx, cy);
      if (d <= radius + c.w / 2) {
        this._damageCrate(c, maxDamage);
      }
    }

    const attacker = this.troopers.get(ownerId) || null;
    const friendlyProtected = this.mode === MODES.COOP || this.isTeamMode();
    for (const target of this.troopers.values()) {
      if (target.dead || target.invulnTimer > 0) continue;
      if (friendlyProtected && target.team === ownerTeam && target.id !== ownerId) continue;

      const d = dist(x, y, target.x, target.y);
      if (d <= radius) {
        const falloff = 1 - (d / radius) * 0.65;
        const dmg = Math.round(maxDamage * falloff);
        const angle = Math.atan2(target.y - y, target.x - x);
        target.vx += Math.cos(angle) * 420 * falloff;
        target.vy += Math.sin(angle) * 420 * falloff - 160;
        this._applyDamage(target, dmg, attacker, weaponId, d);
      }
    }
  }

  _applyDamage(target, amount, attacker, weaponId, shotDist) {
    if (target.dead || amount <= 0) return;
    target.hp = Math.max(0, target.hp - amount);

    if (attacker && attacker.id !== target.id) {
      attacker.damageDealt += amount;
      target.damageContrib.set(attacker.id, {
        amount: (target.damageContrib.get(attacker.id)?.amount || 0) + amount,
        time: this.matchTime,
      });
    }

    this.pendingEvents.push({
      type: 'hit',
      x: Math.round(target.x),
      y: Math.round(target.y - 20),
      damage: Math.round(amount),
      attackerId: attacker ? attacker.id : null,
      targetId: target.id,
    });

    if (target.hp <= 0) {
      this._handleKill(target, attacker, weaponId, shotDist);
    }
  }

  _handleKill(victim, attacker, weaponId, shotDist) {
    victim.dead = true;
    victim.deaths++;
    victim.streak = 0;
    victim.respawnTimer =
      this.mode === MODES.FRAG_RACE || this.mode === MODES.ARMS_RACE
        ? FRAG_RACE_RESPAWN_TIME
        : RESPAWN_TIME;

    for (const [contribId, info] of victim.damageContrib.entries()) {
      if (attacker && contribId === attacker.id) continue;
      if (this.matchTime - info.time <= 6 && info.amount >= 20) {
        const assister = this.troopers.get(contribId);
        if (assister && assister.team !== victim.team) {
          assister.assists++;
          assister.score += SCORE_RULES.ASSIST;
          if (this.mode === MODES.COOP && !assister.isBot) {
            this.teamScore += SCORE_RULES.ASSIST;
          }
        }
      }
    }

    let points = 0;
    if (attacker && attacker.id !== victim.id && attacker.team !== victim.team) {
      attacker.kills++;
      attacker.streak++;
      if (attacker.streak > attacker.bestStreak) {
        attacker.bestStreak = attacker.streak;
      }

      if (this.mode === MODES.COOP) {
        points = victim.botTier === 'heavy' ? SCORE_RULES.HEAVY_BOT_KILL : SCORE_RULES.BOT_KILL;
      } else {
        points = SCORE_RULES.KILL;
      }

      if (attacker.streak >= 3) points += SCORE_RULES.STREAK_BONUS;
      if (weaponId === 'grenade') points += SCORE_RULES.GRENADE_BONUS;
      if (weaponId === 'melee') points += SCORE_RULES.MELEE_BONUS;
      if (shotDist >= 620) points += SCORE_RULES.LONGSHOT_BONUS;

      // Rapid multi-kill & Rampage medals
      if (this.matchTime - attacker.lastKillTime <= 4.5) {
        attacker.multiKillCount++;
      } else {
        attacker.multiKillCount = 1;
      }
      attacker.lastKillTime = this.matchTime;

      let medal = null;
      let medalBonus = 0;
      if (attacker.multiKillCount === 2) {
        medal = 'DOUBLE KILL';
        medalBonus = 25;
      } else if (attacker.multiKillCount === 3) {
        medal = 'TRIPLE KILL';
        medalBonus = 50;
      } else if (attacker.multiKillCount >= 4) {
        medal = 'MEGA KILL';
        medalBonus = 75;
      } else if (attacker.streak === 5) {
        medal = 'RAMPAGE';
        medalBonus = 50;
      }
      if (medal) {
        points += medalBonus;
        this.pendingEvents.push({
          type: 'medal',
          trooperId: attacker.id,
          name: attacker.name,
          medal,
          bonus: medalBonus,
        });
      }

      attacker.score += points;
      if (this.mode === MODES.COOP && !attacker.isBot) {
        this.teamScore += points;
      } else if (this.isTeamMode()) {
        if (attacker.team === 'alpha') {
          this.teamAlphaKills++;
          this.teamAlphaScore += points;
        } else if (attacker.team === 'bravo') {
          this.teamBravoKills++;
          this.teamBravoScore += points;
        }
      }
    } else if (attacker && attacker.id === victim.id) {
      victim.score = Math.max(0, victim.score - 25);
    }

    this.pendingEvents.push({
      type: 'kill',
      killerId: attacker ? attacker.id : null,
      killerName: attacker ? attacker.name : 'World',
      victimId: victim.id,
      victimName: victim.name,
      weaponId,
      points,
      streak: attacker ? attacker.streak : 0,
      x: Math.round(victim.x),
      y: Math.round(victim.y),
    });

    if (this.mode === MODES.ARMS_RACE && attacker && attacker.id !== victim.id) {
      this._advanceArmsRace(attacker);
    } else if (this.isTeamMode()) {
      if (this.teamAlphaKills >= this.targetKills || this.teamBravoKills >= this.targetKills) {
        this._finishTeamMatch();
      }
    } else if (
      (this.mode === MODES.DEATHMATCH || this.mode === MODES.FRAG_RACE) &&
      attacker &&
      attacker.kills >= this.targetKills
    ) {
      this._finishDeathmatch();
    }
  }

  _advanceArmsRace(attacker) {
    if (attacker.dead) return;
    const currentTier = ARMS_RACE_LADDER[attacker.armsTier];
    if (!currentTier) return;

    attacker.armsKillsInTier++;
    if (attacker.armsKillsInTier >= currentTier.killsRequired) {
      if (attacker.armsTier >= ARMS_RACE_LADDER.length - 1) {
        this._finishArmsRace(attacker);
        return;
      }
      attacker.armsTier++;
      attacker.armsKillsInTier = 0;
      attacker.score += SCORE_RULES.TIER_UP_BONUS;
      attacker.hp = Math.min(attacker.maxHp, attacker.hp + 25);
      const nextDef = ARMS_RACE_LADDER[attacker.armsTier];
      attacker.weapons = [createWeaponState(nextDef.weaponId), null];
      attacker.activeSlot = 0;
      attacker.reloadTimer = 0;

      this.pendingEvents.push({
        type: 'tier_up',
        trooperId: attacker.id,
        name: attacker.name,
        tier: attacker.armsTier + 1,
        totalTiers: ARMS_RACE_LADDER.length,
        weaponId: nextDef.weaponId,
        label: nextDef.label,
      });
    }
  }

  _finishArmsRace(winnerTrooper) {
    this.status = 'gameover';
    let top = winnerTrooper;
    if (!top) {
      const sorted = Array.from(this.troopers.values()).sort(
        (a, b) =>
          b.armsTier - a.armsTier ||
          b.armsKillsInTier - a.armsKillsInTier ||
          b.kills - a.kills ||
          b.score - a.score
      );
      top = sorted[0] || null;
    }
    this.winner = top
      ? { id: top.id, name: top.name, kills: top.kills, score: top.score, tier: top.armsTier + 1 }
      : null;
    this.victory = true;
    this.pendingEvents.push({ type: 'gameover', winner: this.winner });
  }

  _finishTeamMatch() {
    this.status = 'gameover';
    const alphaWins =
      this.teamAlphaKills > this.teamBravoKills ||
      (this.teamAlphaKills === this.teamBravoKills && this.teamAlphaScore >= this.teamBravoScore);
    this.winner = alphaWins
      ? { id: 'alpha', name: 'TEAM ALPHA (ORANGE)', kills: this.teamAlphaKills, score: this.teamAlphaScore }
      : { id: 'bravo', name: 'TEAM BRAVO (CREAM)', kills: this.teamBravoKills, score: this.teamBravoScore };
    this.victory = true;
    this.pendingEvents.push({ type: 'gameover', winner: this.winner });
  }

  _finishDeathmatch() {
    this.status = 'gameover';
    const sorted = Array.from(this.troopers.values()).sort(
      (a, b) => b.kills - a.kills || b.score - a.score || a.deaths - b.deaths
    );
    const top = sorted[0] || null;
    this.winner = top ? { id: top.id, name: top.name, kills: top.kills, score: top.score } : null;
    this.victory = true;
    this.pendingEvents.push({ type: 'gameover', winner: this.winner });
  }

  _updatePickups(dt) {
    for (const pk of this.pickups) {
      if (!pk.active) {
        pk.respawnTimer -= dt;
        if (pk.respawnTimer <= 0) {
          pk.active = true;
          this._pickupsDirty = true;
          if (pk.type === 'weapon') {
            pk.weaponId = PICKUP_WEAPONS[Math.floor(Math.random() * PICKUP_WEAPONS.length)];
          }
        }
      }
    }
  }

  _checkTrooperPickups(trooper) {
    if (trooper.isBot && this.mode === MODES.COOP) return;
    for (const pk of this.pickups) {
      if (!pk.active) continue;
      if (pk.type === 'weapon' && this.mode === MODES.ARMS_RACE) continue;
      if (dist(trooper.x, trooper.y, pk.x, pk.y) <= 36) {
        let taken = false;
        if (pk.type === 'medkit' && trooper.hp < trooper.maxHp) {
          trooper.hp = Math.min(trooper.maxHp, trooper.hp + 50);
          taken = true;
        } else if (pk.type === 'fuel' && trooper.fuel < JETPACK_MAX_FUEL) {
          trooper.fuel = JETPACK_MAX_FUEL;
          taken = true;
        } else if (pk.type === 'grenade' && trooper.grenades < 5) {
          trooper.grenades = Math.min(5, trooper.grenades + 2);
          taken = true;
        } else if (pk.type === 'weapon') {
          const wId = pk.weaponId || 'shotgun';
          const existingIdx = trooper.weapons.findIndex((w) => w && w.id === wId);
          if (existingIdx !== -1) {
            const def = WEAPONS[wId];
            trooper.weapons[existingIdx].reserve = Math.min(
              def.reserveMax,
              trooper.weapons[existingIdx].reserve + def.clipSize * 2
            );
          } else {
            trooper.weapons[trooper.activeSlot] = createWeaponState(wId);
            trooper.reloadTimer = 0;
          }
          taken = true;
        }

        if (taken) {
          pk.active = false;
          pk.respawnTimer = this.mode === MODES.FRAG_RACE ? 8 : pk.type === 'weapon' ? 14 : 11;
          pk.maxRespawn = pk.respawnTimer;
          this._pickupsDirty = true;
          this.pendingEvents.push({
            type: 'pickup',
            trooperId: trooper.id,
            pickupType: pk.type,
            weaponId: pk.weaponId,
            x: pk.x,
            y: pk.y,
          });
        }
      }
    }
  }

  _startNextWave() {
    this.wave++;
    const humanCount = Math.max(1, this.humans.size);
    const total = 3 + this.wave * 2 + (humanCount - 1) * 2;
    this.enemiesToSpawn = [];
    for (let i = 0; i < total; i++) {
      let tier = 'scout';
      const roll = Math.random();
      if (this.wave >= 3 && roll < 0.22) {
        tier = 'heavy';
      } else if (this.wave >= 2 && roll < 0.45) {
        tier = 'sniper';
      } else if (roll < 0.72) {
        tier = 'rifle';
      }
      this.enemiesToSpawn.push(tier);
    }
    this.enemySpawnTimer = 0.8;
    this.pendingEvents.push({ type: 'wave_start', wave: this.wave, count: total });
  }

  _countRemainingRaiders() {
    let alive = 0;
    for (const t of this.troopers.values()) {
      if (t.isBot && !t.dead) alive++;
    }
    return alive + this.enemiesToSpawn.length;
  }

  _updateCoopWaves(dt) {
    if (this.waveCooldown > 0) {
      this.waveCooldown -= dt;
      if (this.waveCooldown <= 0) {
        this._startNextWave();
      }
      return;
    }

    if (this.enemiesToSpawn.length > 0) {
      this.enemySpawnTimer -= dt;
      if (this.enemySpawnTimer <= 0) {
        const tier = this.enemiesToSpawn.shift();
        const labelMap = {
          scout: 'Raider Scout',
          rifle: 'Raider Trooper',
          sniper: 'Raider Sniper',
          heavy: 'Iron Juggernaut',
        };
        const botId = uid('raider');
        const bot = this._createTrooper({
          id: botId,
          name: labelMap[tier] || 'Raider',
          isBot: true,
          botTier: tier,
          colorIndex: tier === 'heavy' ? 3 : 5,
          team: 'raiders',
        });
        this._spawnTrooper(bot, true);
        this.troopers.set(botId, bot);
        this._rosterDirty = true;
        this.enemySpawnTimer = Math.max(0.55, 1.4 - this.wave * 0.12);
      }
      return;
    }

    if (this._countRemainingRaiders() === 0) {
      this.teamScore += SCORE_RULES.WAVE_CLEAR;
      this.teamLives = Math.min(10, this.teamLives + 2);
      for (const t of this.troopers.values()) {
        if (!t.isBot) {
          t.score += 100;
          if (!t.dead) {
            t.hp = Math.min(t.maxHp, t.hp + 35);
          } else if (this.teamLives > 0) {
            this.teamLives--;
            this._spawnTrooper(t, false);
          }
        }
      }

      if (this.wave >= COOP_TARGET_WAVES) {
        this.status = 'gameover';
        this.victory = true;
        this.pendingEvents.push({ type: 'gameover', victory: true, wave: this.wave });
      } else {
        this.waveCooldown = 3.2;
        this.pendingEvents.push({ type: 'wave_clear', wave: this.wave });
      }
    }
  }

  _computeBotInput(bot, map, dt, activePlatforms = map.platforms) {
    const ai = bot.aiState;
    ai.strafeTimer -= dt;
    if (ai.strafeTimer <= 0) {
      ai.strafeTimer = 0.8 + Math.random() * 1.4;
      ai.strafeDir = Math.random() < 0.5 ? -1 : 1;
    }

    let nearest = null;
    let nearestDist = Infinity;
    for (const other of this.troopers.values()) {
      if (other.dead || other.team === bot.team) continue;
      const d = dist(bot.x, bot.y, other.x, other.y);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = other;
      }
    }

    if (!nearest) {
      return this._defaultInput();
    }

    const dx = nearest.x - bot.x;
    const dy = nearest.y - bot.y;
    const targetAngle = Math.atan2(dy, dx);
    const jitter = bot.botTier === 'sniper' ? 0.04 : 0.11;
    const aimAngle = targetAngle + Math.sin(this.matchTime * 3 + bot.x * 0.01) * jitter;

    const blocked = raycastPlatforms(
      bot.x,
      bot.y + PLAYER_EYE_OFFSET_Y,
      nearest.x,
      nearest.y + PLAYER_EYE_OFFSET_Y,
      activePlatforms,
      true
    );
    const hasLOS = blocked === null;

    const isKnife = bot.weapons[0]?.id === 'melee';
    let left = false;
    let right = false;
    const preferredDist = isKnife ? 26 : bot.botTier === 'sniper' ? 520 : bot.botTier === 'heavy' ? 220 : 280;

    if (nearestDist > preferredDist + 60) {
      left = dx < 0;
      right = dx > 0;
    } else if (!isKnife && nearestDist < preferredDist - 80) {
      left = dx > 0;
      right = dx < 0;
    } else {
      left = ai.strafeDir < 0;
      right = ai.strafeDir > 0;
    }

    const ceilingBlocked =
      raycastPlatforms(bot.x, bot.y - 10, bot.x, bot.y - 56, map.platforms, true) !== null;

    let up = false;
    if (!ceilingBlocked) {
      if (dy < -70 && bot.fuel > 20) {
        up = true;
      } else if (!hasLOS && bot.fuel > 35 && Math.sin(this.matchTime * 2.4 + bot.y) > 0.3) {
        up = true;
      } else if (bot.y > map.height - 160 && bot.fuel > 40) {
        up = Math.random() < 0.35;
      }
    } else if (dy < -40) {
      left = ai.strafeDir < 0;
      right = ai.strafeDir > 0;
    }

    const down = dy > 140 && bot.grounded && Math.random() < 0.08;
    const shoot = isKnife
      ? hasLOS && nearestDist < 72
      : hasLOS && nearestDist < (bot.botTier === 'sniper' ? 1200 : 860);
    const activeW = bot.weapons[bot.activeSlot];
    const activeDef = activeW && WEAPONS[activeW.id];
    const reload = Boolean(
      !hasLOS &&
      activeW &&
      activeDef &&
      !activeDef.isMeleeOnly &&
      activeW.ammo < activeDef.clipSize * 0.4 &&
      activeW.reserve > 0
    );
    const throwGrenade =
      this.mode !== MODES.COOP &&
      bot.grenades > 0 &&
      hasLOS &&
      nearestDist < 380 &&
      Math.random() < 0.008;

    return {
      left,
      right,
      up,
      down,
      jump: up,
      shoot,
      aimAngle,
      reload,
      throwGrenade,
      switchWeapon: false,
      melee: hasLOS && nearestDist < 54 && Math.random() < 0.18,
    };
  }
}
