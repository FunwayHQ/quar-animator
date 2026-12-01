/**
 * The renderer keeps a tessellation per node id, freed when a node is
 * removed from the scene. A tool's preview is never in the scene, so its
 * entry is freed here once the preview ends (or another takes its place).
 */

import { useEffect, useRef, type RefObject } from 'react';

interface PreviewCache {
  invalidateCache(nodeId: string): void;
}

export function usePreviewRelease(
  previewId: string | null,
  rendererRef: RefObject<PreviewCache | null>
): void {
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const previous = shown.current;
    shown.current = previewId;
    if (previous && previous !== previewId) rendererRef.current?.invalidateCache(previous);
  }, [previewId, rendererRef]);
}
