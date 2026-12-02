// src/main.js
// Точка входа игры Planetoria: звёздная система (звезда + 3 сферические планеты на орбитах),
// межпланетные перелёты игрока (F), фабрики, дроны и межпланетная ракетная логистика.

import * as THREE from 'three';
import { Engine, GameObject } from '../kernel/lumina/index.js';
import { SphericalBody } from './planet/SphericalBody.js';
import { PlayerController } from './planet/PlayerController.js';
import { GridCursor } from './grid/GridCursor.js';
import { SimulationClock } from './sim/SimulationClock.js';
import { ItemRegistry } from './data/ItemRegistry.js';
import { RecipeRegistry } from './data/RecipeRegistry.js';
import { PlayerInventory } from './player/PlayerInventory.js';
import { InventoryUI } from './ui/InventoryUI.js';
import { HudManager } from './ui/HudManager.js';
import { StarSystem } from './space/StarSystem.js';
import { RocketLogisticsSystem } from './space/RocketLogisticsSystem.js';

// 1. Инициализация ядра движка
const engine = new Engine('gameCanvas');
engine.renderer.scene.background = new THREE.Color(0x04070d);
engine.renderer.camera.near = 0.25;
engine.renderer.camera.far = 260000;
engine.renderer.camera.updateProjectionMatrix();

// 2. Космическое освещение (направление задаётся звездой Helios-Prime через StarSystem)
const ambientLight = new THREE.AmbientLight(0x88aadd, 0.45);
engine.renderer.scene.add(ambientLight);

const sunLight = new THREE.DirectionalLight(0xfff4e0, 0.85);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.14;
sunLight.shadow.radius = 4.0;
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 480;
const shadowExtent = 120;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
engine.renderer.scene.add(sunLight);
engine.renderer.scene.add(sunLight.target);

// 3. Дальний звёздный фон (за пределами орбит всех планет)
{
    const starCount = 2400;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const r = 140000 + Math.random() * 75000;
        starPositions[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
        starPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
        starPositions[i * 3 + 2] = r * Math.cos(phi);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
        color: 0xddeeff,
        size: 210,
        sizeAttenuation: true,
        fog: false
    });
    engine.renderer.scene.add(new THREE.Points(starGeo, starMat));
}

// 4. Фиксированные часы симуляции (30 TPS)
const simObj = new GameObject('SimulationClock');
const simClock = simObj.addComponent(SimulationClock, {
    tickRate: 30,
    maxTicksPerFrame: 5
});
engine.addGameObject(simObj);

// 5. Звёздная система Helios-Prime + 3 сферические планеты с разными биомами и орбитами
const starSystemObj = new GameObject('StarSystem');
const starSystem = starSystemObj.addComponent(StarSystem, {
    simClock,
    sunLight,
    starName: 'Helios-Prime',
    starRadius: 5200
});
engine.addGameObject(starSystemObj);

const terraCtx = starSystem.addPlanet({
    id: 'terra_alpha',
    name: 'Терра-Альфа',
    preset: 'temperate',
    hasWater: true,
    atmosphereColor: 0x4ca6ff,
    markerColor: '#38bdf8',
    solarMultiplier: 1.0,
    radius: 10000,
    chunkWorldSize: 64,
    viewRadius: 1400,
    maxChunksPerFrame: 8,
    heightAmplitude: 260.0,
    seaLevel: 0.0,
    gravity: 32.0,
    seed: 4201,
    resourceSeed: 7731,
    patchCount: 420,
    orbitRadius: 55000,
    orbitAngle: 0.35,
    orbitSpeed: 0.00004,
    orbitInclination: 0.03,
    spawnLat: 32
});

