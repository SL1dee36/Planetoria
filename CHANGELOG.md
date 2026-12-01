# Changelog

Все значимые изменения проекта **Planetoria** фиксируются в этом файле.
Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версионирование следует [SemVer](https://semver.org/lang/ru/).

---

## [v0.5.3] — 2026-12-02

### Исправлено
- **Соединение и протяжка конвейеров (`GridCursor`, `BuildingManager`, `BuildingModels`):**
  - Добавлено непрерывное строительство конвейеров зажатием ЛКМ с автоматическим поворотом предыдущего сегмента в сторону протяжки и авто-переключением на угловые модели (`conveyor_left`, `conveyor_right`).
  - Увеличена длина полотна конвейера (`3.14` м), чтобы сегменты стыковались без зазоров на криволинейной поверхности планеты.
  - Уточнён радиус raycast для конвейеров (`0.65` м), чтобы они не перекрывали наведение на соседние ячейки сетки.

---

## [v0.5.2] — 2026-12-02

### Исправлено
- `InputManager.unlock()` (`kernel/lumina/core/InputManager.js`): реализован недостающий метод освобождения Pointer Lock (устраняет `TypeError` при открытии инвентаря `E`/`Tab` и консоли `~`).
- Добавлен пустой `data:,` favicon в `index.html` и `kernel/bench/index.html` для устранения 404-ошибки браузера в консоли.

---

## [v0.5.1] — 2026-12-02

### Добавлено
- **3D-модели построек (`src/factory/BuildingModels.js`):** составные модели для Бура, Плавильни, Сборщика, Склада и Конвейера (включая автоматические поворотные сегменты `conveyor_left`, `conveyor_right`), объединённые в `BufferGeometry` для рендера через `InstancedMesh`.
- **Коллайдеры и raycast зданий (`BuildingManager.raycastBuilding`, `SphericalBody`):** точное наведение на 3D-корпус здания (для `E` и `ПКМ`) и цилиндрические коллайдеры с опорой на крыши.
- **Базовый конвейер (`src/factory/ConveyorSystem.js`):** движение предметов по прямой и поворотным лентам на тике `30 TPS`, автовыгрузка из производственных портов (`-Z`), загрузка в Плавильню/Сборщик/Склад и пакетный рендер предметов через `THREE.InstancedMesh`.
- **Инвентари в стиле Satisfactory (`src/ui/InventoryUI.js`):**
  - `Tab` / `I` — инвентарь инженера (24 слота);
  - `E` при наведении на здание — сплит-окно инвентаря игрока и инспектора здания (16 слотов для Склада с кнопкой «Забрать всё», схема `Вход -> Прогресс -> Выход` и выбор рецептов для машин);
  - ЛКМ (взять/положить), ПКМ (взять половину / положить 1 шт), `Shift+ЛКМ` (быстрый перенос), автоматическое освобождение и возврат курсора.
- **Редактор моделей и текстур (`kernel/bench/index.html`, `kernel/bench/bench.js`):** автономный веб-редактор примитивов и 32×32 текстур с экспортом/импортом `.lumina-model.json` и `.png`.
- `BuildingRegistry` (`src/data/BuildingRegistry.js`), `BuildingInstance` (`src/factory/BuildingInstance.js`), `BuildingManager` (`src/factory/BuildingManager.js`), `PlayerInventory` (`src/player/PlayerInventory.js`).

### Исправлено
- Исправлено попадание луча в террейн сквозь корпус здания при нажатии `E` — теперь `GridCursor` приоритетно проверяет 3D-корпуса зданий.
- Исключена обратная выгрузка предметов из Склада на входящий конвейер, чтобы ресурсы надёжно накапливались на складе.

---

## [v0.3.0] — 2026-12-01

### Добавлено
- `SimulationClock` (`src/sim/SimulationClock.js`): независимый от FPS цикл симуляции с фиксированным шагом (30 TPS), аккумулятором `deltaTime` и защитой от spiral of death.
- Реестры данных: `ItemRegistry` (`src/data/ItemRegistry.js`) и `RecipeRegistry` (`src/data/RecipeRegistry.js`) для руд, слитков, деталей и рецептов переработки.
- `ResourceField` (`src/planet/ResourceField.js`): детерминированная генерация ресурсных жил (железо, медь, уголь, камень) на сферической сетке со стартовыми жилами у полюса спавна и пакетным рендером через `THREE.InstancedMesh` (1 draw call).
- Отображение информации о жиле под курсором в `GridCursor` и консольная команда `sim [pause|resume|speed <x>|info]`.

### Исправлено (LuminaEngine)
- `DebugConsole`: при закрытии консоли по `~` курсор автоматически возвращается в игру (`inputManager.lock()`).

---

## [v0.2.1] — 2026-12-01

### Добавлено (LuminaEngine)
- `DebugConsole` (`kernel/lumina/core/DebugConsole.js`): встроенная консоль разработчика на уровне ядра движка (открытие/закрытие по `~` / `Backquote`, история команд `↑`/`↓`, команды `help`, `clear`, `wireframe`, `stats`, API для тумблеров и слайдеров).
- `InputManager`: блокировка игровых клавиш при открытой консоли или фокусе в `<input>`.

### Добавлено (Planetoria)
- Режим `noclip` в `SphericalBody` и `PlayerController` (свободный 3D-полёт без гравитации и коллизий, подъём на `Space`, спуск на `C`/`Ctrl`).
- Дебаг-меню и консольные команды `noclip`, `speed <value>`, `jump <value>` в `src/main.js`.

---

## [v0.2.0] — 2026-12-01

### Добавлено
- Топология сферической строительной сетки `SphericalGrid` (`src/grid/SphericalGrid.js`) на базе Equiangular Cube-Sphere: взаимно-обратное O(1) преобразование `WorldPos ↔ (faceId, u, v)`, 27-битная числовая упаковка `cellId` (поддержка `gridSize` до 4096), расчёт локального базиса и переходы через рёбра граней куба.
- `PlanetRaycaster` (`src/grid/PlanetRaycaster.js`): raycast по видимым чанкам Marching Cubes с проверкой дистанции строительства.
- `GridCursor` (`src/grid/GridCursor.js`): подсветка ячейки на поверхности, полупрозрачная голограмма с направлением выхода, поворот по `R` (0°/90°/180°/270°) и переключение режима по `B`.
- `SunShadowFollower` в `src/main.js` для сопровождения теневой камеры Солнца за игроком по всей поверхности планеты.

### Изменено
- `PlayerController`: переключён на вид от **первого лица** (`eyeOffset = 0.75`, наклон камеры `[-1.45, 1.45]`).
- `Planet`: радиус увеличен до **2000 м** (`noiseScale = 14.0`, `heightAmplitude = 16.0`), переведён на динамический разреженный стриминг чанков вокруг камеры (`viewRadius = 380 м`) с автоматической выгрузкой дальних чанков и базовой сферой-подложкой.

---

## [v0.1.0] — 2026-12-01

### Добавлено
- Документация проекта: [roadmap.md](roadmap.md), [AGENTS.md](AGENTS.md), [codestyle.md](codestyle.md), [CHANGELOG.md](CHANGELOG.md).
- Детерминированный генератор 3D Perlin + FBM шума (`src/math/Noise3D.js`).
- Сферическая математика и выравнивание кватернионов без gimbal lock (`src/math/SphereMath.js`).
- Мешер Marching Cubes с дедупликацией вершин на рёбрах 3D-сетки (`src/math/MarchingCubes.js`).
- Компонент сферической планеты `Planet` (`src/planet/Planet.js`):
  - 3D SDF поверхностного рельефа (без пещер) и биомная окраска вершин;
  - 3 уровня LOD (`16³`, `8³`, `4³` на чанк);
  - Frustum Culling + Horizon Culling + потоковая подгрузка чанков с бюджетом на кадр.
- Сферическая физика `SphericalBody` (`src/planet/SphericalBody.js`): радиальная гравитация, касательное трение, прилипание к склонам (`groundSnapDistance`).
- Контроллер игрока и орбитально-наземная камера `PlayerController` (`src/planet/PlayerController.js`).

### Исправлено (LuminaEngine)
- `InputManager`: исправлена блокировка повторного захвата курсора после `ESC`, утечка слушателей `mousemove` и залипание клавиш при выходе из Pointer Lock.
- `Renderer`: включён `THREE.PCFSoftShadowMap` и настроены `normalBias` / `radius` для мягких теней на криволинейной сетке.
