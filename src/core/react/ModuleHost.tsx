import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, Power, RefreshCw, RotateCcw } from "lucide-react";
import { kernel } from "../kernel";
import { errorMessage } from "../errors";
import type { ModuleView } from "../types";
import { useKernelSnapshot } from "./useKernel";
import KernelBoundary from "./KernelBoundary";
import "./ModuleHost.css";

/**
 * Хост модуля.
 *
 * Компонент не знает, что именно он показывает: ядро решает, когда загрузить
 * код (динамический import), когда активировать модуль (refcount), когда
 * выгрузить и что показать при ошибке. Новые экраны подключаются одной строкой
 * `<ModuleHost id="..." active={...} />`.
 */

let hostSequence = 0;

type HostPhase = "idle" | "loading" | "ready" | "error";

export interface ModuleHostProps {
  id: string;
  active: boolean;
  props?: Record<string, unknown>;
  /** Оставить смонтированным после первого показа (перекрывает манифест). */
  keepAlive?: boolean;
  className?: string;
}

const HostState: React.FC<{
  kind: "loading" | "error" | "disabled";
  title: string;
  text?: string | null;
  action?: React.ReactNode;
}> = ({ kind, title, text, action }) => (
  <div
    className={`module-host-state is-${kind}`}
    role={kind === "error" ? "alert" : "status"}
    aria-live="polite"
  >
    <span className="module-host-icon">
      {kind === "loading" ? (
        <Loader2 className="module-host-spin" aria-hidden />
      ) : kind === "disabled" ? (
        <Power aria-hidden />
      ) : (
        <AlertTriangle aria-hidden />
      )}
    </span>
    <p className="module-host-title">{title}</p>
    {text ? <p className="module-host-text">{text}</p> : null}
    {action ? <div className="module-host-actions">{action}</div> : null}
  </div>
);

const ModuleHost: React.FC<ModuleHostProps> = ({ id, active, props, keepAlive, className }) => {
  const snapshot = useKernelSnapshot();
  const record = snapshot.modules.find((module) => module.id === id);
  const [owner] = useState(() => `ui:${id}:${(hostSequence += 1)}`);
  const [seen, setSeen] = useState(active);
  const [view, setView] = useState<ModuleView | null>(null);
  const [phase, setPhase] = useState<HostPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const held = useRef(false);

  const enabled = record ? record.enabled : true;
  const alive = keepAlive ?? record?.keepAlive ?? false;
  const shouldRender = active || (alive && seen);
  const hasView = record ? record.hasView : true;
  // Чанк отложенного экрана исчез после пересборки dist: имя файла содержит хэш,
  // поэтому «Повторить» не поможет — нужен только свежий index.html.
  const chunkMissing = !!error && /dynamically imported module|Importing a module script failed|ChunkLoadError|Failed to fetch/i.test(error);

  useEffect(() => {
    if (active) setSeen(true);
  }, [active]);

  // refcount: активен — держим модуль, ушли — освобождаем.
  useEffect(() => {
    if (!active || !enabled) return;
    let cancelled = false;
    held.current = true;
    void kernel.acquire(id, owner).catch((reason) => {
      if (cancelled) return;
      setError(errorMessage(reason));
      setPhase("error");
    });
    return () => {
      cancelled = true;
      if (held.current) {
        held.current = false;
        kernel.release(id);
      }
    };
  }, [active, enabled, id, owner]);

  // Динамический import UI — ровно при первом показе.
  useEffect(() => {
    if (!shouldRender || !enabled || !hasView) return;
    let cancelled = false;
    setPhase("loading");
    setError(null);
    kernel
      .loadView(id)
      .then((component) => {
        if (cancelled) return;
        setView(() => component);
        setPhase("ready");
      })
      .catch((reason) => {
        if (cancelled) return;
        setError(errorMessage(reason));
        setPhase("error");
      });
    return () => {
      cancelled = true;
    };
  }, [id, enabled, hasView, shouldRender, nonce]);

  const retry = useCallback(() => {
    setView(null);
    setError(null);
    setPhase("loading");
    void (async () => {
      try {
        await kernel.reload(id);
        // Если хост потерял ref (первая активация упала), возвращаем его сами:
        // иначе UI отрисуется без активированного lifecycle.
        if (active && enabled && !held.current) {
          held.current = true;
          await kernel.acquire(id, owner);
        }
        setNonce((value) => value + 1);
      } catch (reason) {
        held.current = false;
        setError(errorMessage(reason));
        setPhase("error");
      }
    })();
  }, [active, enabled, id, owner]);

  const enable = useCallback(() => {
    setError(null);
    void kernel.setEnabled(id, true).catch((reason) => setError(errorMessage(reason)));
  }, [id]);

  if (!shouldRender) return null;

  const shell = [
    "module-host",
    active ? "flex-1 min-w-0 min-h-0 flex overflow-hidden" : "hidden",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  let content: React.ReactNode;
  if (!record) {
    content = (
      <HostState
        kind="error"
        title="Модуль не зарегистрирован"
        text={`Ядро не нашло манифест «${id}». Проверьте src/modules/${id}/module.ts.`}
      />
    );
  } else if (!enabled) {
    content = (
      <HostState
        kind="disabled"
        title={`Модуль «${record.title}» отключён`}
        text="Он не загружается и не потребляет ресурсы."
        action={
          record.essential ? null : (
            <button type="button" className="module-host-btn" onClick={enable}>
              <Power aria-hidden />
              <span>Включить</span>
            </button>
          )
        }
      />
    );
  } else if (phase === "error") {
    content = (
      <HostState
        kind="error"
        title={`Не удалось открыть «${record.title}»`}
        text={error}
        action={
          <>
            <button type="button" className="module-host-btn" onClick={retry}>
              <RotateCcw aria-hidden />
              <span>Повторить</span>
            </button>
            {chunkMissing ? (
              <button type="button" className="module-host-btn" onClick={() => window.location.reload()}>
                <RefreshCw aria-hidden />
                <span>Перезагрузить окно</span>
              </button>
            ) : null}
          </>
        }
      />
    );
  } else if (!hasView) {
    content = (
      <HostState
        kind="disabled"
        title={`У модуля «${record.title}» нет интерфейса`}
        text={`kind: ${record.kind}`}
      />
    );
  } else if (!view || phase !== "ready") {
    content = <HostState kind="loading" title={`Загрузка «${record.title}»…`} text={id} />;
  } else {
    const View = view;
    content = (
      <KernelBoundary key={`${id}:${nonce}`} moduleId={id} onReset={retry}>
        <View {...(props ?? {})} />
      </KernelBoundary>
    );
  }

  return (
    <div className={shell} data-module={id} data-module-state={record?.state ?? "unknown"}>
      {content}
    </div>
  );
};

export default ModuleHost;
