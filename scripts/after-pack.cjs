/**
 * electron-builder afterPack — flip Electron fuses for harder reverse-engineering.
 * Disables: ELECTRON_RUN_AS_NODE, NODE_OPTIONS, --inspect, plain app folder load.
 */
const path = require("path");
const fs = require("fs");

/**
 * electron-builder builds the asar integrity map with path.join() (see
 * app-builder-lib/out/asar/integrity.js), so a build on Linux/macOS writes the
 * key as "resources/app.asar". Electron on Windows resolves the same lookup with
 * Windows separators ("resources\app.asar"), finds no matching entry and refuses
 * to start with:
 *   Failed to find file integrity info for resources\app.asar
 * Rewrite the INTEGRITY resource keys to backslashes before fuses are flipped.
 * No-op on Windows builds and when the resource is already correct.
 */
function normalizeAsarIntegrity(exePath) {
  try {
    const resedit = require("resedit");
    const exe = resedit.NtExecutable.from(fs.readFileSync(exePath));
    const resources = resedit.NtExecutableResource.from(exe);
    let fixed = 0;

    for (const entry of resources.entries) {
      if (String(entry.type) !== "INTEGRITY" || !entry.bin) continue;
      let list;
      try {
        list = JSON.parse(Buffer.from(new Uint8Array(entry.bin)).toString("utf8"));
      } catch {
        continue;
      }
      if (!Array.isArray(list)) continue;

      let touched = false;
      for (const item of list) {
        if (typeof item.file === "string" && item.file.includes("/")) {
          item.file = item.file.split("/").join("\\");
          touched = true;
          fixed += 1;
        }
      }
      if (!touched) continue;

      const next = Buffer.from(JSON.stringify(list), "utf8");
      entry.bin = next.buffer.slice(next.byteOffset, next.byteOffset + next.length);
    }

    if (!fixed) return 0;
    resources.outputResource(exe);
    fs.writeFileSync(exePath, Buffer.from(exe.generate()));
    return fixed;
  } catch (err) {
    console.warn(
      "[after-pack] asar integrity normalise failed (continuing):",
      err?.message || err
    );
    return 0;
  }
}

/** @param {import('electron-builder').AfterPackContext} context */
module.exports = async function afterPack(context) {
  const { flipFuses, FuseVersion, FuseV1Options } = require("@electron/fuses");

  const platform = context.electronPlatformName || context.packager?.platform?.name;
  const productName =
    context.packager?.appInfo?.productFilename ||
    context.packager?.appInfo?.productName ||
    "ComposeVC";

  let electronBinary;
  if (platform === "win32" || platform === "windows") {
    electronBinary = path.join(context.appOutDir, `${productName}.exe`);
  } else if (platform === "darwin" || platform === "mac") {
    electronBinary = path.join(
      context.appOutDir,
      `${productName}.app`,
      "Contents",
      "MacOS",
      productName
    );
  } else {
    // Linux: electron-builder names the binary after `executableName` (package name).
    const executable = context.packager?.executableName || productName;
    electronBinary = path.join(context.appOutDir, executable);
  }

  if (!fs.existsSync(electronBinary)) {
    // Fallback: first .exe in appOutDir
    const candidates = fs
      .readdirSync(context.appOutDir)
      .filter((n) => n.toLowerCase().endsWith(".exe"))
      .map((n) => path.join(context.appOutDir, n));
    if (candidates.length) electronBinary = candidates[0];
  }

  if (!fs.existsSync(electronBinary)) {
    console.warn(`[after-pack] electron binary not found under ${context.appOutDir} — skip fuses`);
    return;
  }

  console.log(`[after-pack] flipping fuses on ${electronBinary}`);

  if (platform === "win32" || platform === "windows") {
    const fixed = normalizeAsarIntegrity(electronBinary);
    if (fixed) {
      console.log(
        `[after-pack] asar integrity keys rewritten to Windows separators (${fixed} entry/entries)`
      );
    }
  }

  try {
    await flipFuses(electronBinary, {
      version: FuseVersion.V1,
      // Prevent ELECTRON_RUN_AS_NODE=1 dumping main process as plain node
      [FuseV1Options.RunAsNode]: false,
      // Encrypt cookies at rest (extra OS-level friction)
      [FuseV1Options.EnableCookieEncryption]: true,
      // Block NODE_OPTIONS injection
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      // Block --inspect / --inspect-brk on the binary
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      // Refuse to load unpacked app/ folder next to asar (must use app.asar)
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      // Validate asar hash embedded in binary (tamper → refuse to start)
      // If this breaks a specific Electron/builder combo, package-dist can set
      // LOPSTER_SKIP_ASAR_INTEGRITY=1 (handled below).
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]:
        process.env.LOPSTER_SKIP_ASAR_INTEGRITY === "1" ? false : true,
    });
    console.log("[after-pack] fuses OK");
  } catch (err) {
    console.warn(
      "[after-pack] fuse flip failed (continuing without fatal):",
      err?.message || err
    );
  }
};
