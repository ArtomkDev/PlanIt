import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { StyleSheet, View } from 'react-native';

export default function SettingsLayerHost({ children, renderShell }) {
  const [container] = useState(() => {
    if (typeof document === 'undefined') return null;
    const node = document.createElement('div');
    node.style.display = 'contents';
    return node;
  });
  const restoreFocus = useRef(null);
  const attach = useCallback((host) => {
    if (!container) return;
    if (!host) {
      const focused = container.ownerDocument.activeElement;
      if (container.contains(focused)) restoreFocus.current = focused;
      return;
    }

    // The stack keeps the same portal container when settings move into or out of the dialog.
    host.appendChild(container);
    restoreFocus.current?.focus({ preventScroll: true });
    restoreFocus.current = null;
  }, [container]);

  if (!container) return renderShell(children);
  return (
    <>
      {renderShell(<View ref={attach} style={styles.host} />)}
      {createPortal(children, container)}
    </>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, minHeight: 0, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
});
