import { createContext, useContext } from "react";

const DEFAULT_SURFACE = Object.freeze({
  presentation: null,
  keyboardOpen: false,
  keyboardHeight: 0,
  bottomInset: 0,
  headerInset: 0,
});

export const BottomSheetSurfaceContext = createContext(DEFAULT_SURFACE);

export function useBottomSheetSurface() {
  return useContext(BottomSheetSurfaceContext);
}
