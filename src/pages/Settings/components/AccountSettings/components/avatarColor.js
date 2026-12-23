import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Image } from 'expo-image';
import tinycolor from 'tinycolor2';
import { isDisplayAvatar } from '../../../../../components/ui/AccountAvatar';

const BASE83 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

async function readAvatarColor(uri) {
  if (Platform.OS === 'web') {
    const image = new window.Image();
    image.crossOrigin = 'anonymous';
    image.src = uri;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  }

  const image = await Image.loadAsync(uri, { maxWidth: 24, maxHeight: 24 });
  try {
    // A 1×1 BlurHash stores just the average RGB value after its two header characters.
    const hash = await Image.generateBlurhashAsync(image, [1, 1]);
    let rgb = 0;
    for (const digit of hash.slice(2)) rgb = rgb * 83 + BASE83.indexOf(digit);
    return { r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 };
  } finally {
    image.release();
  }
}

export function useAvatarColor(photoURL, fallback) {
  const photo = isDisplayAvatar(photoURL) ? photoURL : null;
  const [sample, setSample] = useState(null);
  useEffect(() => {
    if (!photo) {
      setSample(null);
      return;
    }
    let active = true;
    readAvatarColor(photo).then(rgb => {
      if (active) setSample({ photo, color: tinycolor(rgb).toHexString() });
    }, () => {
      // Offline or cross-origin images can display without exposing their pixels.
      if (active) setSample(null);
    });
    return () => { active = false; };
  }, [photo]);
  return sample?.photo === photo ? sample.color : fallback;
}

export function avatarGradient(color) {
  const { h, s } = tinycolor(color).toHsl();
  return [-24, 0, 24].map(offset => tinycolor({
    h: (h + offset + 360) % 360, s: Math.min(0.95, s * 1.6), l: offset === 0 ? 0.9 : 0.74,
  }).toHexString());
}
