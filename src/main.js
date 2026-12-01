// src/main.js
// Точка входа игры Planetoria: инициализация LuminaEngine, сцены, планеты R=2000м и игрока от 1-го лица.

import * as THREE from 'three';
import { Engine, GameObject, Component } from '../kernel/lumina/index.js';
import { Planet } from './planet/Planet.js';
import { PlanetWater } from './planet/PlanetWater.js';
import { SphericalBody } from './planet/SphericalBody.js';
import { PlayerController } from './planet/PlayerController.js';
import { SphericalGrid } from './grid/SphericalGrid.js';
import { PlanetRaycaster } from './grid/PlanetRaycaster.js';
import { GridCursor } from './grid/GridCursor.js';
import { SimulationClock } from './sim/SimulationClock.js';
import { ResourceField } from './planet/ResourceField.js';
import { ItemRegistry } from './data/ItemRegistry.js';
import { RecipeRegistry } from './data/RecipeRegistry.js';
import { BuildingManager } from './factory/BuildingManager.js';
import { ConveyorSystem } from './factory/ConveyorSystem.js';
import { InserterSystem } from './factory/InserterSystem.js';
import { PowerGrid } from './factory/PowerGrid.js';
import { DroneLogisticsSystem } from './factory/DroneLogisticsSystem.js';
import { DrillParticleSystem } from './fx/DrillParticleSystem.js';
import { PlayerInventory } from './player/PlayerInventory.js';
import { InventoryUI } from './ui/InventoryUI.js';

// 1. Инициализация ядра движка
const engine = new Engine('gameCanvas');
engine.renderer.scene.background = new THREE.Color(0x04070d);
engine.renderer.camera.near = 0.25;
engine.renderer.camera.far = 6000;
engine.renderer.camera.updateProjectionMatrix();

// 2. Космическое освещение (Солнце сопровождает игрока по орбите)
const ambientLight = new THREE.AmbientLight(0x88aadd, 0.45);
engine.renderer.scene.add(ambientLight);

const sunDir = new THREE.Vector3(0.65, 0.55, 0.52).normalize();
const sunLight = new THREE.DirectionalLight(0xfff4e0, 1.8);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.14;
sunLight.shadow.radius = 4.0;
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 450;
const shadowExtent = 120;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
engine.renderer.scene.add(sunLight);
engine.renderer.scene.add(sunLight.target);

// 3. Звездный фон
{
    const starCount = 1500;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const r = 3500 + Math.random() * 1500;
        starPositions[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
        starPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
        starPositions[i * 3 + 2] = r * Math.cos(phi);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xddeeff, size: 4.5, sizeAttenuation: true });
    engine.renderer.scene.add(new THREE.Points(starGeo, starMat));
}

// 4. Создание крупной сферической планеты (R = 2000 м) с климатом, горами, кратерами и океанами
const planetObj = new GameObject('Exoplanet_Alpha');
const planet = planetObj.addComponent(Planet, {
    radius: 2000,
    chunkWorldSize: 32,
    viewRadius: 380,
    maxChunksPerFrame: 6,
    heightAmplitude: 190.0,
    seaLevel: 0.0,
    craterCount: 64,
    gravity: 32.0,
    seed: 4201
});
engine.addGameObject(planetObj);

// Сферический океан/моря/озёра с GLSL-шейдером воды и подводным пост-эффектом
const waterObj = new GameObject('PlanetWater');
const planetWater = waterObj.addComponent(PlanetWater, {
    planet,
    sunDir
});
engine.addGameObject(waterObj);

// 5. Создание игрока (вид от первого лица) на суше в умеренном поясе (~32° широты)
const playerObj = new GameObject('Player');

const spawnDir = planet.generator.findLandDirectionAtLatitude(32);
const spawnHeight = planet.getSurfaceRadiusAt(spawnDir) + 2.5;
playerObj.transform.position.copy(spawnDir).multiplyScalar(spawnHeight);

const playerBody = playerObj.addComponent(SphericalBody, {
    planet,
    groundOffset: 0.95,
    friction: 0.22
});
const playerController = playerObj.addComponent(PlayerController, {
    moveSpeed: 14.0,
    sprintMultiplier: 2.0,
    jumpSpeed: 13.5,
    eyeOffset: 0.75
});

// Компонент сопровождения теневой камеры Солнца за игроком на сфере R=2000м
class SunShadowFollower extends Component {
    update() {
        const pos = this.transform.position;
        sunLight.target.position.copy(pos);
        sunLight.position.copy(pos).addScaledVector(sunDir, 220);
        sunLight.target.updateMatrixWorld();
    }
}
playerObj.addComponent(SunShadowFollower);

engine.setPlayer(playerObj);
engine.addGameObject(playerObj);

