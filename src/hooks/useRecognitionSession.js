import { useEffect, useRef, useState } from 'react';

const emptySelection = [];

// The sheet remounts its content when a window switches between phone and desktop layouts.
// Sources handed over on opening belong to the session and are released with it.
export default function useRecognitionSession(visible, initialSources) {
  const [sources, setSources] = useState(emptySelection);
  const [result, setResult] = useState(null);
  const cache = useRef(new Map());
  const selection = useRef([]);

  useEffect(() => {
    if (!visible) {
      setSources(emptySelection);
      setResult(null);
      return;
    }
    if (initialSources?.length) {
      selection.current = initialSources;
      setSources(initialSources);
    }
    return () => {
      cache.current.clear();
      cache.current = new Map();
      if (!selection.current.length) return;
      const { releaseSource } = require('../services/scheduleRecognitionService');
      Promise.allSettled(selection.current.map(releaseSource));
      selection.current = [];
    };
  }, [visible]);

  const changeSources = next => {
    selection.current = next;
    setSources(next);
    setResult(null);
  };
  return { sources, changeSources, result, setResult, cache: cache.current };
}
