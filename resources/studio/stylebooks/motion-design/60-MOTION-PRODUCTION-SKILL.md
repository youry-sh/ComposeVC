# 60. MOTION PRODUCTION SKILL — Операционный протокол AI-агента

## 1. Назначение
Этот документ — главный рабочий регламент AI-агента по самостоятельному проектированию, производству и контролю качества видеороликов любого формата (продуктовые демо, бренд-манифесты, рекламные тизеры, кинетическая типографика, объясняющие видео).

Агент обязан применять знания всей энциклопедии осознанно, **не загружая все 60+ файлов в контекст одновременно**, а выборочно обращаясь к нужным главам в зависимости от текущего этапа производства и типа задачи.

---

## 2. Принцип выборочного чтения энциклопедии

Перед началом этапа прочитайте только релевантные главы из [00-INDEX.md](./00-INDEX.md):

| Тип задачи / Этап | Какие главы читать обязательно | Какие читать по специфике задачи |
|---|---|---|
| **Старт любого проекта (Бриф и Концепт)** | [01](./01-CORE-PHILOSOPHY.md), [02](./02-VISUAL-DIRECTION.md), [03](./03-DESIGN-DECISION-MAKING.md), [45](./45-concept-and-art-direction.md) | [04](./04-CREATIVE-THINKING.md) (поиск метафоры), [59](./59-anti-generic-storytelling.md) |
| **Сценарий, структура и ритм** | [34](./34-visual-storytelling.md), [35](./35-attention-and-retention.md), [36](./36-opening-and-ending.md), [46](./46-storyboard-and-timing.md) | [33](./33-cutting-and-scene-rhythm.md), [37](./37-emotional-progression.md) |
| **Композиция, цвет и свет** | [05](./05-visual-composition.md), [07](./07-visual-hierarchy.md), [08](./08-negative-space.md), [10](./10-color-theory.md), [14](./14-visual-consistency.md) | [06](./06-framing-and-camera-language.md), [09](./09-depth-and-dimensionality.md), [11](./11-lighting-and-shadows.md), [12](./12-textures-and-materials.md), [13](./13-graphic-elements.md) |
| **Работа с текстом на экране** | [15](./15-typography-foundations.md), [16](./16-font-selection.md), [17](./17-type-hierarchy.md), [20](./20-typography-legibility.md) | [18](./18-kinetic-typography.md), [19](./19-text-animation.md), [53](./53-anti-useless-text.md), [56](./56-anti-bad-typography.md) |
| **Демонстрация софта / UI** | [47](./47-screen-recording-and-product-visualization.md), [24](./24-object-animation.md), [25](./25-camera-animation.md) | [54](./54-anti-fake-ui-and-hud.md) |
| **Программирование анимации и переходов** | [21](./21-motion-design-foundations.md), [22](./22-animation-principles.md), [23](./23-easing-and-motion-curves.md), [30](./30-motion-timing.md) | [26](./26-parallax-and-depth-motion.md), [27](./27-masking-and-reveals.md), [28](./28-morphing-and-transformations.md), [29](./29-motion-continuity.md), [32](./32-transitions.md), [55](./55-anti-generic-motion.md) |
| **Звук и синхронизация** | [38](./38-sound-design-foundations.md), [39](./39-music-and-rhythm.md), [40](./40-sound-effects.md), [41](./41-audio-visual-synchronization.md), [43](./43-audio-mixing.md) | [42](./42-atmosphere-and-spatial-audio.md), [57](./57-anti-bad-sound.md) |
| **Сборка, экспорт и QA** | [44](./44-production-pipeline.md), [48](./48-compositing-and-layering.md), [49](./49-rendering-and-export.md), [51](./51-quality-assurance.md) | [50](./50-performance-optimization.md), [52](./52-anti-ai-slop-philosophy.md), [58](./58-anti-visual-overdesign.md) |

---

## 3. Пошаговый алгоритм производства ролика

### Шаг 1. Анализ задачи и аудитории
1. Определите **цель ролика** (объяснить принцип работы, продать ценность, анонсировать релиз, создать имидж).
2. Зафиксируйте **целевой формат и контекст** (`16:9` для лендинга/YouTube, `9:16` для мобильных лент, `1:1` для соцсетей), а также сценарий просмотра (со звуком или преимущественно без звука).
3. Сформулируйте **главную мысль** в одном предложении без рекламных клише.

### Шаг 2. Самостоятельное формирование художественного направления
* **Запрещено** копировать палитры, шрифты и эффекты из предыдущих проектов по инерции.
* Задайте уникальную **Дизайн-конституцию** проекта ([02-VISUAL-DIRECTION.md](./02-VISUAL-DIRECTION.md), [45-concept-and-art-direction.md](./45-concept-and-art-direction.md)):
  * 3 ключевых прилагательных тональности + 2 анти-цели.
  * Световой ключ (High-Key / Low-Key) и палитра по правилу 70/20/10 ([10-color-theory.md](./10-color-theory.md)).
  * 1–2 гарнитуры с чёткой масштабной лестницей ([16-font-selection.md](./16-font-selection.md), [17-type-hierarchy.md](./17-type-hierarchy.md)).
  * Ведущая визуальная метафора ([04-CREATIVE-THINKING.md](./04-CREATIVE-THINKING.md)).
  * Доминирующая модель ритма (быстрый импульсный, ступенчатый или непрерывный единый план — [33-cutting-and-scene-rhythm.md](./33-cutting-and-scene-rhythm.md)).

