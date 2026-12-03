<div align="center">

<img src="docs/assets/banner.svg" alt="ComposeVC — AI IDE" width="100%"/>

<h3>AI-IDE вокруг одного спокойного Хаба и пяти рабочих пространств.</h3>

<p>
  <a href="https://github.com/youry-sh/ComposeVC/releases/latest"><img alt="Последний релиз" src="https://img.shields.io/github/v/release/youry-sh/ComposeVC?style=for-the-badge&label=release&color=ffb27a&labelColor=0d0c16"></a>
  <a href="https://github.com/youry-sh/ComposeVC/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/youry-sh/ComposeVC/ci.yml?branch=main&style=for-the-badge&label=ci&labelColor=0d0c16"></a>
  <img alt="Платформы" src="https://img.shields.io/badge/windows%20%C2%B7%20linux-b49cff?style=for-the-badge&labelColor=0d0c16&label=platforms">
  <a href="LICENSE"><img alt="Лицензия" src="https://img.shields.io/github/license/youry-sh/ComposeVC?style=for-the-badge&color=6d6890&labelColor=0d0c16"></a>
</p>

<p>
  <a href="README.md">English</a> · <b>Русский</b>
  &nbsp;|&nbsp;
  <a href="#-скачать">Скачать</a> ·
  <a href="#-пространства">Пространства</a> ·
  <a href="#-индикатор">Индикатор</a> ·
  <a href="#-автообновления">Автообновления</a> ·
  <a href="#-сборка-из-исходников">Сборка</a> ·
  <a href="docs/ru/RELEASES.md">Релизы</a>
</p>

</div>

<img src="docs/assets/divider.svg" width="100%" alt=""/>

<p align="center">
  <img src="docs/assets/screenshots/hub.png" alt="Хаб ComposeVC" width="92%"/>
  <br/><sub><b>Хаб.</b> Каждое пространство — звезда в созвездии; запущенные светятся.</sub>
</p>

## ✦ Зачем ComposeVC

- **Один Хаб вместо каши из вкладок.** Coding, терминал, студия, прокси и профиль — звёзды на одном экране. Открыто то, что нужно, остальное не мешает.
- **Агенты по-настоящему параллельно.** Каждый сабагент, который пишет файлы, работает в своей копии проекта (git worktree), а результат вливается обратно по файлам. Конфликт сохраняется патчем, а не затирает ваш код.
- **Память под контролем.** Общая память всех чатов, граф памяти кольцом, рычаги чата (время памяти, скиллы, компиляция) прямо в поле ввода.
- **Свои модели и ключи.** Встроенный локальный прокси для любых провайдеров (OpenAI-совместимые, OAuth-входы, свои эндпоинты) и MCP-коннекторы с повторами и заголовками.
- **Выпускает себя сам.** Установщик для Windows и AppImage для Linux собирает GitHub Actions, а приложение само обновляется из GitHub Releases.

## ⬇ Скачать

| Система | Файл | Как |
| --- | --- | --- |
| **Windows 10/11 x64** | `ComposeVC-Setup-<версия>-x64.exe` | Запустить установщик. |
| **Linux x64** | `ComposeVC-<версия>-x86_64.AppImage` | `chmod +x ComposeVC-*.AppImage && ./ComposeVC-*.AppImage` |

