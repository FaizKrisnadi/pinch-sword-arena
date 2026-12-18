/**
 * Lightweight 2D Canvas fallback renderer when WebGL is unavailable.
 */

export function drawCanvasScene({
  canvas2d,
  stage,
  world,
  elapsed,
  reducedMotion,
  particleSeeds,
  particlePositions,
  entities,
  selectedEntity,
  grabbed,
  trailsEnabled,
  swordEnabled,
  swordGroup,
  latestCandidates,
  shards,
  slashEffects,
}) {
  if (!canvas2d) return;
  const ctx = canvas2d;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const sx = (x) => (x / world.aspect + 1) * width / 2;
  const sy = (y) => (1 - y) * height / 2;

  ctx.save();
  ctx.strokeStyle = 'rgba(151,193,242,.07)';
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 46) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 46) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();

  for (let i = 0; i < particleSeeds.length; i++) {
    const x = sx(particlePositions[i * 3]);
    const y = sy(particlePositions[i * 3 + 1]);
    const pulse = reducedMotion ? 0.55 : 0.55 + 0.35 * Math.sin(elapsed * particleSeeds[i].speed + particleSeeds[i].phase);
    ctx.beginPath();
    ctx.fillStyle = `rgba(119,190,255,${0.24 + pulse * 0.28})`;
    ctx.shadowColor = '#76baff';
    ctx.shadowBlur = 7;
    ctx.arc(x, y, 1 + pulse, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  for (const entity of entities) {
    if (entity.sliced) continue;
    const x = sx(entity.mesh.position.x);
    const y = sy(entity.mesh.position.y);
    const r = Math.max(17, entity.size * height * 0.31 * entity.scale);
    const color = `#${entity.material.color.getHexString()}`;

    if (trailsEnabled && entity.trailPositions.length > 1) {
      ctx.save();
      ctx.beginPath();
      entity.trailPositions.forEach((point, index) => {
        if (index) ctx.lineTo(sx(point.x), sy(point.y));
        else ctx.moveTo(sx(point.x), sy(point.y));
      });
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.32;
      ctx.lineWidth = 2;
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(entity.mesh.rotation.z);
    ctx.globalCompositeOperation = 'lighter';
    if (entity === selectedEntity) {
      const ringAngle = reducedMotion ? 0 : Math.sin(elapsed * 0.5) * 0.04;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.48, r * 1.08, ringAngle, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.globalAlpha = grabbed ? 0.78 : 0.43;
      ctx.lineWidth = 1.5;
      ctx.shadowColor = color;
      ctx.shadowBlur = 18;
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    ctx.shadowColor = color;
    ctx.shadowBlur = 24;
    const grad = ctx.createLinearGradient(-r, -r, r, r);
    grad.addColorStop(0, '#f7fbff');
    grad.addColorStop(0.18, color);
    grad.addColorStop(1, '#101b31');

    if (entity.id === 'cube') {
      ctx.beginPath();
      ctx.roundRect(-r, -r, r * 2, r * 2, r * 0.28);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(223,244,255,.86)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.52, -r * 0.45);
      ctx.lineTo(r * 0.49, -r * 0.45);
      ctx.lineTo(r * 0.49, r * 0.48);
      ctx.lineTo(-r * 0.52, r * 0.48);
      ctx.closePath();
      ctx.strokeStyle = 'rgba(207,237,255,.34)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (entity.id === 'orb') {
      const sphere = ctx.createRadialGradient(-r * 0.34, -r * 0.42, r * 0.04, 0, 0, r * 1.18);
      sphere.addColorStop(0, '#ffffff');
      sphere.addColorStop(0.2, color);
      sphere.addColorStop(1, '#11162d');
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = sphere;
      ctx.fill();
      ctx.strokeStyle = 'rgba(230,239,255,.72)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (entity.id === 'ring') {
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.03, r * 0.67, 0.28, 0, Math.PI * 2);
      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(5, r * 0.22);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.72, r * 1.03, -0.68, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(235,249,255,.76)';
      ctx.lineWidth = Math.max(1, r * 0.035);
      ctx.stroke();
    } else {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 3;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(238,247,255,.82)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(0, r * 0.72);
      ctx.lineTo(-r * 0.72, 0);
      ctx.moveTo(0, r * 0.72);
      ctx.lineTo(r * 0.72, 0);
      ctx.strokeStyle = 'rgba(255,255,255,.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  for (const piece of shards) {
    const alpha = Math.max(0, 1 - piece.age / piece.life);
    if (alpha <= 0) continue;
    const color = `#${piece.mesh.material.color.getHexString()}`;
    const px = sx(piece.mesh.position.x);
    const py = sy(piece.mesh.position.y);
    const r = Math.max(6, 0.105 * height * 0.31);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(piece.mesh.rotation.z + piece.mesh.rotation.x * 0.5);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(235, 249, 255, 0.85)';
    ctx.lineWidth = 1;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.85, 0);
    ctx.lineTo(0, r);
    ctx.lineTo(-r * 0.85, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  for (const effect of slashEffects) {
    const alpha = Math.max(0, 1 - effect.age / 0.22);
    const pos = effect.line?.geometry?.attributes?.position;
    if (alpha <= 0 || !pos || pos.count < 2) continue;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#baf9ff';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.shadowColor = '#72e6ff';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.moveTo(sx(pos.getX(0)), sy(pos.getY(0)));
    ctx.lineTo(sx(pos.getX(1)), sy(pos.getY(1)));
    ctx.stroke();
    ctx.restore();
  }

  if (swordEnabled && swordGroup) {
    const x = sx(swordGroup.position.x);
    const y = sy(swordGroup.position.y);
    const unit = height / 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(unit * swordGroup.scale.x, unit * swordGroup.scale.y);
    ctx.rotate(-swordGroup.rotation.z);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#b82042';
    ctx.shadowBlur = 16;

    ctx.strokeStyle = '#21172d';
    ctx.lineWidth = 0.115;
    ctx.beginPath();
    ctx.moveTo(-0.16, 0);
    ctx.lineTo(-0.69, 0);
    ctx.stroke();
    for (let i = 0; i < 7; i++) {
      const at = -0.62 + i * 0.073;
      ctx.strokeStyle = i % 2 ? '#d2a45f' : '#92223b';
      ctx.lineWidth = 0.018;
      ctx.beginPath();
      ctx.moveTo(at, -0.052);
      ctx.lineTo(at, 0.052);
      ctx.stroke();
    }
    ctx.fillStyle = '#c89a4f';
    ctx.beginPath();
    ctx.ellipse(-0.73, 0, 0.075, 0.105, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b3223b';
    ctx.beginPath();
    ctx.arc(-0.73, 0, 0.045, 0, Math.PI * 2);
    ctx.fill();

    const blade = ctx.createLinearGradient(0.16, 0.18, 1.9, -0.12);
    blade.addColorStop(0, '#55515c');
    blade.addColorStop(0.17, '#28252e');
    blade.addColorStop(0.57, '#101016');
    blade.addColorStop(1, '#29242d');
    ctx.beginPath();
    ctx.moveTo(0.1, 0.22);
    ctx.quadraticCurveTo(0.75, 0.25, 1.25, 0.22);
    ctx.quadraticCurveTo(1.72, 0.17, 2.02, 0.03);
    ctx.quadraticCurveTo(1.77, -0.06, 1.49, -0.16);
    ctx.quadraticCurveTo(0.88, -0.27, 0.1, -0.17);
    ctx.quadraticCurveTo(0.24, -0.09, 0.22, 0);
    ctx.quadraticCurveTo(0.22, 0.12, 0.1, 0.22);
    ctx.closePath();
    ctx.fillStyle = blade;
    ctx.fill();
    ctx.strokeStyle = '#9aa0aa';
    ctx.lineWidth = 0.014;
    ctx.stroke();

    ctx.shadowBlur = 5;
    ctx.strokeStyle = '#a51e37';
    ctx.lineWidth = 0.023;
    ctx.beginPath();
    ctx.moveTo(0.34, 0.09);
    ctx.quadraticCurveTo(0.56, 0.12, 0.75, 0.04);
    ctx.quadraticCurveTo(1.02, 0.075, 1.34, 0.025);
    ctx.quadraticCurveTo(1.55, 0.03, 1.68, 0.045);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0.68, 0.09);
    ctx.quadraticCurveTo(0.84, -0.015, 1.08, -0.075);
    ctx.lineTo(1.32, -0.08);
    ctx.stroke();

    ctx.shadowBlur = 9;
    ctx.beginPath();
    ctx.moveTo(-0.18, 0.27);
    ctx.quadraticCurveTo(-0.09, 0.39, 0.07, 0.36);
    ctx.quadraticCurveTo(0.25, 0.33, 0.24, 0.20);
    ctx.lineTo(0.12, 0.055);
    ctx.lineTo(0.12, -0.055);
    ctx.lineTo(0.24, -0.20);
    ctx.quadraticCurveTo(0.25, -0.33, 0.07, -0.36);
    ctx.quadraticCurveTo(-0.09, -0.39, -0.18, -0.27);
    ctx.lineTo(-0.065, -0.13);
    ctx.lineTo(-0.085, -0.055);
    ctx.lineTo(-0.085, 0.055);
    ctx.lineTo(-0.065, 0.13);
    ctx.closePath();
    const gold = ctx.createLinearGradient(-0.2, -0.4, 0.25, 0.4);
    gold.addColorStop(0, '#f1d397');
    gold.addColorStop(0.5, '#a87530');
    gold.addColorStop(1, '#e0b868');
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.strokeStyle = '#f1d397';
    ctx.lineWidth = 0.018;
    ctx.stroke();

    for (const side of [-1, 1]) {
      ctx.fillStyle = '#b3223b';
      ctx.beginPath();
      ctx.arc(0.08, side * 0.285, 0.052, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f1d397';
      ctx.lineWidth = 0.012;
      ctx.stroke();
    }
    ctx.fillStyle = '#b3223b';
    ctx.beginPath();
    ctx.moveTo(0.055, -0.11);
    ctx.lineTo(0.13, 0);
    ctx.lineTo(0.055, 0.11);
    ctx.lineTo(-0.02, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffe1a5';
    ctx.lineWidth = 0.012;
    ctx.stroke();
    ctx.restore();
  }

  const hand = latestCandidates.find((item) => item.open || item.fist);
  if (hand) {
    const x = sx(hand.palm.x);
    const y = sy(hand.palm.y);
    const radius = reducedMotion ? 45 : 45 + Math.sin(elapsed * 5) * 5;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = hand.open ? 'rgba(112,231,255,.72)' : 'rgba(255,141,198,.72)';
    ctx.lineWidth = 2;
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 18;
    ctx.stroke();
    ctx.restore();
  }
}
