const PHOTO_BYTES = 512 * 1024;
const GIF_BYTES = 8 * 1024 * 1024;
const GIF_FRAMES = 60;
const GIF_DURATION_MS = 6000;
const GIF_MAX_SIDE = 768;
const MAX_ZOOM = 4;

// The editor measures offsets relative to the visible square, in both directions.
function avatarCrop({ width, height }, { zoom, x, y }) {
  const visible = Math.min(width, height) / zoom;
  const side = Math.max(1, Math.round(visible));
  const origin = (length, offset) => Math.min(length - side,
    Math.max(0, Math.round((length - visible) / 2 - offset * visible)));
  return { left: origin(width, x), top: origin(height, y), width: side, height: side };
}

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const avatarUrl = new RegExp('^https://firebasestorage\\.googleapis\\.com/v0/b/([\\w.-]+)/o/'
  + 'avatars%2F([\\w.-]{1,128})%2F(' + uuid + '\\.(?:jpg|gif))\\?alt=media&token=' + uuid + '$');

function avatarOwner(url, bucket) {
  if (!bucket || typeof url !== 'string' || url.length > 2048) return null;
  const match = avatarUrl.exec(url);
  if (!match || match[1] !== bucket || match[2] === '.' || match[2] === '..') return null;
  return { uid: match[2], path: 'avatars/' + match[2] + '/' + match[3] };
}

module.exports = { PHOTO_BYTES, GIF_BYTES, GIF_FRAMES, GIF_DURATION_MS, GIF_MAX_SIDE, MAX_ZOOM, avatarCrop, avatarOwner };
