# P0 — фактическая базовая линия каталога навыков (реальный профиль)

Снято только чтением реальных файлов и кода. Никакой код проекта не менялся, ничего не запускалось
(node/npm/тесты/сборки), эталонные строки собраны вручную из frontmatter и из кода builder'ов.

## 1. Профиль

- `<userData>` = `/home/yourysh/.config/lopster-ide-copy-lopster1-4-copy`
- skillsRoot = `path.join(userData, "skills")` — `electron/skills/skillsStore.cjs:62-64`
- Каталог навыков = `/home/yourysh/.config/lopster-ide-copy-lopster1-4-copy/skills/`
- Индекс = `<profile>/skills/skills.json` (222 байта,
  sha256 `2678ae4e0ff7d21fe98a3661df9a08d494c577631c3253c64304afb7f0b4d6af`) — байтовая копия:
  `skills-json.before.json`
- Навык ровно один: папка `unslop/` (`SKILL.md` 31327 байт + `agents/`, `references/`, `scripts/`)
- Других папок в `skills/` нет (в каталоге только `skills.json` и `unslop/`)

## 2. slug / name

- slug = имя папки = `unslop`
- frontmatter `name` = `unslop` (строка 2 файла: `name: unslop\n`, без хвостовых пробелов)

### **name == slug: ДА**

Оба поля совпадают дословно, поэтому в новом формате slug дублируется (Q3, D1) — это ожидаемо.

Две строки рядом (одна и та же запись навыка):

```
was (системный каталог, pre-P3 electron/context.cjs:233 — строки в файле уже нет): - unslop — Turns vibecoded, AI-looking UI …
new (D1, оба каталога):                                                         - unslop — unslop — Turns vibecoded, AI-looking UI …
```

Для СИСТЕМНОГО каталога разница ровно в добавленном префиксе `- unslop — ` (11 символов: `-`, пробел,
`unslop`, пробел, U+2014, пробел) и ни в чём больше. Для АГЕНТСКОГО каталога префикс уже был в коде, а
лимит описания сохранён (160), поэтому строка не меняется вообще — дельта 0 (см. §7).

## 3. frontmatter дословно (SKILL.md, строки 1–9; блок = 8 строк, лимит 600)

```
name: unslop
description: <см. ниже, 671 символ>
license: CC-BY-4.0
metadata:
  author: Damir Sokolovsky
  x: https://x.com/heydamir
  site: https://heydamir.design/unslop
```

- `name` = `unslop`
- `description` — дословно, одна физическая строка (671 символ; в файле строка
  `description: …` занимает 684 символа / 686 байт, единственный не-ASCII символ — ✨ U+2728):
description (verbatim, 671 chars):
Turns vibecoded, AI-looking UI into a designed interface with its own character. Finds a direction from the product itself, then fixes spacing, color, icons, copy, type, layout, details, visuals and motion in that order, and can generate a real hero visual with an image tool when one is available. Use when the user asks to unslop, polish, clean up or redesign a screen so it stops looking AI-generated, or when a UI shows the usual tells like purple gradients, glows, gradient text, emoji labels, "New ✨" badges, glossy blobs, uppercase tracked labels, pulsing elements or uneven spacing. Works on React, Tailwind, HTML and CSS, for dashboards, apps and landing pages.
- `license` = `CC-BY-4.0`
- `compatibility` = **ОТСУТСТВУЕТ** (ключа во frontmatter нет → `asText(undefined)` = `""`)
- `allowed-tools` = **ОТСУТСТВУЕТ** (ключей `allowed-tools`/`allowed_tools` нет → `allowedTools: []`)
- `metadata` = `{author, x, site}`

Валидность (по `buildSummary`, `skillsStore.cjs:338-399`): `name` есть и равен slug, `description`
671 ≤ 1024, frontmatter 8 ≤ 600 строк, файл 31327 ≤ 2 МБ, ошибок парсера нет ⇒
`valid: true`; в индексе `enabled: true` ⇒ навык попадает в ОБА каталога (фильтр `enabled && valid`).

