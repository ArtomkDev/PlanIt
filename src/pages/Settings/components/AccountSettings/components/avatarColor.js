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

export function useAvatarColor(photoURL, fallback, publishedColor) {
  const photo = isDisplayAvatar(photoURL) ? photoURL : null;
  const [sample, setSample] = useState(null);
  useEffect(() => {
    if (!photo || publishedColor) {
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
  }, [photo, publishedColor]);
  if (!photo) return fallback;
  return publishedColor || (sample?.photo === photo ? sample.color : '#868686');
}

export const bannerHeaderColor = color => tinycolor.mix('#101010', color, 32).toHexString();

export function avatarGradient(color, palette) {
  const { h, s, l } = tinycolor(color).toHsl();
  const tone = Math.max(0.36, Math.min(0.7, l));
  const primary = tinycolor({ h, s, l: tone }).toHexString();
  const light = tinycolor({ h, s, l: tone + 0.23 }).toHexString();
  const dark = tinycolor({ h, s, l: tone - 0.12 }).toHexString();
  if (!palette?.[1]) return [primary, light, dark];
  const accents = palette.slice(1).sort((a, b) => tinycolor(b).getBrightness() - tinycolor(a).getBrightness());
  return [accents[1] ?? primary, accents[0], color];
}
