import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Svg from 'react-native-svg';
import { getPreviewSource } from '../../../../config/appIconPreviews';
import { RADIUS } from '../../../../config/uiTokens';
import { pictureScenes, themeScenes } from './OrbitBackdrops';
import { featuredIcons, orbitScenes } from './OrbitScenes';

const backdrops = { ...themeScenes, ...pictureScenes };

export function OrbitArt({ name }) {
  const Scene = orbitScenes[name];
  return <Scene />;
}

export function OrbitBackdrop({ name }) {
  const { Backdrop } = backdrops[name];
  return <Svg width="100%" height="100%" viewBox="0 0 320 160" preserveAspectRatio="none">
    <Backdrop />
  </Svg>;
}

export function OrbitIcons() {
  return <View style={styles.icons}>
    {featuredIcons.map(({ id, angle, ...place }) => <Image key={id} source={getPreviewSource(id)}
      style={[styles.icon, {
        left: place.left + '%', top: place.top + '%', width: place.width + '%', height: place.height + '%',
        transform: [{ rotate: angle + 'deg' }],
      }]} />)}
    <OrbitArt name="icons" />
  </View>;
}

const styles = StyleSheet.create({
  icons: { width: '100%', aspectRatio: 2, marginVertical: 'auto' },
  icon: { position: 'absolute', borderRadius: RADIUS.card },
});