👉 **[Последний релиз](https://github.com/youry-sh/ComposeVC/releases/latest)** — дальше обе версии обновляются сами.

> Установщик пока без цифровой подписи, поэтому при первой установке Windows SmartScreen может спросить «Всё равно запустить».

## ◈ Пространства

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/coding.png" alt="Coding"/><br/><b>Coding</b> — мультичат для кода: агенты с инструментами, параллельные сабагенты в отдельных worktree, общая память, скиллы, ранеры по расписанию, git-панель и граф памяти.</td>
    <td width="50%"><img src="docs/assets/screenshots/cli-fast.png" alt="Cli-fast"/><br/><b>Cli-fast</b> — быстрый терминал с настоящими PTY и агентом рядом с шеллом.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/studio.png" alt="Studio"/><br/><b>Studio</b> — проекты, дизайн и медиа-задачи со своим чатом и очередью.</td>
    <td width="50%"><img src="docs/assets/screenshots/proxy.png" alt="Proxy"/><br/><b>Proxy</b> — один локальный адрес для всех моделей: провайдеры, ключи, OAuth, свои модели, локальные MCP-агенты.</td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/assets/screenshots/profile.png" alt="Profile" width="70%"/><br/><b>Profile</b> — расход, время работы, история и статистика в одном месте.</td>
  </tr>
</table>

## ✺ Индикатор

<p align="center"><img src="docs/assets/indicator.svg" alt="Индикатор работы агента" width="600"/></p>

Пока агент работает, вместо крутилки — **двоичная звезда**: восемь лучей из `0 1 1 0 * ·` вокруг светящегося ядра.

| Сигнал | Что значит |
| --- | --- |
| **Волна яркости** от ядра наружу | прямо сейчас идут токены |
| **Искры**, улетающие от ядра | выполняются вызовы инструментов (редкие, медленные, маленькие — без шума) |
| **Нити** из пиксельных квадратов в Хабе | какие пространства сейчас живые |
| Спокойная тусклая звезда | агент ждёт, всё в порядке |

Тот же язык во всём Хабе: вкладки — звёзды, живые соединены пиксельными цепочками с той же волной яркости.

## ⟳ Автообновления

<p align="center"><img src="docs/assets/update-flow.svg" alt="Релиз и автообновление" width="100%"/></p>

1. На GitHub выходит новый релиз (см. [инструкцию по релизам](docs/ru/RELEASES.md)).
2. Каждая установленная копия проверяет его при запуске, каждые 5 минут и при возврате в окно.
3. Выезжает плашка **«Есть обновление»**, а кнопка рядом с надписью **COMPOSEVC** в Хабе загорается.
4. Наведите на кнопку — полупрозрачная панель покажет переход версий, что нового и прогресс.
5. **Обновить** → загрузка с прогрессом → ComposeVC перезапускается уже новой версией.

Без этого клика ничего не скачивается и не ставится. Повреждённый кэш загрузки сам очищается и качается заново, обрыв сети не оставляет приложение в ошибке, AppImage заменяет сам себя. Подробно: [docs/ru/RELEASES.md](docs/ru/RELEASES.md#как-приложение-обновляется).

## 🛠 Сборка из исходников

Нужно: **Node.js 22+** и git. На Windows для нативных модулей — Build Tools «Desktop development with C++».

```bash
git clone https://github.com/youry-sh/ComposeVC.git
cd ComposeVC
npm ci
npm run app          # собрать интерфейс и запустить Electron
```

| Команда | Что делает |
| --- | --- |
| `npm run dev:app` | Vite dev-сервер + Electron |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | все `tests/**/*.test.{cjs,mjs}`, каждый в своём процессе |
| `npm run check` | типы + тесты |
| `npm run dist` | установщик Windows → `release/` |
| `npm run dist:linux` | AppImage для Linux → `release/` |

Ещё: [docs/ru/DEVELOPMENT.md](docs/ru/DEVELOPMENT.md) · карта проекта: [docs/STRUCTURE.md](docs/STRUCTURE.md).

## 🚀 Как выпустить релиз

**Actions → Release → Run workflow**, впишите версию (`1.2.0`, или оставьте пусто — будет следующий patch) и нажмите **Run**. Workflow прогонит тесты, соберёт обе платформы и опубликует релиз; пользователи получат обновление в течение нескольких минут. Полная инструкция: [docs/ru/RELEASES.md](docs/ru/RELEASES.md).

## 🔒 Безопасность

- Ключи API, токены и данные проектов остаются на вашем компьютере (в папке данных приложения); ничего секретного нет ни в приложении, ни в репозитории.
- Workflow релиза запускается только вручную и только владельцем репозитория; токен только на чтение везде, кроме финального шага публикации.
- Обновления приходят только из GitHub Releases этого репозитория по HTTPS и проверяются по SHA-512 (electron-updater).

## 📄 Лицензия

[MIT](LICENSE)

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>
<p align="center"><sub>COMPOSE<b>VC</b> · сделано за много поздних ночей</sub></p>
