// src/space/StarSystem.js
// Космос 2.0: гелиоцентрические float64-координаты (1 а.е. = 2 500 км, звезда на 50 а.е.,
// планеты через ~10 а.е.), Floating Origin против float32-дрожания, Scaled Space для
// гигантской звезды и дальних планет, осевое вращение планет (смена дня/ночи) и орбиты.

import * as THREE from 'three';
import { Component, GameObject } from '../../kernel/lumina/index.js';
import { Planet } from '../planet/Planet.js';
import { PlanetWater } from '../planet/PlanetWater.js';
import { SphericalGrid } from '../grid/SphericalGrid.js';
import { PlanetRaycaster } from '../grid/PlanetRaycaster.js';
import { ResourceField } from '../planet/ResourceField.js';
import { BuildingManager } from '../factory/BuildingManager.js';
import { PowerGrid } from '../factory/PowerGrid.js';
import { ConveyorSystem } from '../factory/ConveyorSystem.js';
import { SplineConveyorSystem } from '../factory/SplineConveyorSystem.js';
import { InserterSystem } from '../factory/InserterSystem.js';
import { DroneLogisticsSystem } from '../factory/DroneLogisticsSystem.js';
import { DrillParticleSystem } from '../fx/DrillParticleSystem.js';
import { AU_METERS, formatDistance } from './SpaceScale.js';

const FLOATING_ORIGIN_LIMIT = 18000; // Перецентрируем Floating Origin при удалении на 18 км
const SCALED_PLANET_THRESHOLD = 95000; // Ближе 95 км — 1:1 реальный масштаб, дальше — Scaled Space
const SCALED_PLANET_SHELL = 165000;
const SCALED_STAR_SHELL = 215000;

