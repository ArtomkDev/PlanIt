// Blym's drawing from docs/characters/Blym.svg. The outlines use only M, L, Q and Z so they can fold into a ball.
export const blymBody = 'M-6-10Q0-28 6-10L18-8Q25-6 18 0L11 6L13 15Q13 21 6 17L0 13L-9 17Q-16 20-13 10L-11 5L-19-2Q-24-9-15-9Z';
export const blymEdge = 'M-20-4L0-4L20-4L13 7Q19 27 5 19L0 16L-9 20Q-17 22-13 8Z';

export const blymEyes = {
  open: 'M-6-2V1M6-2V1',
  sleeping: 'M-8 0Q-6 3-4 0M4 0Q6 3 8 0',
  joy: 'M-8 1Q-6-3-4 1M4 1Q6-3 8 1',
  worried: 'M-7-3L-4-1-7 1M7-3L4-1 7 1',
};

const BALL_RADIUS = 15;
const FULL_TURN = 2 * Math.PI;

// Pairs every point of an outline with its place on the ball, as the flat numbers of a quadratic path.
export function foldable(path, drop = 0) {
  const steps = path.match(/[MLQ][^MLQZ]+/g).map(step => step.match(/-?\d+/g).map(Number));
  const [start] = steps;
  const onBall = (angle, reach = BALL_RADIUS) => [reach * Math.cos(angle), reach * Math.sin(angle) + drop];
  const star = [...start];
  const ball = onBall(Math.atan2(start[1], start[0]));
  let [x, y] = start;
  for (const step of [...steps.slice(1), start]) {
    const [endX, endY] = step.slice(-2);
    const angle = Math.atan2(y, x);
    const sweep = (Math.atan2(endY, endX) - angle + FULL_TURN) % FULL_TURN;
    star.push(...(step.length === 4 ? step.slice(0, 2) : [(x + endX) / 2, (y + endY) / 2]), endX, endY);
    ball.push(...onBall(angle + sweep / 2, BALL_RADIUS / Math.cos(sweep / 2)), ...onBall(angle + sweep));
    [x, y] = [endX, endY];
  }
  return { star, ball };
}

export function foldedPath({ star, ball }, fold, scale = 1, degrees = 0, x = 0, y = 0) {
  'worklet';
  const cos = scale * Math.cos(degrees * Math.PI / 180);
  const sin = scale * Math.sin(degrees * Math.PI / 180);
  let path = '';
  for (let i = 0; i < star.length; i += 2) {
    const px = star[i] + (ball[i] - star[i]) * fold;
    const py = star[i + 1] + (ball[i + 1] - star[i + 1]) * fold;
    path += (i === 0 ? 'M' : i === 2 ? 'Q' : ' ') + (x + px * cos - py * sin).toFixed(2) + ' ' + (y + px * sin + py * cos).toFixed(2);
  }
  return path + 'Z';
}

// Keyframes that ease in and out of every stop.
export function easedKeys(value, input, output) {
  'worklet';
  if (value <= input[0]) return output[0];
  for (let i = 1; i < input.length; i += 1) {
    if (value <= input[i]) {
      const t = (value - input[i - 1]) / (input[i] - input[i - 1]);
      return output[i - 1] + (output[i] - output[i - 1]) * t * t * (3 - 2 * t);
    }
  }
  return output[output.length - 1];
}
