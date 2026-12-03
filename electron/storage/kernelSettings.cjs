"use strict";

/**
 * Настройки ядра в userData: атомарная запись, версия схемы и валидация id.
 * Renderer не трогает файловую систему — только `kernel:settings:get/set`.
 */

const fs = require("fs");
const path = require("path");

const SETTINGS_FILE = "kernel-settings.json";
const SETTINGS_VERSION = 1;
const MODULE_ID = /^[a-z][a-z0-9-]{0,63}$/i;

function normalize(input) {
  const raw = Array.isArray(input?.disabled) ? input.disabled : [];
  const disabled = [
    ...new Set(
      raw
        .filter((value) => typeof value === "string")
        .map((value) => value.trim())
        .filter((value) => MODULE_ID.test(value))
        .map((value) => value.toLowerCase())
    ),
  ].sort();
  return { version: SETTINGS_VERSION, disabled };
}

function createKernelSettingsStore(getDir) {
  if (typeof getDir !== "function") {
    throw new Error("kernelSettings: getDir is required");
  }

  const filePath = () => path.join(getDir(), SETTINGS_FILE);

  const read = async () => {
    try {
      const text = await fs.promises.readFile(filePath(), "utf8");
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        return {
          ok: false,
          settings: normalize(null),
          error: `kernel-settings.json повреждён: ${error?.message || error}`,
        };
      }
      return { ok: true, settings: normalize(parsed) };
    } catch (error) {
      if (error && error.code === "ENOENT") {
        return { ok: true, settings: normalize(null) };
      }
      return { ok: false, settings: normalize(null), error: error?.message || String(error) };
    }
  };

  const write = async (patch) => {
    try {
      const current = await read();
      const next = normalize({
        ...current.settings,
        ...(patch && typeof patch === "object" ? patch : {}),
      });
      await fs.promises.mkdir(path.dirname(filePath()), { recursive: true });
      const tmp = `${filePath()}.tmp`;
      await fs.promises.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      await fs.promises.rename(tmp, filePath());
      return { ok: true, settings: next };
    } catch (error) {
      return { ok: false, settings: normalize(patch), error: error?.message || String(error) };
    }
  };

  return { filePath, read, write };
}

module.exports = { createKernelSettingsStore, normalize, SETTINGS_FILE, SETTINGS_VERSION };
