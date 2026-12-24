import { useEffect, useRef, useState } from 'react';

// A file already on the device opens at once, so its loader never gets to flash.
const SHOW_DELAY_MS = 200;

// Opening, saving or sharing an attachment may first have to download it. `openingIds` are the files whose rows show
// a loader meanwhile; tapping such a file again does nothing, other files stay available.
export default function useAttachmentOpening() {
  const timers = useRef(new Map());
  const [openingIds, setOpeningIds] = useState([]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(timer => clearTimeout(timer));
  }, []);

  const trackOpening = async (id, operation) => {
    if (timers.current.has(id)) return;
    timers.current.set(id, setTimeout(() => setOpeningIds(ids => [...ids, id]), SHOW_DELAY_MS));
    try {
      await operation();
    } finally {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      setOpeningIds(ids => (ids.includes(id) ? ids.filter(item => item !== id) : ids));
    }
  };

  return { openingIds, trackOpening };
}
