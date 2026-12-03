/**
 * Activity bus for the top-bar navigation curtains.
 *
 * A workspace (MultiIDE, Omniscout) publishes whether it currently
 * has a live agent/chat run. `TitleBar` reads the snapshot and the Coding menu
 * paints a glint on the matching row, so a running tab is visible from the
 * curtain without opening it.
 *
 * This is renderer-only presentation state: nothing is persisted and no IPC is
 * involved. The snapshot object is replaced only when a flag actually changes,
 * so `useSyncExternalStore` can compare references safely.
 */

export type ActivityTabId =
  | "multiide"
  | "omniscout";

export type TabActivitySnapshot = Readonly<Record<ActivityTabId, boolean>>;

const INITIAL: TabActivitySnapshot = Object.freeze({
  multiide: false,
  omniscout: false,
});

let snapshot: TabActivitySnapshot = INITIAL;
const listeners = new Set<() => void>();

/** Current flags — stable reference until one of them changes. */
export function getTabActivitySnapshot(): TabActivitySnapshot {
  return snapshot;
}

/** Publish the run state of one workspace tab. */
export function setTabActivity(tab: ActivityTabId, running: boolean): void {
  const next = Boolean(running);
  if (snapshot[tab] === next) return;
  snapshot = Object.freeze({ ...snapshot, [tab]: next });
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* a broken subscriber must not stop the others */
    }
  }
}

/** Subscribe to activity changes (returns an unsubscribe function). */
export function subscribeTabActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
