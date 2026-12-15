export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 15;

export const WORLD_GRAVITY = 1280;
export const MAX_FALL_SPEED = 860;
export const PLAYER_MOVE_SPEED = 315;
export const PLAYER_AIR_ACCEL = 1650;
export const PLAYER_GROUND_ACCEL = 2600;
export const PLAYER_JUMP_IMPULSE = -450;
export const JETPACK_THRUST = 1920;
export const JETPACK_MAX_FUEL = 100;
export const JETPACK_BURN_RATE = 42;
export const JETPACK_RECHARGE_GROUND = 48;
export const JETPACK_RECHARGE_AIR = 16;
export const JETPACK_AIR_DELAY = 0.65;

export const PLAYER_WIDTH = 30;
export const PLAYER_HEIGHT = 48;
export const PLAYER_EYE_OFFSET_Y = -10;
export const PLAYER_MAX_HP = 100;
export const RESPAWN_TIME = 3.0;
export const FRAG_RACE_RESPAWN_TIME = 1.8;
export const SPAWN_INVULN_TIME = 1.6;

export const GRENADE_FUSE = 1.65;
export const GRENADE_THROW_SPEED = 660;
export const GRENADE_RADIUS = 135;
export const GRENADE_DAMAGE = 92;

export const MELEE_RANGE = 56;
export const MELEE_DAMAGE = 48;
export const MELEE_COOLDOWN = 0.55;

export const MODES = {
  DEATHMATCH: 'deathmatch',
  FRAG_RACE: 'frag_race',
  ARMS_RACE: 'arms_race',
  TEAM_2V2: 'team_2v2',
  TEAM_3V3: 'team_3v3',
  COOP: 'coop',
};

export const SCORE_RULES = {
  KILL: 100,
  ASSIST: 35,
  STREAK_BONUS: 25,
  GRENADE_BONUS: 30,
  LONGSHOT_BONUS: 25,
  MELEE_BONUS: 40,
  TIER_UP_BONUS: 75,
  BOT_KILL: 60,
  HEAVY_BOT_KILL: 120,
  WAVE_CLEAR: 250,
  DEATH_PENALTY: 0,
};

export const DEATHMATCH_TARGET_KILLS = 15;
export const FRAG_RACE_TARGET_KILLS = 30;
export const TEAM_2V2_TARGET_KILLS = 20;
export const TEAM_3V3_TARGET_KILLS = 30;
export const DEATHMATCH_TIME_LIMIT = 180;

export const COOP_MAX_TEAM_LIVES = 8;

export const ARMS_RACE_LADDER = [
  { weaponId: 'smg', killsRequired: 2, label: 'Viper SMG' },
  { weaponId: 'rifle', killsRequired: 2, label: 'Vanguard AR' },
  { weaponId: 'shotgun', killsRequired: 2, label: 'Breacher SG' },
  { weaponId: 'sniper', killsRequired: 2, label: 'Longshot Rail' },
  { weaponId: 'bazooka', killsRequired: 2, label: 'Titan Launcher' },
  { weaponId: 'melee', killsRequired: 1, label: 'Combat Knife (Final)' },
];

// Jet Black, Warm Cream, Signal Orange, Charcoal & Terracotta palette (zero blue)
export const TROOPER_COLORS = [
  { name: 'Signal Orange', body: '#ff6a1a', dark: '#b44008', visor: '#fcf9f2' },
  { name: 'Warm Cream', body: '#f5efe6', dark: '#8c8376', visor: '#ff6a1a' },
  { name: 'Jet Obsidian', body: '#262423', dark: '#111010', visor: '#fbbf24' },
  { name: 'Burnt Amber', body: '#d97706', dark: '#78350f', visor: '#fef3c7' },
  { name: 'Terracotta', body: '#c2410c', dark: '#7c2d12', visor: '#fed7aa' },
  { name: 'Crimson', body: '#dc2626', dark: '#7f1d1d', visor: '#fef08a' },
  { name: 'Sandstone', body: '#d6ccb8', dark: '#6e6559', visor: '#ea580c' },
  { name: 'Graphite', body: '#44403c', dark: '#1c1917', visor: '#ff823d' },
];
