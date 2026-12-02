/**
 * What comes onto the canvas from elsewhere (T5.2, C21): pasted (Ctrl+V,
 * Edit › Paste, the canvas's menu) and dropped (pictures, SVGs, videos,
 * GIFs, sounds, project files).
 *
 * - Pasted: layers copied in Quar Animator (any window or browser), an SVG
 *   (as text or HTML, as Figma and Illustrator copy it) or a picture, put in
 *   the middle of the view; else the editor's own clipboard.
 * - Dropped: a project file opens; sounds go on the timeline at the playhead;
 *   videos and animated GIFs become clips; a picture or SVG lands where it's
 *   dropped.
 */

import { useCallback, useEffect, useState, type RefObject } from 'react';
import { createGroupNode, findSvgMarkup, importSvg } from '@quar/core';
import type { Camera, SceneGraph } from '@quar/core';
import type { ImageNode, Vector2 } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { intoArtboardBeneath } from '../../services/intoArtboard';
import { setCanvasViewBounds, setCanvasViewCenter } from '../../services/canvasView';
import { isSoundFile } from '../../services/soundFiles';
import { importSoundFiles } from '../../services/soundImport';
import { importVideoFiles, isGifFile, isVideoFile, sortGifFiles } from '../../services/videoImport';
import { decodeClipboard } from '../../services/systemClipboard';
import {
  MENU_PASTE_EVENT,
  isClipboardRefusal,
  pasteOwnClipboard,
  type SystemPaste,
} from '../../hooks/useSystemClipboard';
import { toast } from '../common/Toast';

/** The largest picture pasted or dropped. */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

const FIGMA_HINT =
  'Figma uses a proprietary format. In Figma, right-click → Copy/Paste as → Copy as SVG, then paste here.';

const isFigmaClipboard = (text: string) => text.includes('figmeta') || text.includes('data-buffer');

const isSvgFile = (file: File) =>
  file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');

const typingIn = () => {
  const tag = (document.activeElement as HTMLElement | null)?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
};

/**
 * An SVG's artwork added to the scene, centered on `position`, as one undo
 * step and selected (several top-level shapes come wrapped in a group). An
 * SVG with nothing to import says so and changes nothing.
 */
export function importSvgAt(svgString: string, sg: SceneGraph, position: Vector2): void {
  // Ids no other import has. Counted up from the time in milliseconds, an SVG
  // of 500 shapes took the ids of the next 500 milliseconds too, and another
  // import in that time failed
  const prefix = `node_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  let count = 0;
  const generateId = () => {
    let id = `${prefix}_${count++}`;
    while (sg.getNode(id)) id = `${prefix}_${count++}`;
    return id;
  };

  const { undoStack, redoStack, canUndo, canRedo } = useEditorStore.getState();
  try {
    useEditorStore.getState().pushUndo(sg);
    const result = importSvg(svgString, sg, generateId, {
      centerAtOrigin: false,
      position,
    });
    if (result.rootIds.length === 0) {
      // Nothing came in: no undo step for it
      useEditorStore.setState({ undoStack, redoStack, canUndo, canRedo });
      toast.error(result.warnings[0] ?? 'The SVG has nothing to import');
      return;
    }
    if (result.rootIds.length > 1) {
      const groupId = generateId();
      const group = createGroupNode(groupId, 'Imported SVG');
      sg.addNode(group);
      for (const rootId of result.rootIds) {
        sg.moveNode(rootId, groupId);
      }
      intoArtboardBeneath(sg, groupId);
      useEditorStore.setState({ selectedNodeIds: new Set([groupId]) });
    } else {
      for (const rootId of result.rootIds) intoArtboardBeneath(sg, rootId);
      useEditorStore.setState({ selectedNodeIds: new Set(result.rootIds) });
    }
  } catch {
    toast.error('Could not import the SVG');
  }
}

/**
 * A picture added to the scene at its own size, centered on `position`, as
 * one undo step and selected, once it's read and decoded.
 */
export function addPictureAt(sg: SceneGraph, picture: Blob, position: Vector2, name: string) {
  const reader = new FileReader();
  reader.onload = () => {
    const dataUri = reader.result as string;
    const img = new Image();
    img.onload = () => {
      const nodeId = `node_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const imageNode: ImageNode = {
        id: nodeId,
        name,
        type: 'image',
        parent: null,
        children: [],
        transform: {
          position: { x: position.x, y: position.y },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0.5, y: 0.5 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        src: dataUri,
        width: img.naturalWidth,
        height: img.naturalHeight,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        cornerRadius: [0, 0, 0, 0],
      };

      useEditorStore.getState().pushUndo(sg);
      sg.addNode(imageNode);
      intoArtboardBeneath(sg, nodeId);
      useEditorStore.setState({ selectedNodeIds: new Set([nodeId]) });
    };
    img.src = dataUri;
  };
  reader.readAsDataURL(picture);
}

