import { useCallback, useEffect, useState } from 'react';

function readStoredSize(storageKey: string, defaultSize: number, minSize: number): number {
  try {
    const stored = Number(window.localStorage.getItem(storageKey));
    return Number.isFinite(stored) && stored >= minSize ? stored : defaultSize;
  } catch {
    return defaultSize;
  }
}

/**
 * A panel's size in CSS pixels, remembered across sessions in localStorage.
 * Never below `minSize`, and rounded; callers cap it at the space available.
 */
export function useRememberedSize(
  storageKey: string,
  defaultSize: number,
  minSize: number
): [number, (size: number) => void] {
  const [size, setSizeState] = useState(() => readStoredSize(storageKey, defaultSize, minSize));

  const setSize = useCallback(
    (next: number) => {
      setSizeState(Math.max(minSize, Math.round(next)));
    },
    [minSize]
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, String(size));
    } catch {
      // Storage can be unavailable (private mode, blocked site data).
    }
  }, [storageKey, size]);

  return [size, setSize];
}
