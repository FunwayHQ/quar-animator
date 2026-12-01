/**
 * Tests for the Pen's on-canvas preview
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '../../test/utils';
import { Camera } from '@quar/core';
import type { PathPoint } from '@quar/types';
import { PenToolOverlay } from './PenToolOverlay';

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

describe('PenToolOverlay', () => {
  it('draws the path placed so far and the line on to the pointer', () => {
    const camera = new Camera();
    render(
      <PenToolOverlay
        points={[corner(0, 0), corner(100, 0)]}
        rubberBand={{ to: { x: 100, y: 100 }, closing: false }}
        camera={camera}
      />
    );

    const start = camera.worldToScreen({ x: 0, y: 0 });
    expect(screen.getByTestId('pen-path-preview').getAttribute('d')).toMatch(
      new RegExp(`^M ${start.x} ${start.y} C`)
    );
    const pointer = camera.worldToScreen({ x: 100, y: 100 });
    expect(screen.getByTestId('pen-rubber-band').getAttribute('d')).toMatch(
      new RegExp(`${pointer.x} ${pointer.y}$`)
    );
  });

  it('lights up the first point when a click would close the path', () => {
    const camera = new Camera();
    const points = [corner(0, 0), corner(100, 0), corner(50, 80)];
    const { rerender } = render(
      <PenToolOverlay
        points={points}
        rubberBand={{ to: { x: 1, y: 1 }, closing: true }}
        camera={camera}
      />
    );
    expect(screen.getByTestId('pen-first-point').getAttribute('class')).toMatch(/pointClosing/);

    rerender(
      <PenToolOverlay
        points={points}
        rubberBand={{ to: { x: 40, y: 40 }, closing: false }}
        camera={camera}
      />
    );
    expect(screen.getByTestId('pen-first-point').getAttribute('class')).not.toMatch(/pointClosing/);
  });

  it('lights up the point or handle end the Pen would take hold of', () => {
    const camera = new Camera();
    const smooth: PathPoint = {
      position: { x: 100, y: 0 },
      handleIn: { x: -40, y: 0 },
      handleOut: { x: 40, y: 0 },
      type: 'smooth',
    };
    const { rerender } = render(
      <PenToolOverlay
        points={[corner(0, 0), smooth]}
        rubberBand={null}
        camera={camera}
        hover={{ kind: 'point', index: 1 }}
      />
    );
    expect(screen.getByTestId('pen-point-1').getAttribute('class')).toMatch(/hovered/);
    expect(screen.getByTestId('pen-handle-in-1').getAttribute('class')).not.toMatch(/hovered/);

    rerender(
      <PenToolOverlay
        points={[corner(0, 0), smooth]}
        rubberBand={null}
        camera={camera}
        hover={{ kind: 'handle-in', index: 1 }}
      />
    );
    expect(screen.getByTestId('pen-handle-in-1').getAttribute('class')).toMatch(/hovered/);
    expect(screen.getByTestId('pen-point-1').getAttribute('class')).not.toMatch(/hovered/);
  });

  it('draws no line to the pointer without one', () => {
    render(<PenToolOverlay points={[corner(0, 0)]} rubberBand={null} camera={new Camera()} />);
    expect(screen.queryByTestId('pen-rubber-band')).toBeNull();
  });
});
