import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePreviewRelease } from './usePreviewRelease';

describe('usePreviewRelease (T1.10)', () => {
  it("frees the preview's cached shape when it ends, not while it's drawn", () => {
    const invalidateCache = vi.fn();
    const rendererRef = { current: { invalidateCache } };
    const { rerender } = renderHook(({ id }) => usePreviewRelease(id, rendererRef), {
      initialProps: { id: null as string | null },
    });

    rerender({ id: '__tool-preview__' });
    rerender({ id: '__tool-preview__' });
    expect(invalidateCache).not.toHaveBeenCalled();

    rerender({ id: null });
    expect(invalidateCache).toHaveBeenCalledWith('__tool-preview__');
    expect(invalidateCache).toHaveBeenCalledTimes(1);
  });

  it('frees one preview when another takes its place', () => {
    const invalidateCache = vi.fn();
    const rendererRef = { current: { invalidateCache } };
    const { rerender } = renderHook(({ id }) => usePreviewRelease(id, rendererRef), {
      initialProps: { id: 'text-box-preview' as string | null },
    });
    rerender({ id: '__eraser-preview__' });
    expect(invalidateCache).toHaveBeenCalledWith('text-box-preview');
  });
});
