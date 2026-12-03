import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

type ChatMonoScrollProps = {
  className?: string;
  children: React.ReactNode;
  /**
   * Axis the mono rail follows. Vertical is the chat behaviour; `horizontal` is used by
   * fixed-height strips (calendar heatmaps) that must show the same rail instead of the
   * native scrollbar.
   */
  orientation?: "vertical" | "horizontal";
  /** Render the floating «jump to bottom» button once the user scrolls away from the end. */
  showScrollToBottom?: boolean;
  /** Tooltip / accessible label for that button. */
  scrollToBottomLabel?: string;
  /** Called when the «viewport is pinned to the end» state flips. */
  onAtBottomChange?: (atBottom: boolean) => void;
};

export type ChatMonoScrollHandle = {
  scrollToBottom: (opts?: { smooth?: boolean }) => void;
  jumpToBottom: () => void;
  getViewport: () => HTMLDivElement | null;
};

type ThumbState = {
  visible: boolean;
  /** Offset of the thumb inside the rail, along the scroll axis. */
  start: number;
  /** Thumb length, along the scroll axis. */
  length: number;
};

const MIN_THUMB = 28;
const RAIL_INSET = 4;
/** Same threshold ChatPanel uses to decide whether the transcript is pinned to the end. */
const BOTTOM_GAP = 96;

