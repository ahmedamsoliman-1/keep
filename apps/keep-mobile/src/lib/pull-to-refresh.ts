/**
 * Minimal pull-to-refresh for touch screens. Screens already reload on
 * `show()`, so the gesture only needs to detect a downward pull at the top and
 * call the refresh callback once per gesture.
 */
export function shouldRefresh(distance: number, threshold = 72): boolean {
  return distance >= threshold;
}

export function attachPullToRefresh(
  target: HTMLElement,
  onRefresh: () => void,
  options: { threshold?: number } = {},
): () => void {
  const threshold = options.threshold ?? 72;
  let startY: number | null = null;
  let triggered = false;

  const atTop = (): boolean =>
    (window.scrollY ||
      document.documentElement.scrollTop ||
      document.body.scrollTop ||
      0) <= 0;

  function onStart(event: TouchEvent): void {
    if (event.touches.length !== 1 || !atTop()) {
      startY = null;
      return;
    }
    startY = event.touches[0]?.clientY ?? null;
    triggered = false;
  }

  function onMove(event: TouchEvent): void {
    if (startY === null) return;
    const y = event.touches[0]?.clientY;
    if (y === undefined) return;
    const distance = y - startY;
    const pulling = distance > 8 && distance < 260;
    target.classList.toggle("is-pulling", pulling);
    if (shouldRefresh(distance, threshold) && !triggered) {
      triggered = true;
      target.classList.remove("is-pulling");
      onRefresh();
    }
  }

  function onEnd(): void {
    startY = null;
    target.classList.remove("is-pulling");
  }

  target.addEventListener("touchstart", onStart, { passive: true });
  target.addEventListener("touchmove", onMove, { passive: true });
  target.addEventListener("touchend", onEnd, { passive: true });
  target.addEventListener("touchcancel", onEnd, { passive: true });

  return () => {
    target.removeEventListener("touchstart", onStart);
    target.removeEventListener("touchmove", onMove);
    target.removeEventListener("touchend", onEnd);
    target.removeEventListener("touchcancel", onEnd);
  };
}
