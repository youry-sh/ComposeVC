import type { ModuleManifest } from "../../core/types";

/**
 * Инспектор ядра. Сам является модулем: его UI тоже загружается динамически,
 * поэтому ядро не тянет собственный devtools в стартовый чанк.
 */
const manifest: ModuleManifest = {
  id: "kernel",
  title: "Kernel",
  version: "1.0.0",
  kind: "workspace",
  group: "System",
  description: "Жизненный цикл модулей, зависимости, ошибки и изоляция тяжёлых задач.",
  order: 150,
  essential: true,
  view: () => import("../../features/kernel/KernelWorkspace"),
};

export default manifest;