const ChatMonoScroll = forwardRef<ChatMonoScrollHandle, ChatMonoScrollProps>(
  (
    {
      className = "",
      children,
      orientation = "vertical",
      showScrollToBottom = false,
      scrollToBottomLabel = "Scroll to bottom",
      onAtBottomChange,
    },
    ref
  ) => {
  const horizontal = orientation === "horizontal";
  const viewportRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<ThumbState>({ visible: false, start: 0, length: 0 });
  const [atBottom, setAtBottom] = useState(true);
  const [active, setActive] = useState(false);
  /** True once syncThumb measured the real viewport — avoids notifying with the optimistic default. */
  const measuredRef = useRef(false);
  const dragRef = useRef<{ startCoord: number; startOffset: number } | null>(null);

  /**
   * `trackAway` is only passed for real scroll events (and the first mount measure): content
   * growth must never flip the «user scrolled away» flag, otherwise a big streamed chunk would
   * cancel ChatPanel's auto-follow for a frame.
   */
  const syncThumb = useCallback((trackAway = false) => {
    const el = viewportRef.current;
    if (!el) return;
    const size = horizontal ? el.clientWidth : el.clientHeight;
    const total = horizontal ? el.scrollWidth : el.scrollHeight;
    const offset = horizontal ? el.scrollLeft : el.scrollTop;
    measuredRef.current = true;
    const overflow = total - size;
    if (overflow <= 2 || size <= 0) {
      setThumb((prev) => (prev.visible ? { visible: false, start: 0, length: 0 } : prev));
      setAtBottom(true);
      return;
    }
    const track = Math.max(0, size - RAIL_INSET * 2);
    const ratio = size / total;
    const length = Math.max(MIN_THUMB, Math.round(track * ratio));
    const maxStart = Math.max(0, track - length);
    const start = RAIL_INSET + Math.round((offset / overflow) * maxStart);
    setThumb({ visible: true, start, length });
    const gap = total - offset - size;
    if (gap < BOTTOM_GAP) setAtBottom(true);
    else if (trackAway) setAtBottom(false);
  }, [horizontal]);

  const scrollToBottom = useCallback((opts?: { smooth?: boolean }) => {
    const el = viewportRef.current;
    if (!el) return;
    const maxOf = () =>
      Math.max(0, horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight);
    const apply = () => {
      const max = maxOf();
      if (opts?.smooth) {
        if (horizontal) el.scrollTo({ left: max, behavior: "smooth" });
        else el.scrollTo({ top: max, behavior: "smooth" });
        window.setTimeout(() => {
          if (horizontal) el.scrollLeft = maxOf();
          else el.scrollTop = maxOf();
          syncThumb();
        }, 120);
      } else {
        if (horizontal) el.scrollLeft = max;
        else el.scrollTop = max;
      }
      syncThumb();
    };
    apply();
    requestAnimationFrame(() => {
      apply();
    });
  }, [horizontal, syncThumb]);

  const jumpToBottom = useCallback(() => {
    scrollToBottom({ smooth: true });
  }, [scrollToBottom]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToBottom,
      jumpToBottom,
      getViewport: () => viewportRef.current,
    }),
    [scrollToBottom, jumpToBottom]
  );

  useEffect(() => {
    if (!measuredRef.current) return;
    onAtBottomChange?.(atBottom);
  }, [atBottom, onAtBottomChange]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    syncThumb(true);
    const onScroll = () => syncThumb(true);
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => syncThumb()) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            requestAnimationFrame(() => syncThumb());
          })
        : null;
    mo?.observe(el, { childList: true, subtree: true });
    const onResize = () => syncThumb();
    window.addEventListener("resize", onResize);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [syncThumb]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      const el = viewportRef.current;
      if (!drag || !el) return;
      const size = horizontal ? el.clientWidth : el.clientHeight;
      const total = horizontal ? el.scrollWidth : el.scrollHeight;
      const overflow = total - size;
      if (overflow <= 0) return;
      const track = Math.max(1, size - RAIL_INSET * 2 - thumb.length);
      const delta = (horizontal ? event.clientX : event.clientY) - drag.startCoord;
      const next = drag.startOffset + (delta / track) * overflow;
      const clamped = Math.max(0, Math.min(overflow, next));
      if (horizontal) el.scrollLeft = clamped;
      else el.scrollTop = clamped;
    };
    const onUp = () => {
      dragRef.current = null;
      setActive(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [thumb.length, horizontal]);

  const onThumbPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const el = viewportRef.current;
    if (!el) return;
    dragRef.current = {
      startCoord: horizontal ? event.clientX : event.clientY,
      startOffset: horizontal ? el.scrollLeft : el.scrollTop,
    };
    setActive(true);
  };

  const onRailPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).dataset.thumb === "1") return;
    const el = viewportRef.current;
    if (!el || !thumb.visible) return;
    const rect = (event.currentTarget as HTMLDivElement).getBoundingClientRect();
    const size = horizontal ? el.clientWidth : el.clientHeight;
    const total = horizontal ? el.scrollWidth : el.scrollHeight;
    const coord = horizontal ? event.clientX - rect.left : event.clientY - rect.top;
    const pos = coord - RAIL_INSET - thumb.length / 2;
    const track = Math.max(1, size - RAIL_INSET * 2 - thumb.length);
    const overflow = total - size;
    const clamped = Math.max(0, Math.min(overflow, (pos / track) * overflow));
    if (horizontal) el.scrollLeft = clamped;
    else el.scrollTop = clamped;
  };

  return (
    <div
      className={`chat-mono-scroll ${active ? "is-active" : ""} ${horizontal ? "is-horizontal" : ""} ${className}`
        .replace(/\s+/g, " ")
        .trim()}
    >
      <div ref={viewportRef} className="chat-mono-scroll-viewport">
        {children}
      </div>
      {showScrollToBottom && !horizontal && !atBottom && (
        <button
          type="button"
          className="chat-mono-scroll-jump"
          title={scrollToBottomLabel}
          aria-label={scrollToBottomLabel}
          onClick={jumpToBottom}
          onPointerDown={(event) => event.preventDefault()}
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="square"
            aria-hidden
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </button>
      )}
      {thumb.visible && (
        <div
          className="chat-mono-scroll-rail"
          onPointerDown={onRailPointerDown}
          aria-hidden
        >
          <div
            data-thumb="1"
            className="chat-mono-scroll-thumb"
            style={horizontal
              ? { left: thumb.start, width: thumb.length }
              : { top: thumb.start, height: thumb.length }}
            onPointerDown={onThumbPointerDown}
          />
        </div>
      )}
    </div>
  );
});

ChatMonoScroll.displayName = "ChatMonoScroll";

export default ChatMonoScroll;