## 4. Форма индекса (сейчас, ДО миграции)

```json
{
  "version": 1,
  "entries": {
    "unslop": {
      "enabled": true,
      "sourceUrl": "https://github.com/heydamir/unslop",
      "subpath": "skills/unslop",
      "installedAt": "2026-11-05T01:47:27.231Z"
    }
  }
}
```

- `version` = **1** (не 2!) — реальный профиль ещё v1; M5 мигрирует его в v2 при первом чтении.
- Запись содержит ровно 4 поля: `enabled`, `sourceUrl`, `subpath`, `installedAt`.
- `contentHash`, `lastCheckedAt`, `installKind` ОТСУТСТВУЮТ (поля схемы v2).
- `readMeta()` → `normalizeMeta()` (`skillsStore.cjs:143-168`) возвращает
  `{version: STORE_VERSION (=1), entries}` и нормализует запись до
  `{enabled, sourceUrl, subpath, installedAt?}` — т.е. и в памяти сейчас v1-набор полей.

## 5. Что код строит СЕЙЧАС (факты из кода)

### 5.1 Системный каталог — `electron/context.cjs` (состояние ДО P3; снимок сделан до переключения)

> На момент повторной проверки (08:50) системный каталог уже переключён на `skills/catalog.cjs`
> (`context.cjs:294-317`), старого кода ниже в файле больше нет — блок описывает то, что строил код
> до переключения и что зафиксировано в `system-catalog.before.txt`.

- Константы (`83-90`): `SKILLS_CATALOG_LIMIT = 20`, `SKILLS_CATALOG_MAX_CHARS = 2500`,
  `SKILLS_DESCRIPTION_MAX_CHARS = 200`; `SKILLS_CATALOG_HEADER` — две строки
  (`## Skills (load on demand)` + пояснение).
- `flattenSkillText(value, maxChars)` (`158-166`): `\s+` → `" "`, `trim()`, при превышении
  `${flat.slice(0, maxChars - 1).trimEnd()}…`, затем экранирование `<` → `&lt;`, `>` → `&gt;`.
- `buildSkillsCatalog` (`200-250`): фильтр `enabled !== false && valid !== false && slug`;
  при пустом запросе порядок = порядок `listSkills`; `picked = ordered.slice(0, 20)`;
  строка — `233`: `` `- ${name} — ${description}` `` (при пустом описании — `` `- ${name}` ``);
  `name = flattenSkillText(skill.name)` — **без лимита длины в каталоге** (store уже режет имя до 200);
  `description = flattenSkillText(skill.description, 200)`.
- Бюджет: `used = header.length`, строка добавляется если `used + line.length + 1 <= 2500`;
  при обрезке добавляется примечание `(N more skills not shown — call the \`skill\` tool with action=list.)`.
- **slug в строке отсутствует** → это единственное место, которое меняет D1.

### 5.2 Агентская секция — `electron/conflux/index.cjs`

- Константы (`40-46`): `MAX_AGENT_SKILLS = 8`, `MAX_SKILLS_BLOCK_CHARS = 1_500`,
  `MAX_SKILL_DESCRIPTION_CHARS = 160`, `MAX_SKILL_NAME_CHARS = 120`.
- `inlineText(value, max)` (`129-133`): `\s+` → `" "`, `trim()`, `slice(0, max - 1) + "…"`.
  HTML **не** экранируется.
- `buildSkillsSection` (`146-213`): берёт `agent.skills` (`readAgentSkills`), фильтрует
  `summary.valid === false` и `summary.enabled === false`, отсутствующие в индексе пропускает;
  `name = inlineText(summary.name || slug, 120) || slug`,
  `description = inlineText(summary.description, 160)`;
  строка — `173`: `` `- ${slug} — ${name} — ${description}` `` (без описания — `` `- ${slug} — ${name}` ``).
- Бюджет: `used = header.length`, каждая строка стоит `line.length + 1`, лимит 1500;
  футер `- … N more configured skill(s)` тоже входит в бюджет и при нехватке вытесняет последние строки.
