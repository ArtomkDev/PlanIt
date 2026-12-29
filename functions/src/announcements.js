import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import contract from './announcementContract.cjs';
import { passesModeration } from './contentModeration.js';

const { BOARD_PATH, IMAGE_COLLECTION, MAX_ACTIVE, DAY, activeAnnouncements, expiryMillis, validDraft, validImage } = contract;
const draftRef = (db, id) => db.doc('_internalAnnouncementDrafts/' + id);
const imageRef = (db, id) => db.doc(IMAGE_COLLECTION + '/' + id);
const recent = (times, now) => (times ?? []).filter(time => time > now - DAY);

export async function announcementBoard(db, tx, now, enabled) {
  const board = (await tx.get(db.doc(BOARD_PATH))).data();
  return { enabled, items: activeAnnouncements(board, now) };
}

function publicationError(board, owner, now) {
  if (!board.enabled) return { error: 'announcements_disabled', code: 409 };
  if (board.items.length >= MAX_ACTIVE) return { error: 'announcements_full', code: 409 };
  if (recent(owner.publications, now).length >= 3) return { error: 'publication_limit', code: 429 };
}

export function reserveAnnouncementReview(board, owner, now) {
  const error = publicationError(board, owner, now);
  if (error) return error;
  const attempts = recent(owner.announcementReviews, now);
  if (attempts.length >= 12) return { error: 'announcement_review_limit', code: 429 };
  owner.announcementReviews = [...attempts, now];
  return { review: true };
}

// No external calls inside a transaction. Only the normalized, checked bytes can reach the inbox.
export async function reviewAnnouncement(draft, { apiKey, fetchImpl }) {
  if (!apiKey) return { error: 'announcements_disabled', code: 503 };
  let image;
  if (draft.image) {
    try {
      const input = sharp(Buffer.from(draft.image, 'base64'), { limitInputPixels: 4_000_000, failOn: 'warning' });
      const metadata = await input.metadata();
      if (metadata.format !== 'jpeg' || metadata.pages > 1) return { error: 'announcement_image_invalid', code: 400 };
      const output = await input.rotate().resize(960, 640, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 78, mozjpeg: true }).toBuffer();
      image = output.toString('base64');
      if (!validImage(image)) return { error: 'announcement_image_invalid', code: 400 };
    } catch {
      return { error: 'announcement_image_invalid', code: 400 };
    }
  }
  const checks = await Promise.all(Object.values(draft.translations).map(({ title, body, alt }) =>
    passesModeration({ text: [title, body, alt].filter(Boolean).join('\n'), image, apiKey, fetchImpl })));
  if (!checks.every(Boolean)) return { error: 'announcement_rejected', code: 422 };
  return { id: randomUUID(), draft: image ? { ...draft, image } : draft };
}

export function saveAnnouncementReview(db, tx, preview, session) {
  tx.create(draftRef(db, preview.id), {
    draft: preview.draft, sessionId: session.sessionId, expiresAt: new Date(session.expiresAt),
  });
}

export async function changeAnnouncement(db, tx, owner, intent, board, now) {
  const { announcementId: id } = intent;
  if (intent.action === 'publishAnnouncement') {
    const error = publicationError(board, owner, now);
    if (error) return error;
    const ref = draftRef(db, id);
    const review = (await tx.get(ref)).data();
    if (!(expiryMillis(review?.expiresAt) > now) || !review?.sessionId || review.sessionId !== owner.lookup.sessionId || !validDraft(review.draft)
      || board.items.some(item => item.id === id)) return { error: 'announcement_stale', code: 409 };
    const { translations, link, days, image } = review.draft;
    const expiresAt = now + days * DAY;
    board.items.unshift({ id, translations, link, hasImage: !!image, createdAt: now, expiresAt });
    if (image) tx.create(imageRef(db, id), { image, expiresAt: new Date(expiresAt) });
    tx.set(ref, { expiresAt: new Date(now) });
    owner.publications = [...recent(owner.publications, now), now];
  } else {
    const item = board.items.find(item => item.id === id);
    if (!item) return { error: 'announcement_stale', code: 409 };
    board.items = board.items.filter(entry => entry.id !== id);
    if (item.hasImage) tx.set(imageRef(db, id), { expiresAt: new Date(now) });
  }
  tx.set(db.doc(BOARD_PATH), {
    items: Object.fromEntries(board.items.map(({ id, ...item }) => [id, item])),
    expiresAt: new Date(Math.max(now, ...board.items.map(item => item.expiresAt))),
  });
  return { board };
}
