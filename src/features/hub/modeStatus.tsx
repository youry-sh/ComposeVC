import React, { useEffect, useState } from "react";
import { Clapperboard, Code2, Globe, Terminal, User, type LucideIcon } from "lucide-react";
import type { AppModeId } from "../../modes/modeRegistry";
import { getTabActivitySnapshot, subscribeTabActivity } from "../../utils/tabActivity";

export type RunningModes = Record<AppModeId, boolean>;

const MODE_ICONS: Record<AppModeId, LucideIcon> = {
  coding: Code2,
  "cli-fast": Terminal,
  studio: Clapperboard,
  proxy: Globe,
  profile: User,
};

export const ModeIcon: React.FC<{ id: AppModeId; className?: string }> = ({ id, className = "w-3.5 h-3.5" }) => {
  const Icon = MODE_ICONS[id];
  return <Icon className={className} />;
};

/** Which modes currently have live work (agent chats, CLI terminals, the proxy). */
export function useRunningModes(): RunningModes {
  const [runningModes, setRunningModes] = useState<RunningModes>({
    coding: false,
    "cli-fast": false,
    studio: false,
    proxy: false,
    profile: false,
  });

  useEffect(() => {
    let active = true;
    const activeCliTerms = new Set<string>();

    const checkAll = async () => {
      let proxyRunning = false;
      try {
        const pst = await window.lopster?.proxyStatus?.();
        proxyRunning = Boolean(pst?.status?.running);
      } catch {
        /* ignore */
      }

      let codingRunning = false;
      try {
        const snap = getTabActivitySnapshot();
        codingRunning = Boolean(snap.multiide || snap.omniscout);
        if (!codingRunning) {
          const chats = await window.lopster?.listRunningChatSessions?.("coding");
          codingRunning = Array.isArray(chats) && chats.length > 0;
        }
      } catch {
        /* ignore */
      }

      if (!active) return;
      setRunningModes((prev) => ({
        coding: codingRunning,
        "cli-fast": prev["cli-fast"] || activeCliTerms.size > 0,
        studio: prev.studio,
        proxy: proxyRunning,
        profile: false,
      }));
    };

    const seedCliFast = async () => {
      try {
        const st = await window.lopster?.cliFastGetState?.();
        if (!active || !st?.ok || !Array.isArray(st.workspaces)) return;
        activeCliTerms.clear();
        for (const ws of st.workspaces) {
          for (const t of ws.terminals) {
            if (t.agentId || t.status === "in_progress" || t.status === "blocked") {
              activeCliTerms.add(t.id);
            }
          }
        }
        setRunningModes((prev) => ({ ...prev, "cli-fast": activeCliTerms.size > 0 }));
      } catch {
        /* ignore */
      }
    };

    void checkAll();
    void seedCliFast();
    const timer = window.setInterval(() => void checkAll(), 2200);
    const unsubTab = subscribeTabActivity(() => void checkAll());
    const unsubCli = window.lopster?.onCliFastStatus?.((payload) => {
      if (!active || !payload?.id) return;
      if (payload.agentId || payload.status === "in_progress" || payload.status === "blocked") {
        activeCliTerms.add(payload.id);
      } else {
        activeCliTerms.delete(payload.id);
      }
      setRunningModes((prev) => ({ ...prev, "cli-fast": activeCliTerms.size > 0 }));
    });

    return () => {
      active = false;
      window.clearInterval(timer);
      unsubTab();
      unsubCli?.();
    };
  }, []);

  return runningModes;
}

/** Mode ids that are currently open in their own detached window. */
export function useOpenModeWindows(): string[] {
  const [openModeWindows, setOpenModeWindows] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    void window.lopster?.listOpenModeWindows?.().then((modes) => {
      if (active && Array.isArray(modes)) setOpenModeWindows(modes);
    }).catch(() => {});
    const unsub = window.lopster?.onOpenModeWindowsChanged?.((modes) => {
      if (active) setOpenModeWindows(modes);
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, []);
  return openModeWindows;
}

export function openModeInNewWindow(modeId: string, label: string): void {
  if (window.lopster?.openModeWindow) {
    void window.lopster.openModeWindow(modeId, label);
    return;
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("mode", modeId);
    url.searchParams.set("standalone", "1");
    window.open(url.toString(), `composevc-${modeId}`, "noopener,noreferrer");
  } catch {
    /* ignore */
  }
}