const pyrosCtx = starSystem.addPlanet({
    id: 'pyros_beta',
    name: 'Пирос-Бета',
    preset: 'volcanic',
    hasWater: false,
    tempOffsetC: 46.0,
    atmosphereColor: 0xff6b35,
    markerColor: '#fb923c',
    solarMultiplier: 1.45,
    radius: 5800,
    chunkWorldSize: 64,
    viewRadius: 1400,
    maxChunksPerFrame: 8,
    heightAmplitude: 220.0,
    seaLevel: -999.0,
    gravity: 26.0,
    seed: 8821,
    resourceSeed: 9123,
    patchCount: 280,
    orbitRadius: 32000,
    orbitAngle: 0.85,
    orbitSpeed: 0.00007,
    orbitInclination: -0.05,
    spawnLat: 18
});

const cryosCtx = starSystem.addPlanet({
    id: 'cryos_gamma',
    name: 'Криос-Гамма',
    preset: 'cryo',
    hasWater: true,
    tempOffsetC: -44.0,
    atmosphereColor: 0x7dd3fc,
    markerColor: '#a5f3fc',
    solarMultiplier: 0.65,
    radius: 6800,
    chunkWorldSize: 64,
    viewRadius: 1400,
    maxChunksPerFrame: 8,
    heightAmplitude: 230.0,
    seaLevel: 0.0,
    gravity: 29.0,
    seed: 1337,
    resourceSeed: 5519,
    patchCount: 310,
    orbitRadius: 82000,
    orbitAngle: -0.18,
    orbitSpeed: 0.000025,
    orbitInclination: 0.06,
    spawnLat: 26
});

// 6. Межпланетная ракетная логистика (грузовые ракеты между Космопортами всех планет)
const rocketObj = new GameObject('RocketLogisticsSystem');
const rocketSystem = rocketObj.addComponent(RocketLogisticsSystem, {
    starSystem,
    simClock
});
engine.addGameObject(rocketObj);

// 7. Игрок от 1-го лица (стартуем на суше Терра-Альфы)
const playerObj = new GameObject('Player');
const spawnDir = terraCtx.spawnDir;
const spawnHeight = terraCtx.planet.getSurfaceRadiusAt(spawnDir) + 2.5;
playerObj.transform.position
    .copy(terraCtx.planetObj.transform.position)
    .addScaledVector(spawnDir, spawnHeight);

const playerBody = playerObj.addComponent(SphericalBody, {
    planet: terraCtx.planet,
    buildingManager: terraCtx.buildingManager,
    splineConveyorSystem: terraCtx.splineConveyorSystem,
    groundOffset: 0.95,
    friction: 0.22
});
const playerController = playerObj.addComponent(PlayerController, {
    moveSpeed: 14.0,
    sprintMultiplier: 2.0,
    jumpSpeed: 13.5,
    eyeOffset: 0.75
});

engine.setPlayer(playerObj);
engine.addGameObject(playerObj);

const playerInventory = new PlayerInventory();
const inventoryUI = new InventoryUI(engine, playerInventory, terraCtx.powerGrid);

const cursorObj = new GameObject('GridCursor');
const gridCursor = cursorObj.addComponent(GridCursor, {
    grid: terraCtx.grid,
    raycaster: terraCtx.raycaster,
    playerObject: playerObj,
    resourceField: terraCtx.resourceField,
    buildingManager: terraCtx.buildingManager,
    splineConveyorSystem: terraCtx.splineConveyorSystem,
    inventory: playerInventory,
    inventoryUI
});
engine.addGameObject(cursorObj);

starSystem.bindPlayer({
    playerObject: playerObj,
    playerBody,
    playerController,
    gridCursor
});
starSystem.setActivePlanet(terraCtx, true);

const hudObj = new GameObject('HudManager');
hudObj.addComponent(HudManager, {
    starSystem,
    rocketSystem,
    simClock,
    gridCursor,
    playerObject: playerObj,
    playerBody,
    inventoryUI
});
engine.addGameObject(hudObj);

