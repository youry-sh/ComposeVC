

/* ── Inspector scripts run inside the guest page. Cross-origin DOM is otherwise
   unreachable from the embedder, so the only honest channel is executeJavaScript
   + console-message markers. Shadow-root internals stay out of reach — expected. */

const INSPECTOR_INSTALL = `(function () {
  if (window.__cvcInspectorInstalled) return;
  window.__cvcInspectorInstalled = true;
  var ACCENT = "#878786";
  function describe(el, full) {
    if (!el || el.nodeType !== 1) return null;
    var tag = el.tagName.toLowerCase();
    var id = el.id ? "#" + el.id : "";
    var cls = "";
    if (el.classList && el.classList.length) cls = "." + Array.prototype.slice.call(el.classList, 0, 2).join(".");
    var html = el.outerHTML || "";
    if (html.length > 500) html = html.slice(0, 500) + "…";
    var text = (el.textContent || "").trim().replace(/\\s+/g, " ");
    if (text.length > 200) text = text.slice(0, 200) + "…";
    var out = { sel: tag + id + cls, tag: tag, id: el.id || "", cls: cls.slice(1), html: html, text: text };
    if (full) {
      var fullHtml = el.outerHTML || "";
      if (fullHtml.length > 20000) fullHtml = fullHtml.slice(0, 20000) + "…";
      out.fullHtml = fullHtml;

      /* dev-ai payload: exactly what the mini agent needs to find the source. */
      var box = el.getBoundingClientRect();
      out.rect = { x: box.left, y: box.top, width: box.width, height: box.height };
      out.page = { width: window.innerWidth, height: window.innerHeight };
      out.role = el.getAttribute("role") || "";
      out.classes = Array.prototype.slice.call(el.classList || [], 0, 12);
      var keys = ["display","position","width","height","margin","padding","gap","color","background-color","background-image","border","border-radius","box-shadow","opacity","font-family","font-size","font-weight","letter-spacing","line-height","text-transform","text-align","flex","align-items","justify-content","overflow","cursor","transform","transition","z-index"];
      var cs = window.getComputedStyle(el);
      var styles = {};
      for (var si = 0; si < keys.length; si += 1) {
        var sv = cs.getPropertyValue(keys[si]);
        if (sv) styles[keys[si]] = sv;
      }
      out.styles = styles;
      var attrs = {};
      var ac = 0;
      for (var ai = 0; ai < el.attributes.length && ac < 16; ai += 1) {
        var at = el.attributes[ai];
        if (at.name === "style" || at.name === "class") continue;
        attrs[at.name] = String(at.value).slice(0, 140);
        ac += 1;
      }
      out.attrs = attrs;
      var anc = [];
      var p = el.parentElement;
      while (p && p.tagName && p.tagName.toLowerCase() !== "body" && anc.length < 6) {
        anc.push(p.tagName.toLowerCase() + (p.classList && p.classList.length ? "." + p.classList[0] : ""));
        p = p.parentElement;
      }
      out.ancestors = anc;
      var rules = [];
      var toks = [el.tagName.toLowerCase()].concat(Array.prototype.slice.call(el.classList || []));
      var seenRule = {};
      function visitRules(list, media, href) {
        if (!list) return;
        for (var ri = 0; ri < list.length && rules.length < 14; ri += 1) {
          var rule = list[ri];
          if (!rule) continue;
          if (typeof rule.selectorText === "string" && rule.style) {
            var sel = rule.selectorText;
            if (sel.length > 300) continue;
            var low = sel.toLowerCase();
            var hit = false;
            for (var ti = 0; ti < toks.length; ti += 1) {
              if (toks[ti] && low.indexOf(String(toks[ti]).toLowerCase()) !== -1) { hit = true; break; }
            }
            if (!hit) continue;
            var okMatch = false;
            try { okMatch = el.matches(sel); } catch (e) { okMatch = false; }
            if (!okMatch) continue;
            var rkey = sel + "|" + media;
            if (seenRule[rkey]) continue;
            seenRule[rkey] = 1;
            rules.push({ selector: media ? "@media " + media + " " + sel : sel, css: String(rule.style.cssText || "").slice(0, 420), href: href || "" });
            continue;
          }
          if (rule.cssRules) {
            var cond = rule.conditionText || (rule.media && rule.media.mediaText) || "";
            visitRules(rule.cssRules, cond ? (media ? media + " and " + cond : cond) : media, href);
          }
        }
      }
      var sheets = Array.prototype.slice.call(document.styleSheets || []);
      for (var sh = 0; sh < sheets.length && rules.length < 14; sh += 1) {
        var href = "";
        try {
          var owner = sheets[sh].ownerNode;
          if (owner && owner.getAttribute) href = owner.getAttribute("href") || "";
        } catch (e) { href = ""; }
        try { visitRules(sheets[sh].cssRules, "", href); } catch (e) { /* cross-origin sheet */ }
      }
      out.rules = rules;
    }
    return out;
  }
  window.__cvcLast = null;
  document.addEventListener("mouseover", function (e) {
    if (!window.__cvcInspector) return;
    var el = e.target;
    if (el === window.__cvcLast) return;
    if (window.__cvcLast && window.__cvcLast.__cvcPrev !== undefined) {
      window.__cvcLast.style.outline = window.__cvcLast.__cvcPrev;
      window.__cvcLast.__cvcPrev = undefined;
    }
    window.__cvcLast = el;
    if (el && el.nodeType === 1) {
      el.__cvcPrev = el.style.outline;
      el.style.outline = "2px solid " + ACCENT;
      el.style.outlineOffset = "-1px";
      var info = describe(el);
      if (info) console.log("__CVC_IH__" + JSON.stringify(info));
    }
  }, true);
  document.addEventListener("click", function (e) {
    if (!window.__cvcInspector) return;
    var el = e.target;
    if (!el || el.nodeType !== 1) return;
    e.preventDefault(); e.stopPropagation();
    var info = describe(el, true);
    if (info) console.log("__CVC_IC__" + JSON.stringify(info));
  }, true);
})(); void 0;`;
export { INSPECTOR_INSTALL };
