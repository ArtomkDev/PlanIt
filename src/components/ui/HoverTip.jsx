// Hover tooltips only exist on the web; native screens have no pointer to hover with.
const NO_TIP = { hoverProps: {}, tip: null };

export const useHoverTip = () => NO_TIP;

export function KeyCaps() {
  return null;
}