- **slug в строке УЖЕ есть** → по ФОРМАТУ агентская секция менять нечего.
- **Статус на момент снятия (08:50):** `conflux/index.cjs` ещё НЕ переключён на `skills/catalog.cjs`,
  поэтому в рантайме агентская строка пока строится с лимитом description 160.

### 5.3 Новый единый builder — `electron/skills/catalog.cjs` (P3, появился во время снятия)

- Константы (`27-28`, `35-36`): `MAX_AGENT_SKILLS = 8`, `MAX_AGENT_SECTION_CHARS = 1500`,
  **`MAX_DESCRIPTION_CHARS = 200` (system) и `MAX_AGENT_DESCRIPTION_CHARS = 160` (agent)** — лимит
  описания теперь per-scope, с комментарием в коде, который прямо ссылается на «P0 baseline R2».
- `collectRecords(snapshot, descriptionChars = MAX_DESCRIPTION_CHARS)` (`158`, лимит применяется в `168`);
  `buildSkillsCatalog` передаёт `scope === "agent" ? MAX_AGENT_DESCRIPTION_CHARS : MAX_DESCRIPTION_CHARS`
  (`252-255`); `buildSkillsUsage` использует для агентов 160 (`346`).
  `catalogLine()` (`132-134`): `` `- ${[slug, name, description].filter(non-empty).join(" — ")}` ``
  → `- <slug> — <name> — <description>` — формат одинаков для обоих scope (M2/Q3).
- `resolveLimits()` (`113`): `agent` → 8 навыков / 1500 символов; `system` → своих лимитов нет
  (вызывающий передаёт `limitChars`; в `context.cjs:305-311` это 2500 минус header).
- `context.cjs:307` уже вызывает `skillsCatalog.buildSkillsCatalog` — системный каталог переключён.
  `conflux/index.cjs` пока строит секцию сам (`buildSkillsSection`, строка 173), переключение ещё не сделано.
- **Следствие для фикстур:** системный лимит 200 (`…visuals and…`), агентский 160 (`…icons, c…`) —
  ровно то, что зафиксировано в §6. `catalog.cjs` правится параллельным агентом в реальном времени
  (08:50 — 14303 B, одна общая константа 200; 08:52 — 15350 B, разделение 200/160), поэтому номера строк
  могут смещаться; поведение (200 system / 160 agent) — то, на что рассчитаны фикстуры.

## 6. Строки каталога для unslop: ДО (факт) и ПОСЛЕ (цель)

Обрезка description (база 671 символ, пробелов двойных/хвостовых нет, `<`/`>` нет):

- системный лимит 200 → `slice(0,199)`; 199-й символ — пробел перед `motion`, `trimEnd()` его срезает,
  затем `…`: получается 199 символов, хвост `…visuals and…`;
- агентский лимит 160 (`conflux/index.cjs:172` сейчас и `MAX_AGENT_DESCRIPTION_CHARS` в
  `catalog.cjs:36` после унификации) → `slice(0,159)`; 159-й символ — `c` из `copy,`, `trimEnd()`
  ничего не меняет, затем `…`: 160 символов описания, хвост `…icons, c…`
  (обрезка посреди слова — так и есть в коде, и она СОХРАНЯЕТСЯ после унификации).

Границы проверены прямой выборкой из файла (199-й символ — пробел, 159-й — `c`).

| файл | строк | chars | bytes | чем построено |
|---|---|---|---|---|
| `system-catalog.before.txt` | 1 | 210 | 214 | `- ${name} — ${description}` (pre-P3 context.cjs:233), desc=199+`…` |
| `system-catalog.expected.txt` | 1 | 219 | 225 | `- ${slug} — ${name} — ${description}` (D1), desc тот же |
| `agent-catalog.before.txt` | 1 | 180 | 186 | `- ${slug} — ${name} — ${description}` (conflux:173), desc=159+`…` |
| `agent-catalog.expected.txt` | 1 | 180 | 186 | `- ${slug} — ${name} — ${description}` (catalog.cjs, agent cap=160), desc тот же → **байт-в-байт равно `agent-catalog.before.txt`** |

