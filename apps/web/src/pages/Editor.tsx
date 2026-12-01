import { useState } from 'react';
import { Toolbar } from '../components/layout/Toolbar';
import { Canvas } from '../components/layout/Canvas';
import { PropertiesPanel } from '../components/layout/PropertiesPanel';
import { LayerPanel } from '../components/layout/LayerPanel';
import { Timeline } from '../components/layout/Timeline';
import { MenuBar } from '../components/layout/MenuBar';
import { PageTabs } from '../components/layout/PageTabs';
import SymbolLibraryPanel from '../components/layout/SymbolLibraryPanel';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ExportDialogHost } from '../components/common/ExportDialog';
import { PresentationHost } from '../components/presentation/PresentationPlayer';
import { AnimationSequenceWindow } from '../components/common/AnimationSequenceWindow';
import { SceneGraphProvider } from '../contexts/SceneGraphContext';
import { useTimelineScope } from '../hooks/useTimelineScope';
import { usePlayback } from '../hooks/usePlayback';
import { useProjectInAddress } from '../hooks/useProjectInAddress';
import { useSoundPlayback } from '../hooks/useSoundPlayback';
import { useTimelineShortcuts } from '../hooks/useTimelineShortcuts';
import { useProjectActions } from '../hooks/useProjectActions';
import { useUndoShortcuts } from '../hooks/useUndoShortcuts';
import { useFlipShortcuts } from '../hooks/useFlipShortcuts';
import { useSystemClipboard } from '../hooks/useSystemClipboard';
import { useViewShortcuts } from '../hooks/useViewShortcuts';
import { useEditorStore } from '../stores/editorStore';
import { okToDiscard } from '../services/unsavedChanges';
import { useSceneGraph } from '../contexts/SceneGraphContext';
import { useDirtyTracking } from '../hooks/useDirtyTracking';
import { useLeaveWarning } from '../hooks/useLeaveWarning';
import { useDocumentFonts } from '../hooks/useDocumentFonts';
import styles from './Editor.module.css';

function EditorInner() {
  const [rightPanelWidth, setRightPanelWidth] = useState(260);
  const playback = usePlayback();
  // The timeline's sound clips play with it
  useSoundPlayback();
  useTimelineShortcuts(playback);
  useTimelineScope();

  const sceneGraph = useSceneGraph();
  useUndoShortcuts(sceneGraph);
  useFlipShortcuts(sceneGraph);
  // Copy/cut onto the system clipboard, for pasting into other windows and browsers
  useSystemClipboard(sceneGraph);
  // Fit, 100% and zoom keys work wherever focus is
  useViewShortcuts();
  // Unsaved changes: any scene edit, but not an export posing frames
  useDirtyTracking(sceneGraph);
  // Closing or reloading the tab asks while there are unsaved changes
  useLeaveWarning();
  useDocumentFonts(sceneGraph);

  // The project the address names, and the address following the one open
  const projectId = useProjectInAddress();

  const projectActions = useProjectActions({ loadProjectId: projectId });

  // A .quar dropped on the canvas takes the editor's place
  const openDroppedProject = async (file: File) => {
    if (await okToDiscard('Opening the dropped project')) {
      await projectActions.importProjectFile(file);
    }
  };

  const sequenceWindowOpen = useEditorStore((state) => state.sequenceWindowOpen);

  return (
    <div className={styles.editor}>
      <MenuBar projectActions={projectActions} toolbar={<Toolbar />} />
      <PageTabs />
      <div className={styles.main}>
        <div className={styles.workspace}>
          <div className={styles.leftPanel}>
            <LayerPanel />
            <SymbolLibraryPanel />
          </div>
          <div className={styles.canvasArea}>
            <ErrorBoundary>
              <Canvas onProjectFileDrop={openDroppedProject} />
            </ErrorBoundary>
          </div>
          <div className={styles.rightPanel} style={{ width: rightPanelWidth }}>
            {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
            <div
              className={styles.rightPanelResizer}
              role="separator"
              aria-label="Resize properties panel"
              aria-orientation="vertical"
              aria-valuenow={rightPanelWidth}
              aria-valuemin={200}
              aria-valuemax={560}
              tabIndex={0}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                event.currentTarget.dataset.startX = String(event.clientX);
                event.currentTarget.dataset.startWidth = String(rightPanelWidth);
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const startX = Number(event.currentTarget.dataset.startX);
                const startWidth = Number(event.currentTarget.dataset.startWidth);
                setRightPanelWidth(
                  Math.max(200, Math.min(560, startWidth + startX - event.clientX))
                );
              }}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const delta = event.key === 'ArrowLeft' ? 16 : -16;
                setRightPanelWidth((width) => Math.max(200, Math.min(560, width + delta)));
              }}
            />
            {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
            <PropertiesPanel />
          </div>
        </div>
        <Timeline playback={playback} />
      </div>
      {sequenceWindowOpen && <AnimationSequenceWindow />}
    </div>
  );
}

export function Editor() {
  return (
    <SceneGraphProvider>
      <>
        <EditorInner />
        <ExportDialogHost />
        <PresentationHost />
      </>
    </SceneGraphProvider>
  );
}

export default Editor;
