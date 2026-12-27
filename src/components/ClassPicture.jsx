import React, { useId, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, G, LinearGradient, Rect, Stop } from 'react-native-svg';
import CardPattern from './CardPattern';
import { classIllustrations } from './ClassIllustrations';

export function ClassPictureBackground({ picture, fullWidthText = false }) {
  const [size, setSize] = useState({ width: 300, height: 100 });
  return <View pointerEvents="none" accessible={false}
    style={[StyleSheet.absoluteFill, { backgroundColor: picture.colors[0] }]}
    onLayout={({ nativeEvent: { layout } }) => {
      if (layout.width && layout.height) setSize({ width: layout.width, height: layout.height });
    }}>
    <ClassPicture picture={picture} size={size} fullWidthText={fullWidthText} />
  </View>;
}

const ClassPicture = React.memo(function ClassPicture({ picture, size, ratio = 2, subdued = false, fullWidthText = false, hasTimeBadge = false }) {
  const id = useId().replace(/[^a-z0-9]/gi, '');
  if (picture.pattern) {
    if (!size?.height) return null;
    return <CardPattern pattern={picture.pattern} size={size} subdued={subdued} fullWidthText={fullWidthText} shade={picture.shade} />;
  }
  const { colors } = picture;
  const Artwork = classIllustrations[picture.id];
  const width = Math.max(1, Math.round(120 * (size?.height ? size.width / size.height : ratio)));
  // Keep the 352 × 100 drawing pinned to the lower right, below the time badge.
  const scale = Math.min(fullWidthText ? 0.8 : 1.2, width / 215);
  const compact = width < 210;
  const week = compact && !fullWidthText;
  return <Svg width="100%" height="100%" viewBox={`0 0 ${width} 120`} preserveAspectRatio="none">
    <Defs>
      <LinearGradient id={id + 'sky'} x1="0%" y1="0%" x2="100%" y2="25%">
        <Stop offset="0%" stopColor={colors[0]} />
        <Stop offset="53%" stopColor={colors[1]} />
        <Stop offset="100%" stopColor={colors[2]} />
      </LinearGradient>
      <LinearGradient id={id + 'shade'} x1="0%" y1="0%" x2={week ? '0%' : '100%'} y2={week ? '100%' : '0%'}>
        <Stop offset="0%" stopColor={colors[0]} stopOpacity={week ? 0.3 : 0.55} />
        <Stop offset={week ? '69%' : '54%'} stopColor={colors[0]} stopOpacity={week || fullWidthText ? 0.58 : 0.2} />
        <Stop offset={week ? '83%' : '78%'} stopColor={colors[0]} stopOpacity={fullWidthText ? 0.43 : week ? 0.2 : 0.04} />
      </LinearGradient>
    </Defs>
    <Rect width={width} height={120} fill={`url(#${id}sky)`} />
    <G transform={`translate(${width - 352 * scale} ${120 - 100 * scale}) scale(${scale})`}
      strokeLinecap="round" strokeLinejoin="round">
      <Artwork compact={compact} task={fullWidthText} hasTimeBadge={hasTimeBadge} id={id} />
    </G>
    <Rect width={width} height={120} fill={`url(#${id}shade)`} />
    {subdued && <Rect width={width} height={120} fill={colors[0]} opacity={0.34} />}
  </Svg>;
});

export default ClassPicture;
