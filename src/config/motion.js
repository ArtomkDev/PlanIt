export const DURATION = Object.freeze({ fast: 120, base: 180, slow: 240, page: 300 });

export const EXIT_DURATION = Object.freeze({ fast: 80, base: 120, slow: 160, page: 220 });

// Cubic-bezier control points; Reanimated takes them as Easing.bezier(...CURVES.standard).
export const CURVES = Object.freeze({
  standard: [0.2, 0, 0, 1],
  enter: [0, 0, 0, 1],
  exit: [0.3, 0, 1, 1],
});

export const cssEasing = (name = 'standard') => `cubic-bezier(${CURVES[name].join(', ')})`;

// `duration` is a DURATION name or milliseconds; `properties` is one CSS property or a list of them.
export const cssTransition = (properties, duration = 'fast', curve = 'standard') => {
  const milliseconds = typeof duration === 'number' ? duration : DURATION[duration];
  return [].concat(properties)
    .map(property => `${property} ${milliseconds}ms ${cssEasing(curve)}`)
    .join(', ');
};

export const motionDuration = (ms, reduceMotion) => (reduceMotion ? 0 : ms);
