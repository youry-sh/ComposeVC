import { useSyncExternalStore } from "react";
import { DISMISS_KEY } from "./updateModel";

/**
 * One shared subscription to the main-process updater for every badge/toast,
 * plus the user actions. Main pushes `update:status` on every change.
 */

type Listener = () => void;

let snapshot: ComposeVCUpdateStatus | null = null;
let dismissed: string | null = readDismissed();
let wired = false;
const listeners = new Set<Listener>();

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function wire() {
  if (wired) return;
  const api = window.lopster;
  if (!api?.updateStatus) return;
  wired = true;
  api
    .updateStatus()
    .then((next) => {
      snapshot = next;
      emit();
    })
    .catch(() => {});
  api.onUpdateStatus?.((next) => {
    snapshot = next;
    emit();
  });
}

function subscribe(listener: Listener) {
  wire();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUpdateStatus(): ComposeVCUpdateStatus | null {
  return useSyncExternalStore(subscribe, () => snapshot, () => null);
}

export function useDismissedVersion(): string | null {
  return useSyncExternalStore(subscribe, () => dismissed, () => null);
}

const swallow = (promise: Promise<unknown> | undefined) => {
  void Promise.resolve(promise).catch(() => {});
};

export const updateActions = {
  check: () => swallow(window.lopster?.updateCheck()),
  /** Download, then install and restart as soon as it lands. */
  update: () => swallow(window.lopster?.updateDownload({ install: true })),
  install: () => swallow(window.lopster?.updateInstall()),
  openRelease: () => swallow(window.lopster?.updateOpenRelease()),
  dismiss: (version: string | null | undefined) => {
    if (!version) return;
    dismissed = version;
    try {
      window.localStorage.setItem(DISMISS_KEY, version);
    } catch {
      /* private mode */
    }
    emit();
  },
};

export function runUpdateAction(action: "check" | "update" | "install" | "open" | "none") {
  if (action === "check") updateActions.check();
  else if (action === "update") updateActions.update();
  else if (action === "install") updateActions.install();
  else if (action === "open") updateActions.openRelease();
}
