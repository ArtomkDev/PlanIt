import React, { memo, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

function ThemeLandscape({ name, style, animate = false }) {
  const [size, setSize] = useState(null);
  if (!name) return null;

  const measure = ({ nativeEvent: { layout: { width, height } } }) => {
    if (width > 0 && height > 0 && (size?.width !== width || size?.height !== height)) setSize({ width, height });
  };
  const sceneWidth = size ? Math.max(320, Math.ceil(160 * size.width / size.height)) : 320;
  // The compact scene is already rendered at 3x. Only wider containers need live vector layers.
  const panorama = sceneWidth > 320;
  const Artwork = panorama ? require('./ThemeLandscapeArt').default : null;
  const Motion = animate && size ? require('./ThemeLandscapeMotion').default : null;
  return <View style={[styles.landscape, style]} onLayout={measure} pointerEvents="none"
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
    {panorama
      ? <Artwork name={name} width={sceneWidth} />
      : <Image source={require('../config/orbitBackdrops').orbitBackdrops[name]} resizeMode="contain"
          fadeDuration={0} accessible={false} style={styles.image} />}
    {Motion && <Motion name={name} width={sceneWidth} unit={size.width / sceneWidth} />}
  </View>;
}

export default memo(ThemeLandscape);

const styles = StyleSheet.create({
  landscape: {
    position: 'absolute', bottom: 0, left: 0, width: '100%', aspectRatio: 2,
    maxHeight: '42%', opacity: 0.14, overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
});