Дословно:

```
system before  : - unslop — Turns vibecoded, AI-looking UI into a designed interface with its own character. Finds a direction from the product itself, then fixes spacing, color, icons, copy, type, layout, details, visuals and…
system expected: - unslop — unslop — Turns vibecoded, AI-looking UI into a designed interface with its own character. Finds a direction from the product itself, then fixes spacing, color, icons, copy, type, layout, details, visuals and…
agent before   : - unslop — unslop — Turns vibecoded, AI-looking UI into a designed interface with its own character. Finds a direction from the product itself, then fixes spacing, color, icons, c…
agent expected : - unslop — unslop — Turns vibecoded, AI-looking UI into a designed interface with its own character. Finds a direction from the product itself, then fixes spacing, color, icons, c…
```

`.txt`-файлы НЕ заканчиваются переводом строки — байт-в-байт со строкой каталога (D2:
`text = lines.join("\n")`, хвостового `\n` нет; последний байт каждого файла — `0xA6` из `…`).

## 7. Дельта от унификации (доказательство для A2/D1)

- Системный каталог: `expected == "- " + slug + " — " + before.slice(2)` — проверено посимвольно
  (`expected[11:] == before[2:]`, `expected.startsWith("- unslop — ")`, длина префикса ровно 11).
  Дельта = ровно вставленный префикс `- unslop — `; описание, порядок, фильтрация и лимиты не изменились.
- Агентский каталог: **дельта пустая** — 0 изменённых строк на 1 навык. Формат
  `- <slug> — <name> — <description>` уже действовал (`conflux/index.cjs:173`), а лимит описания для
  `scope='agent'` сохранён равным 160 (`catalog.cjs:36`, `MAX_AGENT_DESCRIPTION_CHARS`), поэтому строка
  не меняется ни в префиксе, ни в хвосте. `agent-catalog.before.txt` и `agent-catalog.expected.txt`
  байт-в-байт идентичны (180 символов / 186 байт).
- Проверено: строки ДО/ПОСЛЕ в `profile-notes.md` (§6) байт-в-байт равны файлам фикстур;
  `system-catalog.expected.txt` отличается от `system-catalog.before.txt` только префиксом
  (`expected[11:] == before[2:]`); `agent-catalog.diff` не содержит изменённых строк.

## 8. Риски / открытые вопросы

- **R1 (§7b D1 устарел по агентской секции).** D1 утверждает, что агентская строка была
  `- <name> — <description>`. Факт: `electron/conflux/index.cjs:173` уже содержит slug, т.е. «добавление
  slug» к агентской строке ничего не меняет, и дельта агентского каталога — 0 строк, а не 1 строка на
  навык. A2 в части «ровно одна строка диффа на навык» на реальном профиле даёт 0 строк, потому что
  менять нечего (формат уже целевой).
- **R2 (лимиты description: 200 system / 160 agent) — СНЯТ, но требует контроля.** Пока `catalog.cjs`
  применял ОДНУ константу `MAX_DESCRIPTION_CHARS = 200` на оба scope (состояние 08:50), агентская строка
  меняла хвост (`…icons, c…` → `…visuals and…`) и «дельта = только префикс» нарушалась.
  В состоянии 08:52 константа разделена: `MAX_DESCRIPTION_CHARS = 200` (system, строка 35) и
  `MAX_AGENT_DESCRIPTION_CHARS = 160` (agent, строка 36), причём комментарий в коде прямо ссылается на
  «P0 baseline R2». Именно на это состояние рассчитаны фикстуры. Если разделение отменят и вернут общий
  лимит 200, `agent-catalog.expected.txt` нужно заменить на строку `…visuals and…` (219 симв. / 225 байт),
  а `agent-catalog.diff` — на 1 изменённую строку; это решение оркестратора, а не чекера.
