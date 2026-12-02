/**
 * useTimelineShortcuts Hook
 * Keyboard shortcuts for timeline playback control
 */

import { useEffect, useCallback, useRef } from 'react';
import { useEditorStore } from '../stores/editorStore';
import { canvasToolBusy, pointerOverCanvas } from '../services/canvasTool';

/** Input types Space doesn't type into: there it plays and pauses too. */
const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'radio',
  'range',
  'color',
  'file',
  'reset',
  'submit',
  'image',
]);

/** Whether Space typed into this element would be text (or open a select). */
export function takesSpace(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  // A place that keeps its keys (the presentation)
  if (target.closest('[data-own-keys]')) return true;
  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  return tag === 'input' && !NON_TEXT_INPUTS.has((target as HTMLInputElement).type);
}

function isCanvas(target: EventTarget | null): boolean {
  return target instanceof HTMLCanvasElement;
}

/**
 * Whether this is the W of Alt+W. On a Mac, Option+W types "∑", so where the
 * key typed isn't a letter its place on the keyboard (code) stands in; where
 * it is, the letter counts, so W works on layouts that put it elsewhere.
 */
function isAltW(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  return /^[a-z]$/.test(key) ? key === 'w' : event.code === 'KeyW';
}

interface TimelineShortcutCallbacks {
  togglePlay: () => void;
  goToStart: () => void;
  goToEnd: () => void;
  nextFrame: () => void;
  prevFrame: () => void;
}

export function useTimelineShortcuts(callbacks: TimelineShortcutCallbacks) {
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Alt+W: toggle work area (handle before the altKey guard)
      if (event.altKey && isAltW(event) && !event.ctrlKey && !event.metaKey) {
        const target = event.target as HTMLElement | null;
        if (target && target.tagName) {
          const tagName = target.tagName.toLowerCase();
          if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
            return;
          }
        }
        event.preventDefault();
        useEditorStore.getState().toggleWorkArea();
        return;
      }

      // Ignore when ctrl/alt/meta keys are pressed (except Shift which we handle)
      if (event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }

      // Ignore when input, textarea, or select is focused
      const target = event.target as HTMLElement | null;
      if (target && target.tagName) {
        const tagName = target.tagName.toLowerCase();
        if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
          return;
        }
      }

      const state = useEditorStore.getState();

      // Shift-modified shortcuts
      if (event.shiftKey) {
        if (event.key === '<' || event.key === ',') {
          // Shift+, : jump 10 frames backward
          if (!state.isPlaying) {
            event.preventDefault();
            state.setCurrentFrame(state.currentFrame - 10);
          }
          return;
        }
        if (event.key === '>' || event.key === '.') {
          // Shift+. : jump 10 frames forward
          if (!state.isPlaying) {
            event.preventDefault();
            state.setCurrentFrame(state.currentFrame + 10);
          }
          return;
        }
        if (event.key === 'I' || event.key === 'i') {
          // Shift+I : set work area OUT (end) to current frame
          event.preventDefault();
          useEditorStore.getState().setWorkAreaToCurrentFrame('end');
          return;
        }
        if (event.key === 'O' || event.key === 'o') {
          // Shift+O : toggle onion skinning
          event.preventDefault();
          useEditorStore.getState().toggleOnionSkin();
          return;
        }
        if (event.key === 'A' || event.key === 'a') {
          // Shift+A : toggle the Animation Sequence window
          event.preventDefault();
          useEditorStore.getState().toggleSequenceWindow();
          return;
        }
        if (event.key === 'R' || event.key === 'r') {
          // Shift+R : toggle rulers
          event.preventDefault();
          useEditorStore.getState().toggleShowRulers();
          return;
        }
        if (event.key === 'G' || event.key === 'g') {
          // Shift+G : toggle guides
          event.preventDefault();
          useEditorStore.getState().toggleShowGuides();
          return;
        }
        // Don't process other keys when Shift is held (avoid unintended Shift+K, Shift+L, etc.)
        return;
      }

      switch (event.key) {
        case 'g':
        case 'G':
          // G: toggle graph editor
          event.preventDefault();
          useEditorStore.getState().toggleTimelineViewMode();
          break;

        case 'Home':
          event.preventDefault();
          callbacks.goToStart();
          break;

        case 'End':
          event.preventDefault();
          callbacks.goToEnd();
          break;

        case ',':
          // Previous frame (only when not playing)
          if (!state.isPlaying) {
            event.preventDefault();
            callbacks.prevFrame();
          }
          break;

        case '.':
          // Next frame (only when not playing)
          if (!state.isPlaying) {
            event.preventDefault();
            callbacks.nextFrame();
          }
          break;

        case 'l':
        case 'L':
          // Toggle loop
          event.preventDefault();
          useEditorStore.getState().setIsLooping(!state.isLooping);
          break;

        case 'i':
        case 'I':
          // Set work area IN (start) to current frame
          event.preventDefault();
          useEditorStore.getState().setWorkAreaToCurrentFrame('start');
          break;

        case 'k':
        case 'K':
          // Toggle auto-keyframe
          event.preventDefault();
          useEditorStore.getState().toggleAutoKeyframe();
          break;
      }
    },
    [callbacks]
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleKeyDown]);

  useSpaceToPlay(callbacks.togglePlay);
}

/**
 * Space plays and pauses wherever focus is, except in a field it types into.
 * Listening in the capture phase puts it ahead of a focused button or tab,
 * which would otherwise take Space as a click. On the canvas Space is also
 * the pan key (Space+drag), so there it plays on release, unless the pointer
 * went down while it was held. "There" is the canvas focused, or the pointer
 * over it whatever has focus (T2.4). Pressed while the canvas's tool is
 * drawing, Space is the tool's (it moves the shape, D14): it doesn't play,
 * then or on its release, and goes on to the canvas.
 */
function useSpaceToPlay(togglePlay: () => void) {
  const togglePlayRef = useRef(togglePlay);
  togglePlayRef.current = togglePlay;

  useEffect(() => {
    let canvasSpace: { pointerWentDown: boolean } | null = null;
    /** Space went down while the tool drew: it's the tool's until it's let go. */
    let toolSpace = false;

    const isPlayKey = (event: KeyboardEvent) =>
      event.key === ' ' &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !takesSpace(event.target);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPlayKey(event)) return;
      if (toolSpace || (!event.repeat && canvasToolBusy())) {
        // No click of a focused button either; the key goes on to the canvas
        toolSpace = true;
        event.preventDefault();
        return;
      }
      const onCanvas = isCanvas(event.target);
      if (onCanvas || pointerOverCanvas()) {
        // Space is the pan key there (T2.4): it plays on release instead. The
        // canvas sees the key too; focus elsewhere doesn't (no click, no scroll)
        if (!event.repeat) canvasSpace = { pointerWentDown: false };
        if (!onCanvas) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) togglePlayRef.current();
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== ' ') return;
      if (toolSpace) {
        toolSpace = false;
        event.preventDefault();
        return;
      }
      if (canvasSpace) {
        const panned = canvasSpace.pointerWentDown;
        canvasSpace = null;
        if (!isCanvas(event.target)) {
          event.preventDefault();
          event.stopPropagation();
        }
        if (!panned) togglePlayRef.current();
        return;
      }
      if (isPlayKey(event) && !isCanvas(event.target)) {
        // A focused button would take the release as a click
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const onPointerDown = () => {
      if (canvasSpace) canvasSpace.pointerWentDown = true;
    };

    // A window switch takes the key's release elsewhere: it plays nothing after
    const onBlur = () => {
      canvasSpace = null;
      toolSpace = false;
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
}
