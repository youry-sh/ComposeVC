import { useCallback, useEffect, useRef, useState } from "react";
import { clampDigMinutes } from "../ui/digDuration";

/**
 * Per-panel levers of a chat slot, persisted in localStorage by slot id:
 * memory dig (on/off + minutes), confirm-before-send while memory is on,
 * auto-compaction (on/off + token threshold) and switched-off tools.
 */
export function usePanelLevers(slotId: string) {
  /** «Память» lever of this panel: every send runs a timed memory dig first. Persisted per panel. */
  const memoryLeverKey = `composevc.memoryLever.${slotId}`;
  const [memoryLever, setMemoryLever] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(memoryLeverKey) === "1";
    } catch {
      return false;
    }
  });
  const memoryLeverRef = useRef(memoryLever);
  memoryLeverRef.current = memoryLever;
  /** This panel's own dig timer (minutes, fractions = seconds), default 1. Persisted per panel. */
  const memoryMinutesKey = `composevc.memoryMinutes.${slotId}`;
  const [memoryMinutes, setMemoryMinutes] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(memoryMinutesKey));
      return Number.isFinite(saved) && saved > 0 ? clampDigMinutes(saved) : 1;
    } catch {
      return 1;
    }
  });
  const memoryMinutesRef = useRef(memoryMinutes);
  memoryMinutesRef.current = memoryMinutes;
  const changeMemoryMinutes = useCallback(
    (minutes: number) => {
      const next = clampDigMinutes(minutes);
      setMemoryMinutes(next);
      try {
        window.localStorage.setItem(memoryMinutesKey, String(next));
      } catch {
        /* still applies to this session */
      }
    },
    [memoryMinutesKey]
  );
  const toggleMemoryLever = useCallback(() => {
    setMemoryLever((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(memoryLeverKey, next ? "1" : "0");
      } catch {
        /* lever still works for this session */
      }
      return next;
    });
  }, [memoryLeverKey]);
  /**
   * Ask before sending while the memory lever is on: Settings → Память is the
   * default, a switch here overrides it for this panel only.
   */
  const confirmOnMemoryKey = `composevc.confirmOnMemory.${slotId}`;
  const [confirmOverride, setConfirmOverride] = useState<boolean | null>(() => {
    try {
      const raw = window.localStorage.getItem(confirmOnMemoryKey);
      return raw === "1" ? true : raw === "0" ? false : null;
    } catch {
      return null;
    }
  });
  const [confirmDefault, setConfirmDefault] = useState(false);
  useEffect(() => {
    let cancelled = false;
    window.lopster
      ?.readGlobalMemorySettings?.()
      .then((loaded) => {
        if (!cancelled && loaded) setConfirmDefault(loaded.confirmOnMemory === true);
      })
      .catch(() => {});
    const onSettings = (event: Event) => {
      const detail = (event as CustomEvent<{ confirmOnMemory?: boolean }>).detail;
      setConfirmDefault(detail?.confirmOnMemory === true);
    };
    window.addEventListener("composevc-memory-settings", onSettings);
    return () => {
      cancelled = true;
      window.removeEventListener("composevc-memory-settings", onSettings);
    };
  }, []);
  const confirmOnMemory = confirmOverride ?? confirmDefault;
  const toggleConfirmOnMemory = useCallback(() => {
    const next = !(confirmOverride ?? confirmDefault);
    setConfirmOverride(next);
    try {
      window.localStorage.setItem(confirmOnMemoryKey, next ? "1" : "0");
    } catch {
      /* switch still works for this session */
    }
  }, [confirmOnMemoryKey, confirmOverride, confirmDefault]);
  /** «Компиляция» lever of this panel: compact at its own threshold and keep going. */
  const compactLeverKey = `composevc.compactLever.${slotId}`;
  const [compactLever, setCompactLever] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(compactLeverKey) === "1";
    } catch {
      return false;
    }
  });
  const compactLeverRef = useRef(compactLever);
  compactLeverRef.current = compactLever;
  const compactTokensKey = `composevc.compactTokens.${slotId}`;
  const [compactTokens, setCompactTokens] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(compactTokensKey));
      return Number.isFinite(saved) && saved >= 8_000 ? saved : 312_000;
    } catch {
      return 312_000;
    }
  });
  const compactTokensRef = useRef(compactTokens);
  compactTokensRef.current = compactTokens;
  const changeCompactTokens = useCallback(
    (tokens: number) => {
      const next = Math.min(1_999_000, Math.max(8_000, Math.round(tokens / 1_000) * 1_000));
      setCompactTokens(next);
      try {
        window.localStorage.setItem(compactTokensKey, String(next));
      } catch {
        /* still applies to this session */
      }
    },
    [compactTokensKey]
  );
  const toggleCompactLever = useCallback(() => {
    setCompactLever((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(compactLeverKey, next ? "1" : "0");
      } catch {
        /* lever still works for this session */
      }
      return next;
    });
  }, [compactLeverKey]);
  return {
    memoryLever,
    memoryLeverRef,
    memoryMinutes,
    memoryMinutesRef,
    changeMemoryMinutes,
    toggleMemoryLever,
    confirmOnMemory,
    toggleConfirmOnMemory,
    compactLever,
    compactLeverRef,
    compactTokens,
    compactTokensRef,
    changeCompactTokens,
    toggleCompactLever,
  };
}
