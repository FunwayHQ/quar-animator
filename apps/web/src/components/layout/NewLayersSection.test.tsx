/**
 * New layers in Properties (T6.11, D12): the fill and stroke the next layers
 * are drawn with, chosen before drawing.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useEditorStore, DEFAULT_FILL, DEFAULT_STROKE } from '../../stores/editorStore';
import { NewLayersSection } from './NewLayersSection';

const state = () => useEditorStore.getState();

beforeEach(() => {
  state().resetDefaultPaint();
  state().resetProject();
});

describe('NewLayersSection', () => {
  it('shows the blue fill and an automatic stroke to begin with', () => {
    render(<NewLayersSection />);
    expect((screen.getByTestId('new-layers-fill-input') as HTMLInputElement).value).toBe('#6495ED');
    const stroke = screen.getByTestId('new-layers-stroke-input') as HTMLInputElement;
    expect(stroke.value).toBe('');
    expect(stroke.placeholder).toBe('Auto');
    expect((screen.getByTestId('new-layers-stroke-width') as HTMLInputElement).value).toBe(
      String(DEFAULT_STROKE.width)
    );
    expect(screen.getByTestId('new-layers-hint').textContent).toContain('strokes and text are');
    expect(screen.queryByTestId('new-layers-reset')).toBeNull();
  });

  it('chooses the fill and the stroke, and Reset puts both back', () => {
    render(<NewLayersSection />);
    fireEvent.change(screen.getByTestId('new-layers-fill-input'), {
      target: { value: '#ff0000' },
    });
    expect(state().defaultFill.color).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(state().defaultFillChosen).toBe(true);
    expect(screen.getByTestId('new-layers-hint').textContent).toContain('strokes are');

    fireEvent.change(screen.getByTestId('new-layers-stroke-input'), {
      target: { value: '#00ff00' },
    });
    const width = screen.getByTestId('new-layers-stroke-width');
    fireEvent.focus(width);
    fireEvent.change(width, { target: { value: '6' } });
    fireEvent.blur(width);
    expect(state().defaultStroke).toMatchObject({ color: { r: 0, g: 255, b: 0, a: 1 }, width: 6 });
    expect(state().defaultStrokeChosen).toBe(true);
    expect(screen.queryByTestId('new-layers-hint')).toBeNull();

    fireEvent.click(screen.getByTestId('new-layers-reset'));
    expect(state()).toMatchObject({
      defaultFill: DEFAULT_FILL,
      defaultStroke: DEFAULT_STROKE,
      defaultFillChosen: false,
      defaultStrokeChosen: false,
    });
  });

  it('turns the stroke or the fill off for new layers', () => {
    render(<NewLayersSection />);
    fireEvent.click(screen.getByTestId('new-layers-stroke-visibility'));
    expect(state().defaultStroke.visible).toBe(false);
    expect(state().defaultStrokeChosen).toBe(true);
    fireEvent.click(screen.getByTestId('new-layers-fill-visibility'));
    expect(state().defaultFill.visible).toBe(false);
  });

  it('takes no width it can’t use', () => {
    render(<NewLayersSection />);
    const width = screen.getByTestId('new-layers-stroke-width');
    fireEvent.focus(width);
    fireEvent.change(width, { target: { value: '-3' } });
    fireEvent.change(width, { target: { value: 'abc' } });
    fireEvent.blur(width);
    expect(state().defaultStroke.width).toBe(DEFAULT_STROKE.width);
    expect(state().defaultStrokeChosen).toBe(false);
  });
});
