// Only the few foreground flakes that can land need individual motion.
export function flakeCount(width, height) {
  'worklet';
  return Math.max(8, Math.min(24, Math.round(width * height / 26000)));
}

export function resizeSnowfall(field, width, height) {
  'worklet';
  const flakes = field.flakes;
  const count = flakeCount(width, height);
  if (flakes.length > count) flakes.length = count;
  for (const flake of flakes) {
    flake.x *= width / field.width;
    flake.y *= height / field.height;
  }
  while (flakes.length < count) {
    flakes.push({
      x: Math.random() * width,
      y: Math.random() * height,
      phase: Math.random() * Math.PI * 2,
      speed: 29 + Math.random() * 17,
      vx: 0,
    });
  }
  field.width = width;
  field.height = height;
  field.nextMeasure = 0;
}

export function createSnowfall(width, height, time = 0) {
  'worklet';
  const field = { flakes: [], time, wind: 0, drift: 0 };
  resizeSnowfall(field, width, height);
  return field;
}

function land(edge, x, time) {
  'worklet';
  const grains = edge.grains;
  if (x < 1 || x > edge.width - 1 || grains.length >= Math.min(20, Math.ceil(edge.width / 17))) return false;
  for (let i = 0; i < grains.length; i++) {
    if (Math.abs(grains[i].x - x) < 4) return false;
  }
  grains.push({ x, y: 1.1 + Math.random() * 0.75, until: time + 13 + Math.random() * 16 });
  return true;
}

// Coordinates are local to the card, so a scroll never needs a new path.
function paintEdge(edge) {
  'worklet';
  let d = '';
  for (let i = 0; i < edge.grains.length; i++) {
    const { x, y } = edge.grains[i];
    d += 'M' + Math.round(x * 10) / 10 + ' ' + Math.round(y * 10) / 10 + 'h0.1';
  }
  edge.path.value = d;
}

export function refreshEdge(edge, width, time, wind) {
  'worklet';
  if (edge.width !== width) {
    edge.width = width;
    edge.grains = [];
    const count = Math.min(20, Math.floor(width / 53));
    for (let i = 0; i < count; i++) {
      land(edge, Math.random() * width, time);
    }
    paintEdge(edge);
    return;
  }

  const grains = edge.grains;
  const initial = grains.length;
  for (let i = initial - 1; i >= 0; i--) {
    if (grains[i].until <= time || (Math.abs(wind) > 0.72 && Math.random() < 0.09)) grains.splice(i, 1);
  }
  if (initial !== grains.length) paintEdge(edge);
}

export function advanceSnowfall(field, elapsedMs, tilt, edges, isCurrent) {
  'worklet';
  const dt = Math.min(0.064, elapsedMs / 1000);
  field.time += dt;
  field.wind += (Math.max(-1, Math.min(1, tilt)) - field.wind) * (1 - Math.exp(-dt * 5));
  field.drift += field.wind * 36 * dt;
  const breeze = 3 * Math.sin(field.time * 0.55) + 2 * Math.sin(field.time * 1.38);
  for (let i = 0; i < field.flakes.length; i++) {
    const flake = field.flakes[i];
    const drift = Math.sin(field.time + flake.phase) * 6;
    const target = drift + breeze + field.wind * flake.speed * 1.6;
    flake.vx += (target - flake.vx) * dt * 4;
    flake.x += flake.vx * dt;
    if (flake.x < -3) flake.x += field.width + 6;
    if (flake.x > field.width + 3) flake.x -= field.width + 6;
    const priorY = flake.y;
    flake.y += flake.speed * dt * (1 - 0.24 * Math.abs(field.wind));

    for (let j = 0; j < edges.length; j++) {
      const edge = edges[j];
      if (priorY >= edge.y || flake.y < edge.y || flake.x < edge.x || flake.x > edge.x + edge.width) continue;
      if (Math.random() < 0.68 && isCurrent(edge) && land(edge, flake.x - edge.x, field.time)) {
        paintEdge(edge);
        flake.y = field.height + 4;
        break;
      }
    }

    if (flake.y > field.height + 3) {
      flake.x = Math.random() * field.width;
      flake.y = -3;
    }
  }
}
