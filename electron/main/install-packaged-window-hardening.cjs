

/** Block DevTools, inspect, and view-source shortcuts. */
function installPackagedWindowHardening(win) {
  const wc = win.webContents;

  // Physical key code → workspace tab, for the Ctrl/Cmd+1…9 panel shortcuts.
  const PANEL_BY_DIGIT = {
    Digit1: "multiide",
    Digit2: "webengine",
    Digit4: "runner",
  };

  // In-app guests are allowed for the aside media dock only, and only on plain
  // http(s). Whatever the markup asks for, the guest gets no preload and no
  // node access — it stays a sandboxed page, never a bridge into the app.
  wc.on("will-attach-webview", (event, webPreferences, params) => {
    delete webPreferences.preload;
    delete webPreferences.preloadURL;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.experimentalFeatures = false;
    webPreferences.devTools = false;

    const src = String(params?.src || "");
    // An empty src is the not-yet-navigated guest — the dock sets it right after.
    if (src && !/^https?:\/\//i.test(src) && !/^about:blank$/i.test(src)) {
      event.preventDefault();
    }
  });

  // A guest player going fullscreen must NOT drag the app window with it — the
  // dock expands inside its own column instead (see .aside-web.is-expanded).
  const keepWindowed = () => {
    try {
      if (!win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false);
    } catch {
      /* ignore */
    }
  };
  wc.on("enter-html-full-screen", keepWindowed);

  // Popups from a guest page ("open in new tab", player overlays) load in the
  // same view instead of spawning an unhardened window.
  wc.on("did-attach-webview", (_event, guest) => {
    try {
      guest.on("enter-html-full-screen", keepWindowed);
    } catch {
      /* ignore */
    }

    // While a guest page has focus (a video playing over the rail) it owns the
    // keyboard, so the app's own shortcuts never reach the renderer. Forward
    // the ones the shell needs: Ctrl+H → chat switcher, Ctrl+Shift+W → fold,
    // plus the workspace tab / search / settings hotkeys below.
    try {
      guest.on("before-input-event", (event, input) => {
        if (!input || input.type !== "keyDown") return;
        const ctrl = Boolean(input.control || input.meta);
        if (!ctrl || input.alt) return;
        const code = String(input.code || "");
        const shift = Boolean(input.shift);
        let channel = null;
        let hotkey = null;
        if (code === "KeyH" && !shift) channel = "chat:switcher-toggle";
        else if (code === "KeyW" && shift) channel = "web:dock-fold";
        else if (code === "KeyF" && shift) hotkey = { type: "toggle", target: "search" };
        else if (code === "KeyP" && shift) hotkey = { type: "toggle", target: "prompts" };
        else if (!shift) {
          if (Object.prototype.hasOwnProperty.call(PANEL_BY_DIGIT, code)) {
            hotkey = { type: "panel", panel: PANEL_BY_DIGIT[code] };
          } else if (code === "Comma") {
            hotkey = { type: "toggle", target: "settings" };
          }
        }
        if (!channel && !hotkey) return;
        event.preventDefault();
        try {
          if (wc.isDestroyed()) return;
          if (channel) wc.send(channel, {});
          if (hotkey) wc.send("shell:hotkey", hotkey);
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* ignore */
    }
    try {
      guest.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(String(url || ""))) {
          // Out of the handler's synchronous frame before navigating.
          setImmediate(() => {
            try {
              if (!guest.isDestroyed()) void guest.loadURL(url);
            } catch {
              /* ignore */
            }
          });
        }
        return { action: "deny" };
      });
    } catch {
      /* ignore */
    }
  });

  // Keep DevTools closed.
  try {
    wc.closeDevTools();
  } catch {
    /* ignore */
  }
  wc.on("devtools-opened", () => {
    try {
      wc.closeDevTools();
    } catch {
      /* ignore */
    }
  });

  wc.on("before-input-event", (event, input) => {
    if (!input) return;
    const key = String(input.key || "");
    const code = String(input.code || "");
    const ctrl = Boolean(input.control || input.meta);
    const shift = Boolean(input.shift);
    const alt = Boolean(input.alt);
    // Ctrl+R → Runner send modal (stops Electron default reload accelerator).
    if (ctrl && !shift && !alt && code === "KeyR") {
      event.preventDefault();
      try {
        if (!wc.isDestroyed()) {
          wc.send("runner:open-send", {});
        }
      } catch {
        /* ignore */
      }
      return;
    }
    // Workspace hotkeys: Ctrl/Cmd+1…9 (tabs), Ctrl+Shift+F (search files),
    // Ctrl+, (settings), Ctrl+` (terminal). Handled here so they keep working
    // while the terminal or a webview guest owns the keyboard.
    if (ctrl && !shift && !alt) {
      let payload = null;
      if (Object.prototype.hasOwnProperty.call(PANEL_BY_DIGIT, code)) {
        payload = { type: "panel", panel: PANEL_BY_DIGIT[code] };
      } else if (code === "Comma") {
        payload = { type: "toggle", target: "settings" };
      }
      if (payload) {
        event.preventDefault();
        try { if (!wc.isDestroyed()) wc.send("shell:hotkey", payload); } catch {}
        return;
      }
    }
    // Ctrl+Shift+F is a separate chord (Shift is part of it); kept off Ctrl+P so
    // the terminal keeps its readline "previous command" binding.
    if (ctrl && shift && !alt && code === "KeyF") {
      event.preventDefault();
      try { if (!wc.isDestroyed()) wc.send("shell:hotkey", { type: "toggle", target: "search" }); } catch {}
      return;
    }
    // Ctrl+Shift+P → prompt copy modal (prompt palette). Ctrl+Shift+P is unused
    // elsewhere, so it never clashes with the terminal/DevTools blocks above.
    if (ctrl && shift && !alt && code === "KeyP") {
      event.preventDefault();
      try { if (!wc.isDestroyed()) wc.send("shell:hotkey", { type: "toggle", target: "prompts" }); } catch {}
      return;
    }
    // F12, Ctrl+Shift+I/J/C, Ctrl+Shift+U, Ctrl+U (view source)
    const block =
      key === "F12" ||
      code === "F12" ||
      (ctrl && shift && ["I", "J", "C", "K", "U"].includes(key.toUpperCase())) ||
      (ctrl && !shift && !alt && key.toUpperCase() === "U");
    if (block) {
      event.preventDefault();
    }
  });

  // Block navigation to chrome:// / devtools:// and unexpected window.open
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (event, url) => {
    const u = String(url || "");
    if (/^devtools:/i.test(u) || /^chrome-devtools:/i.test(u) || /^chrome:/i.test(u)) {
      event.preventDefault();
    }
  });
}
module.exports = { installPackagedWindowHardening };