export class StarSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.simClock = options.simClock;
        this.sunLight = options.sunLight ?? null;
        this.starFieldMesh = options.starFieldMesh ?? null;
        this.starRadius = options.starRadius ?? 2_600_000; // Гигантская звезда (~1.04 а.е. радиус -> ~2.4° на небе с 50 а.е.)
        this.starName = options.starName ?? 'Helios-Prime';

        // Истинная float64 позиция звезды (в центре системы)
        this.starSpacePos = { x: 0, y: 0, z: 0 };
        // Текущий Floating Origin (мировые float64 координаты точки WebGL (0, 0, 0))
        this.originSpacePos = { x: 0, y: 0, z: 0 };

        /** @type {Array<Object>} Массив PlanetContext */
        this.planets = [];
        this.activePlanet = null;

        this.playerObject = null;
        this.playerBody = null;
        this.playerController = null;
        this.gridCursor = null;
        this.spaceship = null;

        this._starGroup = null;
        this._starMesh = null;
        this._starCorona = null;
        this._starLight = null;
        this._markerContainer = null;
        this._markerEls = new Map();

        this._tmpProj = new THREE.Vector3();
        this._tmpSunDir = new THREE.Vector3();
        this._tmpDir = new THREE.Vector3();
        this._tmpShift = new THREE.Vector3();
        this._tmpSpinAxis = new THREE.Vector3(0, 1, 0);
    }

    start() {
        this._createStarVisuals();
        this._initMarkersDOM();
    }

    _createStarVisuals() {
        this._starGroup = new THREE.Group();
        this.transform.add(this._starGroup);

        // Единичная сфера звезды (масштабируется динамически в Scaled Space)
        const starGeo = new THREE.SphereGeometry(1.0, 40, 28);
        const starMat = new THREE.MeshBasicMaterial({
            color: 0xfff5d6,
            fog: false
        });
        this._starMesh = new THREE.Mesh(starGeo, starMat);
        this._starGroup.add(this._starMesh);

        // Светящаяся корона звезды
        const coronaGeo = new THREE.SphereGeometry(1.55, 32, 24);
        const coronaMat = new THREE.ShaderMaterial({
            vertexShader: /* glsl */ `
                varying vec3 vNormal;
                varying vec3 vViewDir;
                void main() {
                    vec4 wp = modelMatrix * vec4(position, 1.0);
                    vNormal = normalize(mat3(modelMatrix) * normal);
                    vViewDir = normalize(cameraPosition - wp.xyz);
                    gl_Position = projectionMatrix * viewMatrix * wp;
                }
            `,
            fragmentShader: /* glsl */ `
                varying vec3 vNormal;
                varying vec3 vViewDir;
                void main() {
                    float rim = pow(clamp(1.0 - abs(dot(vNormal, vViewDir)), 0.0, 1.0), 2.2);
                    vec3 col = mix(vec3(1.0, 0.55, 0.12), vec3(1.0, 0.96, 0.78), rim);
                    gl_FragColor = vec4(col, rim * 0.92);
                }
            `,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.BackSide,
            fog: false
        });
        this._starCorona = new THREE.Mesh(coronaGeo, coronaMat);
        this._starGroup.add(this._starCorona);

        // Точечный свет звезды (позиция синхронизируется с визуальной позицией звезды в Scaled Space)
        this._starLight = new THREE.PointLight(0xfff4e0, 1.35, 0, 0);
        this.transform.add(this._starLight);
    }

    _initMarkersDOM() {
        let el = document.getElementById('space-markers');
        if (!el) {
            el = document.createElement('div');
            el.id = 'space-markers';
            el.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:5;';
            document.body.appendChild(el);
        }
        this._markerContainer = el;
    }

    _ensureMarkerEl(id, label, colorHex) {
        let el = this._markerEls.get(id);
        if (!el && this._markerContainer) {
            el = document.createElement('div');
            el.style.cssText = [
                'position:absolute',
                'transform:translate(-50%,-120%)',
                'padding:3px 7px',
                'border-radius:5px',
                'background:rgba(6,12,24,0.75)',
                `border:1px solid ${colorHex}`,
                'color:#e2e8f0',
                'font-size:11px',
                'font-family:"Segoe UI",system-ui,sans-serif',
                'white-space:nowrap',
                'display:none'
            ].join(';');
            el.dataset.label = label;
            this._markerContainer.appendChild(el);
            this._markerEls.set(id, el);
        }
        return el;
    }

    _computeOrbitSpacePos(radiusM, angle, inclination, out) {
        out.x = Math.cos(angle) * radiusM;
        out.z = Math.sin(angle) * radiusM;
        out.y = Math.sin(angle) * Math.sin(inclination) * radiusM;
        return out;
    }

    /**
     * Создаёт и регистрирует сферическую планету на орбите (orbitRadiusAU в а.е.).
     */
    addPlanet(cfg) {
        const orbitRadiusAU = cfg.orbitRadiusAU ?? 50.0;
        const orbitRadius = orbitRadiusAU * AU_METERS;
        const orbitAngle = cfg.orbitAngle ?? 0;
        const orbitSpeed = cfg.orbitSpeed ?? 0.000004; // Орбитальная угловая скорость вокруг звезды (рад/с)
        const orbitInclination = cfg.orbitInclination ?? 0;
        const spinSpeed = cfg.spinSpeed ?? 0.0085; // Осевое вращение (~12 мин/сутки при x1)

        const spacePos = this._computeOrbitSpacePos(orbitRadius, orbitAngle, orbitInclination, { x: 0, y: 0, z: 0 });

        // Если это первая планета — инициализируем Floating Origin прямо в её центре
        if (this.planets.length === 0) {
            this.originSpacePos.x = spacePos.x;
            this.originSpacePos.y = spacePos.y;
            this.originSpacePos.z = spacePos.z;
        }

        const planetObj = new GameObject(`Planet_${cfg.id}`);
        planetObj.transform.position.set(0, 0, 0);

        const planet = planetObj.addComponent(Planet, {
            planetId: cfg.id,
            planetName: cfg.name,
            preset: cfg.preset ?? 'temperate',
            hasWater: cfg.hasWater,
            tempOffsetC: cfg.tempOffsetC,
            atmosphereColor: cfg.atmosphereColor ?? 0x4ca6ff,
            solarMultiplier: cfg.solarMultiplier ?? 1.0,
            radius: cfg.radius ?? 10000,
            chunkWorldSize: cfg.chunkWorldSize ?? 64,
            viewRadius: cfg.viewRadius ?? 1400,
            maxChunksPerFrame: cfg.maxChunksPerFrame ?? 8,
            heightAmplitude: cfg.heightAmplitude ?? 260.0,
            seaLevel: cfg.seaLevel ?? 0.0,
            craterCount: cfg.craterCount ?? 64,
            gravity: cfg.gravity ?? 32.0,
            seed: cfg.seed ?? 4201
        });
        this.engine.addGameObject(planetObj);

        // Начальное направление на звезду в системе координат планеты
        const sunDir = new THREE.Vector3(-spacePos.x, -spacePos.y, -spacePos.z).normalize();
        planet.sunDir.copy(sunDir);

        let water = null;
        if (planet.generator.hasWater) {
            const waterObj = new GameObject(`Water_${cfg.id}`);
            water = waterObj.addComponent(PlanetWater, {
                planet,
                sunDir
            });
            this.engine.addGameObject(waterObj);
        }

        const gridSize = cfg.gridSize ?? Math.min(16384, Math.max(512, Math.round((planet.radius / 2000) * 1024)));
        const grid = new SphericalGrid(planet, gridSize);
        const raycaster = new PlanetRaycaster(planet, grid, 42.0);
        const spawnDir = planet.generator.findLandDirectionAtLatitude(cfg.spawnLat ?? 32, sunDir);

        const resourceFieldObj = new GameObject(`ResourceField_${cfg.id}`);
        const resourceField = resourceFieldObj.addComponent(ResourceField, {
            planet,
            grid,
            spawnDir,
            seed: cfg.resourceSeed ?? (cfg.seed + 3500),
            patchCount: cfg.patchCount ?? 260,
            renderDistance: 320
        });
        this.engine.addGameObject(resourceFieldObj);
        planet.resourceField = resourceField;

        const buildingMgrObj = new GameObject(`BuildingManager_${cfg.id}`);
        const buildingManager = buildingMgrObj.addComponent(BuildingManager, {
            grid,
            resourceField,
            simClock: this.simClock,
            renderDistance: 350
        });
        this.engine.addGameObject(buildingMgrObj);

        const powerGridObj = new GameObject(`PowerGrid_${cfg.id}`);
        const powerGrid = powerGridObj.addComponent(PowerGrid, {
            planet,
            buildingManager,
            simClock: this.simClock,
            sunDir,
            isActivePlanet: false
        });
        this.engine.addGameObject(powerGridObj);
        buildingManager.powerGrid = powerGrid;

        const conveyorObj = new GameObject(`ConveyorSystem_${cfg.id}`);
        const conveyorSystem = conveyorObj.addComponent(ConveyorSystem, {
            grid,
            buildingManager,
            simClock: this.simClock,
            renderDistance: 220
        });
        this.engine.addGameObject(conveyorObj);

        const splineConvObj = new GameObject(`SplineConveyorSystem_${cfg.id}`);
        const splineConveyorSystem = splineConvObj.addComponent(SplineConveyorSystem, {
            planet,
            buildingManager,
            simClock: this.simClock,
            renderDistance: 260
        });
        this.engine.addGameObject(splineConvObj);

        const inserterObj = new GameObject(`InserterSystem_${cfg.id}`);
        const inserterSystem = inserterObj.addComponent(InserterSystem, {
            grid,
            buildingManager,
            powerGrid,
            simClock: this.simClock
        });
        this.engine.addGameObject(inserterObj);

        const droneObj = new GameObject(`DroneSystem_${cfg.id}`);
        const droneSystem = droneObj.addComponent(DroneLogisticsSystem, {
            planet,
            buildingManager,
            powerGrid,
            simClock: this.simClock
        });
        this.engine.addGameObject(droneObj);

        const drillFxObj = new GameObject(`DrillFX_${cfg.id}`);
        const drillFx = drillFxObj.addComponent(DrillParticleSystem, {
            buildingManager,
            resourceField,
            simClock: this.simClock
        });
        this.engine.addGameObject(drillFxObj);

        const ctx = {
            id: cfg.id,
            name: cfg.name,
            markerColor: cfg.markerColor ?? '#38bdf8',
            planetObj,
            planet,
            water,
            grid,
            raycaster,
            spawnDir,
            resourceField,
            buildingManager,
            powerGrid,
            conveyorSystem,
            splineConveyorSystem,
            inserterSystem,
            droneSystem,
            drillFx,
            orbitRadiusAU,
            orbitRadius,
            orbitAngle,
            orbitSpeed,
            orbitInclination,
            spinAngle: 0,
            spinSpeed,
            spacePos,
            sunDir,
            isScaledSpace: false
        };

        this.planets.push(ctx);
        return ctx;
    }

    bindPlayer({ playerObject, playerBody, playerController, gridCursor, spaceship }) {
        this.playerObject = playerObject;
        this.playerBody = playerBody;
        this.playerController = playerController;
        this.gridCursor = gridCursor;
        this.spaceship = spaceship ?? null;
    }

    setActivePlanet(ctx, silent = false) {
        if (!ctx || this.activePlanet === ctx) return;

        if (this.activePlanet) {
            this.activePlanet.powerGrid.isActivePlanet = false;
        }
        this.activePlanet = ctx;
        ctx.powerGrid.isActivePlanet = true;

        if (this.playerBody) {
            this.playerBody.setPlanet(ctx.planet);
            this.playerBody.buildingManager = ctx.buildingManager;
            this.playerBody.splineConveyorSystem = ctx.splineConveyorSystem;
        }
        if (this.gridCursor) {
            this.gridCursor.setPlanetContext(ctx);
        }
        if (this.playerController) {
            this.playerController.activePlanetCtx = ctx;
        }

        if (!silent && this.engine?.console) {
            this.engine.console.log(`Вход в гравитационное поле: ${ctx.name} (R=${ctx.planet.radius} м, орбита ${ctx.orbitRadiusAU} а.е.)`, 'success');
        }
    }

    getPlanetByIdOrName(query) {
        if (!query) return null;
        const q = query.toLowerCase();
        return this.planets.find((p) =>
            p.id.toLowerCase() === q ||
            p.name.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q)
        ) ?? null;
    }

    /**
     * Возвращает истинную float64 позицию игрока в гелиоцентрической системе (в метрах).
     */
    getPlayerSpacePos(out = { x: 0, y: 0, z: 0 }) {
        const p = this.playerObject?.transform?.position;
        if (!p) {
            out.x = this.originSpacePos.x;
            out.y = this.originSpacePos.y;
            out.z = this.originSpacePos.z;
            return out;
        }
        out.x = this.originSpacePos.x + p.x;
        out.y = this.originSpacePos.y + p.y;
        out.z = this.originSpacePos.z + p.z;
        return out;
    }

    /**
     * Истинное float64 расстояние в метрах от игрока до поверхности указанной планеты.
     */
    getDistanceToPlanetSurface(ctx) {
        const p = this.getPlayerSpacePos();
        const dx = ctx.spacePos.x - p.x;
        const dy = ctx.spacePos.y - p.y;
        const dz = ctx.spacePos.z - p.z;
        return Math.max(0, Math.sqrt(dx * dx + dy * dy + dz * dz) - ctx.planet.radius);
    }

    /**
     * Истинное float64 расстояние в метрах от игрока до поверхности звезды.
     */
    getDistanceToStar() {
        const p = this.getPlayerSpacePos();
        return Math.max(0, Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z) - this.starRadius);
    }

    /**
     * Преобразует float64 позицию (в метрах) в локальные WebGL-координаты относительно Floating Origin.
     */
    spaceToLocal(spacePos, outVec) {
        return outVec.set(
            spacePos.x - this.originSpacePos.x,
            spacePos.y - this.originSpacePos.y,
            spacePos.z - this.originSpacePos.z
        );
    }

    /**
     * Телепортирует игрока на поверхность указанной планеты с мгновенным переносом Floating Origin.
     */
    teleportPlayerToPlanet(ctx) {
        if (!ctx || !this.playerObject) return;

        // Переносим Floating Origin прямо в центр целевой планеты (WebGL-координаты вокруг игрока = ~0!)
        this._shiftAllLocalObjects(
            this.originSpacePos.x - ctx.spacePos.x,
            this.originSpacePos.y - ctx.spacePos.y,
            this.originSpacePos.z - ctx.spacePos.z,
            false
        );
        this.originSpacePos.x = ctx.spacePos.x;
        this.originSpacePos.y = ctx.spacePos.y;
        this.originSpacePos.z = ctx.spacePos.z;

        // Сбрасываем масштаб целевой планеты на 1:1 и ставим в (0, 0, 0)
        ctx.isScaledSpace = false;
        ctx.planetObj.transform.scale.set(1, 1, 1);
        ctx.planetObj.transform.position.set(0, 0, 0);

        const dir = ctx.spawnDir;
        const r = ctx.planet.getSurfaceRadiusAt(dir) + 8.0;
        this.playerObject.transform.position.copy(dir).multiplyScalar(r);
        if (this.playerBody) {
            this.playerBody.velocity.set(0, 0, 0);
            this.playerBody.spaceFlight = false;
        }
        this.setActivePlanet(ctx);
    }

    /**
     * Сдвигает локальные WebGL-объекты планеты при переносе Floating Origin.
     */
    _shiftPlanetLocalEntities(ctx, delta) {
        if (delta.lengthSq() < 1e-12) return;

        if (ctx.resourceField) {
            const rf = ctx.resourceField;
            if (rf.patches) {
                for (let i = 0; i < rf.patches.length; i++) rf.patches[i].center.add(delta);
            }
            if (rf._rockProps) {
                for (let i = 0; i < rf._rockProps.length; i++) rf._rockProps[i].worldPos.add(delta);
            }
            if (rf._crystalProps) {
                for (let i = 0; i < rf._crystalProps.length; i++) rf._crystalProps[i].worldPos.add(delta);
            }
            if (!ctx.planet._isFarMode) rf._dirty = true;
        }

        if (ctx.buildingManager && ctx.buildingManager.buildings.size > 0) {
            for (const b of ctx.buildingManager.buildings.values()) b.worldPos.add(delta);
            ctx.buildingManager._dirty = true;
            if (ctx.powerGrid) ctx.powerGrid._topologyDirty = true;
        }

        if (ctx.splineConveyorSystem) {
            ctx.splineConveyorSystem.shiftBy(delta);
        }

        if (ctx.droneSystem?.drones) {
            for (let i = 0; i < ctx.droneSystem.drones.length; i++) {
                const d = ctx.droneSystem.drones[i];
                if (d.pos) d.pos.add(delta);
            }
        }
    }

    _shiftAllLocalObjects(dx, dy, dz, shiftPlayer = true) {
        this._tmpShift.set(dx, dy, dz);
        if (shiftPlayer && this.playerObject) {
            this.playerObject.transform.position.add(this._tmpShift);
        }
        if (this.spaceship) {
            this.spaceship.shiftBy(this._tmpShift);
        }
        for (let i = 0; i < this.planets.length; i++) {
            const ctx = this.planets[i];
            if (!ctx.isScaledSpace) {
                ctx.planetObj.transform.position.add(this._tmpShift);
                this._shiftPlanetLocalEntities(ctx, this._tmpShift);
            }
        }
    }

    _recenterFloatingOriginIfNeeded() {
        if (!this.playerObject) return;
        const p = this.playerObject.transform.position;
        if (p.lengthSq() < FLOATING_ORIGIN_LIMIT * FLOATING_ORIGIN_LIMIT) return;

        const sx = p.x;
        const sy = p.y;
        const sz = p.z;
        this.originSpacePos.x += sx;
        this.originSpacePos.y += sy;
        this.originSpacePos.z += sz;
        this._shiftAllLocalObjects(-sx, -sy, -sz, true);
    }

    update(deltaTime) {
        const dt = Math.min(deltaTime, 0.05);
        const simPaused = this.simClock && this.simClock.isPaused;
        const simScale = this.simClock ? this.simClock.timeScale : 1.0;
        const stepDt = simPaused ? 0 : dt * simScale;

        // 1. Орбитальное движение (float64) и осевое вращение всех планет
        for (let i = 0; i < this.planets.length; i++) {
            const ctx = this.planets[i];
            if (stepDt > 0) {
                const oldX = ctx.spacePos.x;
                const oldY = ctx.spacePos.y;
                const oldZ = ctx.spacePos.z;

                ctx.orbitAngle += ctx.orbitSpeed * stepDt;
                ctx.spinAngle = (ctx.spinAngle + ctx.spinSpeed * stepDt) % (Math.PI * 2);
                this._computeOrbitSpacePos(ctx.orbitRadius, ctx.orbitAngle, ctx.orbitInclination, ctx.spacePos);

                // Если игрок находится в гравитации этой планеты — переносим Floating Origin вместе с её орбитой!
                // Тогда активная планета остаётся неподвижной в локальном WebGL-пространстве (0 сдвигов, 0 дрожания!).
                if (this.activePlanet === ctx && this.playerObject) {
                    const alt = this.getDistanceToPlanetSurface(ctx);
                    if (alt < 25000) {
                        this.originSpacePos.x += (ctx.spacePos.x - oldX);
                        this.originSpacePos.y += (ctx.spacePos.y - oldY);
                        this.originSpacePos.z += (ctx.spacePos.z - oldZ);
                    }
                }
            }

            // Вычисляем направление на звезду с учётом осевого вращения планеты (реальная смена дня и ночи!)
            ctx.sunDir.set(-ctx.spacePos.x, -ctx.spacePos.y, -ctx.spacePos.z).normalize();
            ctx.sunDir.applyAxisAngle(this._tmpSpinAxis, -ctx.spinAngle);

            if (ctx.planet?.sunDir) ctx.planet.sunDir.copy(ctx.sunDir);
            if (ctx.powerGrid) ctx.powerGrid.sunDir.copy(ctx.sunDir);
            if (ctx.water) ctx.water.sunDir.copy(ctx.sunDir);
        }

        // 2. Перецентрирование Floating Origin при дальнем полёте в космосе
        this._recenterFloatingOriginIfNeeded();

        // 3. Автоматическая смена активной планеты по ближайшей поверхности (float64)
        if (this.playerObject && this.planets.length > 0) {
            let bestCtx = this.activePlanet ?? this.planets[0];
            let bestAlt = this.getDistanceToPlanetSurface(bestCtx);

            for (let i = 0; i < this.planets.length; i++) {
                const ctx = this.planets[i];
                const alt = this.getDistanceToPlanetSurface(ctx);
                if (alt < bestAlt - 500.0) {
                    bestAlt = alt;
                    bestCtx = ctx;
                }
            }

            if (bestCtx !== this.activePlanet) {
                this.setActivePlanet(bestCtx);
            }
        }

        const activeSpin = this.activePlanet ? this.activePlanet.spinAngle : 0;
        const playerSpace = this.getPlayerSpacePos();
        const camPos = this.engine?.renderer?.camera?.position;

        // 4. Вращение звёздного неба синхронно с осевым вращением активной планеты
        if (this.starFieldMesh && camPos) {
            this.starFieldMesh.position.copy(camPos);
            this.starFieldMesh.rotation.y = -activeSpin;
        }

        // 5. Обновление визуальных позиций планет (1:1 вблизи / Scaled Space вдали)
        for (let i = 0; i < this.planets.length; i++) {
            const ctx = this.planets[i];
            const rx = ctx.spacePos.x - this.originSpacePos.x;
            const ry = ctx.spacePos.y - this.originSpacePos.y;
            const rz = ctx.spacePos.z - this.originSpacePos.z;
            const dist = Math.sqrt(rx * rx + ry * ry + rz * rz);

            if (dist <= SCALED_PLANET_THRESHOLD) {
                // Реальный масштаб 1:1
                if (ctx.isScaledSpace) {
                    ctx.isScaledSpace = false;
                    ctx.planetObj.transform.scale.set(1, 1, 1);
                    if (ctx.planet._farMesh) ctx.planet._farMesh.rotation.y = 0;
                }
                const oldPos = ctx.planetObj.transform.position;
                this._tmpShift.set(rx - oldPos.x, ry - oldPos.y, rz - oldPos.z);
                if (this._tmpShift.lengthSq() > 1e-6) {
                    ctx.planetObj.transform.position.set(rx, ry, rz);
                    this._shiftPlanetLocalEntities(ctx, this._tmpShift);
                }
            } else {
                // Scaled Space: проецируем далёкую планету на оболочку 165 км в точном направлении (с учётом вращения неба!)
                ctx.isScaledSpace = true;
                this._tmpDir.set(rx / dist, ry / dist, rz / dist);
                this._tmpDir.applyAxisAngle(this._tmpSpinAxis, -activeSpin);

                const basePos = camPos ?? this.playerObject?.transform?.position;
                if (basePos) {
                    ctx.planetObj.transform.position
                        .copy(basePos)
                        .addScaledVector(this._tmpDir, SCALED_PLANET_SHELL);
                } else {
                    ctx.planetObj.transform.position.copy(this._tmpDir).multiplyScalar(SCALED_PLANET_SHELL);
                }

                // Сохраняем физический угловой размер (с минимальным видимым диском, чтобы планета была видна за 10 а.е.)
                const visualScale = Math.max(0.08, SCALED_PLANET_SHELL / dist);
                ctx.planetObj.transform.scale.setScalar(visualScale);
                if (ctx.planet._farMesh) {
                    ctx.planet._farMesh.rotation.y = ctx.spinAngle;
                }
            }
        }

        // 6. Визуальная позиция гигантской звезды Helios-Prime (Scaled Space на 215 км)
        const sdx = this.starSpacePos.x - playerSpace.x;
        const sdy = this.starSpacePos.y - playerSpace.y;
        const sdz = this.starSpacePos.z - playerSpace.z;
        const starDist = Math.max(this.starRadius * 1.1, Math.sqrt(sdx * sdx + sdy * sdy + sdz * sdz));
        this._tmpSunDir.set(sdx / starDist, sdy / starDist, sdz / starDist);
        this._tmpSunDir.applyAxisAngle(this._tmpSpinAxis, -activeSpin);

        if (this._starGroup && camPos) {
            this._starGroup.position.copy(camPos).addScaledVector(this._tmpSunDir, SCALED_STAR_SHELL);
            // Точный угловой размер звезды (на 50 а.е. радиус 2.6 млн м -> ~4 470 м на оболочке 215 км = ~2.4° на небе!)
            const visualStarR = Math.max(2200, (this.starRadius / starDist) * SCALED_STAR_SHELL);
            this._starGroup.scale.setScalar(visualStarR);
        }
        if (this._starLight && camPos) {
            this._starLight.position.copy(camPos).addScaledVector(this._tmpSunDir, SCALED_STAR_SHELL);
        }

        // 7. Теневой DirectionalLight для поверхности активной планеты (восходит и заходит вместе со звездой!)
        if (this.sunLight && this.activePlanet && this.playerObject) {
            const alt = this.getDistanceToPlanetSurface(this.activePlanet);
            const surfaceFade = 1.0 - THREE.MathUtils.smoothstep(alt, 400.0, 2200.0);
            const pos = this.playerObject.transform.position;
            const upDot = this._tmpDir.subVectors(pos, this.activePlanet.planetObj.transform.position).normalize().dot(this._tmpSunDir);
            const dayFade = THREE.MathUtils.smoothstep(upDot, -0.15, 0.15);

            this.sunLight.intensity = 0.95 * surfaceFade * dayFade;
            this.sunLight.target.position.copy(pos);
            this.sunLight.position.copy(pos).addScaledVector(this._tmpSunDir, 240);
            this.sunLight.target.updateMatrixWorld();
        }

        // 8. Экранные 3D-маркеры планет и звезды (гибридная шкала м / км / а.е.)
        this._updateSpaceMarkers();
    }

    _updateSpaceMarkers() {
        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._markerContainer) return;

        const w = window.innerWidth;
        const h = window.innerHeight;

        for (let i = 0; i < this.planets.length; i++) {
            const ctx = this.planets[i];
            const el = this._ensureMarkerEl(ctx.id, ctx.name, ctx.markerColor);
            if (!el) continue;

            const distToSurface = this.getDistanceToPlanetSurface(ctx);

            // Скрываем маркер текущей планеты, когда находимся на её поверхности
            if (ctx === this.activePlanet && distToSurface < 1200) {
                el.style.display = 'none';
                continue;
            }

            this._tmpProj.copy(ctx.planetObj.transform.position).project(camera);
            if (this._tmpProj.z > 1.0) {
                el.style.display = 'none';
                continue;
            }

            const sx = (this._tmpProj.x * 0.5 + 0.5) * w;
            const sy = (-this._tmpProj.y * 0.5 + 0.5) * h;
            if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) {
                el.style.display = 'none';
                continue;
            }

            el.textContent = `● ${ctx.name} • ${formatDistance(distToSurface)}`;
            el.style.left = `${sx}px`;
            el.style.top = `${sy}px`;
            el.style.display = 'block';
        }

        const starEl = this._ensureMarkerEl('star_helios', this.starName, '#fbbf24');
        if (starEl && this._starGroup) {
            const distStar = this.getDistanceToStar();
            this._tmpProj.copy(this._starGroup.position).project(camera);
            if (this._tmpProj.z <= 1.0) {
                const sx = (this._tmpProj.x * 0.5 + 0.5) * w;
                const sy = (-this._tmpProj.y * 0.5 + 0.5) * h;
                if (sx >= 0 && sx <= w && sy >= 0 && sy <= h) {
                    starEl.textContent = `☀ ${this.starName} • ${formatDistance(distStar)}`;
                    starEl.style.left = `${sx}px`;
                    starEl.style.top = `${sy}px`;
                    starEl.style.display = 'block';
                } else {
                    starEl.style.display = 'none';
                }
            } else {
                starEl.style.display = 'none';
            }
        }
    }
}
