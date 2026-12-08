import React from "react";
import { Platform, View } from "react-native";
import {
  createPerceptualGradientStops,
  multiplyColorAlpha,
  normalizeGradientStops,
  resolveValidColor,
} from "../../utils/gradientColors";

const DEFAULT_FALLBACK_COLOR = "#ccc";
const formatStopPosition = (position) => `${Math.round(position * 10000) / 100}%`;

const normalizeAngle = (angle) => ((angle % 360) + 360) % 360;

const getPointValue = (point, key, fallback) => {
  const value = Number(point?.[key]);
  return Number.isFinite(value) ? value : fallback;
};

export const getGradientAngleFromPoints = (
  start,
  end,
  fallbackAngle = 90,
) => {
  if (!start && !end) return normalizeAngle(fallbackAngle);

  const startX = getPointValue(start, "x", 0.5);
  const startY = getPointValue(start, "y", 0);
  const endX = getPointValue(end, "x", 0.5);
  const endY = getPointValue(end, "y", 1);
  const deltaX = endX - startX;
  const deltaY = endY - startY;

  if (Math.abs(deltaX) < 0.0001 && Math.abs(deltaY) < 0.0001) {
    return normalizeAngle(fallbackAngle);
  }

  return normalizeAngle(Math.atan2(deltaY, deltaX) * (180 / Math.PI));
};

export const createGradientDefinition = ({
  colors = [],
  locations,
  type = "linear",
  angle,
  start,
  end,
} = {}) => {
  const directColors = Array.isArray(colors) ? colors : [];
  const directLocations = Array.isArray(locations) ? locations : [];
  const numericAngle = Number(angle);
  const resolvedAngle = Number.isFinite(numericAngle)
    ? normalizeAngle(numericAngle)
    : getGradientAngleFromPoints(start, end, 90);

  return {
    type: type === "radial" || type === "radial-gradient" ? "radial" : "linear",
    angle: resolvedAngle,
    colors: directColors.map((entry, index) => ({
      color: typeof entry === "string" ? entry : entry?.color,
      position: Number.isFinite(Number(directLocations[index]))
        ? Number(directLocations[index])
        : entry?.position,
    })),
  };
};

const resolveLayer = (
  layer,
  fallbackOpacity = 1,
  fallbackSmoothColors = true,
) => {
  if (!layer) return null;

  const gradient = layer.gradient
    || (
      Array.isArray(layer.colors)
        ? createGradientDefinition(layer)
        : layer
  );
  const opacity = layer.opacity ?? fallbackOpacity;
  const normalizedStops = normalizeGradientStops(gradient);
  const smoothColors = layer.smoothColors ?? fallbackSmoothColors;
  const displayStops = smoothColors
    ? createPerceptualGradientStops(normalizedStops)
    : normalizedStops;
  const stops = displayStops.map((stop) => ({
    ...stop,
    color: multiplyColorAlpha(stop.color, opacity, stop.color),
  }));

  const rawAngle = Number(gradient.angle);
  const angle = Number.isFinite(rawAngle) ? rawAngle : 0;
  const colorStopsText = stops
    .map((stop) => `${stop.color} ${formatStopPosition(stop.position)}`)
    .join(", ");

  const backgroundImage = stops.length < 2
    ? null
    : gradient.type === "radial"
      ? `radial-gradient(circle, ${colorStopsText})`
      // PlanIt angles use 0° = left-to-right. CSS uses 90° for that direction.
      : `linear-gradient(${normalizeAngle(angle + 90)}deg, ${colorStopsText})`;

  return { stops, backgroundImage };
};

const computeGradientSurfaceStyle = ({
  gradient,
  layers,
  colors,
  locations,
  type = "linear",
  angle,
  start,
  end,
  gradientOpacity = 1,
  smoothColors = true,
  fallbackColor = null,
} = {}) => {
  const layerInputs = Array.isArray(layers) && layers.length > 0
    ? layers
    : [
      gradient
        ? { gradient, opacity: gradientOpacity, smoothColors }
        : {
          colors,
          locations,
          type,
          angle,
          start,
          end,
          opacity: gradientOpacity,
          smoothColors,
        },
    ];
  const resolvedLayers = layerInputs
    .map((layer) => resolveLayer(layer, gradientOpacity, smoothColors))
    .filter(Boolean);
  const automaticFallback = [...resolvedLayers]
    .reverse()
    .find((layer) => layer.stops.length > 0)
    ?.stops[0]?.color;
  const resolvedFallback = resolveValidColor(fallbackColor)
    || automaticFallback
    || DEFAULT_FALLBACK_COLOR;
  const backgroundImage = resolvedLayers
    .map((layer) => layer.backgroundImage)
    .filter(Boolean)
    .join(", ");

  if (!backgroundImage) {
    return { backgroundColor: resolvedFallback };
  }

  return Platform.OS === "web"
    ? {
      backgroundImage,
      backgroundRepeat: "no-repeat",
    }
    : {
      experimental_backgroundImage: backgroundImage,
      // Overscan the native tile symmetrically so fractional device pixels
      // cannot reveal the surface underneath at any rounded edge.
      experimental_backgroundSize: "102% 102%",
      experimental_backgroundPosition: "center",
      // React Native defaults experimental backgrounds to `repeat`. Fractional
      // physical pixels can then expose a repeated first/last gradient row as a
      // bright seam along rounded cards and small previews.
      experimental_backgroundRepeat: "no-repeat",
    };
};

// Schedules reuse a handful of gradients, while resolving their perceptual stops
// costs dozens of colour parses on every card mount.
const SURFACE_STYLE_CACHE_LIMIT = 256;
const surfaceStyleCache = new Map();

export const getGradientSurfaceStyle = (options = {}) => {
  const key = JSON.stringify(options);
  if (!surfaceStyleCache.has(key)) {
    if (surfaceStyleCache.size >= SURFACE_STYLE_CACHE_LIMIT) {
      surfaceStyleCache.delete(surfaceStyleCache.keys().next().value);
    }
    surfaceStyleCache.set(key, computeGradientSurfaceStyle(options));
  }
  return surfaceStyleCache.get(key);
};

export const getGradientBackgroundStyle = (
  gradient,
  fallbackColor = null,
  options = {},
) => getGradientSurfaceStyle({ gradient, fallbackColor, ...options });

const GradientBackground = React.forwardRef(function GradientBackground({
  component: Component = View,
  gradient = null,
  layers = null,
  colors = null,
  locations = null,
  type = "linear",
  angle,
  start,
  end,
  gradientOpacity = 1,
  smoothColors = true,
  fallbackColor = null,
  style,
  children,
  ...props
}, ref) {
  const backgroundStyle = React.useMemo(() => getGradientSurfaceStyle({
    gradient,
    layers,
    colors,
    locations,
    type,
    angle,
    start,
    end,
    gradientOpacity,
    smoothColors,
    fallbackColor,
  }), [gradient, layers, colors, locations, type, angle, start, end, gradientOpacity, smoothColors, fallbackColor]);
  const composedStyle = typeof style === "function"
    ? (state) => [style(state), backgroundStyle]
    : [style, backgroundStyle];

  return (
    <Component ref={ref} {...props} style={composedStyle}>
      {children}
    </Component>
  );
});

GradientBackground.displayName = "GradientBackground";

export default GradientBackground;
