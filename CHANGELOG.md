# Changelog

Все значимые изменения проекта **Planetoria** фиксируются в этом файле.
Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версионирование следует [SemVer](https://semver.org/lang/ru/).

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
