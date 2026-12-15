export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

export function aabbOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/**
 * Resolves entity AABB movement against solid & one-way platforms.
 * Entity position (x, y) is center of box with width w, height h.
 */
export function resolveEntityWorld(entity, platforms, dt, dropThrough = false) {
  const halfW = entity.w / 2;
  const halfH = entity.h / 2;
  const prevBottom = entity.y + halfH;

  // Horizontal move
  entity.x += entity.vx * dt;
  for (let i = 0; i < platforms.length; i++) {
    const p = platforms[i];
    if (p.oneWay) continue;
    if (aabbOverlap(entity.x - halfW, entity.y - halfH, entity.w, entity.h, p.x, p.y, p.w, p.h)) {
      if (entity.vx > 0) {
        entity.x = p.x - halfW;
        entity.vx = 0;
      } else if (entity.vx < 0) {
        entity.x = p.x + p.w + halfW;
        entity.vx = 0;
      }
    }
  }

  // Vertical move
  entity.y += entity.vy * dt;
  entity.grounded = false;
  for (let i = 0; i < platforms.length; i++) {
    const p = platforms[i];
    if (p.oneWay) {
      if (dropThrough || entity.vy < 0) continue;
      const horizOverlap = entity.x + halfW > p.x && entity.x - halfW < p.x + p.w;
      const currBottom = entity.y + halfH;
      if (horizOverlap && prevBottom <= p.y + 6 && currBottom >= p.y) {
        entity.y = p.y - halfH;
        entity.vy = 0;
        entity.grounded = true;
      }
      continue;
    }
    if (aabbOverlap(entity.x - halfW, entity.y - halfH, entity.w, entity.h, p.x, p.y, p.w, p.h)) {
      if (entity.vy > 0) {
        entity.y = p.y - halfH;
        entity.vy = 0;
        entity.grounded = true;
      } else if (entity.vy < 0) {
        entity.y = p.y + p.h + halfH;
        entity.vy = 0;
      }
    }
  }
}

/**
 * Segment vs AABB intersection test (Liang-Barsky) returning t in [0, 1] or null.
 */
export function segmentRectHit(x1, y1, x2, y2, rx, ry, rw, rh) {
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

export function raycastPlatforms(x1, y1, x2, y2, platforms, ignoreOneWay = true) {
  let bestT = null;
  for (let i = 0; i < platforms.length; i++) {
    const p = platforms[i];
    if (ignoreOneWay && p.oneWay) continue;
    const t = segmentRectHit(x1, y1, x2, y2, p.x, p.y, p.w, p.h);
    if (t !== null && (bestT === null || t < bestT)) {
      bestT = t;
    }
  }
  return bestT;
}
