# Outpost Skirmish

A desktop browser 2D jetpack arena multiplayer playtest built with zero external runtime dependencies (Node.js HTTP/WebSocket backend + HTML5 Canvas client).

## Features

- **Multiplayer & AI Bots**: Invite-only private rooms by default (`?room=CODE` direct join flow) with optional public room listing, disconnect/rejoin grace window, and live latency (`ping`/`pong`) readout.
- **Game Modes**:
  - **Deathmatch (FFA)** *(featured default)*
  - **Frag Race** (first to 30 kills, fast respawns)
  - **Arms Race** (6-tier weapon progression ending on melee knife)
  - **2v2 & 3v3 Squads** (Alpha vs Bravo team combat)
  - **Co-op Waves** (team survival against Raider waves)
- **Low-Bandwidth Networking**: Fixed `30 Hz` server simulation with `15 Hz` compact delta-hydrated snapshots and dirty-flagged pickups/crates/roster updates.
- **Public Server Guardrails**: Concurrent room cap, per-IP connection cap, idle lobby expiration, WebSocket message rate limiting, and 16 KB frame cap.

## Desktop Controls

| Action | Input |
| --- | --- |
| Move / Drop | `A` `D` / `S` |
| Aim & Shoot | Mouse + Left Click |
| Jetpack / Jump | `W` or `Space` |
| Reload | `R` |
| Switch Weapon | `Q` |
| Frag Grenade | `G` or Right Click |
| Melee Strike | `F` |
| Scoreboard | `Tab` |

## Run Locally

Requires Node.js 24+ (zero `npm install` packages needed).

```bash
npm start
# Server listens on http://localhost:3000
```

Run tests:

```bash
npm test
```

## Deploy on Render (Free Tier)

This repository includes [render.yaml](render.yaml) preconfigured for:

- **Plan**: `free`
- **Region**: `singapore`
- **Start Command**: `npm start`
- **Health Check**: `/api/health`
- **Guardrail Env Vars**:
  - `MAX_ROOMS=40`
  - `MAX_CONN_PER_IP=8`
  - `LOBBY_IDLE_MS=900000`
  - `MAX_WS_MSG_PER_SEC=50`
