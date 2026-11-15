import { DURATION, EXIT_DURATION } from '../config/motion';

export const TOOLTIP_DELAY = 400;
export const TOOLTIP_SHIFT = 4;
// A switch that arrives later than this after the click came from somewhere else, such as a window resize.
export const TOGGLE_ANIMATION_WINDOW = 1000;

const timing = (to, delay, duration, curve) => ({ to, delay, duration, curve });

export const shouldAnimateToggle = (toggledAt, now) => toggledAt > 0 && now - toggledAt <= TOGGLE_ANIMATION_WINDOW;

// Labels leave before the width shrinks and arrive while it grows. `holdLayout` is how long the sidebar
// layout stays in place after the switch so the labels can finish leaving.
export const getSidebarTransition = (expanding, animate) => {
  const to = expanding ? 1 : 0;
  if (!animate) {
    return { width: timing(to, 0, 0, 'standard'), labels: timing(to, 0, 0, 'standard'), holdLayout: 0 };
  }
  if (expanding) {
    return {
      width: timing(1, 0, DURATION.slow, 'standard'),
      labels: timing(1, EXIT_DURATION.fast, DURATION.fast, 'enter'),
      holdLayout: 0,
    };
  }
  return {
    width: timing(0, EXIT_DURATION.fast, DURATION.slow, 'standard'),
    labels: timing(0, 0, EXIT_DURATION.fast, 'exit'),
    holdLayout: EXIT_DURATION.fast,
  };
};

export const getTooltipTransition = (visible) => (
  visible
    ? { duration: DURATION.fast, curve: 'enter' }
    : { duration: EXIT_DURATION.fast, curve: 'exit' }
);

// The first tooltip waits; once one has shown, the next ones appear at once until the pointer leaves the rail.
export const createTooltipController = ({
  onChange, delay = TOOLTIP_DELAY, setTimer = setTimeout, clearTimer = clearTimeout,
}) => {
  let activeId = null;
  let pendingId = null;
  let timer = null;
  let warm = false;

  const show = (id) => {
    if (activeId === id) return;
    activeId = id;
    onChange(id);
  };
  const cancelPending = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    pendingId = null;
  };

  return {
    hover(id) {
      cancelPending();
      if (warm) {
        show(id);
        return;
      }
      pendingId = id;
      timer = setTimer(() => {
        timer = null;
        pendingId = null;
        warm = true;
        show(id);
      }, delay);
    },
    leave(id) {
      if (pendingId === id) cancelPending();
      if (activeId === id) show(null);
    },
    leaveRail() {
      cancelPending();
      warm = false;
      show(null);
    },
    dispose: cancelPending,
  };
};
