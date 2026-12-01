/**
 * The canvas's pixel ratio changes when its window moves to another screen
 * (a laptop's 2× panel and a 1× monitor), or with the browser's zoom; the
 * backing store is sized for the ratio it had, so it goes soft or wastes
 * pixels until it's sized again (C20). A `(resolution: Ndppx)` query stops
 * matching then: watch it, and the next ratio's after it.
 */
export function watchPixelRatio(onChange: (ratio: number) => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  let stopCurrent = () => {};
  const watch = () => {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const changed = () => {
      stopCurrent();
      onChange(window.devicePixelRatio);
      watch();
    };
    query.addEventListener('change', changed);
    stopCurrent = () => query.removeEventListener('change', changed);
  };
  watch();
  return () => stopCurrent();
}
