import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import MultitoolHub from "../features/hub/MultitoolHub";
import { AppSettings } from "../features/settings/AppSettings";
import UpdateToast from "../features/updates/UpdateToast";
import { getModeDefinition, type ShellViewId } from "../modes/modeRegistry";
import { LAST_MODE_KEY, syncHubSettingsFromMain } from "../utils/hubSettings";

const ModeFallback: React.FC = () => (
  <div className="flex h-full w-full items-center justify-center bg-black text-ink-500">
    <Loader2 className="h-5 w-5 animate-spin opacity-60" />
  </div>
);

const AppShell: React.FC = () => {
  const initialStandalone = React.useMemo(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const modeParam = params.get("mode") as ShellViewId | null;
      const isStandalone = params.get("standalone") === "1";
      if (modeParam && getModeDefinition(modeParam)) {
        return { initialView: modeParam, isStandalone };
      }
    } catch {
      /* ignore */
    }
    return { initialView: "hub" as ShellViewId, isStandalone: false };
  }, []);

  const [view, setView] = useState<ShellViewId>(initialStandalone.initialView);
  const [studioMounted, setStudioMounted] = useState<boolean>(() => initialStandalone.initialView === "studio");
  const isStandaloneWindow = initialStandalone.isStandalone;
  const viewRef = useRef<ShellViewId>(view);
  viewRef.current = view;

  useEffect(() => {
    if (view === "studio") setStudioMounted(true);
  }, [view]);

  useEffect(() => {
    void syncHubSettingsFromMain().then((s) => {
      if (isStandaloneWindow || !s.restoreLastMode) return;
      try {
        const last = window.localStorage.getItem(LAST_MODE_KEY) as ShellViewId | null;
        if (last && last !== "hub" && getModeDefinition(last)) {
          setView(last);
        }
      } catch {
        /* ignore */
      }
    });
  }, [isStandaloneWindow]);

  const requestSwitch = useCallback(async (target: ShellViewId) => {
    const current = viewRef.current;
    if (target === current) return;

    if (target === "hub" && isStandaloneWindow) {
      try {
        const res = await window.lopster?.focusHubWindow?.();
        if (res?.focused) return;
      } catch {
        /* fallback to switching in-place if hub window was closed */
      }
    }

    // If this mode is already running in a detached standalone window,
    // focus that window instead of mounting a duplicate instance here.
    if (target !== "hub") {
      try {
        const openModes = await window.lopster?.listOpenModeWindows?.();
        if (Array.isArray(openModes) && openModes.includes(target)) {
          await window.lopster?.openModeWindow?.(target);
          return;
        }
      } catch {
        /* bridge unavailable */
      }
    }

    // Leaving a mode never stops its work: agent runs live in the main process and the
    // Coding slots re-attach to them (live progress + final transcript) on return.
    setView(target);
    if (target !== "hub") {
      void window.lopster?.telemetryRecordModeOpen?.(target);
    }
    if (!isStandaloneWindow) {
      try {
        window.localStorage.setItem(LAST_MODE_KEY, target);
      } catch {
        /* ignore */
      }
    }
  }, [isStandaloneWindow]);

  // If a mode becomes opened as a detached standalone window while this main
  // hub window is showing that same mode, cleanly return this window to hub
  // so two instances never run at the same time.
  useEffect(() => {
    if (isStandaloneWindow) return;
    const unsub = window.lopster?.onOpenModeWindowsChanged?.((modes) => {
      const current = viewRef.current;
      if (current !== "hub" && modes.includes(current)) {
        setView("hub");
      }
    });
    return () => unsub?.();
  }, [isStandaloneWindow]);


  // Allow returning to the Multitool Hub (or any mode) from inside Coding's TitleBar
  useEffect(() => {
    const onOpenHub = () => void requestSwitch("hub");
    const onSwitchMode = (event: Event) => {
      const detail = (event as CustomEvent<{ mode?: ShellViewId }>).detail;
      if (detail?.mode) void requestSwitch(detail.mode);
    };
    window.addEventListener("composevc-open-hub", onOpenHub);
    window.addEventListener("composevc-switch-mode", onSwitchMode as EventListener);
    return () => {
      window.removeEventListener("composevc-open-hub", onOpenHub);
      window.removeEventListener("composevc-switch-mode", onSwitchMode as EventListener);
    };
  }, [requestSwitch]);


  const activeDef = getModeDefinition(view);
  const ActiveComponent = activeDef?.Component ?? null;
  const studioDef = getModeDefinition("studio");
  const StudioComponent = studioDef?.Component ?? null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <AppSettings />
      <UpdateToast />
      {studioMounted && StudioComponent && (
        <div className={view === "studio" ? "h-full w-full" : "hidden"}>
          <Suspense fallback={<ModeFallback />}>
            <StudioComponent
              key="studio"
              onSelectMode={(next) => void requestSwitch(next)}
            />
          </Suspense>
        </div>
      )}
      {view === "hub" ? (
        <MultitoolHub onSelectMode={(next) => void requestSwitch(next)} />
      ) : view !== "studio" && ActiveComponent ? (
        <Suspense fallback={<ModeFallback />}>
          <ActiveComponent
            key={activeDef!.id}
            onSelectMode={(next) => void requestSwitch(next)}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default AppShell;
