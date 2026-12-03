# Ядро ComposeVC

Одна точка управления модулями: регистрация → ленивая загрузка → активация →
приостановка → dispose. Ядро не импортирует модули статически и не меняется при
добавлении новых возможностей.

## Добавить модуль

Создать каталог `src/modules/<id>/module.ts` — этого достаточно, ядро найдёт
манифест само (`import.meta.glob`). Имя `id` = имя каталога.

```ts
import type { ModuleManifest } from "../../core/types";

export default {
  id: "reports",
  title: "Reports",
  order: 200,
  kind: "workspace",
  view: () => import("../../components/reports/ReportsWorkspace"), // ленивый UI
  // load: () => import("./service"),          // ленивый сервис без UI
  // dependencies: ["proxy"],                  // обязательные модули
  // optionalDependencies: ["proxy"],        // активируются, если доступны
  // provides: ["reports.render"],             // capability для других модулей
  // consumes: ["proxy.rotation"],
  // keepAlive: true,                          // не выгружать после release
  // eager: true,                              // активировать на старте
} satisfies ModuleManifest;
```

В приложении экран подключается одной строкой; код вкладки грузится только при
первом показе:

```tsx
<ModuleHost id="reports" active={activePanel === "reports"} props={{...}} />
```

## Контракт манифеста

- `module.ts` — дешёвый: только данные и лямбды `import()`. Ничего тяжёлого на
  верхнем уровне, иначе теряется весь смысл lazy loading.
- `view()` — UI-компонент; вызывается один раз, результат кешируется.
- `load()` — lifecycle (`activate/suspend/dispose`) для сервисов и расширений.
- `dependencies` активируются раньше модуля и освобождаются вместе с ним.
- `refs` — счётчик `acquire`/`release`; на нуле модуль выгружается, если нет
  `keepAlive`/`essential`.
- Вкладка **Kernel** по умолчанию включает авто-старт: при открытии панели все
  включённые модули активируются (refcount `ui:kernel:auto`), UI остаётся
  ленивым; переключатель `Auto` в верхней полосе отключает это поведение.
- Отключённые модули (`setEnabled(id, false)`) не загружаются; список хранится в
  `userData/kernel-settings.json` (IPC `kernel:settings:*`).

## Изоляция тяжёлых задач

Любой модуль может положить CPU-задачу в `src/modules/<id>/tasks/<name>.ts`:

```ts
export default function analyze(payload: Input): Output { /* ... */ }
```

Имя задачи — `<id>/<name>`. Вызов:

```ts
const result = await kernel.isolate.run<Output>("reports/analyze", input);
```

Worker поднимается лениво, пул ограничен (2–4), таймаут убивает зависший worker,
ошибка возвращается rejection'ом и не роняет интерфейс.

## Наблюдаемость

- `kernel.snapshot()` — иммутабельный снапшот (модули, состояния, ошибки, лог,
  статистика изоляции). React-подписка: `useKernelSnapshot()`.
- `kernel.readLog()` — журнал жизненного цикла (ring buffer).
- `ModuleHost` сам показывает загрузку, отключение и падение модуля; падение
  ловится `KernelBoundary` и не уносит приложение.
- Вкладка **Kernel → Instrumental** — живой инспектор: состояния, зависимости,
  capabilities, тайминги, worker-пул и журнал.