// 8. Дебаг-меню и команды консоли (~ / Backquote)
{
    const dbg = engine.console;

    const syncNoclipUI = dbg.addToggle('Noclip', false, (enabled) => {
        playerBody.noclip = enabled;
        dbg.log(`Noclip: ${enabled ? 'ON' : 'OFF'}`, 'success');
    });

    const syncSpeedUI = dbg.addSlider('Speed', 2, 120, 1, playerController.moveSpeed, (val) => {
        playerController.moveSpeed = val;
    });

    const syncJumpUI = dbg.addSlider('Jump', 2, 80, 1, playerController.jumpSpeed, (val) => {
        playerController.jumpSpeed = val;
    });

    dbg.addToggle('Wireframe', false, (enabled) => {
        engine.setRenderMode(enabled);
    });

    const syncViewDistUI = dbg.addSlider('ViewDist', 300, 3000, 50, terraCtx.planet.viewRadius, (val) => {
        for (const p of starSystem.planets) {
            p.planet.viewRadius = val;
        }
    });

    const syncLodScaleUI = dbg.addSlider('LodScale', 0.3, 3.0, 0.05, terraCtx.planet.lodDistanceScale, (val) => {
        for (const p of starSystem.planets) {
            p.planet.lodDistanceScale = val;
        }
    });

    // Выпадающее меню настроек шейдера воды (скрыто по умолчанию, чтобы не загромождать панель)
    const waterDetails = document.createElement('details');
    waterDetails.style.cssText = 'position:relative;display:inline-block;';
    const waterSummary = document.createElement('summary');
    waterSummary.textContent = 'Вода ▾';
    waterSummary.style.cssText = 'cursor:pointer;padding:2px 8px;border-radius:4px;background:rgba(14,116,144,0.35);border:1px solid rgba(56,189,248,0.4);color:#7dd3fc;user-select:none;list-style:none;';
    const waterDrop = document.createElement('div');
    waterDrop.style.cssText = 'position:absolute;top:100%;left:0;margin-top:6px;padding:10px 12px;background:rgba(8,14,26,0.96);border:1px solid rgba(56,189,248,0.45);border-radius:8px;display:grid;grid-template-columns:repeat(2,minmax(200px,1fr));gap:8px 14px;z-index:10000;box-shadow:0 12px 30px rgba(0,0,0,0.65);';
    waterDetails.appendChild(waterSummary);
    waterDetails.appendChild(waterDrop);
    dbg._controlsRow.appendChild(waterDetails);

    const waterSliders = [
        { key: 'uWaveHeight',     label: 'WaveH',     min: 0.0, max: 4.0,  step: 0.05, val: 1.0 },
        { key: 'uWaveFreq',       label: 'WaveFreq',  min: 0.2, max: 3.0,  step: 0.05, val: 1.0 },
        { key: 'uWaveSpeed',      label: 'WaveSpd',   min: 0.1, max: 3.0,  step: 0.05, val: 1.0 },
        { key: 'uSteepness',      label: 'Steep',     min: 0.0, max: 1.8,  step: 0.05, val: 0.85 },
        { key: 'uShallowDepth',   label: 'ShoreFade', min: 1.0, max: 30.0, step: 0.5,  val: 9.5 },
        { key: 'uNormalStrength', label: 'Ripple',    min: 0.0, max: 2.0,  step: 0.05, val: 0.2 },
        { key: 'uFoamAmount',     label: 'Foam',      min: 0.0, max: 2.5,  step: 0.05, val: 1.0 },
        { key: 'uFresnelPower',   label: 'Fresnel',   min: 1.0, max: 8.0,  step: 0.1,  val: 4.5 },
        { key: 'uSpecular',       label: 'SunSpec',   min: 0.0, max: 3.0,  step: 0.1,  val: 1.0 },
        { key: 'uClarity',        label: 'Clarity',   min: 0.05, max: 0.6, step: 0.01, val: 0.22 }
    ];
    for (const s of waterSliders) {
        const row = document.createElement('label');
        row.style.cssText = 'display:flex;align-items:center;gap:6px;user-select:none;font-size:12px;';
        const lbl = document.createElement('span');
        lbl.textContent = `${s.label}:`;
        lbl.style.cssText = 'min-width:68px;color:#cbd5e1;';
        const rng = document.createElement('input');
        rng.type = 'range';
        rng.min = String(s.min);
        rng.max = String(s.max);
        rng.step = String(s.step);
        rng.value = String(s.val);
        rng.style.cssText = 'width:86px;cursor:pointer;';
        const out = document.createElement('span');
        out.textContent = String(s.val);
        out.style.cssText = 'min-width:34px;color:#7dd3fc;';
        rng.addEventListener('input', () => {
            const v = parseFloat(rng.value);
            out.textContent = String(v);
            for (const p of starSystem.planets) {
                if (p.water) p.water.setParam(s.key, v);
            }
        });
        row.appendChild(lbl);
        row.appendChild(rng);
        row.appendChild(out);
        waterDrop.appendChild(row);
    }

    dbg.registerCommand('view_dist', 'Дальность отрисовки планеты (метры): view_dist <300..3000>', (args) => {
        const val = parseFloat(args[0]);
        if (Number.isNaN(val) || val < 150) {
            dbg.log(`Текущая дальность отрисовки: ${starSystem.activePlanet?.planet.viewRadius ?? 1400} м`, 'info');
            return;
        }
        const clamped = THREE.MathUtils.clamp(val, 200, 4000);
        for (const p of starSystem.planets) {
            p.planet.viewRadius = clamped;
        }
        syncViewDistUI(clamped);
        dbg.log(`Дальность отрисовки (viewRadius) = ${clamped} м`, 'success');
    });

    dbg.registerCommand('lod_scale', 'Масштаб дистанций между уровнями LOD: lod_scale <0.3..3.0>', (args) => {
        const val = parseFloat(args[0]);
        if (Number.isNaN(val) || val <= 0) {
            dbg.log(`Текущий масштаб LOD: x${starSystem.activePlanet?.planet.lodDistanceScale ?? 1.0}`, 'info');
            return;
        }
        const clamped = THREE.MathUtils.clamp(val, 0.2, 4.0);
        for (const p of starSystem.planets) {
            p.planet.lodDistanceScale = clamped;
        }
        syncLodScaleUI(clamped);
        dbg.log(`Дистанции между LOD умножены на x${clamped}`, 'success');
    });

    dbg.registerCommand('water_export', 'Вывести и скопировать параметры шейдера воды (JSON)', () => {
        const w = starSystem.activePlanet?.water ?? terraCtx.water;
        if (!w) return;
        const json = JSON.stringify(w.getParamsSnapshot());
        dbg.log(`WATER PARAMS: ${json}`, 'success');
        if (navigator.clipboard) {
            navigator.clipboard.writeText(json).catch(() => {});
        }
    });

    dbg.registerCommand('noclip', 'Свободный полёт: noclip [on|off]', (args) => {
        const next = args[0] ? (args[0] === 'on' || args[0] === '1' || args[0] === 'true') : !playerBody.noclip;
        playerBody.noclip = next;
        syncNoclipUI(next);
        dbg.log(`Noclip: ${next ? 'ON' : 'OFF'}`, 'success');
    });

    dbg.registerCommand('speed', 'Скорость передвижения: speed <число>', (args) => {
        const val = parseFloat(args[0]);
        if (Number.isNaN(val) || val <= 0) {
            dbg.log(`Текущая скорость: ${playerController.moveSpeed}`, 'info');
            return;
        }
        playerController.moveSpeed = val;
        syncSpeedUI(val);
        dbg.log(`Speed = ${val}`, 'success');
    });

    dbg.registerCommand('jump', 'Сила прыжка: jump <число>', (args) => {
        const val = parseFloat(args[0]);
        if (Number.isNaN(val) || val <= 0) {
            dbg.log(`Текущая сила прыжка: ${playerController.jumpSpeed}`, 'info');
            return;
        }
        playerController.jumpSpeed = val;
        syncJumpUI(val);
        dbg.log(`Jump = ${val}`, 'success');
    });

    dbg.registerCommand('sim', 'Управление симуляцией: sim [pause|resume|speed <x>|info]', (args) => {
        const sub = args[0]?.toLowerCase();
        if (sub === 'pause') {
            simClock.isPaused = true;
            dbg.log('Симуляция на паузе.', 'warn');
        } else if (sub === 'resume') {
            simClock.isPaused = false;
            dbg.log('Симуляция возобновлена.', 'success');
        } else if (sub === 'speed') {
            const mult = parseFloat(args[1]);
            if (!Number.isNaN(mult) && mult > 0) {
                simClock.timeScale = mult;
                dbg.log(`Скорость симуляции: x${mult}`, 'success');
            }
        } else {
            const ctx = starSystem.activePlanet;
            dbg.log(
                `Tick #${simClock.tickCount} | TPS: ${simClock.actualTps} | Планета: ${ctx?.name} | Ракет в полёте: ${rocketSystem.rockets.length} | Items: ${ItemRegistry.getAll().length} | Recipes: ${RecipeRegistry.getAll().length}`,
                'info'
            );
        }
    });

    dbg.registerCommand('tp_planet', 'Телепорт на планету: tp_planet <terra|pyros|cryos>', (args) => {
        if (!args[0]) {
            dbg.log(`Доступные планеты: ${starSystem.planets.map((p) => `${p.id} (${p.name})`).join(', ')}`, 'info');
            return;
        }
        const target = starSystem.getPlanetByIdOrName(args[0]);
        if (!target) {
            dbg.log(`Планета "${args[0]}" не найдена. Доступны: terra, pyros, cryos`, 'warn');
            return;
        }
        const dir = target.spawnDir;
        const r = target.planet.getSurfaceRadiusAt(dir) + 8.0;
        playerObj.transform.position
            .copy(target.planetObj.transform.position)
            .addScaledVector(dir, r);
        playerBody.velocity.set(0, 0, 0);
        playerBody.spaceFlight = false;
        starSystem.setActivePlanet(target);
        dbg.log(`Телепорт на ${target.name} (R=${target.planet.radius} м, Солнце ×${target.planet.solarMultiplier})`, 'success');
    });

    dbg.registerCommand('tp_lat', 'Телепорт на заданную широту (-90..90) текущей планеты: tp_lat <градусы> [долгота]', (args) => {
        const ctx = starSystem.activePlanet;
        if (!ctx) return;
        const lat = parseFloat(args[0]);
        const lon = args[1] !== undefined ? parseFloat(args[1]) : 0;
        if (Number.isNaN(lat)) {
            dbg.log('Пример: tp_lat 90 (полюс), tp_lat 0 (экватор), tp_lat -85 (юж. полюс)', 'info');
            return;
        }
        const latRad = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(lat, -89.5, 89.5));
        const lonRad = THREE.MathUtils.degToRad(lon);
        const dir = new THREE.Vector3(
            Math.cos(latRad) * Math.cos(lonRad),
            Math.sin(latRad),
            Math.cos(latRad) * Math.sin(lonRad)
        ).normalize();
        const r = ctx.planet.getSurfaceRadiusAt(dir) + 6.0;
        playerObj.transform.position
            .copy(ctx.planetObj.transform.position)
            .addScaledVector(dir, r);
        playerBody.velocity.set(0, 0, 0);
        const info = ctx.planet.sampleBiomeAt(dir);
        dbg.log(`[${ctx.name}] Телепорт: ${lat}° / ${lon}° | Биом: ${info.biomeId} (${info.temperatureCelsius}°C)${info.isWater ? ` [ВОДА: ${info.waterType}]` : ''}`, 'success');
    });
}

// 9. Запуск цикла симуляции и рендера
engine.start();
