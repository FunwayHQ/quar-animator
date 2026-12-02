/**
 * A painting tool's reach as a ring round the pointer, so its size (the
 * panel's, or [ and ]) shows before it touches anything. A dark halo under a
 * light line keeps it seen on light and dark artwork alike.
 *
 * - The Eraser is the same size on screen at any zoom, so its ring is too.
 * - The Brush paints a width on the page (T6.16, D20): its ring is that
 *   width at the zoom, and follows the zoom.
 */

import React, { useEffect, useReducer, useRef, useState } from 'react';
import type { Camera } from '@quar/core';
import { useEditorStore } from '../../stores/editorStore';

interface CursorRingProps {
  canvasWidth: number;
  canvasHeight: number;
  /** The ring's radius on screen, in pixels. */
  radius: number;
  /** Its test ids: `${name}-cursor` and `${name}-ring`. */
  name: string;
}

function CursorRing({ canvasWidth, canvasHeight, radius, name }: CursorRingProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      // Off the canvas, no ring
      const over = x >= 0 && y >= 0 && x <= canvasWidth && y <= canvasHeight;
      setPointer(over ? { x, y } : null);
    };
    window.addEventListener('pointermove', handleMove);
    return () => window.removeEventListener('pointermove', handleMove);
  }, [canvasWidth, canvasHeight]);

  return (
    <svg
      ref={svgRef}
      data-testid={`${name}-cursor`}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: canvasWidth,
        height: canvasHeight,
        pointerEvents: 'none',
        zIndex: 999,
      }}
    >
      {pointer && (
        <g data-testid={`${name}-ring`}>
          <circle
            cx={pointer.x}
            cy={pointer.y}
            r={radius}
            fill="none"
            stroke="rgba(0, 0, 0, 0.5)"
            strokeWidth={3}
          />
          <circle
            cx={pointer.x}
            cy={pointer.y}
            r={radius}
            fill="none"
            stroke="rgba(255, 255, 255, 0.95)"
            strokeWidth={1}
          />
        </g>
      )}
    </svg>
  );
}

interface EraserCursorOverlayProps {
  canvasWidth: number;
  canvasHeight: number;
}

export const EraserCursorOverlay: React.FC<EraserCursorOverlayProps> = (props) => {
  const radius = useEditorStore((s) => s.eraserSize);
  return <CursorRing {...props} radius={radius} name="eraser" />;
};

interface BrushCursorOverlayProps extends EraserCursorOverlayProps {
  camera: Camera;
}

/** The Brush's width at the pointer, as wide on screen as it paints at this zoom. */
export const BrushCursorOverlay: React.FC<BrushCursorOverlayProps> = ({ camera, ...props }) => {
  const size = useEditorStore((s) => s.brushSize);
  // Drawn again as the view zooms
  const [, zoomed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => camera.on('zoomChange', zoomed), [camera]);
  // Never smaller than a dot to aim with
  const radius = Math.max(1.5, (size * camera.zoom) / 2);
  return <CursorRing {...props} radius={radius} name="brush" />;
};
