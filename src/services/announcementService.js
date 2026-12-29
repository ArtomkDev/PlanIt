import { AppState } from 'react-native';
import { doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../config/firebase';
import { BOARD_PATH, IMAGE_COLLECTION, MAX_ACTIVE, activeAnnouncements, expiryMillis, validImage } from '../../functions/src/announcementContract.cjs';

// No persisted copy of a withdrawn notice. The badge and drawer share this foreground listener.
export function subscribeToAnnouncements(listener) {
  let unsubscribe;
  let timer;
  let generation = 0;

  function show(board, current) {
    if (current !== generation) return;
    clearTimeout(timer);
    const now = Date.now();
    const items = activeAnnouncements(board, now);
    listener(items);
    if (!board?.items || Object.keys(board.items).length > MAX_ACTIVE) return;
    // A device clock slightly behind the server may not have reached publication yet.
    const times = Object.values(board.items).flatMap(item => [item?.createdAt, item?.expiresAt]);
    const next = Math.min(...times.filter(time => Number.isSafeInteger(time) && time > now));
    if (Number.isFinite(next)) {
      timer = setTimeout(() => show(board, current), Math.min(next - now, 2 ** 31 - 1));
    }
  }

  function stop() {
    generation++;
    unsubscribe?.();
    unsubscribe = null;
    clearTimeout(timer);
  }

  function connect(state) {
    if (state === 'background' || state === 'inactive') {
      stop();
      listener([]);
    } else if (!unsubscribe) {
      const current = ++generation;
      unsubscribe = onSnapshot(doc(db, BOARD_PATH), { includeMetadataChanges: true }, snapshot => {
        const { fromCache, hasPendingWrites } = snapshot.metadata;
        show(fromCache === false && hasPendingWrites === false ? snapshot.data() : null, current);
      }, () => {
        if (generation !== current) return;
        stop();
        listener([]);
      });
    }
  }

  const subscription = AppState.addEventListener('change', connect);
  connect(AppState.currentState);
  return () => {
    subscription.remove();
    stop();
  };
}

export async function loadAnnouncementImage(id) {
  // A shared listen stream can predate publication. Check the time window on a fresh server request.
  const ref = doc(db, IMAGE_COLLECTION, id);
  const snapshot = await runTransaction(db, tx => tx.get(ref), { maxAttempts: 1 });
  const data = snapshot.data();
  if (snapshot.metadata.hasPendingWrites !== false || snapshot.metadata.fromCache !== false
    || !validImage(data?.image) || !(expiryMillis(data.expiresAt) > Date.now())) {
    throw new Error('announcement_image_unavailable');
  }
  return data.image;
}
