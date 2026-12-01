import { useRememberedSize } from './useRememberedSize';

const STORAGE_KEY = 'quar-animator-timeline-height';

export const DEFAULT_TIMELINE_HEIGHT = 200;
export const MIN_TIMELINE_HEIGHT = 120;

/**
 * Height of the expanded timeline panel in CSS pixels, remembered across
 * sessions. Callers clamp the upper bound to the space available.
 */
export function useTimelineHeight(): [number, (height: number) => void] {
  return useRememberedSize(STORAGE_KEY, DEFAULT_TIMELINE_HEIGHT, MIN_TIMELINE_HEIGHT);
}
