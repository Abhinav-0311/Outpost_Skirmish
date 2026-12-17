import { TROOPER_COLORS, PLAYER_EYE_OFFSET_Y } from '/shared/constants.js';
import { getMap } from '/shared/maps.js';
import { WEAPONS } from '/shared/weapons.js';
import { StylizedAssetBank } from './assets.js';

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.assets = new StylizedAssetBank();

    this.camX = 600;
    this.camY = 500;
    this.shake = 0;
    this.hitmarkerTimer = 0;
    this.hitmarkerKill = false;
    this.damageFlash = 0;

    this.particles = [];
    this.floatingTexts = [];
    this.muzzleFlashes = [];
    this.shockwaves = [];
    this.slashes = [];
    this.ambientDust = Array.from({ length: 48 }, () => ({
      x: Math.random() * 2400,
      y: Math.random() * 1300,
      r: 1 + Math.random() * 2,
      vx: -12 - Math.random() * 18,
      vy: -6 + Math.random() * 12,
      alpha: 0.15 + Math.random() * 0.3,
    }));

    this.interpTroopers = new Map();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewW = w;
    this.viewH = h;
  }

  addShake(amount) {
    this.shake = Math.min(22, this.shake + amount);
  }

  triggerHitmarker(isKill = false) {
    this.hitmarkerTimer = isKill ? 0.24 : 0.14;
    this.hitmarkerKill = isKill;
  }

  triggerDamageFlash() {
    this.damageFlash = 0.42;
  }

  spawnDeathFX(x, y) {
    this.addShake(10);
    const colors = ['#ff6a1a', '#fcf9f2', '#ef4444', '#292623'];
    for (let i = 0; i < 18; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 80 + Math.random() * 240;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        gravity: 480,
        size: 3.5 + Math.random() * 4.5,
        color: colors[i % colors.length],
        life: 0.4 + Math.random() * 0.25,
        maxLife: 0.65,
      });
    }
  }

  spawnSlashFX(x, y, angle) {
    this.slashes.push({
      x,
      y,
      angle,
      life: 0.18,
      maxLife: 0.18,
    });
  }

  spawnCrateBreakFX(x, y) {
    this.addShake(5);
    const colors = ['#9a4316', '#7c3410', '#d6ccb8', '#292623'];
    for (let i = 0; i < 14; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 190;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 90,
        gravity: 540,
        size: 4 + Math.random() * 4,
        color: colors[i % colors.length],
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
      });
    }
  }

  spawnJumpPadFX(x, y) {
    for (let i = 0; i < 10; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 44,
        y: y - 4,
        vx: (Math.random() - 0.5) * 60,
        vy: -160 - Math.random() * 180,
        gravity: 60,
        size: 3 + Math.random() * 3,
        color: i % 2 === 0 ? '#ff6a1a' : '#fcf9f2',
        life: 0.28 + Math.random() * 0.16,
        maxLife: 0.44,
      });
    }
  }

  spawnShootFX(ev) {
    const weapon = WEAPONS[ev.weaponId] || WEAPONS.rifle;
    this.muzzleFlashes.push({
      x: ev.x,
      y: ev.y,
      angle: ev.angle,
      color: weapon.color,
      life: 0.075,
      maxLife: 0.075,
      size: ev.weaponId === 'bazooka' ? 22 : ev.weaponId === 'shotgun' ? 18 : 13,
    });

    // Eject brass shell casing
    if (ev.weaponId !== 'bazooka') {
      const backAngle = ev.angle + (Math.cos(ev.angle) >= 0 ? -2.1 : 2.1);
      this.particles.push({
        x: ev.x - Math.cos(ev.angle) * 14,
        y: ev.y - Math.sin(ev.angle) * 14,
        vx: Math.cos(backAngle) * (90 + Math.random() * 60),
        vy: Math.sin(backAngle) * (90 + Math.random() * 60) - 90,
        gravity: 560,
        size: 3,
        color: '#fbbf24',
        life: 0.55,
        maxLife: 0.55,
      });
    }
  }

  spawnExplosionFX(x, y, radius) {
    this.addShake(14);
    this.shockwaves.push({
      x,
      y,
      radius: 12,
      maxRadius: radius * 1.15,
      life: 0.32,
      maxLife: 0.32,
    });

    for (let i = 0; i < 28; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 80 + Math.random() * 340;
      const colors = ['#fef08a', '#fb923c', '#ef4444', '#475569'];
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 40,
        gravity: 220,
        size: 5 + Math.random() * 9,
        color: colors[i % colors.length],
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
      });
    }
  }

  spawnImpactFX(x, y, color) {
    for (let i = 0; i < 6; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 140;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        gravity: 340,
        size: 2.5 + Math.random() * 2.5,
        color: color || '#fde047',
        life: 0.22 + Math.random() * 0.14,
        maxLife: 0.36,
      });
    }
  }

  spawnBloodOrSparkFX(x, y, color = '#f87171') {
    for (let i = 0; i < 8; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 180;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 30,
        gravity: 420,
        size: 3 + Math.random() * 3,
        color,
        life: 0.28 + Math.random() * 0.18,
        maxLife: 0.46,
      });
    }
  }

  spawnFloatingText(x, y, text, color = '#ffffff', size = 14) {
    this.floatingTexts.push({
      x,
      y,
      vy: -55,
      text,
      color,
      size,
      life: 0.85,
      maxLife: 0.85,
    });
  }

  render(snapshot, localPlayerId, mouseScreen, dt, timeNow, spectateIndex = 0, deathInfo = null) {
    if (!snapshot) return;
    const ctx = this.ctx;
    this.assets.ensureBuilt(ctx);
    const map = getMap(snapshot.mapId);

    // Update local FX
    this._updateFX(dt, map);
    this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.4);

    const me = snapshot.troopers.find((t) => t.id === localPlayerId) || null;
    const livingOthers = snapshot.troopers.filter((t) => !t.dead && t.id !== localPlayerId);
    const spectateTarget =
      livingOthers.length > 0
        ? livingOthers[((spectateIndex % livingOthers.length) + livingOthers.length) % livingOthers.length]
        : null;

    // Hold camera on death spot / killer briefly (0.85s) before smoothly panning to spectator
    let camTarget = me && !me.dead ? me : null;
    if (!camTarget && deathInfo && performance.now() - deathInfo.time < 850) {
      const killer = deathInfo.killerId
        ? snapshot.troopers.find((t) => t.id === deathInfo.killerId && !t.dead)
        : null;
      camTarget = killer || { x: deathInfo.x, y: deathInfo.y };
    }
    if (!camTarget) {
      camTarget = spectateTarget || me || snapshot.troopers[0];
    }

    if (camTarget) {
      const lookX = me && !me.dead ? ((mouseScreen.x - this.viewW / 2) / this.viewW) * 240 : 0;
      const lookY = me && !me.dead ? ((mouseScreen.y - this.viewH / 2) / this.viewH) * 160 : 0;
      const targetCamX = camTarget.x + lookX - this.viewW / 2;
      const targetCamY = camTarget.y + lookY - this.viewH / 2;
      const smooth = 1 - Math.exp(-(me && !me.dead ? 10 : 5) * dt);
      this.camX += (targetCamX - this.camX) * smooth;
      this.camY += (targetCamY - this.camY) * smooth;
    }

    this.camX = Math.max(-40, Math.min(map.width - this.viewW + 40, this.camX));
    this.camY = Math.max(-40, Math.min(map.height - this.viewH + 40, this.camY));

    const shakeX = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;
    const shakeY = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;
    this.shake = Math.max(0, this.shake - dt * 36);

    ctx.clearRect(0, 0, this.viewW, this.viewH);

    // 1. Parallax Backdrop
    this._drawParallaxBackground(ctx, map, timeNow);

    // 2. World Space
    ctx.save();
    ctx.translate(-this.camX + shakeX, -this.camY + shakeY);

    this._drawAmbientDust(ctx, map);
    this._drawPlatforms(ctx, map);
    this._drawDestructibles(ctx, snapshot.crates || []);
    this._drawJumpPads(ctx, map, timeNow);
    this._drawPickups(ctx, snapshot.pickups, timeNow);
    this._drawGrenades(ctx, snapshot.grenades, timeNow);
    this._drawProjectiles(ctx, snapshot.projectiles);
    this._drawTroopers(ctx, snapshot.troopers, localPlayerId, dt, timeNow);
    this._drawFX(ctx);

    ctx.restore();

    // 3. Damage / Death Edge Vignette
    this._drawScreenVignette(ctx, Boolean(me && me.dead));

    // 4. Tactical Minimap Radar
    this._drawMinimap(ctx, snapshot, map, localPlayerId);

    // 5. Custom Stylized Crosshair (only while alive)
    if (!me || !me.dead) {
      this._drawCrosshair(ctx, mouseScreen, me);
    }
  }

  _updateFX(dt, map) {
    for (const d of this.ambientDust) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.x < 0) d.x = map.width;
      if (d.y < 0) d.y = map.height;
      if (d.y > map.height) d.y = 0;
    }

    this.particles = this.particles.filter((p) => {
      p.life -= dt;
      p.vy += (p.gravity || 0) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      return p.life > 0;
    });

    this.floatingTexts = this.floatingTexts.filter((f) => {
      f.life -= dt;
      f.y += f.vy * dt;
      return f.life > 0;
    });

    this.muzzleFlashes = this.muzzleFlashes.filter((m) => {
      m.life -= dt;
      return m.life > 0;
    });

    this.shockwaves = this.shockwaves.filter((s) => {
      s.life -= dt;
      const t = 1 - s.life / s.maxLife;
      s.radius = 12 + (s.maxRadius - 12) * t;
      return s.life > 0;
    });

    this.slashes = this.slashes.filter((sl) => {
      sl.life -= dt;
      return sl.life > 0;
    });
  }

  _drawParallaxBackground(ctx, map, timeNow) {
    const theme = map.theme;
    const grad = ctx.createLinearGradient(0, 0, 0, this.viewH);
    grad.addColorStop(0, theme.skyTop);
    grad.addColorStop(0.55, theme.skyMid);
    grad.addColorStop(1, theme.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // Subtle atmospheric searchlight beams
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = theme.accent;
    for (let i = 0; i < 3; i++) {
      const bx = ((i * 520 + 200 - this.camX * 0.15) % (this.viewW + 400)) - 200;
      const sway = Math.sin(timeNow * 0.5 + i * 2.1) * 140;
      ctx.beginPath();
      ctx.moveTo(bx, this.viewH);
      ctx.lineTo(bx + sway - 120, 0);
      ctx.lineTo(bx + sway + 120, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Far mountains / city silhouettes
    this._drawSilhouetteRange(ctx, theme.mountainFar, 0.18, 0.68, 120, 42);
    this._drawSilhouetteRange(ctx, theme.mountainNear, 0.34, 0.78, 95, 75);
  }

  _drawSilhouetteRange(ctx, color, parallax, baseFrac, amp, seed) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, this.viewH);
    const offset = this.camX * parallax;
    const step = 110;
    for (let x = -step; x <= this.viewW + step; x += step) {
      const wx = Math.floor((x + offset) / step);
      const h =
        this.viewH * baseFrac -
        Math.abs(Math.sin(wx * 0.7 + seed)) * amp -
        (Math.cos(wx * 1.3 + seed) * 0.5 + 0.5) * (amp * 0.5);
      ctx.lineTo(x - (offset % step), h);
    }
    ctx.lineTo(this.viewW, this.viewH);
    ctx.closePath();
    ctx.fill();
  }

  _drawAmbientDust(ctx, map) {
    ctx.fillStyle = map.theme.ambientDust;
    for (const d of this.ambientDust) {
      ctx.globalAlpha = d.alpha;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  _drawPlatforms(ctx, map) {
    for (const p of map.platforms) {
      if (p.oneWay) {
        // Stylized suspended steel catwalk bridge
        ctx.fillStyle = '#141312';
        ctx.fillRect(p.x, p.y, p.w, p.h);

        ctx.fillStyle = '#383430';
        ctx.fillRect(p.x + 2, p.y + 2, p.w - 4, 6);

        // Truss crossbars
        ctx.strokeStyle = '#6e6559';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let tx = p.x; tx < p.x + p.w - 18; tx += 22) {
          ctx.moveTo(tx, p.y + p.h - 2);
          ctx.lineTo(tx + 11, p.y + 8);
          ctx.lineTo(tx + 22, p.y + p.h - 2);
        }
        ctx.stroke();

        // Top hazard accent edge
        ctx.fillStyle = map.theme.accent;
        ctx.fillRect(p.x, p.y, p.w, 2.5);
        continue;
      }

      const pat = this.assets.patterns[p.style] || this.assets.patterns.concrete;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, p.w, p.h);

      // Cel-shaded top highlight & dark ink border
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(0, 0, p.w, 4);
      ctx.strokeStyle = '#0b0b0c';
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 0, p.w, p.h);
      ctx.restore();
    }
  }

  _drawDestructibles(ctx, crates) {
    const pat = this.assets.patterns.crate;
    for (const c of crates) {
      if (c.destroyed) continue;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, c.w, c.h);
      ctx.strokeStyle = '#0b0b0c';
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 0, c.w, c.h);

      const dmgRatio = 1 - c.hp / c.maxHp;
      if (dmgRatio > 0.1) {
        // Damage cracks + subtle health bar
        ctx.strokeStyle = '#111010';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(c.w * 0.25, c.h * 0.2);
        ctx.lineTo(c.w * 0.5, c.h * 0.45);
        ctx.lineTo(c.w * 0.72, c.h * 0.35);
        if (dmgRatio > 0.5) {
          ctx.moveTo(c.w * 0.5, c.h * 0.45);
          ctx.lineTo(c.w * 0.4, c.h * 0.82);
        }
        ctx.stroke();

        ctx.fillStyle = 'rgba(11, 11, 12, 0.85)';
        ctx.fillRect(6, -9, c.w - 12, 5);
        ctx.fillStyle = '#ff6a1a';
        ctx.fillRect(6, -9, (c.w - 12) * (1 - dmgRatio), 5);
      }
      ctx.restore();
    }
  }

  _drawJumpPads(ctx, map, timeNow) {
    for (const jp of map.jumpPads) {
      ctx.save();
      ctx.translate(jp.x, jp.y);
      ctx.fillStyle = '#141416';
      ctx.strokeStyle = '#ff6a1a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(0, 0, jp.w, 14, 4);
      ctx.fill();
      ctx.stroke();

      // Pulsing orange coil & floating chevrons
      const pulse = 0.6 + Math.sin(timeNow * 7) * 0.35;
      ctx.fillStyle = `rgba(255, 106, 26, ${pulse})`;
      ctx.fillRect(6, 3, jp.w - 12, 5);

      ctx.strokeStyle = '#fcf9f2';
      ctx.lineWidth = 2;
      const lift = (timeNow * 24) % 14;
      for (let i = 0; i < 2; i++) {
        const yOff = -6 - ((lift + i * 7) % 14);
        ctx.globalAlpha = 1 - Math.abs(yOff) / 22;
        ctx.beginPath();
        ctx.moveTo(jp.w / 2 - 10, yOff + 4);
        ctx.lineTo(jp.w / 2, yOff);
        ctx.lineTo(jp.w / 2 + 10, yOff + 4);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawPickups(ctx, pickups, timeNow) {
    for (const pk of pickups) {
      // Base pedestal
      ctx.save();
      ctx.translate(pk.x, pk.y);
      ctx.fillStyle = '#141416';
      ctx.strokeStyle = '#ff6a1a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-18, 12, 36, 8, 3);
      ctx.fill();
      ctx.stroke();

      if (!pk.active) {
        // Respawn progress ring + countdown seconds
        const maxR = pk.maxRespawn || 14;
        const frac = Math.max(0, Math.min(1, 1 - (pk.respawnTimer || 0) / maxR));
        ctx.strokeStyle = 'rgba(245, 239, 230, 0.2)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, -4, 11, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#ff6a1a';
        ctx.beginPath();
        ctx.arc(0, -4, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();

        ctx.font = '700 9px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#a8a095';
        ctx.fillText(`${Math.ceil(pk.respawnTimer || 0)}`, 0, -1);
        ctx.restore();
        continue;
      }

      const bob = Math.sin(timeNow * 4 + pk.x * 0.02) * 5;
      // Glow aura
      const auraColor =
        pk.type === 'medkit'
          ? 'rgba(239, 68, 68, 0.28)'
          : pk.type === 'fuel'
          ? 'rgba(255, 106, 26, 0.28)'
          : pk.type === 'grenade'
          ? 'rgba(245, 158, 11, 0.28)'
          : 'rgba(252, 249, 242, 0.22)';
      ctx.fillStyle = auraColor;
      ctx.beginPath();
      ctx.arc(0, -4 + bob, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(0, -4 + bob);
      if (pk.type === 'weapon') {
        const sprite = this.assets.weaponSprites[pk.weaponId || 'shotgun'];
        if (sprite) {
          ctx.drawImage(sprite, -sprite.width * 0.36, -sprite.height * 0.36, sprite.width * 0.72, sprite.height * 0.72);
        }
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fde047';
        ctx.fillText((WEAPONS[pk.weaponId]?.shortName || 'WEAPON').toUpperCase(), 0, -16);
      } else {
        const icon = this.assets.pickupIcons[pk.type];
        if (icon) ctx.drawImage(icon, -16, -16);
      }
      ctx.restore();
    }
  }

  _drawGrenades(ctx, grenades, timeNow) {
    for (const g of grenades) {
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(timeNow * 8);
      ctx.fillStyle = '#3f6212';
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Blinking fuse LED
      if (Math.sin(timeNow * 24) > 0 || g.fuse < 0.5) {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(0, -3, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawProjectiles(ctx, projectiles) {
    for (const p of projectiles) {
      const ang = Math.atan2(p.vy, p.vx);
      const speed = Math.hypot(p.vx, p.vy);
      const trailLen = p.isRocket ? 26 : Math.min(46, speed * 0.032);

      // Trail
      const grad = ctx.createLinearGradient(
        p.x - Math.cos(ang) * trailLen,
        p.y - Math.sin(ang) * trailLen,
        p.x,
        p.y
      );
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, p.color || '#fbbf24');

      ctx.strokeStyle = grad;
      ctx.lineWidth = p.isRocket ? 5 : p.radius * 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x - Math.cos(ang) * trailLen, p.y - Math.sin(ang) * trailLen);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      // Core projectile
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);
      if (p.isRocket) {
        ctx.fillStyle = '#e11d48';
        ctx.strokeStyle = '#090d16';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-10, -4.5, 18, 9, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(-11, 0, 4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawTroopers(ctx, troopers, localPlayerId, dt, timeNow) {
    for (const t of troopers) {
      if (t.dead) continue;

      // Smooth interpolation between 30Hz server snapshots
      let interp = this.interpTroopers.get(t.id);
      if (!interp) {
        interp = { x: t.x, y: t.y };
        this.interpTroopers.set(t.id, interp);
      } else {
        const distJump = Math.hypot(t.x - interp.x, t.y - interp.y);
        if (distJump > 180) {
          interp.x = t.x;
          interp.y = t.y;
        } else {
          const factor = 1 - Math.exp(-22 * dt);
          interp.x += (t.x - interp.x) * factor;
          interp.y += (t.y - interp.y) * factor;
        }
      }

      // Emit jetpack flame particles
      if (t.jetpacking && Math.random() < 0.75) {
        this.particles.push({
          x: interp.x - t.facing * 11 + (Math.random() - 0.5) * 4,
          y: interp.y + 12,
          vx: -t.facing * 35 + (Math.random() - 0.5) * 30,
          vy: 150 + Math.random() * 90,
          gravity: -40,
          size: 4 + Math.random() * 4,
          color: Math.random() < 0.5 ? '#ff6a1a' : '#fcf9f2',
          life: 0.18 + Math.random() * 0.1,
          maxLife: 0.28,
        });
      }

      const palette = TROOPER_COLORS[t.colorIndex % TROOPER_COLORS.length];
      const isMe = t.id === localPlayerId;
      const isHeavy = t.botTier === 'heavy';
      const scale = isHeavy ? 1.2 : 1.0;

      ctx.save();
      ctx.translate(interp.x, interp.y);

      if (t.invuln) {
        ctx.globalAlpha = 0.65 + Math.sin(timeNow * 22) * 0.25;
        ctx.strokeStyle = '#ff6a1a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 28 * scale, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.save();
      ctx.scale(scale, scale);

      // Ground shadow
      if (t.grounded) {
        ctx.fillStyle = 'rgba(0,0,0,0.32)';
        ctx.beginPath();
        ctx.ellipse(0, 23, 14, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Jetpack on back
      ctx.save();
      ctx.scale(t.facing, 1);
      ctx.fillStyle = '#292623';
      ctx.strokeStyle = '#0b0b0c';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(-16, -8, 9, 20, 3);
      ctx.fill();
      ctx.stroke();
      // Thruster flame cone
      if (t.jetpacking) {
        ctx.fillStyle = '#ff6a1a';
        ctx.beginPath();
        ctx.moveTo(-15, 12);
        ctx.lineTo(-11, 24 + Math.random() * 8);
        ctx.lineTo(-7, 12);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Legs (animated run cycle)
      const stride = t.grounded ? Math.sin(timeNow * 14) * Math.min(1, Math.abs(t.vx) / 220) * 7 : 4;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#090d16';
      ctx.beginPath();
      ctx.moveTo(-5, 10);
      ctx.lineTo(-6 - stride, 22);
      ctx.moveTo(5, 10);
      ctx.lineTo(6 + stride, 22);
      ctx.stroke();

      ctx.lineWidth = 2.5;
      ctx.strokeStyle = palette.dark;
      ctx.beginPath();
      ctx.moveTo(-5, 10);
      ctx.lineTo(-6 - stride, 22);
      ctx.moveTo(5, 10);
      ctx.lineTo(6 + stride, 22);
      ctx.stroke();

      // Torso armor
      ctx.fillStyle = palette.body;
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.roundRect(-11, -6, 22, 20, 6);
      ctx.fill();
      ctx.stroke();

      // Chest tactical plate
      ctx.fillStyle = palette.dark;
      ctx.fillRect(-7, -2, 14, 10);

      // Stylized Chibi Tactical Helmet
      ctx.fillStyle = palette.body;
      ctx.beginPath();
      ctx.arc(0, -14, 12.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Helmet highlight
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.arc(-3, -19, 5, 0, Math.PI * 2);
      ctx.fill();

      // Glowing Visor
      ctx.fillStyle = '#111010';
      ctx.beginPath();
      ctx.roundRect(t.facing > 0 ? -1 : -10, -18, 11, 7, 3);
      ctx.fill();
      ctx.fillStyle = palette.visor;
      ctx.beginPath();
      ctx.roundRect(t.facing > 0 ? 1 : -9, -16.5, 8, 4, 2);
      ctx.fill();

      ctx.restore(); // end scale

      // Articulated Weapon Sprite aiming at aimAngle
      ctx.save();
      ctx.translate(0, PLAYER_EYE_OFFSET_Y + 4);
      ctx.rotate(t.aimAngle);
      if (Math.cos(t.aimAngle) < 0) {
        ctx.scale(1, -1);
      }
      const wSprite = this.assets.weaponSprites[t.weaponId] || this.assets.weaponSprites.rifle;
      if (wSprite) {
        ctx.drawImage(wSprite, -10, -14);
      }
      ctx.restore();

      // Nameplate & Health Bar
      ctx.globalAlpha = 1;
      const barW = 42;
      const barY = -38 * scale;
      ctx.fillStyle = 'rgba(9, 13, 22, 0.85)';
      ctx.fillRect(-barW / 2 - 1, barY - 1, barW + 2, 7);
      const hpFrac = Math.max(0, t.hp / t.maxHp);
      ctx.fillStyle = hpFrac > 0.5 ? '#22c55e' : hpFrac > 0.25 ? '#f59e0b' : '#ef4444';
      ctx.fillRect(-barW / 2, barY, barW * hpFrac, 5);

      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090d16';
      ctx.fillText(t.name, 1, barY - 5);
      ctx.fillStyle = isMe ? '#fde047' : t.isBot && t.team === 'raiders' ? '#fca5a5' : '#f8fafc';
      ctx.fillText(t.name, 0, barY - 6);

      // Reload progress arc above player
      if (t.reloading) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, barY - 22, 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t.reloadProgress);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  _drawFX(ctx) {
    // Muzzle flashes
    for (const m of this.muzzleFlashes) {
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.rotate(m.angle);
      ctx.globalAlpha = m.life / m.maxLife;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(m.size * 0.4, 0, m.size, m.size * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.ellipse(m.size * 0.3, 0, m.size * 0.7, m.size * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Shockwaves
    for (const s of this.shockwaves) {
      ctx.save();
      ctx.globalAlpha = (s.life / s.maxLife) * 0.7;
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Crescent melee slash arcs
    for (const sl of this.slashes) {
      const t = sl.life / sl.maxLife;
      ctx.save();
      ctx.translate(sl.x, sl.y);
      ctx.rotate(sl.angle);
      ctx.globalAlpha = t;
      ctx.strokeStyle = '#fcf9f2';
      ctx.lineWidth = 5 * t;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, 26 + (1 - t) * 14, -0.95, 0.95);
      ctx.stroke();
      ctx.strokeStyle = '#ff6a1a';
      ctx.lineWidth = 2.5 * t;
      ctx.beginPath();
      ctx.arc(0, 0, 21 + (1 - t) * 12, -0.8, 0.8);
      ctx.stroke();
      ctx.restore();
    }

    // Particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating damage / score popups
    for (const f of this.floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (f.life / f.maxLife) * 1.4);
      ctx.font = `900 ${f.size}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = 4;
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }
  }

  _drawScreenVignette(ctx, isDead) {
    const strength = isDead ? Math.max(0.32, this.damageFlash) : this.damageFlash;
    if (strength <= 0.01) return;
    const r = Math.max(this.viewW, this.viewH) * 0.72;
    const grad = ctx.createRadialGradient(
      this.viewW / 2,
      this.viewH / 2,
      r * 0.35,
      this.viewW / 2,
      this.viewH / 2,
      r
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, isDead ? `rgba(11, 11, 12, ${strength})` : `rgba(220, 38, 38, ${strength * 0.7})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
  }

  _drawMinimap(ctx, snapshot, map, localPlayerId) {
    const hasTouch =
      !document.documentElement.classList.contains('touch-off') &&
      (document.documentElement.classList.contains('has-touch') ||
        window.matchMedia('(pointer: coarse)').matches);
    const isPortraitCompact = this.viewW <= 680;
    const avoidTouchZone = hasTouch || this.viewH <= 540;
    const mw = isPortraitCompact ? 104 : avoidTouchZone ? 122 : 176;
    const mh = Math.round((map.height / map.width) * mw);
    const mx = isPortraitCompact ? 10 : avoidTouchZone ? 14 : this.viewW - mw - 18;
    const my = isPortraitCompact ? 116 : avoidTouchZone ? 72 : this.viewH - mh - 18;

    ctx.save();
    ctx.translate(mx, my);
    ctx.fillStyle = 'rgba(11, 11, 12, 0.84)';
    ctx.strokeStyle = 'rgba(245, 239, 230, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(0, 0, mw, mh, 8);
    ctx.fill();
    ctx.stroke();

    const sx = mw / map.width;
    const sy = mh / map.height;

    ctx.fillStyle = 'rgba(245, 239, 230, 0.24)';
    for (const p of map.platforms) {
      ctx.fillRect(p.x * sx, p.y * sy, Math.max(2, p.w * sx), Math.max(1.5, p.h * sy));
    }

    for (const t of snapshot.troopers) {
      if (t.dead) continue;
      const isMe = t.id === localPlayerId;
      ctx.fillStyle = isMe
        ? '#fbbf24'
        : t.team === 'alpha'
        ? '#ff6a1a'
        : t.team === 'bravo'
        ? '#f5efe6'
        : t.team === 'players'
        ? '#22c55e'
        : '#ef4444';
      ctx.beginPath();
      ctx.arc(t.x * sx, t.y * sy, isMe ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawCrosshair(ctx, mouseScreen, me) {
    const x = mouseScreen.x;
    const y = mouseScreen.y;
    ctx.save();
    ctx.translate(x, y);
    const spread = me && me.reloading ? 14 : 8;
    ctx.strokeStyle = '#ff6a1a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, spread, 0, Math.PI * 2);
    ctx.moveTo(-spread - 6, 0);
    ctx.lineTo(-spread + 2, 0);
    ctx.moveTo(spread - 2, 0);
    ctx.lineTo(spread + 6, 0);
    ctx.moveTo(0, -spread - 6);
    ctx.lineTo(0, -spread + 2);
    ctx.moveTo(0, spread - 2);
    ctx.lineTo(0, spread + 6);
    ctx.stroke();

    ctx.fillStyle = '#fcf9f2';
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fill();

    // Crosshair reload progress ring
    if (me && !me.dead && me.reloading) {
      ctx.strokeStyle = '#ff6a1a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, spread + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * me.reloadProgress);
      ctx.stroke();
    }

    // Hitmarker X on confirmed hit or kill
    if (this.hitmarkerTimer > 0) {
      ctx.strokeStyle = this.hitmarkerKill ? '#ff6a1a' : '#fcf9f2';
      ctx.lineWidth = this.hitmarkerKill ? 2.6 : 1.8;
      const inner = 5;
      const outer = this.hitmarkerKill ? 14 : 11;
      ctx.beginPath();
      ctx.moveTo(-outer, -outer);
      ctx.lineTo(-inner, -inner);
      ctx.moveTo(outer, -outer);
      ctx.lineTo(inner, -inner);
      ctx.moveTo(-outer, outer);
      ctx.lineTo(-inner, inner);
      ctx.moveTo(outer, outer);
      ctx.lineTo(inner, inner);
      ctx.stroke();
    }

    if (me && !me.dead && me.weaponId !== 'melee' && me.ammo === 0 && !me.reloading) {
      const label = me.reserve > 0 ? 'RELOAD [R]' : 'NO AMMO';
      ctx.font = '800 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090d16';
      ctx.fillText(label, 1, spread + 19);
      ctx.fillStyle = me.reserve > 0 ? '#fbbf24' : '#f87171';
      ctx.fillText(label, 0, spread + 18);
    }
    ctx.restore();
  }
}
