import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useRememberedSize } from './useRememberedSize';

describe('useRememberedSize', () => {
  beforeEach(() => {
    window.localStorage.removeItem('size-a');
    window.localStorage.removeItem('size-b');
  });

  it('keeps each size under its own key', () => {
    const a = renderHook(() => useRememberedSize('size-a', 200, 100));
    const b = renderHook(() => useRememberedSize('size-b', 300, 100));

    act(() => a.result.current[1](250));

    expect(a.result.current[0]).toBe(250);
    expect(b.result.current[0]).toBe(300);
    expect(window.localStorage.getItem('size-a')).toBe('250');
    expect(window.localStorage.getItem('size-b')).toBe('300');
  });

  it('ignores a stored size under the minimum, and never goes below it', () => {
    window.localStorage.setItem('size-a', '50');
    const { result } = renderHook(() => useRememberedSize('size-a', 200, 100));
    expect(result.current[0]).toBe(200);

    act(() => result.current[1](20));
    expect(result.current[0]).toBe(100);
  });
});
