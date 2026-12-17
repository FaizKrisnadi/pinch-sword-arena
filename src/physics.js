/**
 * Pure math, stage bounds, collision resolution, and swept-blade hit detection.
 */

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function angleDelta(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function pointSegmentDistance(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const den = dx * dx + dy * dy;
  const t = den > 1e-8 ? clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / den, 0, 1) : 0;
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

export function sweptBladeHit(point, before, after, radius) {
  const quad = [before.start, before.end, after.end, after.start];
  let inside = false;
  for (let i = 0, j = quad.length - 1; i < quad.length; j = i++) {
    const a = quad[i];
    const b = quad[j];
    if (((a.y > point.y) !== (b.y > point.y)) && (point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x)) {
      inside = !inside;
    }
  }
  if (inside) return true;
  for (let i = 0; i < quad.length; i++) {
    if (pointSegmentDistance(point, quad[i], quad[(i + 1) % quad.length]) <= radius) return true;
  }
  return false;
}

export function entityRadius(entity) {
  return entity.size * entity.scale;
}

export function keepInsideStage(entity, aspect) {
  const radius = entityRadius(entity);
  const limitX = Math.max(0.12, aspect - radius);
  const limitY = Math.max(0.12, 1 - radius);
  if (entity.target.x > limitX) {
    entity.target.x = limitX;
    if (entity.velocity.x > 0) entity.velocity.x *= -0.84;
  } else if (entity.target.x < -limitX) {
    entity.target.x = -limitX;
    if (entity.velocity.x < 0) entity.velocity.x *= -0.84;
  }
  if (entity.target.y > limitY) {
    entity.target.y = limitY;
    if (entity.velocity.y > 0) entity.velocity.y *= -0.84;
  } else if (entity.target.y < -limitY) {
    entity.target.y = -limitY;
    if (entity.velocity.y < 0) entity.velocity.y *= -0.84;
  }
}

export function resolveCollisions(entities, { grabbed = false, grabbedEntity = null, aspect = 16 / 9 } = {}) {
  for (let i = 0; i < entities.length; i++) {
    for (let j = i + 1; j < entities.length; j++) {
      const a = entities[i];
      const b = entities[j];
      if (a.sliced || b.sliced) continue;
      const dx = b.target.x - a.target.x;
      const dy = b.target.y - a.target.y;
      const radius = entityRadius(a) + entityRadius(b);
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq >= radius * radius) continue;

      const distance = Math.sqrt(distanceSq);
      const nx = distance > 0.0001 ? dx / distance : 1;
      const ny = distance > 0.0001 ? dy / distance : 0;
      const heldA = grabbed && grabbedEntity === a;
      const heldB = grabbed && grabbedEntity === b;
      const invA = heldA ? 0 : 1 / (entityRadius(a) * entityRadius(a));
      const invB = heldB ? 0 : 1 / (entityRadius(b) * entityRadius(b));
      const invTotal = invA + invB;
      if (invTotal === 0) continue;

      const overlap = radius - distance + 0.001;
      a.target.x -= nx * overlap * (invA / invTotal);
      a.target.y -= ny * overlap * (invA / invTotal);
      b.target.x += nx * overlap * (invB / invTotal);
      b.target.y += ny * overlap * (invB / invTotal);

      const relativeX = b.velocity.x - a.velocity.x;
      const relativeY = b.velocity.y - a.velocity.y;
      const normalSpeed = relativeX * nx + relativeY * ny;
      if (normalSpeed < 0) {
        const impulse = -(1 + 0.86) * normalSpeed / invTotal;
        a.velocity.x -= impulse * invA * nx;
        a.velocity.y -= impulse * invA * ny;
        b.velocity.x += impulse * invB * nx;
        b.velocity.y += impulse * invB * ny;

        const tangentX = relativeX - normalSpeed * nx;
        const tangentY = relativeY - normalSpeed * ny;
        const tangentLength = Math.hypot(tangentX, tangentY);
        if (tangentLength > 0.0001) {
          const tx = tangentX / tangentLength;
          const ty = tangentY / tangentLength;
          const friction = clamp(-(relativeX * tx + relativeY * ty) / invTotal, -impulse * 0.08, impulse * 0.08);
          a.velocity.x -= friction * invA * tx;
          a.velocity.y -= friction * invA * ty;
          b.velocity.x += friction * invB * tx;
          b.velocity.y += friction * invB * ty;
        }
        const flash = clamp(Math.abs(impulse) * 0.08, 0.18, 1);
        a.impact = Math.max(a.impact || 0, flash);
        b.impact = Math.max(b.impact || 0, flash);
      }
    }
  }
  for (const entity of entities) {
    if (!entity.sliced && !(grabbed && grabbedEntity === entity)) {
      keepInsideStage(entity, aspect);
    }
  }
}
