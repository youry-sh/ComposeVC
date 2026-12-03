const __cvcFile = require("node:path").resolve(__dirname, "../main.cjs");
const __cvcDir = require("node:path").dirname(__cvcFile);
const { path, fs, nativeImage } = require("./00-requires.cjs");
const { appIconPngPath, appIconIcoPath, appRootPath } = require("./app-root-path.cjs");

// Mutable cache belongs to this module: importing the `let` alongside the
// function copied its value, so assigning it threw "Assignment to constant
// variable" and createWindow() could never open the first window.
let cachedAppIcon = null;

function getAppIcon() {
  if (cachedAppIcon) return cachedAppIcon;
  // Try all icon candidates in order: PNG → ICO → JPG
  const candidates = [
    appIconPngPath,
    appIconIcoPath,
    path.join(__cvcDir, "..", "logo", "Compose.jpg"),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) {
        cachedAppIcon = img.resize({ width: 256, height: 256 });
        break;
      }
    } catch {
      /* try next */
    }
  }
  if (!cachedAppIcon) cachedAppIcon = nativeImage.createEmpty();
  return cachedAppIcon;
}


/** Force-set the app icon on a window using nativeImage (more reliable than path string on Windows). */
function forceWindowIcon(win) {
  const img = getAppIcon();
  if (!img.isEmpty()) {
    try { win.setIcon(img); } catch { /* */ }
  }
}


const DEFAULT_DEV_SERVER_URL = "http://localhost:3004";


function isDevServerReachable(url, timeoutMs = 350) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    try {
      const target = new URL(url);
      const lib = target.protocol === "https:" ? require("https") : require("http");
      const req = lib.get(
        {
          hostname: target.hostname,
          port: target.port || (target.protocol === "https:" ? 443 : 80),
          path: target.pathname || "/",
          timeout: timeoutMs,
        },
        (res) => {
          res.resume();
          finish(true);
        }
      );
      req.on("timeout", () => {
        req.destroy();
        finish(false);
      });
      req.on("error", () => finish(false));
    } catch {
      finish(false);
    }
  });
}


let cachedDistHtmlPath = null;

function resolveDistIndexHtml() {
  if (cachedDistHtmlPath) return cachedDistHtmlPath;
  const candidates = [
    path.join(__cvcDir, "..", "dist", "index.html"),
    path.join(appRootPath, "dist", "index.html"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        cachedDistHtmlPath = p;
        return p;
      }
    } catch {
      /* ignore */
    }
  }
  cachedDistHtmlPath = candidates[0];
  return candidates[0];
}
module.exports = { getAppIcon, forceWindowIcon, DEFAULT_DEV_SERVER_URL, isDevServerReachable, cachedDistHtmlPath, resolveDistIndexHtml };