export interface CanvasImportOptions {
  sceneGraph: SceneGraph;
  cameraRef: RefObject<Camera | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** Opens a dropped project file (.quar or .json). */
  onProjectFileDrop?: (file: File) => void | Promise<void>;
}

export interface CanvasImport {
  /** Pastes as Ctrl+V does; when nothing pasted, says why (Edit › Paste, the canvas's menu). */
  pasteFromMenus: () => void;
  /** A file is dragged over the canvas: the drop hint shows. */
  isFileDragOver: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
}

export function useCanvasImport({
  sceneGraph,
  cameraRef,
  canvasRef,
  onProjectFileDrop,
}: CanvasImportOptions): CanvasImport {
  const [isFileDragOver, setIsFileDragOver] = useState(false);

  // The middle of the view, in the world
  const getCanvasCenter = useCallback(() => {
    const camera = cameraRef.current;
    if (!camera) return { x: 0, y: 0 };
    return camera.screenToWorld({
      x: (canvasRef.current?.clientWidth ?? 800) / 2,
      y: (canvasRef.current?.clientHeight ?? 600) / 2,
    });
  }, [cameraRef, canvasRef]);

  // What's put in the middle of the canvas from elsewhere (a symbol from the
  // Symbols panel, a video fitted to the view) goes where this canvas is looking
  useEffect(() => {
    setCanvasViewCenter(getCanvasCenter);
    setCanvasViewBounds(() => cameraRef.current?.getVisibleBounds() ?? null);
    return () => {
      setCanvasViewCenter(null);
      setCanvasViewBounds(null);
    };
  }, [getCanvasCenter, cameraRef]);

  const importSvgString = useCallback(
    (svgString: string) => importSvgAt(svgString, sceneGraph, getCanvasCenter()),
    [getCanvasCenter, sceneGraph]
  );

  const importImageBlob = useCallback(
    (blob: Blob) => {
      if (blob.size > MAX_PICTURE_BYTES) return;
      addPictureAt(sceneGraph, blob, getCanvasCenter(), 'Pasted Image');
    },
    [getCanvasCenter, sceneGraph]
  );

  /**
   * Read system clipboard via Clipboard API and import SVG/images.
   * 'pasted' if external content was found; else fall back to internal paste
   * ('refused': the browser didn't let us read the clipboard).
   */
  const pasteFromSystemClipboard = useCallback(async (): Promise<SystemPaste> => {
    if (!navigator.clipboard) return 'nothing';
    let refused = false;

    // 1. Try readText() first — auto-grants in user gesture context (no permission prompt).
    //    Handles SVG copied from Figma/Illustrator/Inkscape/browsers as text.
    try {
      const text = await navigator.clipboard.readText();
      // Layers copied in Quar Animator, maybe in another window or browser
      const layers = decodeClipboard(text);
      if (layers) {
        useEditorStore.getState().pastePayload(sceneGraph, layers);
        return 'pasted';
      }
      if (text) {
        const svgMatch = findSvgMarkup(text);
        if (svgMatch) {
          importSvgString(svgMatch);
          return 'pasted';
        }
      }
    } catch (error) {
      // readText denied or unavailable
      refused = isClipboardRefusal(error);
    }

    // 2. Try read() for text/html (Figma/Illustrator put SVG there) and images.
    //    May show a permission prompt on first use — race with a timeout
    //    so it doesn't hang indefinitely if user ignores the prompt.
    try {
      if (typeof navigator.clipboard.read === 'function') {
        const timeoutPromise = new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), 2000)
        );
        const itemsOrNull = await Promise.race([navigator.clipboard.read(), timeoutPromise]);
        if (itemsOrNull) {
          // Check text/html first (Figma, Illustrator, etc. put SVG in text/html)
          for (const item of itemsOrNull) {
            if (item.types.includes('text/html')) {
              try {
                const htmlBlob = await item.getType('text/html');
                const html = await htmlBlob.text();
                const layers = decodeClipboard(null, html);
                if (layers) {
                  useEditorStore.getState().pastePayload(sceneGraph, layers);
                  return 'pasted';
                }
                const svgMatch = findSvgMarkup(html);
                if (svgMatch) {
                  importSvgString(svgMatch);
                  return 'pasted';
                }
                if (isFigmaClipboard(html)) {
                  toast.info(FIGMA_HINT, 8000);
                  return 'pasted'; // Handled (with message), don't fall through to internal paste
                }
              } catch {
                // Failed to read text/html
              }
            }
          }
          // Then check for image content
          for (const item of itemsOrNull) {
            for (const type of item.types) {
              if (type.startsWith('image/')) {
                const imageBlob = await item.getType(type);
                importImageBlob(imageBlob);
                return 'pasted';
              }
            }
          }
        }
      }
    } catch (error) {
      // clipboard.read denied or unavailable
      refused ||= isClipboardRefusal(error);
    }

    return refused ? 'refused' : 'nothing';
  }, [importSvgString, importImageBlob, sceneGraph]);

  // Paste from a menu (this canvas's, or Edit > Paste): as Ctrl+V does, and
  // when nothing pasted, say why
  const pasteFromMenus = useCallback(() => {
    void pasteFromSystemClipboard().then((result) => {
      if (result !== 'pasted') pasteOwnClipboard(sceneGraph, result === 'refused');
    });
  }, [pasteFromSystemClipboard, sceneGraph]);

  // Handle native paste event (backup for when Clipboard API is unavailable)
  const handlePaste = useCallback(
    (e: ClipboardEvent) => {
      if (typingIn()) return;
      e.preventDefault();
      const pasteOwn = () => useEditorStore.getState().pasteClipboard(sceneGraph);

      // Layers copied in Quar Animator (another window or browser, or this one)
      const layers = decodeClipboard(
        e.clipboardData?.getData('text/plain'),
        e.clipboardData?.getData('text/html')
      );
      if (layers) {
        useEditorStore.getState().pastePayload(sceneGraph, layers);
        return;
      }

      const items = e.clipboardData?.items;
      if (!items || items.length === 0) {
        pasteOwn();
        return;
      }

      // Scan clipboard items from the paste event
      let imageItem: DataTransferItem | null = null;
      let htmlItem: DataTransferItem | null = null;
      let plainTextItem: DataTransferItem | null = null;
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (item.type.startsWith('image/') && !imageItem) imageItem = item;
        if (item.type === 'text/html' && !htmlItem) htmlItem = item;
        if (item.type === 'text/plain' && !plainTextItem) plainTextItem = item;
      }

      const textItem = htmlItem || plainTextItem;

      if (textItem) {
        const capturedImageItem = imageItem;
        textItem.getAsString((text: string) => {
          const svgMatch = findSvgMarkup(text);
          if (svgMatch) {
            importSvgString(svgMatch);
            return;
          }
          // Figma/proprietary clipboard formats: say how to copy as SVG
          if (isFigmaClipboard(text)) {
            toast.info(FIGMA_HINT, 8000);
            return;
          }
          if (capturedImageItem) {
            const file = capturedImageItem.getAsFile();
            if (file) importImageBlob(file);
          } else {
            pasteOwn();
          }
        });
        return;
      }

      if (imageItem) {
        const file = imageItem.getAsFile();
        if (file) importImageBlob(file);
        return;
      }

      pasteOwn();
    },
    [importSvgString, importImageBlob, sceneGraph]
  );

  // Document-level paste handler with dual strategy:
  // 1. Ctrl+V keydown does NOT preventDefault — lets the native paste event fire,
  //    giving handlePaste access to all MIME types (text/html from Figma, images, etc.)
  // 2. Clipboard API fallback fires after 300ms if no paste event was received
  //    (e.g., when no focusable element captures the paste).
  useEffect(() => {
    const pasteHandledRef = { current: false };
    const pasteOwn = () => useEditorStore.getState().pasteClipboard(sceneGraph);

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== 'v') return;
      if (typingIn()) return;

      // Don't preventDefault — let the browser fire the native paste event,
      // which gives access to all MIME types (text/html from Figma, images, etc.)
      pasteHandledRef.current = false;

      // Fallback: if no paste event fires within 300ms, use Clipboard API
      setTimeout(() => {
        if (pasteHandledRef.current) return;
        void pasteFromSystemClipboard()
          .then((result) => {
            if (result !== 'pasted') pasteOwn();
          })
          .catch(pasteOwn);
      }, 300);
    };

    const handleGlobalPaste = (e: ClipboardEvent) => {
      pasteHandledRef.current = true;
      handlePaste(e);
    };

    // Edit > Paste: the canvas pastes it (useSystemClipboard's pasteFromMenu)
    const handleMenuPaste = (e: Event) => {
      e.preventDefault();
      pasteFromMenus();
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    document.addEventListener('paste', handleGlobalPaste);
    window.addEventListener(MENU_PASTE_EVENT, handleMenuPaste);
    return () => {
      document.removeEventListener('keydown', handleGlobalKeyDown);
      document.removeEventListener('paste', handleGlobalPaste);
      window.removeEventListener(MENU_PASTE_EVENT, handleMenuPaste);
    };
  }, [handlePaste, pasteFromSystemClipboard, pasteFromMenus, sceneGraph]);

  // --------------------------------------------------------------------------
  // Dropped files
  // --------------------------------------------------------------------------

  const onDragOver = useCallback((e: React.DragEvent) => {
    const isFileDrag = Array.from(e.dataTransfer.types).includes('Files');
    e.preventDefault();
    if (!isFileDrag) return;
    e.dataTransfer.dropEffect = 'copy';
    setIsFileDragOver(true);
  }, []);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    const nextTarget = e.relatedTarget;
    if (!(nextTarget instanceof HTMLElement) || !e.currentTarget.contains(nextTarget)) {
      setIsFileDragOver(false);
    }
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      const files = Array.from(e.dataTransfer.files);
      if (files.length === 0) return;
      e.preventDefault();
      setIsFileDragOver(false);

      const projectFile = files.find((file) => /\.(quar|json)$/i.test(file.name));
      if (projectFile) {
        if (onProjectFileDrop) {
          void onProjectFileDrop(projectFile);
        } else {
          toast.error('Project file importing is unavailable here');
        }
        return;
      }

      // Sounds go on the timeline in view, at the playhead
      const soundFiles = files.filter(isSoundFile);
      if (soundFiles.length > 0) void importSoundFiles(sceneGraph, soundFiles);
      // Videos fitted to the artboard in view, their clips from the playhead (GIFs below)
      const videoFiles = files.filter((file) => isVideoFile(file) && !isGifFile(file));
      if (videoFiles.length > 0) void importVideoFiles(sceneGraph, videoFiles);
      const gifFiles = files.filter(isGifFile);

      const imageFile = files.find(
        (file) => !isGifFile(file) && (file.type.startsWith('image/') || isSvgFile(file))
      );
      if (!imageFile && gifFiles.length === 0) {
        if (soundFiles.length === 0 && videoFiles.length === 0) {
          toast.info('Drop an image, SVG, video, sound, or .quar project file onto the canvas');
        }
        return;
      }

      // Where it was dropped, in the world
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      if (!camera || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      const worldPos = camera.screenToWorld({ x: e.clientX - rect.left, y: e.clientY - rect.top });

      const placePicture = (pictureFile: File) => {
        if (pictureFile.size > MAX_PICTURE_BYTES) {
          toast.error('Image too large (max 10MB)');
          return;
        }
        if (isSvgFile(pictureFile)) {
          // SVG → import as vector paths
          const reader = new FileReader();
          reader.onload = () => importSvgAt(reader.result as string, sceneGraph, worldPos);
          reader.readAsText(pictureFile);
          return;
        }
        // Raster image (PNG, JPG, etc.) → import as ImageNode
        addPictureAt(sceneGraph, pictureFile, worldPos, pictureFile.name.replace(/\.[^.]+$/, ''));
      };

      if (imageFile) placePicture(imageFile);
      // An animated GIF is a clip, as a video is; a still one a picture (where no other was dropped)
      if (gifFiles.length > 0) {
        void sortGifFiles(gifFiles).then(({ animated, still }) => {
          if (animated.length > 0) void importVideoFiles(sceneGraph, animated);
          const picture = still[0];
          if (!imageFile && picture) placePicture(picture);
        });
      }
    },
    [onProjectFileDrop, sceneGraph, cameraRef, canvasRef]
  );

  return { pasteFromMenus, isFileDragOver, onDragOver, onDragLeave, onDrop };
}
