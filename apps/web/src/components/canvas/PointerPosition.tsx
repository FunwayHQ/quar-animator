/**
 * The status bar's pointer position, to a tenth of a unit. It keeps its own
 * state, so following the pointer redraws this label rather than the whole
 * canvas on every mouse move.
 */

import { useEffect, useState } from 'react';
import type { Vector2 } from '@quar/types';

/** Shows a world position in the status bar; set by the readout while it's mounted. */
export type ShowPointerPosition = (worldPos: Vector2) => void;

export function PointerPosition({
  showRef,
  className,
}: {
  showRef: { current: ShowPointerPosition | null };
  className?: string;
}) {
  const [pos, setPos] = useState<Vector2>({ x: 0, y: 0 });
  useEffect(() => {
    showRef.current = (worldPos) => {
      const x = Math.round(worldPos.x * 10) / 10;
      const y = Math.round(worldPos.y * 10) / 10;
      // The same reading again draws nothing
      setPos((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
    };
    return () => {
      showRef.current = null;
    };
  }, [showRef]);
  return (
    <span className={className}>
      X: {pos.x.toFixed(1)} Y: {pos.y.toFixed(1)}
    </span>
  );
}
