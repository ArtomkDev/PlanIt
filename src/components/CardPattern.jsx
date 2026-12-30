import React, { useId, useMemo } from 'react';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { PATTERN_MOTIFS as motifs, PATTERN_TILE as tile } from '../config/classPatterns';

const radians = angle => angle * Math.PI / 180;

// Work in whole tiles so a small resize can reuse the path.
function repeatedPath(kind, halfWidth, halfHeight, cos, sin) {
  const radiusX = Math.ceil(halfWidth * Math.abs(cos) + halfHeight * Math.abs(sin)) + 2;
  const radiusY = Math.ceil(halfHeight * Math.abs(cos) + halfWidth * Math.abs(sin)) + 2;
  const commands = [];
  for (let y = -radiusY; y <= radiusY; y++) {
    for (let x = -radiusX; x <= radiusX; x++) {
      // Skip the corners outside a rotated card, allowing for a motif and a full tile of panning.
      if (Math.abs(x * cos - y * sin) > halfWidth + 3 || Math.abs(x * sin + y * cos) > halfHeight + 3) continue;
      commands.push(`M${x * tile} ${y * tile}`, motifs[kind].d);
    }
  }
  return commands.join('');
}

function FillGradient({ id, fill, width, height, rotation = 0, scale = 1, x = 0, y = 0 }) {
  if (fill.colors.length === 1) return null;
  // Map the card's gradient into the tile coordinate system so the colours stay put during a drag.
  const angle = radians(fill.angle);
  const half = (width * Math.abs(Math.cos(angle)) + height * Math.abs(Math.sin(angle))) / (2 * scale);
  const dx = half * Math.cos(angle - rotation);
  const dy = half * Math.sin(angle - rotation);
  return <LinearGradient id={id} gradientUnits="userSpaceOnUse" x1={x - dx} y1={y - dy} x2={x + dx} y2={y + dy}>
    {fill.colors.map((color, i) => (
      <Stop key={i} offset={i / (fill.colors.length - 1)} stopColor={color} />
    ))}
  </LinearGradient>;
}

function paint(fill, id) {
  return fill.colors.length === 1 ? fill.colors[0] : `url(#${id})`;
}

export default React.memo(function CardPattern({ pattern, size, ratio = 3, shade = 0, subdued = false, fullWidthText = false }) {
  const id = useId().replace(/[^a-z0-9]/gi, '');
  const { kind, zoom, rotation, x, y, base, ink } = pattern;
  // Only thumbnails fit a sample into a viewBox. Cards draw in layout units, even during a resize.
  const { width, height } = size ?? { width: ratio * 100, height: 100 };
  const viewBox = size ? undefined : `0 0 ${width} ${height}`;
  const scale = zoom / 100;
  const angle = radians(rotation);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = ((x * cos + y * sin) / scale) % tile;
  const dy = ((y * cos - x * sin) / scale) % tile;
  const halfWidth = Math.ceil(width / (2 * scale * tile));
  const halfHeight = Math.ceil(height / (2 * scale * tile));
  const d = useMemo(() => repeatedPath(kind, halfWidth, halfHeight, cos, sin), [kind, halfWidth, halfHeight, cos, sin]);
  const { line } = motifs[kind];
  const color = paint(ink, id + 'ink');
  const transform = `translate(${width / 2} ${height / 2}) rotate(${rotation}) scale(${scale}) translate(${dx} ${dy})`;
  return <Svg width="100%" height="100%" viewBox={viewBox} preserveAspectRatio="xMidYMid slice">
    <Defs>
      <FillGradient id={id + 'base'} fill={base} width={width} height={height} x={width / 2} y={height / 2} />
      <FillGradient id={id + 'ink'} fill={ink} width={width} height={height} rotation={angle} scale={scale} x={-dx} y={-dy} />
      {shade > 0 && <LinearGradient id={id + 'shade'} x1="0%" y1="0%" x2="100%" y2="0%">
        <Stop offset="0%" stopColor="#000000" stopOpacity={shade} />
        <Stop offset="64%" stopColor="#000000" stopOpacity={shade} />
        <Stop offset="100%" stopColor="#000000" stopOpacity={fullWidthText || width / height < 1.8 ? shade : shade * 0.55} />
      </LinearGradient>}
    </Defs>
    <Rect width="100%" height="100%" fill={paint(base, id + 'base')} />
    <Path d={d} transform={transform} fill={line ? 'none' : color} stroke={line ? color : 'none'}
      strokeWidth={line} strokeLinecap="round" strokeLinejoin="round" />
    {subdued && <Rect width="100%" height="100%" fill={base.colors[0]} opacity={0.34} />}
    {shade > 0 && <Rect width="100%" height="100%" fill={`url(#${id}shade)`} />}
  </Svg>;
});
