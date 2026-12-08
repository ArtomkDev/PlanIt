import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

const COARSE_POINTER_QUERY = '(pointer: coarse)';

const getMediaQuery = () => (
  Platform.OS === 'web'
  && typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
    ? window.matchMedia(COARSE_POINTER_QUERY)
    : null
);

// Native screens are always touched; the web asks whether the main pointer is a finger.
export default function useCoarsePointer() {
  const [coarse, setCoarse] = useState(() => Platform.OS !== 'web' || !!getMediaQuery()?.matches);

  useEffect(() => {
    const mediaQuery = getMediaQuery();
    if (!mediaQuery) return undefined;
    const handleChange = (event) => setCoarse(event.matches);
    setCoarse(mediaQuery.matches);
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
    mediaQuery.addListener?.(handleChange);
    return () => mediaQuery.removeListener?.(handleChange);
  }, []);

  return coarse;
}
