import React from "react";
import { useHubSettings, type HubSettingsState } from "../../utils/hubSettings";
import "./hubSettings.css";

interface ToggleRowSpec {
  key: keyof HubSettingsState;
  label: string;
  desc: string;
}

const GROUPS: Array<{ title: string; items: ToggleRowSpec[] }> = [
  {
    title: "Автозапуск при старте",
    items: [
      {
        key: "autoStartProxy",
        label: "Автозапуск Proxy-шлюза",
        desc: "Если выкл., прокси не стартует в фоне до входа во вкладку Proxy",
      },
      {
        key: "autoStartRunner",
        label: "Автозапуск Runner-движка",
        desc: "Инициализировать фоновый движок задач при запуске приложения",
      },
      {
        key: "autoStartLocalMcp",
        label: "Автозапуск Local MCP",
        desc: "Поднимать локальный MCP-сервер автоматически при старте",
      },
    ],
  },
  {
    title: "Графика и отклик",
    items: [
      {
        key: "hubAnimations",
        label: "Анимация фона Хаба",
        desc: "Живая halftone-матрица на главном экране (отключение экономит GPU)",
      },
      {
        key: "reduceMotion",
        label: "Мгновенный интерфейс",
        desc: "Отключить плавные переходы и анимации во всём приложении",
      },
    ],
  },
  {
    title: "Запуск и сессии",
    items: [
      {
        key: "restoreLastMode",
        label: "Открывать последний режим",
        desc: "При старте возвращаться в последнюю вкладку вместо Хаба",
      },
      {
        key: "cliFastRestoreSession",
        label: "Восстанавливать сессии Cli-fast",
        desc: "Сохранять директории и историю терминалов между запусками",
      },
    ],
  },
];

/** Hub and launch toggles; one tab of the app settings window. */
export const HubSettingsSection: React.FC = () => {
  const [settings, update] = useHubSettings();
  return (
    <div className="cvc-hset-sections">
      {GROUPS.map((group) => (
        <section key={group.title} className="cvc-hset-group">
          <div className="cvc-hset-group-title">{group.title}</div>
          <div className="cvc-hset-rows">
            {group.items.map((item) => {
              const active = Boolean(settings[item.key]);
              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={active}
                  className="cvc-hset-row"
                  onClick={() => void update({ [item.key]: !active })}
                >
                  <div className="cvc-hset-row-text">
                    <div className="cvc-hset-row-label">{item.label}</div>
                    <div className="cvc-hset-row-desc">{item.desc}</div>
                  </div>
                  <span className={`cvc-hset-switch${active ? " is-on" : ""}`}>
                    <span className="cvc-hset-knob" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