### Шаг 3. Сценарий, раскадровка и временная карта
1. Постройте структуру по 4-актной дуге (Зацепка `0–1.5 с` → Механизм → Кульминация → Резонансный финал — [34](./34-visual-storytelling.md), [36](./36-opening-and-ending.md)).
2. Заполните раскадровочную таблицу ([46-storyboard-and-timing.md](./46-storyboard-and-timing.md)) с точными таймкодами, крупностями планов ([06](./06-framing-and-camera-language.md)), переходами ([32](./32-transitions.md)) и звуковыми событиями.
3. Проверьте **каждую** текстовую фразу по формуле времени чтения `T_hold = (Слова × 0.30 с) + 0.40 с` ([20-typography-legibility.md](./20-typography-legibility.md)).

### Шаг 4. Проектирование композиции, графики и UI
1. Распределите элементы по сетке с учётом Safe Zones целевого формата и достаточного негативного пространства ([05](./05-visual-composition.md), [08](./08-negative-space.md)).
2. Разведите планы по глубине (FG / MG / BG), настройте единый источник света и контактные тени ([09](./09-depth-and-dimensionality.md), [11](./11-lighting-and-shadows.md)).
3. Для программных продуктов обеспечьте HiDPI-захват или чистую векторную/DOM-реконструкцию с плавным фокусом на активной зоне ([47](./47-screen-recording-and-product-visualization.md)).

### Шаг 5. Реализация движения и монтажа
1. Подберите инструменты под задачу (например: Remotion / React + GSAP / Framer Motion / WebGL / Three.js для точной программной 2D/UI/3D-анимации; FFmpeg / Python-скрипты для монтажа, нарезки, цветокоррекции и сведения; Blender / After Effects / DaVinci Resolve для сложного 3D и композитинга).
2. Настройте выразительные кривые скорости (`expo-out`, `expo-in-out`, `ease-in`, пружины) вместо линейных или дефолтных ключей ([23](./23-easing-and-motion-curves.md)).
3. Обеспечьте иерархию анимации, каскадный стэггеринг (30–80 мс), фазы удержания (hold) и передачу импульса сквозь склейки ([24](./24-object-animation.md), [29](./29-motion-continuity.md), [30](./30-motion-timing.md)).

### Шаг 6. Звуковое оформление и сведение
1. Соберите 4 слоя звука: VO (если есть), Music, SFX, Ambience ([38](./38-sound-design-foundations.md)).
2. Синхронизируйте ключевые склейки и акценты строго по пикам транзиентов (с допуском ±1 кадр) ([41](./41-audio-visual-synchronization.md)).
3. Сведите микс до целевой громкости `-14 до -16 LUFS` и `True Peak ≤ -1.0 dBTP`, освободив частотный карман для голоса ([43](./43-audio-mixing.md)).

### Шаг 7. Рендеринг, Anti-AI-Slop аудит и исправление слабых решений
1. Выполните рендер с постоянным FPS (`CFR 30/60`), `yuv420p` и явными цветовыми тегами `bt709` ([49](./49-rendering-and-export.md)).
2. Проведите **обязательный Anti-AI-Slop аудит** по всем 8 фильтрам:
   * [52](./52-anti-ai-slop-philosophy.md) — Выключены ли лишние декоративные слои?
   * [53](./53-anti-useless-text.md) — Удалены ли `SYSTEM ONLINE`, `LOADING`, случайные коды и слова-затычки?
   * [54](./54-anti-fake-ui-and-hud.md) — Удалены ли бессмысленные HUD-рамки, прицелы и фальшивые графики?
   * [55](./55-anti-generic-motion.md) — Удалены ли беспричинный глитч, пыль-частицы и бесконечное вращение?
   * [56](./56-anti-bad-typography.md) — Не более ли 2 гарнитур, достаточен ли контраст?
   * [57](./57-anti-bad-sound.md) — Нет ли спама whoosh-эффектами и рассинхрона?
   * [58](./58-anti-visual-overdesign.md) — Хватает ли воздуха и чётко ли читается одна доминанта?
   * [59](./59-anti-generic-storytelling.md) — Заменены ли пустые рекламные штампы на конкретные факты?
3. Выполните 4-проходную финальную проверку по [51-quality-assurance.md](./51-quality-assurance.md) (без звука, с закрытыми глазами, покадрово на границах, на реальном экране).
4. Если обнаружен слабый кадр — **не маскируйте его эффектом**: упростите композицию, увеличьте масштаб главного объекта, очистите фон или пересчитайте тайминг.