// 6. Сферическая строительная сетка (1024x1024 на грань -> шаг ~3.07 м), Raycaster, ресурсы и симуляция
const sphericalGrid = new SphericalGrid(planet, 1024);
const planetRaycaster = new PlanetRaycaster(planet, sphericalGrid, 42.0);

const resourceFieldObj = new GameObject('ResourceField');
const resourceField = resourceFieldObj.addComponent(ResourceField, {
    planet,
    grid: sphericalGrid,
    spawnDir,
    seed: 7731,
    patchCount: 240,
    renderDistance: 320
});
engine.addGameObject(resourceFieldObj);
// Привязываем жилы к планете для плавного смешивания их оттенков в рельефе Marching Cubes
planet.resourceField = resourceField;

const simObj = new GameObject('SimulationClock');
const simClock = simObj.addComponent(SimulationClock, {
    tickRate: 30,
    maxTicksPerFrame: 5
});
engine.addGameObject(simObj);

const playerInventory = new PlayerInventory();

const buildingMgrObj = new GameObject('BuildingManager');
const buildingManager = buildingMgrObj.addComponent(BuildingManager, {
    grid: sphericalGrid,
    resourceField,
    simClock,
    renderDistance: 350
});
engine.addGameObject(buildingMgrObj);

const powerGridObj = new GameObject('PowerGrid');
const powerGrid = powerGridObj.addComponent(PowerGrid, {
    planet,
    buildingManager,
    simClock,
    sunDir
});
engine.addGameObject(powerGridObj);
buildingManager.powerGrid = powerGrid;

const inventoryUI = new InventoryUI(engine, playerInventory, powerGrid);

// Передаём buildingManager в физику игрока для коллизий с постройками
playerBody.buildingManager = buildingManager;

const conveyorObj = new GameObject('ConveyorSystem');
conveyorObj.addComponent(ConveyorSystem, {
    grid: sphericalGrid,
    buildingManager,
    simClock,
    renderDistance: 220
});
engine.addGameObject(conveyorObj);

const inserterObj = new GameObject('InserterSystem');
inserterObj.addComponent(InserterSystem, {
    grid: sphericalGrid,
    buildingManager,
    powerGrid,
    simClock
});
engine.addGameObject(inserterObj);

const droneObj = new GameObject('DroneLogisticsSystem');
droneObj.addComponent(DroneLogisticsSystem, {
    planet,
    buildingManager,
    powerGrid,
    simClock
});
engine.addGameObject(droneObj);

const drillFxObj = new GameObject('DrillParticleSystem');
drillFxObj.addComponent(DrillParticleSystem, {
    buildingManager,
    resourceField,
    simClock
});
engine.addGameObject(drillFxObj);

const cursorObj = new GameObject('GridCursor');
cursorObj.addComponent(GridCursor, {
    grid: sphericalGrid,
    raycaster: planetRaycaster,
    playerObject: playerObj,
    resourceField,
    buildingManager,
    inventory: playerInventory,
    inventoryUI
});
engine.addGameObject(cursorObj);

// 7. Дебаг-меню и команды консоли (~ / Backquote)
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

    // Слайдеры живой настройки шейдера воды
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
        dbg.addSlider(s.label, s.min, s.max, s.step, s.val, (v) => planetWater.setParam(s.key, v));
    }

    dbg.registerCommand('water_export', 'Вывести и скопировать текущие параметры шейдера воды (JSON)', () => {
        const json = JSON.stringify(planetWater.getParamsSnapshot());
        dbg.log(`WATER PARAMS: ${json}`, 'success');
        if (navigator.clipboard) {
            navigator.clipboard.writeText(json).catch(() => {});
        }
    });

    dbg.registerCommand('noclip', 'Свободный полёт сквозь поверхность: noclip [on|off]', (args) => {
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
            dbg.log(
                `Tick #${simClock.tickCount} | TPS: ${simClock.actualTps} | Items: ${ItemRegistry.getAll().length} | Recipes: ${RecipeRegistry.getAll().length} | Жилы: ${resourceField.deposits.size} ячеек`,
                'info'
            );
        }
    });

    dbg.registerCommand('tp_lat', 'Телепорт на заданную широту (-90..90): tp_lat <градусы> [долгота]', (args) => {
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
        const r = planet.getSurfaceRadiusAt(dir) + 6.0;
        playerObj.transform.position.copy(dir).multiplyScalar(r);
        playerBody.velocity.set(0, 0, 0);
        const info = planet.sampleBiomeAt(dir);
        dbg.log(`Телепорт: ${lat}° / ${lon}° | Биом: ${info.biomeId} (${info.temperatureCelsius}°C)${info.isWater ? ` [ВОДА: ${info.waterType}]` : ''}`, 'success');
    });
}

// 8. Запуск цикла симуляции и рендера
engine.start();
