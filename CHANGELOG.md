# Changelog

Все значимые изменения проекта **Planetoria** фиксируются в этом файле.
Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версионирование следует [SemVer](https://semver.org/lang/ru/).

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
