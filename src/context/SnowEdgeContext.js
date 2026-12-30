import { createContext, useContext } from 'react';

// Only the active screen in the detailed preset supplies a landing edge for cards.
export const SnowEdgeContext = createContext(null);

export function SnowEdge(props) {
  const render = useContext(SnowEdgeContext);
  return render?.(props) ?? null;
}
