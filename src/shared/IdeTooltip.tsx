import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Delay before a hovered element's hint appears. */
const SHOW_DELAY_MS = 300;
/** Distance between the element and the hint. */
const GAP = 7;
/** Keep the hint this far from the window edges. */
const EDGE = 6;
/** elementFromPoint cost: resolve the hovered element at most this often. */
const PICK_MS = 80;

/** Elements that only carry `aria-label` still deserve a hint. */
const LABELLED = "button[aria-label],a[aria-label],[role='button'][aria-label],[role='menuitem'][aria-label]";

type Tip = {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  spaceBelow: number;
};

/**
 * IDE-styled replacement for the native `title` tooltip.
 *
 * Chromium paints its own tooltip in OS grey and CSS cannot touch it, so while
 * an element is hovered its `title` is parked in this component and returned on
 * leave; the text is rendered here in the app's chrome instead. Delegated from
 * `document`, so every button rendered anywhere (including dynamic panels)
 * gets it without per-component wiring.
 */
export function IdeTooltip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [placed, setPlaced] = useState<{ x: number; y: number } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let hovered: HTMLElement | null = null;
    let parkedTitle = "";
    let timer = 0;
    let pickedAt = 0;

    const releaseTitle = () => {
      if (hovered && parkedTitle && hovered.isConnected && !hovered.getAttribute("title")) {
        hovered.setAttribute("title", parkedTitle);
      }
      hovered = null;
      parkedTitle = "";
    };

    const close = () => {
      window.clearTimeout(timer);
      timer = 0;
      releaseTitle();
      setTip(null);
      setPlaced(null);
    };

    const onMove = (event: PointerEvent) => {
      const now = Date.now();
      if (now - pickedAt < PICK_MS) return;
      pickedAt = now;
      const under = document.elementFromPoint(event.clientX, event.clientY);
      const titled = under instanceof Element ? under.closest("[title]") : null;
      const owner = under instanceof Element ? titled || under.closest(LABELLED) : null;
      const next = owner instanceof HTMLElement ? owner : null;
      if (next === hovered) return;
      close();
      if (!next) return;
      const text = (next.getAttribute("title") || next.getAttribute("aria-label") || "").trim();
      if (!text) return;
      hovered = next;
      parkedTitle = next.getAttribute("title") || "";
      if (parkedTitle) next.removeAttribute("title");
      timer = window.setTimeout(() => {
        if (!hovered || !hovered.isConnected) return;
        const rect = hovered.getBoundingClientRect();
        setPlaced(null);
        setTip({
          text,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          spaceBelow: window.innerHeight - rect.bottom,
        });
      }, SHOW_DELAY_MS);
    };

    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close, true);
    document.addEventListener("wheel", close, { capture: true, passive: true });
    document.addEventListener("scroll", close, { capture: true, passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      close();
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close, true);
      document.removeEventListener("wheel", close, true);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, []);

  // Two passes: measure the hint first, then pin it under (or above) the element.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!tip || !box) return;
    const { width, height } = box.getBoundingClientRect();
    const maxX = Math.max(EDGE, window.innerWidth - width - EDGE);
    const x = Math.min(Math.max(EDGE, tip.left + tip.width / 2 - width / 2), maxX);
    const below = tip.spaceBelow >= height + GAP;
    const y = below
      ? tip.top + tip.height + GAP
      : Math.max(EDGE, tip.top - height - GAP);
    setPlaced({ x, y });
  }, [tip]);

  if (!tip) return null;

  return createPortal(
    <div
      ref={boxRef}
      role="tooltip"
      className={`ide-tip${placed ? " is-ready" : ""}`}
      style={{
        left: placed ? placed.x : EDGE,
        top: placed ? placed.y : EDGE,
        visibility: placed ? "visible" : "hidden",
      }}
    >
      {tip.text}
    </div>,
    document.body
  );
}
