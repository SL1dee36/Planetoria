// src/space/StarSystem.js
// Менеджер звёздной системы: центральная звезда Helios-Prime, несколько сферических планет
// на 3D-орбитах, орбитальное движение с синхронизацией локальных фабрик,
// автоматическая смена активной планеты при межпланетных перелётах и 3D-маркеры на HUD.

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

export class StarSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.simClock = options.simClock;
        this.sunLight = options.sunLight ?? null;
        this.starRadius = options.starRadius ?? 1250;
        this.starName = options.starName ?? 'Helios-Prime';
        this.starPosition = new THREE.Vector3(0, 0, 0);

        /** @type {Array<Object>} Массив PlanetContext */
        this.planets = [];
        this.activePlanet = null;

        this.playerObject = null;
        this.playerBody = null;
        this.playerController = null;
        this.gridCursor = null;

        this._starMesh = null;
        this._starCorona = null;
        this._starLight = null;
        this._orbitLines = [];
        this._markerContainer = null;
        this._markerEls = new Map();

        this._tmpNewPos = new THREE.Vector3();
        this._tmpDelta = new THREE.Vector3();
        this._tmpProj = new THREE.Vector3();
        this._tmpSunDir = new THREE.Vector3();
    }

    start() {
        this._createStarVisuals();
        this._initMarkersDOM();
    }

    _createStarVisuals() {
        // Фотосфера звезды
        const starGeo = new THREE.SphereGeometry(this.starRadius, 40, 28);
        const starMat = new THREE.MeshBasicMaterial({
            color: 0xfff3c4,
            fog: false
        });
        this._starMesh = new THREE.Mesh(starGeo, starMat);
        this._starMesh.position.copy(this.starPosition);
        this.transform.add(this._starMesh);

        // Светящаяся корона звезды
        const coronaGeo = new THREE.SphereGeometry(this.starRadius * 1.42, 36, 24);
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
                    float rim = pow(clamp(1.0 - abs(dot(vNormal, vViewDir)), 0.0, 1.0), 2.4);
                    vec3 col = mix(vec3(1.0, 0.58, 0.14), vec3(1.0, 0.94, 0.72), rim);
                    gl_FragColor = vec4(col, rim * 0.9);
                }
            `,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.BackSide,
            fog: false
        });
        this._starCorona = new THREE.Mesh(coronaGeo, coronaMat);
        this._starCorona.position.copy(this.starPosition);
        this.transform.add(this._starCorona);

        // Точечный источник света звезды (decay = 0): освещает ВСЕ планеты строго со стороны Helios-Prime
        this._starLight = new THREE.PointLight(0xfff4e0, 1.35, 0, 0);
        this._starLight.position.copy(this.starPosition);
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
                'background:rgba(6,12,24,0.72)',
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

    /**
     * Создаёт и регистрирует сферическую планету со всей её локальной инфраструктурой.
     */
    addPlanet(cfg) {
        const orbitRadius = cfg.orbitRadius ?? 11000;
        const orbitAngle = cfg.orbitAngle ?? 0;
        const orbitSpeed = cfg.orbitSpeed ?? 0.00025;
        const orbitInclination = cfg.orbitInclination ?? 0;

        const initPos = this._computeOrbitPos(orbitRadius, orbitAngle, orbitInclination, new THREE.Vector3());

        const planetObj = new GameObject(`Planet_${cfg.id}`);
        planetObj.transform.position.copy(initPos);

        const planet = planetObj.addComponent(Planet, {
            planetId: cfg.id,
            planetName: cfg.name,
            preset: cfg.preset ?? 'temperate',
            hasWater: cfg.hasWater,
            tempOffsetC: cfg.tempOffsetC,
            atmosphereColor: cfg.atmosphereColor ?? 0x4ca6ff,
            solarMultiplier: cfg.solarMultiplier ?? 1.0,
            radius: cfg.radius ?? 2000,
            chunkWorldSize: cfg.chunkWorldSize ?? 32,
            viewRadius: cfg.viewRadius ?? 380,
            maxChunksPerFrame: cfg.maxChunksPerFrame ?? 6,
            heightAmplitude: cfg.heightAmplitude ?? 190.0,
            seaLevel: cfg.seaLevel ?? 0.0,
            craterCount: cfg.craterCount ?? 64,
            gravity: cfg.gravity ?? 32.0,
            seed: cfg.seed ?? 4201
        });
        this.engine.addGameObject(planetObj);

        const sunDir = new THREE.Vector3().subVectors(this.starPosition, initPos).normalize();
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
            patchCount: cfg.patchCount ?? 220,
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

        // Визуальное орбитальное кольцо вокруг звезды
        this._createOrbitRing(orbitRadius, orbitInclination, cfg.markerColor ?? '#38bdf8');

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
            orbitRadius,
            orbitAngle,
            orbitSpeed,
            orbitInclination,
            sunDir
        };

        this.planets.push(ctx);
        return ctx;
    }

    _computeOrbitPos(radius, angle, inclination, out) {
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius;
        const y = Math.sin(angle) * Math.sin(inclination) * radius;
        return out.set(x, y, z);
    }

    _createOrbitRing(radius, inclination, colorHex) {
        const segs = 128;
        const pts = [];
        for (let i = 0; i < segs; i++) {
            const ang = (i / segs) * Math.PI * 2;
            pts.push(this._computeOrbitPos(radius, ang, inclination, new THREE.Vector3()));
        }
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({
            color: new THREE.Color(colorHex),
            transparent: true,
            opacity: 0.22,
            fog: false
        });
        const line = new THREE.LineLoop(geo, mat);
        this.transform.add(line);
        this._orbitLines.push(line);
    }

    bindPlayer({ playerObject, playerBody, playerController, gridCursor }) {
        this.playerObject = playerObject;
        this.playerBody = playerBody;
        this.playerController = playerController;
        this.gridCursor = gridCursor;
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
            this.engine.console.log(`Вход в гравитационное поле планеты: ${ctx.name} (R=${ctx.planet.radius} м)`, 'success');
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
     * Синхронно сдвигает планету и все её локальные сущности на вектор орбитального смещения.
     */
    _shiftPlanetContext(ctx, delta) {
        if (delta.lengthSq() < 1e-12) return;

        ctx.planetObj.transform.position.add(delta);

        // Сдвигаем жилы ресурсов (патчи и 3D-выходы породы/руды)
        if (ctx.resourceField) {
            const rf = ctx.resourceField;
            if (rf.patches) {
                for (let i = 0; i < rf.patches.length; i++) {
                    rf.patches[i].center.add(delta);
                }
            }
            if (rf._rockProps) {
                for (let i = 0; i < rf._rockProps.length; i++) {
                    rf._rockProps[i].worldPos.add(delta);
                }
            }
            if (rf._crystalProps) {
                for (let i = 0; i < rf._crystalProps.length; i++) {
                    rf._crystalProps[i].worldPos.add(delta);
                }
            }
            if (!ctx.planet._isFarMode) {
                rf._dirty = true;
            }
        }

        // Сдвигаем постройки и провода ЛЭП
        if (ctx.buildingManager && ctx.buildingManager.buildings.size > 0) {
            for (const b of ctx.buildingManager.buildings.values()) {
                b.worldPos.add(delta);
            }
            ctx.buildingManager._dirty = true;
            if (ctx.powerGrid) {
                ctx.powerGrid._topologyDirty = true;
            }
        }

        // Сдвигаем сплайновые конвейеры этой планеты
        if (ctx.splineConveyorSystem) {
            ctx.splineConveyorSystem.shiftBy(delta);
        }

        // Сдвигаем дроны этой планеты
        if (ctx.droneSystem && ctx.droneSystem.drones) {
            for (let i = 0; i < ctx.droneSystem.drones.length; i++) {
                const d = ctx.droneSystem.drones[i];
                if (d.pos) d.pos.add(delta);
            }
        }

        // Если игрок находится в гравитации этой планеты (и не в дальнем космосе), переносим игрока вместе с планетой
        if (this.activePlanet === ctx && this.playerObject) {
            const alt = this.playerObject.transform.position.distanceTo(ctx.planetObj.transform.position) - ctx.planet.radius;
            if (alt < 1200) {
                this.playerObject.transform.position.add(delta);
            }
        }
    }

    update(deltaTime) {
        const dt = Math.min(deltaTime, 0.05);
        const simPaused = this.simClock && this.simClock.isPaused;
        const simScale = this.simClock ? this.simClock.timeScale : 1.0;

        // 1. Орбитальное движение планет вокруг звезды
        if (!simPaused) {
            const orbitDt = dt * simScale;
            for (let i = 0; i < this.planets.length; i++) {
                const ctx = this.planets[i];
                if (ctx.orbitSpeed === 0) continue;

                ctx.orbitAngle += ctx.orbitSpeed * orbitDt;
                this._computeOrbitPos(ctx.orbitRadius, ctx.orbitAngle, ctx.orbitInclination, this._tmpNewPos);
                this._tmpDelta.subVectors(this._tmpNewPos, ctx.planetObj.transform.position);
                this._shiftPlanetContext(ctx, this._tmpDelta);

                // Обновляем направление на звезду для атмосферы, энергосети и воды этой планеты
                ctx.sunDir.subVectors(this.starPosition, ctx.planetObj.transform.position).normalize();
                if (ctx.planet?.sunDir) ctx.planet.sunDir.copy(ctx.sunDir);
                if (ctx.powerGrid) ctx.powerGrid.sunDir.copy(ctx.sunDir);
                if (ctx.water) ctx.water.sunDir.copy(ctx.sunDir);
            }
        }

        // 2. Автоматическая смена активной планеты по ближайшей поверхности (с гистерезисом 160 м)
        if (this.playerObject && this.planets.length > 0) {
            const pPos = this.playerObject.transform.position;
            let bestCtx = this.activePlanet ?? this.planets[0];
            let bestAlt = pPos.distanceTo(bestCtx.planetObj.transform.position) - bestCtx.planet.radius;

            for (let i = 0; i < this.planets.length; i++) {
                const ctx = this.planets[i];
                const alt = pPos.distanceTo(ctx.planetObj.transform.position) - ctx.planet.radius;
                if (alt < bestAlt - 160.0) {
                    bestAlt = alt;
                    bestCtx = ctx;
                }
            }

            if (bestCtx !== this.activePlanet) {
                this.setActivePlanet(bestCtx);
            }
        }

        // 3. Направленный теневой свет (DirectionalLight) активной планеты — плавно затухает в космосе,
        // чтобы не подсвечивать соседние планеты с неправильного угла (их освещает PointLight звезды)
        if (this.sunLight && this.activePlanet && this.playerObject) {
            const pCenter = this.activePlanet.planetObj.transform.position;
            const pos = this.playerObject.transform.position;
            const alt = pos.distanceTo(pCenter) - this.activePlanet.planet.radius;
            const surfaceFade = 1.0 - THREE.MathUtils.smoothstep(alt, 220.0, 900.0);

            this._tmpSunDir.subVectors(this.starPosition, pCenter).normalize();
            this.sunLight.intensity = 0.85 * surfaceFade;
            this.sunLight.target.position.copy(pos);
            this.sunLight.position.copy(pos).addScaledVector(this._tmpSunDir, 240);
            this.sunLight.target.updateMatrixWorld();
        }

        // 4. Экранные 3D-маркеры планет и звезды
        this._updateSpaceMarkers();
    }

    _updateSpaceMarkers() {
        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._markerContainer) return;

        const w = window.innerWidth;
        const h = window.innerHeight;
        const camPos = camera.position;

        // Маркеры планет
        for (let i = 0; i < this.planets.length; i++) {
            const ctx = this.planets[i];
            const el = this._ensureMarkerEl(ctx.id, ctx.name, ctx.markerColor);
            if (!el) continue;

            const pPos = ctx.planetObj.transform.position;
            const distToSurface = Math.max(0, camPos.distanceTo(pPos) - ctx.planet.radius);

            // Скрываем маркер, если мы уже на этой планете (ниже 600 м)
            if (ctx === this.activePlanet && distToSurface < 600) {
                el.style.display = 'none';
                continue;
            }

            this._tmpProj.copy(pPos).project(camera);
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

            const distStr = distToSurface >= 1000
                ? `${(distToSurface / 1000).toFixed(1)} км`
                : `${Math.round(distToSurface)} м`;
            el.textContent = `● ${ctx.name} • ${distStr}`;
            el.style.left = `${sx}px`;
            el.style.top = `${sy}px`;
            el.style.display = 'block';
        }

        // Маркер звезды
        const starEl = this._ensureMarkerEl('star_helios', this.starName, '#fbbf24');
        if (starEl) {
            const distStar = Math.max(0, camPos.distanceTo(this.starPosition) - this.starRadius);
            this._tmpProj.copy(this.starPosition).project(camera);
            if (this._tmpProj.z <= 1.0) {
                const sx = (this._tmpProj.x * 0.5 + 0.5) * w;
                const sy = (-this._tmpProj.y * 0.5 + 0.5) * h;
                if (sx >= 0 && sx <= w && sy >= 0 && sy <= h) {
                    starEl.textContent = `☀ ${this.starName} • ${(distStar / 1000).toFixed(1)} км`;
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