- **R3 (хвостовой `\n`).** Фикстуры `.txt` без завершающего перевода строки, поэтому побайтовое
  сравнение с `text` из D2 сходится и сравнение через `trim()` тоже. Если бы файл заканчивался `\n`,
  побайтовый тест дал бы ложную дельту в 1 символ на файл.
- **R4 (что не наблюдаемо на 1 навыке).** Сортировка (codePoint vs `localeCompare` в store),
  лимит 20/8, бюджет 2500/1500, `excluded`/`overflow-*`, футер «N more» — на профиле с одним навыком
  не проявляются ни в одной фикстуре.
- **R5 (агентская конфигурация).** Агентская секция существует только если у реального Conflux-агента
  в `agent.skills` есть `unslop`. Я это не проверял (задача ограничивала чтение профилем навыков),
  фикстура описывает строку при этом предусловии.
- **R6 (индекс v1).** Профиль на диске — `version: 1`. Как только включится P2/M5, `skills.json`
  станет v2 (`.bak-v1`, `contentHash`, `lastCheckedAt`, `installKind`) — `skills-json.before.json`
  останется снимком «до».

## 9. Что должен проверить чекер

1. `system-catalog.expected.txt` — побайтово равен строке, которую новый `buildSkillsCatalog`
   (`scope='system'`, профиль unslop, запрос пустой) выдаёт для навыка unslop (без header/футера —
   ровно строка навыка).
2. Дельта системного каталога: `system-catalog.before.txt` — исторический снимок (старый builder из
   `context.cjs` уже удалён, воспроизвести его нельзя), поэтому проверка строковая:
   `expected.slice(11) === before.slice(2)` и `expected.startsWith("- unslop — ")` — только вставка
   `- unslop — ` после `- `.
3. Агентский каталог: построенная СТАРЫМ кодом (`conflux/index.cjs:172-173`) строка байт-в-байт равна
   `agent-catalog.before.txt`; построенная НОВЫМ builder'ом (`catalog.cjs`, `scope='agent'`,
   `agentSkills:['unslop']`) — `agent-catalog.expected.txt`, и эти два файла идентичны (0 изменённых
   строк в `agent-catalog.diff`).
4. Хвосты описания сохранены: системный ДО и ПОСЛЕ — `…visuals and…` (199 символов описания + `…`);
   агентский ДО и ПОСЛЕ — `…icons, c…` (159 + `…`). Если `catalog.cjs` изменит лимиты, фикстуры правит
   автор по решению оркестратора (R2), а не чекер «под результат».
5. Предусловие включения: в профиле `enabled: true` и `valid: true` для unslop (иначе оба каталога
   пусты и фикстуры бессмысленны).
6. `catalog.cjs` в момент снятия правился параллельным агентом — перед прогоном сверить per-scope
   лимиты: `MAX_DESCRIPTION_CHARS = 200` и `MAX_AGENT_DESCRIPTION_CHARS = 160` (`:35-36` на 08:52),
   `collectRecords`/`catalogLine` не изменились; иначе действует R2.

## 10. Что НЕ удалось определить без запуска кода

- Фактический объект, который возвращает `listSkills()` в рантайме (набор полей, порядок, точные
  значения `sizeBytes`/`error`) — восстановлено только по коду.
- Полный текст секций с header/футером и реальные `chars`/`included` у `buildSkillsCatalog` —
  не снимались, можно только вычислить по коду.
- Поведение сортировки при >1 навыке (`localeCompare` в store vs codePoint в M2) — на одном навыке
  не проявляется.
- Наличие `skills: ["unslop"]` у реального Conflux-агента (см. R5).
- Точные байты 199/159-й границ получены прямой выборкой из файла и подсчётом длин; сама строка
  каталога собрана вручную — рантайм-подтверждения (запуск builder'а) нет по условию задачи.
- `catalog.cjs` менялся параллельным агентом прямо во время снятия (08:50 → 08:52: сначала одна общая
  константа 200, затем разделение 200/160). Фикстуры нацелены на состояние с разделением; если файл
  продолжит меняться, актуальность проверять по §9 п.6.
