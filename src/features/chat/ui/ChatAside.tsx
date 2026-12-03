import React from "react";
import { ChevronsRight } from "lucide-react";
import AsideOverview from "../../coding/AsideOverview";
import AsideRunners from "../../coding/AsideRunners";
import AsideGlyphPlay from "../../coding/AsideGlyphPlay";
import ChatMonoScroll from "./ChatMonoScroll";
import GitPanel from "../../coding/GitPanel";

/**
 * Right column of the chat shell, top to bottom: overview tiles (all-time
 * tokens/requests, chats, working panels), Git for the active chat's folder
 * (status, fetch/pull/push, auto-commit/auto-push switches, branches, files,
 * history) and the runner table. Connection telemetry stays pinned at the bottom.
 */

type Props = {
  chatCount?: number;
  runningPanels?: number;
  /** Folder of the active chat — the Git block follows it. */
  activeRootPath?: string | null;
  onOpenRunners?: () => void;
  /** Fold this column away — the shell leaves a pull tab in its place. */
  onCollapse?: () => void;
};

const ChatAside: React.FC<Props> = ({ chatCount = 0, runningPanels = 0, activeRootPath = null, onOpenRunners, onCollapse }) => (
  <aside className="chat-aside" aria-label="Live panel">
    <ChatMonoScroll className="chat-aside-scroll">
      <AsideOverview
        chatCount={chatCount}
        runningPanels={runningPanels}
        action={
          onCollapse ? (
            <button
              type="button"
              className="aside-collapse"
              onClick={onCollapse}
              title="Скрыть панель (Ctrl+Shift+B)"
              aria-label="Скрыть правую панель"
              aria-expanded
            >
              <ChevronsRight size={13} strokeWidth={2} aria-hidden />
            </button>
          ) : null
        }
      />
      <GitPanel rootPath={activeRootPath} />
      <AsideRunners onOpen={onOpenRunners} />
    </ChatMonoScroll>

    <AsideGlyphPlay />
  </aside>
);

export default ChatAside;
