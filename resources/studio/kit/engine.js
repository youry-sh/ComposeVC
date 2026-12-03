/* ComposeVC Motion Kit — browser engine.
 * Deterministic: every pixel is a pure function of time t (window.__cvc.seek(t)).
 * Input: window.__TIMELINE__ produced by direct.mjs. No CSS animations are used.
 */
(function () {
  "use strict";
  const TL = window.__TIMELINE__;
  const W = TL.width;
  const H = TL.height;
  const U = Math.min(W / 1920, H / 1080) * (W < H ? 1.25 : 1); // unit scale (portrait gets bigger type)
  const T = Object.assign(
    {
      bg: "#0d0d0c", bg2: "#22211e", fg: "#efeee9", muted: "#9b9a94", accent: "#e8c46a",
      font: "Inter, 'Helvetica Neue', Arial, sans-serif", serif: "'Playfair Display', Georgia, 'Times New Roman', serif",
      mono: "'JetBrains Mono', Consolas, monospace", grain: 0.07, vignette: 0.55, letterbox: false, weight: 800,
    },
    TL.theme || {}
  );

  /* ── math ── */
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const E = {
    linear: (x) => x,
    outCubic: (x) => 1 - Math.pow(1 - x, 3),
    outQuint: (x) => 1 - Math.pow(1 - x, 5),
    outExpo: (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
    inOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
    inOutQuint: (x) => (x < 0.5 ? 16 * Math.pow(x, 5) : 1 - Math.pow(-2 * x + 2, 5) / 2),
    outBack: (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  };
  const seg = (t, a, d, ease = E.outExpo) => ease(clamp((t - a) / Math.max(0.0001, d)));
  const px = (n) => `${(n * U).toFixed(2)}px`;
  const el = (tag, cls, parent, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  };

  /* ── styles ── */
  const style = document.createElement("style");
  style.textContent = `
  html,body{margin:0;padding:0;background:${T.bg};overflow:hidden}
  #stage{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${T.bg};color:${T.fg};font-family:${T.font};
    -webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
  #bgfx{position:absolute;inset:0}
  .scene{position:absolute;inset:0;overflow:hidden;display:none;transform-origin:50% 50%}
  .cam{position:absolute;inset:0;transform-origin:50% 50%}
  .bgimg{position:absolute;inset:-7%;background-size:cover;background-position:center}
  .scrim{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.10) 0%,rgba(0,0,0,.25) 45%,rgba(0,0,0,.78) 100%)}
  .scrim.side{background:linear-gradient(90deg,rgba(0,0,0,.82) 0%,rgba(0,0,0,.45) 45%,rgba(0,0,0,0) 80%)}
  .layer{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 ${px(170)};box-sizing:border-box}
  .layer.bottom{justify-content:flex-end;padding-bottom:${px(130)}}
  .a-left{align-items:flex-start;text-align:left}.a-center{align-items:center;text-align:center}.a-right{align-items:flex-end;text-align:right}
  .mask{display:inline-block;overflow:hidden;vertical-align:top;padding:0 .02em .1em;margin:0 -.02em -.1em}
  .word{display:inline-block;will-change:transform}
  .kicker{font:600 ${px(22)}/1 ${T.font};letter-spacing:.34em;text-transform:uppercase;color:${T.accent};margin-bottom:${px(30)}}
  .headline{font-weight:${T.weight};line-height:.98;letter-spacing:-.03em;font-size:${px(128)};max-width:${px(1560)}}
  .statement{font-weight:700;font-size:${px(86)};line-height:1.1;letter-spacing:-.022em;max-width:${px(1500)}}
  .sub{font-weight:400;color:${T.muted};font-size:${px(34)};line-height:1.38;margin-top:${px(30)};max-width:${px(1150)}}
  .em{color:${T.accent};position:relative}
  .hl{position:absolute;left:-.05em;right:-.05em;bottom:.06em;height:.3em;background:${T.accent};opacity:.2;transform-origin:left center;transform:scaleX(0);z-index:-1}
  .bar{height:${px(6)};width:${px(170)};background:${T.accent};margin-top:${px(38)};transform-origin:left center}
  .a-center .bar{transform-origin:center}
  .qmark{font:700 ${px(260)}/.7 ${T.serif};color:${T.accent};height:${px(130)};margin-bottom:${px(10)}}
  .quote{font:500 ${px(70)}/1.18 ${T.serif};letter-spacing:-.01em;max-width:${px(1450)}}
  .author{font:600 ${px(24)}/1 ${T.font};letter-spacing:.24em;text-transform:uppercase;color:${T.muted};margin-top:${px(44)}}
  .list{display:flex;flex-direction:column;gap:${px(26)};margin-top:${px(46)};width:${px(1300)}}
  .li{display:flex;align-items:baseline;gap:${px(34)};font:600 ${px(54)}/1.15 ${T.font};letter-spacing:-.01em}
  .li .n{font:500 ${px(26)}/1 ${T.mono};color:${T.accent};min-width:${px(60)}}
  .li-line{height:1px;background:rgba(255,255,255,.14);transform-origin:left;margin-top:${px(26)}}
  .stat{font:${T.weight} ${px(260)}/.9 ${T.font};letter-spacing:-.05em;font-variant-numeric:tabular-nums}
  .stat .unit{color:${T.accent}}
  .label{font:500 ${px(38)}/1.3 ${T.font};color:${T.muted};margin-top:${px(24)};max-width:${px(1100)}}
  .ring{position:absolute;opacity:.9}
  .chap{font:800 ${px(300)}/.8 ${T.font};letter-spacing:-.06em;color:transparent;-webkit-text-stroke:${px(2)} ${T.accent};margin-bottom:${px(20)}}
  .rule{height:1px;background:rgba(255,255,255,.22);width:100%;transform-origin:left;margin-top:${px(40)}}
  .cols{display:flex;gap:${px(110)};width:${px(1500)};margin-top:${px(54)};position:relative}
  .col{flex:1}
  .col h3{margin:0 0 ${px(18)};font:700 ${px(58)}/1.05 ${T.font};letter-spacing:-.02em}
  .col p{margin:0;font:400 ${px(32)}/1.4 ${T.font};color:${T.muted}}
  .divider{position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(255,255,255,.22);transform-origin:top}
  .tl{position:relative;width:${px(1560)};height:${px(320)};margin-top:${px(60)}}
  .tl-line{position:absolute;left:0;right:0;top:${px(60)};height:2px;background:rgba(255,255,255,.25);transform-origin:left}
  .tl-pt{position:absolute;top:${px(48)};width:${px(26)};height:${px(26)};border-radius:50%;background:${T.accent};margin-left:${px(-13)}}
  .tl-lab{position:absolute;top:${px(104)};width:${px(320)};margin-left:${px(-160)};text-align:center}
  .tl-lab b{display:block;font:700 ${px(40)}/1.1 ${T.font};margin-bottom:${px(10)}}
  .tl-lab span{font:400 ${px(26)}/1.35 ${T.font};color:${T.muted}}
  .grid{position:absolute;inset:${px(60)};display:grid;gap:${px(14)}}
  .tile{position:relative;overflow:hidden;border-radius:${px(6)}}
  .tile .bgimg{inset:-4%}
  .split-img{position:absolute;top:0;bottom:0;width:50%;overflow:hidden}
  .split-text{position:absolute;top:0;bottom:0;width:50%;display:flex;flex-direction:column;justify-content:center;padding:0 ${px(110)};box-sizing:border-box}
  .tw{font:500 ${px(54)}/1.4 ${T.mono};max-width:${px(1500)};white-space:pre-wrap}
  .caret{display:inline-block;width:.55em;height:1.05em;background:${T.accent};vertical-align:-.15em;margin-left:.06em}
  .serif{font-family:${T.serif};font-weight:600;letter-spacing:-.01em}
  #grain{position:absolute;inset:-60px;pointer-events:none;mix-blend-mode:overlay;opacity:${T.grain}}
  #vig{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 52%,rgba(0,0,0,${T.vignette}) 100%)}
  #flash{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none}
  #fadeblack{position:absolute;inset:0;background:#000;opacity:0;pointer-events:none}
  .lbx{position:absolute;left:0;right:0;height:${(H * 0.075).toFixed(0)}px;background:#000;z-index:50}
  `;
  document.head.appendChild(style);

  const stage = document.getElementById("stage") || el("div", null, document.body);
  stage.id = "stage";
  const bgfx = el("div", null, stage);
  bgfx.id = "bgfx";

  /* ── helpers ── */
  const emSet = (list) => new Set((list || []).map((w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")));
  function words(parent, text, cls, emphasis) {
    const box = el("div", cls, parent);
    const em = emSet(emphasis);
    const list = [];
    String(text || "")
      .split(/\s+/)
      .filter(Boolean)
      .forEach((w) => {
        const m = el("span", "mask", box);
        const s = el("span", "word", m, w);
        if (em.has(w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""))) {
          s.classList.add("em");
          s.__hl = el("span", "hl", s);
        }
        list.push(s);
        box.appendChild(document.createTextNode(" "));
      });
    return { box, list };
  }
  function reveal(list, lt, start, stagger, dur, from = 108) {
    for (let i = 0; i < list.length; i += 1) {
      const k = seg(lt, start + i * stagger, dur, E.outExpo);
      const w = list[i];
      w.style.transform = `translate3d(0,${((1 - k) * from).toFixed(2)}%,0)`;
      w.style.opacity = k <= 0.0005 ? "0" : "1";
      if (w.__hl) w.__hl.style.transform = `scaleX(${seg(lt, start + i * stagger + 0.25, 0.6, E.inOutCubic).toFixed(4)})`;
    }
  }
  function fadeUp(node, lt, start, dur, dist = 26) {
    const k = seg(lt, start, dur, E.outCubic);
    node.style.opacity = k.toFixed(4);
    node.style.transform = `translate3d(0,${((1 - k) * dist * U).toFixed(2)}px,0)`;
  }
  function fit(node, maxW, maxH) {
    let size = parseFloat(getComputedStyle(node).fontSize);
    for (let i = 0; i < 40 && (node.scrollWidth > maxW + 2 || node.scrollHeight > maxH + 2); i += 1) {
      size *= 0.94;
      node.style.fontSize = `${size}px`;
    }
  }
  function bgImage(parent, src) {
    const d = el("div", "bgimg", parent);
    if (src) d.style.backgroundImage = `url("${src}")`;
    else d.style.background = `radial-gradient(circle at 30% 30%, ${T.bg2}, ${T.bg})`;
    return d;
  }
  function stagger(n, dur, share = 0.45, max = 0.11) {
    return Math.min(max, (dur * share) / Math.max(1, n));
  }
  const align = (s, def = "left") => `a-${s.align || def}`;

  /* ── scene builders: return { update(lt, dur) } ── */
  const B = {};

  B.title = (s, root) => {
    const L = el("div", `layer ${align(s, "center")}`, root);
    const k = s.kicker ? el("div", "kicker", L, s.kicker) : null;
    const h = words(L, s.text, "headline", s.emphasis);
    const sub = s.sub ? el("div", "sub", L, s.sub) : null;
    const bar = el("div", "bar", L);
    return {
      fit: () => fit(h.box, W * 0.84, H * 0.5),
      update(lt, dur) {
        if (k) fadeUp(k, lt, 0, 0.6, 18);
        reveal(h.list, lt, 0.12, stagger(h.list.length, dur, 0.3, 0.08), 0.95);
        if (sub) fadeUp(sub, lt, 0.45 + h.list.length * 0.05, 0.8);
        bar.style.transform = `scaleX(${seg(lt, 0.35, 1.0, E.inOutCubic).toFixed(4)})`;
      },
    };
  };

  B.statement = (s, root) => {
    const L = el("div", `layer ${align(s)}`, root);
    const k = s.kicker ? el("div", "kicker", L, s.kicker) : null;
    const h = words(L, s.text, `statement${s.serif ? " serif" : ""}`, s.emphasis);
    const sub = s.sub ? el("div", "sub", L, s.sub) : null;
    return {
      fit: () => fit(h.box, W * 0.82, H * 0.62),
      update(lt, dur) {
        if (k) fadeUp(k, lt, 0, 0.6, 18);
        reveal(h.list, lt, 0.08, stagger(h.list.length, dur, 0.5, 0.12), 0.8);
        if (sub) fadeUp(sub, lt, 0.4 + h.list.length * 0.06, 0.8);
      },
    };
  };

  B.quote = (s, root) => {
    const L = el("div", `layer ${align(s, "center")}`, root);
    const q = el("div", "qmark", L, "\u201C");
    const h = words(L, s.text, "quote", s.emphasis);
    const a = s.author || s.sub ? el("div", "author", L, `— ${s.author || s.sub}`) : null;
    return {
      fit: () => fit(h.box, W * 0.8, H * 0.55),
      update(lt, dur) {
        const kq = seg(lt, 0, 0.9, E.outBack);
        q.style.opacity = clamp(kq).toFixed(3);
        q.style.transform = `scale(${(0.6 + 0.4 * kq).toFixed(4)})`;
        reveal(h.list, lt, 0.25, stagger(h.list.length, dur, 0.45, 0.1), 0.9, 60);
        if (a) fadeUp(a, lt, 0.6 + h.list.length * 0.06, 0.8);
      },
    };
  };

  B.list = (s, root) => {
    const L = el("div", `layer ${align(s)}`, root);
    const h = s.text ? words(L, s.text, "statement", s.emphasis) : null;
    const box = el("div", "list", L);
    const rows = (s.items || []).slice(0, 7).map((it, i) => {
      const r = el("div", "li", box);
      el("span", "n", r, String(i + 1).padStart(2, "0"));
      el("span", null, r, typeof it === "string" ? it : it.text || it.label || "");
      const line = el("div", "li-line", box);
      return { r, line };
    });
    return {
      fit: () => h && fit(h.box, W * 0.8, H * 0.22),
      update(lt, dur) {
        if (h) reveal(h.list, lt, 0, 0.05, 0.8);
        const st = Math.min(0.55, (dur * 0.55) / Math.max(1, rows.length));
        rows.forEach(({ r, line }, i) => {
          const k = seg(lt, 0.35 + i * st, 0.75, E.outExpo);
          r.style.opacity = k.toFixed(3);
          r.style.transform = `translate3d(${((1 - k) * -60 * U).toFixed(2)}px,0,0)`;
          line.style.transform = `scaleX(${seg(lt, 0.45 + i * st, 0.9, E.inOutCubic).toFixed(4)})`;
        });
      },
    };
  };

  B.stat = (s, root) => {
    const L = el("div", `layer ${align(s, "center")}`, root);
    const k = s.kicker ? el("div", "kicker", L, s.kicker) : null;
    const num = el("div", "stat", L);
    const v = el("span", null, num, "0");
    const unit = s.suffix ? el("span", "unit", num, s.suffix) : null;
    const pre = s.prefix ? document.createTextNode(s.prefix) : null;
    if (pre) num.insertBefore(pre, v);
    const lab = s.label || s.text ? words(L, s.label || s.text, "label", s.emphasis) : null;
    const target = Number(s.value) || 0;
    const decimals = Number.isInteger(target) ? 0 : Math.min(2, (String(target).split(".")[1] || "").length);
    const fmt = new Intl.NumberFormat(s.locale || "ru-RU", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return {
      update(lt) {
        if (k) fadeUp(k, lt, 0, 0.6, 18);
        const c = seg(lt, 0.15, 1.6, E.outQuint);
        v.textContent = fmt.format(target * c);
        num.style.opacity = seg(lt, 0, 0.4, E.outCubic).toFixed(3);
        num.style.transform = `scale(${(0.92 + 0.08 * seg(lt, 0, 1.2, E.outExpo)).toFixed(4)})`;
        if (unit) unit.style.opacity = seg(lt, 1.1, 0.5).toFixed(3);
        if (lab) reveal(lab.list, lt, 0.7, 0.05, 0.8);
      },
    };
  };

  B.image = (s, root, cam) => {
    bgImage(cam, s.image);
    el("div", s.align === "left" && !s.caption ? "scrim side" : "scrim", root);
    const L = el("div", `layer bottom ${align(s)}`, root);
    const k = s.kicker ? el("div", "kicker", L, s.kicker) : null;
    const h = s.text ? words(L, s.text, "statement", s.emphasis) : null;
    const sub = s.sub ? el("div", "sub", L, s.sub) : null;
    return {
      fit: () => h && fit(h.box, W * 0.8, H * 0.4),
      update(lt, dur) {
        if (k) fadeUp(k, lt, 0.2, 0.6, 18);
        if (h) reveal(h.list, lt, 0.3, stagger(h.list.length, dur, 0.4, 0.09), 0.85);
        if (sub) fadeUp(sub, lt, 0.7, 0.8);
      },
    };
  };

  B.split = (s, root) => {
    const right = s.side === "right";
    const wrap = el("div", "split-img", root);
    wrap.style[right ? "right" : "left"] = "0";
    const cam = el("div", "cam", wrap);
    bgImage(cam, s.image);
    const T2 = el("div", `split-text ${align(s)}`, root);
    T2.style[right ? "left" : "right"] = "0";
    const k = s.kicker ? el("div", "kicker", T2, s.kicker) : null;
    const h = words(T2, s.text, "statement", s.emphasis);
    h.box.style.fontSize = px(68);
    const sub = s.sub ? el("div", "sub", T2, s.sub) : null;
    return {
      cam,
      fit: () => fit(h.box, W * 0.4, H * 0.55),
      update(lt, dur) {
        const kk = seg(lt, 0, 1.0, E.inOutQuint);
        wrap.style.clipPath = right ? `inset(0 0 0 ${((1 - kk) * 100).toFixed(2)}%)` : `inset(0 ${((1 - kk) * 100).toFixed(2)}% 0 0)`;
        if (k) fadeUp(k, lt, 0.3, 0.6, 18);
        reveal(h.list, lt, 0.4, stagger(h.list.length, dur, 0.4, 0.09), 0.85);
        if (sub) fadeUp(sub, lt, 0.8, 0.8);
      },
    };
  };

  B.chapter = (s, root) => {
    const L = el("div", `layer ${align(s)}`, root);
    const n = el("div", "chap", L, s.index != null ? String(s.index).padStart(2, "0") : "");
    const h = words(L, s.text, "headline", s.emphasis);
    h.box.style.fontSize = px(96);
    const rule = el("div", "rule", L);
    return {
      fit: () => fit(h.box, W * 0.84, H * 0.35),
      update(lt) {
        const k = seg(lt, 0, 1.1, E.outExpo);
        n.style.opacity = k.toFixed(3);
        n.style.transform = `translate3d(${((1 - k) * -80 * U).toFixed(2)}px,0,0)`;
        reveal(h.list, lt, 0.3, 0.07, 0.9);
        rule.style.transform = `scaleX(${seg(lt, 0.2, 1.4, E.inOutCubic).toFixed(4)})`;
      },
    };
  };

  B.compare = (s, root) => {
    const L = el("div", `layer ${align(s, "center")}`, root);
    const h = s.text ? words(L, s.text, "statement", s.emphasis) : null;
    if (h) h.box.style.fontSize = px(64);
    const cols = el("div", "cols", L);
    const items = (s.items || []).slice(0, 2);
    const cs = items.map((it) => {
      const c = el("div", "col", cols);
      el("h3", null, c, it.label || it.title || "");
      el("p", null, c, it.text || "");
      return c;
    });
    const div = el("div", "divider", cols);
    return {
      update(lt) {
        if (h) reveal(h.list, lt, 0, 0.05, 0.8);
        div.style.transform = `scaleY(${seg(lt, 0.3, 1.0, E.inOutCubic).toFixed(4)})`;
        cs.forEach((c, i) => {
          const k = seg(lt, 0.45 + i * 0.25, 0.9, E.outExpo);
          c.style.opacity = k.toFixed(3);
          c.style.transform = `translate3d(${((1 - k) * (i ? 60 : -60) * U).toFixed(2)}px,0,0)`;
        });
      },
    };
  };

  B.timeline = (s, root) => {
    const L = el("div", `layer ${align(s, "center")}`, root);
    const h = s.text ? words(L, s.text, "statement", s.emphasis) : null;
    if (h) h.box.style.fontSize = px(64);
    const tl = el("div", "tl", L);
    const line = el("div", "tl-line", tl);
    const pts = (s.items || []).slice(0, 6);
    const nodes = pts.map((it, i) => {
      const x = pts.length === 1 ? 50 : 6 + (i / (pts.length - 1)) * 88;
      const dot = el("div", "tl-pt", tl);
      dot.style.left = `${x}%`;
      const lab = el("div", "tl-lab", tl);
      lab.style.left = `${x}%`;
      el("b", null, lab, it.label || it.title || "");
      el("span", null, lab, it.text || "");
      return { dot, lab, x };
    });
    return {
      update(lt, dur) {
        if (h) reveal(h.list, lt, 0, 0.05, 0.8);
        const lineK = seg(lt, 0.2, Math.max(1.2, dur * 0.55), E.inOutCubic);
        line.style.transform = `scaleX(${lineK.toFixed(4)})`;
        nodes.forEach(({ dot, lab, x }) => {
          const at = 0.2 + (x / 100) * Math.max(1.2, dur * 0.55);
          const k = seg(lt, at, 0.6, E.outBack);
          dot.style.transform = `scale(${clamp(k, 0, 1.4).toFixed(3)})`;
          fadeUp(lab, lt, at + 0.1, 0.7, 22);
        });
      },
    };
  };

  B.grid = (s, root) => {
    const imgs = (s.images || (s.image ? [s.image] : [])).slice(0, 6);
    const g = el("div", "grid", root);
    const cols = imgs.length <= 2 ? imgs.length || 1 : imgs.length <= 4 ? 2 : 3;
    g.style.gridTemplateColumns = `repeat(${cols},1fr)`;
    const tiles = imgs.map((src) => {
      const t = el("div", "tile", g);
      const c = el("div", "cam", t);
      bgImage(c, src);
      return { t, c };
    });
    const L = s.text ? el("div", `layer bottom ${align(s)}`, root) : null;
    if (L) el("div", "scrim", root).style.zIndex = "0";
    const h = L ? words(L, s.text, "statement", s.emphasis) : null;
    return {
      update(lt, dur) {
        tiles.forEach(({ t, c }, i) => {
          const k = seg(lt, i * 0.14, 0.9, E.outExpo);
          t.style.clipPath = `inset(${((1 - k) * 50).toFixed(2)}% 0 ${((1 - k) * 50).toFixed(2)}% 0)`;
          c.style.transform = `scale(${(1.12 - 0.08 * clamp(lt / dur)).toFixed(4)})`;
        });
        if (h) reveal(h.list, lt, 0.6, 0.06, 0.8);
      },
    };
  };

  B.typewriter = (s, root) => {
    const L = el("div", `layer ${align(s)}`, root);
    const box = el("div", "tw", L);
    const txt = el("span", null, box);
    const caret = el("span", "caret", box);
    const full = String(s.text || "");
    return {
      update(lt, dur) {
        const n = Math.floor(full.length * seg(lt, 0.2, Math.max(0.8, dur * 0.6), E.linear));
        txt.textContent = full.slice(0, n);
        caret.style.opacity = Math.floor(lt * 2.2) % 2 === 0 || n < full.length ? "1" : "0";
      },
    };
  };

  B.outro = (s, root) => {
    const L = el("div", `layer ${align(s, "center")}`, root);
    const h = words(L, s.text, "headline", s.emphasis);
    h.box.style.fontSize = px(104);
    const sub = s.sub ? el("div", "sub", L, s.sub) : null;
    const bar = el("div", "bar", L);
    return {
      fit: () => fit(h.box, W * 0.84, H * 0.45),
      update(lt) {
        reveal(h.list, lt, 0.1, 0.07, 1.0);
        if (sub) fadeUp(sub, lt, 0.6, 0.9);
        bar.style.transform = `scaleX(${seg(lt, 0.4, 1.1, E.inOutCubic).toFixed(4)})`;
      },
    };
  };

  /* ── camera ── */
  function camera(kind, p, strength = 1) {
    const q = E.inOutCubic(clamp(p));
    switch (kind) {
      case "push-in": return `scale(${1 + 0.08 * strength * q})`;
      case "pull-out": return `scale(${1 + 0.08 * strength * (1 - q)})`;
      case "drift-left": return `translate3d(${(2.2 - 4.4 * q) * strength}%,0,0) scale(${1 + 0.06 * strength})`;
      case "drift-right": return `translate3d(${(-2.2 + 4.4 * q) * strength}%,0,0) scale(${1 + 0.06 * strength})`;
      case "rise": return `translate3d(0,${(1.8 - 3.6 * q) * strength}%,0) scale(${1 + 0.05 * strength})`;
      default: return "none";
    }
  }

  /* ── transitions ── */
  function applyTransition(root, inType, e, outType, x) {
    const tf = [];
    const fl = [];
    let op = 1;
    let clip = "none";
    switch (inType) {
      case "fade": op *= e; break;
      case "blur": op *= e; fl.push(`blur(${((1 - e) * 26 * U).toFixed(2)}px)`); tf.push(`scale(${(1.06 - 0.06 * e).toFixed(4)})`); break;
      case "push-left": tf.push(`translate3d(${((1 - e) * 100).toFixed(3)}%,0,0)`); break;
      case "push-right": tf.push(`translate3d(${(-(1 - e) * 100).toFixed(3)}%,0,0)`); break;
      case "push-up": tf.push(`translate3d(0,${((1 - e) * 100).toFixed(3)}%,0)`); break;
      case "zoom-through": op *= e; tf.push(`scale(${(0.72 + 0.28 * e).toFixed(4)})`); fl.push(`blur(${((1 - e) * 10 * U).toFixed(2)}px)`); break;
      case "wipe": clip = `inset(0 ${((1 - e) * 100).toFixed(3)}% 0 0)`; break;
      case "mask-circle": clip = `circle(${(e * 78).toFixed(3)}% at 50% 50%)`; break;
      case "bars": clip = `inset(${((1 - e) * 50).toFixed(3)}% 0 ${((1 - e) * 50).toFixed(3)}% 0)`; break;
      case "flash": op *= e; break;
      default: break;
    }
    switch (outType) {
      case "push-left": tf.push(`translate3d(${(-x * 32).toFixed(3)}%,0,0)`); fl.push(`brightness(${(1 - 0.55 * x).toFixed(3)})`); break;
      case "push-right": tf.push(`translate3d(${(x * 32).toFixed(3)}%,0,0)`); fl.push(`brightness(${(1 - 0.55 * x).toFixed(3)})`); break;
      case "push-up": tf.push(`translate3d(0,${(-x * 32).toFixed(3)}%,0)`); fl.push(`brightness(${(1 - 0.55 * x).toFixed(3)})`); break;
      case "zoom-through": tf.push(`scale(${(1 + x * 0.9).toFixed(4)})`); op *= 1 - x; break;
      case "blur": fl.push(`blur(${(x * 18 * U).toFixed(2)}px)`); break;
      case "wipe": case "mask-circle": case "bars": fl.push(`brightness(${(1 - 0.4 * x).toFixed(3)})`); break;
      default: break;
    }
    root.style.transform = tf.length ? tf.join(" ") : "none";
    root.style.filter = fl.length ? fl.join(" ") : "none";
    root.style.opacity = op.toFixed(4);
    root.style.clipPath = clip;
  }

  /* ── build scenes ── */
  const defs = TL.scenes || [];
  const scenes = defs.map((s, i) => {
    const root = el("div", "scene", stage);
    root.style.zIndex = String(10 + i);
    root.style.background = s.bg || "transparent";
    const cam = el("div", "cam", root);
    const builder = B[s.type] || B.statement;
    const api = builder(s, root, cam) || {};
    // text layers ride the camera at reduced strength → parallax depth
    const layers = Array.from(root.querySelectorAll(":scope > .layer"));
    return { s, root, cam: api.cam || cam, layers, api };
  });

  // overlays
  const grain = el("div", null, stage);
  grain.id = "grain";
  const vig = el("div", null, stage);
  vig.id = "vig";
  const flash = el("div", null, stage);
  flash.id = "flash";
  const black = el("div", null, stage);
  black.id = "fadeblack";
  [grain, vig, flash, black].forEach((n, i) => (n.style.zIndex = String(1000 + i)));
  if (T.letterbox) {
    el("div", "lbx", stage).style.top = "0";
    el("div", "lbx", stage).style.bottom = "0";
  }
  (function makeGrain() {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    const img = g.createImageData(256, 256);
    let seed = 1337;
    for (let i = 0; i < img.data.length; i += 4) {
      seed = (seed * 16807) % 2147483647;
      const v = seed % 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grain.style.backgroundImage = `url(${c.toDataURL()})`;
  })();

  /* ── frame ── */
  function frame(t) {
    const fi = Math.round(t * (TL.fps || 30));
    // living background: two soft light pools drifting slowly
    const bx = 30 + 12 * Math.sin(t * 0.13);
    const by = 35 + 10 * Math.cos(t * 0.11);
    bgfx.style.background = `radial-gradient(circle at ${bx}% ${by}%, ${T.bg2} 0%, ${T.bg} 62%)`;
    grain.style.transform = `translate3d(${-((fi * 73) % 256) / 4}px,${-((fi * 151) % 256) / 4}px,0)`;

    let flashA = 0;
    for (let i = 0; i < scenes.length; i += 1) {
      const S = scenes[i];
      const s = S.s;
      const nxt = defs[i + 1];
      const tin = s.transitionIn && s.transitionIn.type !== "cut" ? s.transitionIn.dur || 0 : 0;
      const ntin = nxt && nxt.transitionIn && nxt.transitionIn.type !== "cut" ? nxt.transitionIn.dur || 0 : 0;
      const endVis = nxt ? nxt.start + ntin : TL.duration + 1;
      if (t < s.start || t >= endVis) {
        S.root.style.display = "none";
        continue;
      }
      S.root.style.display = "block";
      const e = tin > 0 ? E.inOutCubic(clamp((t - s.start) / tin)) : 1;
      const x = nxt && ntin > 0 ? E.inOutCubic(clamp((t - nxt.start) / ntin)) : 0;
      applyTransition(S.root, tin > 0 ? s.transitionIn.type : "cut", e, nxt && ntin > 0 ? nxt.transitionIn.type : "cut", x);
      if (tin > 0 && s.transitionIn.type === "flash") flashA = Math.max(flashA, Math.sin(clamp((t - s.start) / tin) * Math.PI) * 0.85);
      const dur = Math.max(0.5, (nxt ? nxt.start : TL.duration) - s.start - tin * 0.6);
      const lt = t - s.start - tin * 0.6;
      const p = clamp((t - s.start) / Math.max(0.5, endVis - s.start));
      S.cam.style.transform = camera(s.camera || "push-in", p, 1);
      const par = camera(s.camera || "push-in", p, 0.35);
      for (const ly of S.layers) ly.style.transform = par;
      S.api.update && S.api.update(lt, dur);
    }
    flash.style.opacity = flashA.toFixed(3);
    // fade to black on the last 0.8 s, from black in the first 0.25 s
    const tail = clamp((t - (TL.duration - 0.8)) / 0.8);
    const head = 1 - clamp(t / 0.25);
    black.style.opacity = Math.max(TL.fadeOut === false ? 0 : tail, TL.fadeIn === false ? 0 : head).toFixed(3);
  }

  /* ── ready / seek API ── */
  const urls = [];
  defs.forEach((s) => {
    if (s.image) urls.push(s.image);
    (s.images || []).forEach((u) => urls.push(u));
  });
  const loadImg = (u) => new Promise((res) => {
    const im = new Image();
    im.onload = () => (im.decode ? im.decode().then(res, res) : res());
    im.onerror = () => { console.warn("[cvc] image failed:", u); res(); };
    im.src = u;
  });
  window.__cvcReadyP = Promise.all([document.fonts ? document.fonts.ready : null, ...urls.map(loadImg)]).then(() => {
    // fit long text: show each scene fully once, measure, shrink
    scenes.forEach((S) => {
      S.root.style.display = "block";
      if (S.api.fit) S.api.fit();
      S.root.style.display = "none";
    });
    frame(0);
    window.__cvcReady = true;
  });
  window.__cvc = {
    width: W,
    height: H,
    fps: TL.fps || 30,
    duration: TL.duration,
    seek(t) {
      frame(t);
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
    },
  };
})();
