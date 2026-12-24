import React from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { orbitArt, orbitBackdrops } from './orbitArtImages';

// Each vector scene costs dozens of native views and a software redraw, so the apps use pictures of them.
export function OrbitArt({ name }) {
  // Plum in a class card stands on its bottom edge.
  const contentPosition = name.startsWith('picture-') ? 'bottom' : 'center';
  return <Image source={orbitArt[name]} contentFit="contain" contentPosition={contentPosition} style={styles.fill} />;
}

export function OrbitBackdrop({ name }) {
  return <Image source={orbitBackdrops[name]} contentFit="fill" style={styles.fill} />;
}

export function OrbitIcons() {
  return <OrbitArt name="icons" />;
}

const styles = StyleSheet.create({ fill: { width: '100%', height: '100%' } });
