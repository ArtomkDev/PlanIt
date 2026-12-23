// Stage coordinates in 360 × 260. Poses use [x, y, degrees, scaleX, scaleY] with optional scales.
export const CATCH_MS = 1940;
export const END_MS = 3250;

// Time, Plum, planet, reaching paw, trailing paw. The last two poses hold the hug.
const poses = [
  [0,        [-60, 202, -32, .84, .69], [430, 26, -62, .67], [-27, 211, 14], [-82, 220, 25]],
  [250,      [61, 165, -16, .99, .87], [348, 54, -34, .79], [100, 185, 4], [28, 201, 23]],
  [480,      [96, 141, 4, .96, 1.05], [260, 91, -12, .96], [137, 174, -6], [63, 178, 22]],
  [690,      [100, 144, -6, 1, 1], [248, 98, -20, 1], [143, 171, -32], [64, 180, 25]],
  [850,      [92, 154, -12, 1.04, .88], [251, 93, -26, 1], [134, 186, -55], [60, 192, 38]],
  [1120,     [115, 139, 7, .98, 1.06], [272, 79, -20, .95], [192, 131, -64], [84, 180, 10]],
  [1260,     [122, 135, 11, 1.02, 1.06], [281, 70, -16, .91], [208, 101, -64], [97, 177, 3]],
  [1450,     [122, 146, 6, .98, 1.02], [293, 59, -33, .83], [193, 122, -40], [87, 182, 18]],
  [1650,     [107, 166, -17, 1.06, .79], [289, 58, -42, .85], [174, 169, -22], [72, 208, 38]],
  [1760,     [117, 154, -6, .92, 1.07], [282, 65, -38, .91], [184, 159, -49], [78, 190, 33]],
  [CATCH_MS, [146, 119, 9, .98, 1.10], [269, 86, -22, 1], [237, 83, -75], [115, 160, -8]],
  [2080,     [165, 99, 14, 1.16, 1.01], [278, 91, -8, 1.02], [247, 89, -67], [155, 149, -32]],
  [2250,     [170, 107, 10, 1.08, 1.12], [258, 140, -4, 1.07], [250, 120, -26], [209, 162, -38]],
  [2420,     [165, 87, 2, 1.14, 1.22], [213, 182, -12, 1.16], [251, 171, 35], [173, 190, -27]],
  [2610,     [179, 101, -8, 1.38, 1.26], [174, 184, -25, 1.24], [217, 186, 50], [132, 200, -35]],
  [2780,     [180, 107, -4, 1.25, 1.31], [181, 196, -17, 1.18], [221, 197, 53], [141, 208, -44]],
  [3020,     [180, 99, -7, 1.32, 1.30], [180, 190, -21, 1.22], [221, 191, 48], [139, 202, -42]],
  [END_MS,   [180, 101, -6, 1.30, 1.30], [180, 192, -20, 1.21], [221, 193, 48], [139, 204, -42]],
];


// Star banks away on the miss and does a somersault as Plum catches the ring.
const flight = [
  [0,       [-48, 104, -36, .48]],
  [280,     [-22, 96, -27, .55]],
  [530,     [60, 56, 6, .78]],
  [770,     [155, 45, 24, .95]],
  [980,     [187, 63, 9, .89]],
  [1140,    [176, 46, -17, .84]],
  [1380,    [97, 36, -30, .76]],
  [1640,    [42, 78, -18, .94]],
  [1760,    [53, 73, 10, .85]],
  [1990,    [125, 24, 68, .69]],
  [2160,    [206, 24, 258, .72]],
  [2340,    [268, 51, 369, .89]],
  [2540,    [294, 113, 388, 1.05]],
  [2740,    [284, 169, 355, 1.13]],
  [2920,    [271, 148, 344, .98]],
  [3090,    [274, 157, 356, 1.05]],
  [END_MS,  [274, 155, 352, 1.03]],
];

// Match velocity across unevenly spaced poses. Ease to a stop at each change of direction.
function velocity(keys, i, part, k) {
  if (!keys[i - 1] || !keys[i + 1]) return 0;
  const ms = keys[i][0];
  const value = keys[i][part][k];
  const incoming = (value - keys[i - 1][part][k]) / (ms - keys[i - 1][0]);
  const outgoing = (keys[i + 1][part][k] - value) / (keys[i + 1][0] - ms);
  return incoming * outgoing > 0 ? 2 * incoming * outgoing / (incoming + outgoing) : 0;
}

function interpolate(keys, ms, part) {
  const i = keys.findIndex(key => key[0] >= ms);
  if (i === 0 || keys[i][0] === ms) return keys[i][part];
  const duration = keys[i][0] - keys[i - 1][0];
  const t = (ms - keys[i - 1][0]) / duration;
  return keys[i - 1][part].map((value, k) => {
    const delta = keys[i][part][k] - value;
    const start = velocity(keys, i - 1, part, k) * duration;
    const end = velocity(keys, i, part, k) * duration;
    return value + t * (start + t * (3 * delta - 2 * start - end + t * (start + end - 2 * delta)));
  });
}

function arm([x, y, rotation, scaleX, scaleY], [px, py], side) {
  const angle = rotation * Math.PI / 180;
  const sx = x + side * 32 * scaleX * Math.cos(angle) - 24 * scaleY * Math.sin(angle);
  const sy = y + side * 32 * scaleX * Math.sin(angle) + 24 * scaleY * Math.cos(angle);
  return [(sx + px) / 2, (sy + py) / 2, Math.atan2(side * (py - sy), side * (px - sx)) * 180 / Math.PI,
    Math.hypot(px - sx, py - sy) / 20, scaleX];
}

// Precompute the paths so the whole scene can play on one native clock.
const times = new Set([...poses, ...flight].map(([ms]) => ms));
for (let ms = 0; ms < END_MS; ms += 1000 / 30) times.add(Math.round(ms));

export const frames = [...times].sort((a, b) => a - b).map(ms => {
  const body = interpolate(poses, ms, 1);
  const planet = interpolate(poses, ms, 2);
  const right = interpolate(poses, ms, 3);
  const left = interpolate(poses, ms, 4);
  const star = interpolate(flight, ms, 1);
  return { ms, body, planet, right, left, star, rightArm: arm(body, right, 1), leftArm: arm(body, left, -1) };
});
