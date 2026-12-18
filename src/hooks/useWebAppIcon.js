import { useEffect, useSyncExternalStore } from 'react';
import { Asset } from 'expo-asset';
import { getPreviewSource } from '../config/appIconPreviews';
import { APP_ICONS } from '../config/appIcons.cjs';
import { getAppIconId, subscribeAppIcon } from '../services/appIconService';

export default function useWebAppIcon(colorScheme) {
  const id = useSyncExternalStore(subscribeAppIcon, getAppIconId, () => APP_ICONS[0].id);
  const uri = Asset.fromModule(getPreviewSource(id, colorScheme === 'dark')).uri;

  useEffect(() => {
    if (id === APP_ICONS[0].id) return;
    const existing = document.querySelector('link[rel="icon"]');
    const link = existing || document.createElement('link');
    const original = link.href;
    link.rel = 'icon';
    link.href = uri;
    if (!existing) document.head.appendChild(link);
    return () => {
      if (existing) link.href = original;
      else link.remove();
    };
  }, [id, uri]);

  return uri;
}
