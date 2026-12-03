import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
  return window.matchMedia(QUERY).matches;
}

/** Without a window (server render), assume motion is fine. */
function getServerSnapshot(): boolean {
  return false;
}

/**
 * True while the system asks for reduced motion. It updates live when the setting
 * changes. Autoplay and camera flights (tickets 12 and 14) turn off while it is true.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
