import type { ModuleManifest } from "./types";

/**
 * Автодискавери модулей.
 *
 * `import.meta.glob` (eager) подхватывает ТОЛЬКО манифесты: файл `module.ts`
 * обязан оставаться дешёвым — тяжёлый код и UI живут в `load`/`view` как
 * динамические import. Поэтому новый модуль не требует правок ядра: достаточно
 * создать `src/modules/<id>/module.ts`.
 */

type ManifestModule =
  | ModuleManifest
  | { default?: ModuleManifest; manifest?: ModuleManifest };

const MANIFEST_FILES = import.meta.glob<ManifestModule>("../modules/*/module.ts", {
  eager: true,
});

const MODULE_ID = /^[a-z][a-z0-9-]{0,63}$/i;

function folderOf(path: string): string | null {
  const match = /\/modules\/([^/]+)\/module\.ts$/.exec(path);
  return match ? match[1] : null;
}

function extract(mod: ManifestModule): ModuleManifest | null {
  if (!mod || typeof mod !== "object") return null;
  const candidate =
    (mod as { default?: ModuleManifest }).default ??
    (mod as { manifest?: ModuleManifest }).manifest ??
    (mod as ModuleManifest);
  if (!candidate || typeof candidate !== "object") return null;
  return candidate;
}

export interface DiscoveredManifest {
  manifest: ModuleManifest;
  path: string;
}

export function discoverManifests(): DiscoveredManifest[] {
  const out: DiscoveredManifest[] = [];
  const seen = new Set<string>();

  for (const [path, mod] of Object.entries(MANIFEST_FILES)) {
    const manifest = extract(mod);
    if (!manifest) {
      console.warn(`[kernel] ${path}: манифест не найден (нужен export default)`);
      continue;
    }
    const id = typeof manifest.id === "string" ? manifest.id.trim() : "";
    if (!MODULE_ID.test(id)) {
      console.warn(`[kernel] ${path}: некорректный id "${String(manifest.id)}"`);
      continue;
    }
    if (typeof manifest.title !== "string" || !manifest.title.trim()) {
      console.warn(`[kernel] ${path}: манифест без title`);
      continue;
    }
    if (seen.has(id)) {
      console.warn(`[kernel] ${path}: дубликат модуля "${id}"`);
      continue;
    }
    const folder = folderOf(path);
    if (folder && folder !== id) {
      console.warn(`[kernel] ${path}: id "${id}" не совпадает с папкой "${folder}"`);
    }
    seen.add(id);
    out.push({ manifest: { ...manifest, id }, path });
  }

  return out.sort((a, b) => {
    const order = (a.manifest.order ?? 1000) - (b.manifest.order ?? 1000);
    return order !== 0 ? order : a.manifest.id.localeCompare(b.manifest.id);
  });
}
