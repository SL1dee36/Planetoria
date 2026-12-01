// src/factory/DroneLogisticsSystem.js
// Внутрипланетная логистика дронов: диспетчеризация пар Supply -> Demand,
// плавный вертикальный взлёт с разворотом, полёт параллельно рельефу с огибанием препятствий,
// плавная посадка, выгрузка и возврат пустого дрона на базовую станцию.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';
import { ItemRegistry } from '../data/ItemRegistry.js';

const DRONE_SPEED = 32.0;          // Крейсерская скорость (м/с)
const TAKEOFF_DURATION = 0.85;     // Время плавного взлёта и разворота (сек)
const LANDING_DURATION = 0.85;     // Время плавной посадки (сек)
const CRUISE_CLEARANCE = 12.0;     // Высота полёта над рельефом (м)
const DRONE_CARGO_CAP = 10;        // Предметов за рейс

export class DroneLogisticsSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet;
        this.buildingManager = options.buildingManager;
        this.powerGrid = options.powerGrid;
        this.simClock = options.simClock;
        this.maxDrones = options.maxDrones ?? 512;

        /** @type {Array<Object>} */
        this.drones = [];
        this._dispatchTickCounter = 0;

        this._droneMesh = null;
        this._tmpMatrix = new THREE.Matrix4();
        this._tmpBasis = new THREE.Matrix4();
        this._tmpPos = new THREE.Vector3();
        this._tmpDir = new THREE.Vector3();
        this._tmpNextDir = new THREE.Vector3();
        this._tmpLookaheadDir = new THREE.Vector3();
        this._tmpForward = new THREE.Vector3();
        this._tmpRight = new THREE.Vector3();
        this._tmpTargetQuat = new THREE.Quaternion();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpColor = new THREE.Color();
    }

    start() {
        // Силуэт грузового дрона (ориентация -Z вперёд)
        const geo = new THREE.ConeGeometry(0.65, 1.8, 4);
        geo.rotateX(-Math.PI * 0.5);
        geo.scale(1.3, 0.45, 1.0);

        const mat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.3,
            metalness: 0.6
        });

        this._droneMesh = new THREE.InstancedMesh(geo, mat, this.maxDrones);
        this._droneMesh.castShadow = true;
        this._droneMesh.frustumCulled = false;
        this._droneMesh.count = 0;
        this.transform.add(this._droneMesh);

        if (this.simClock) {
            this.simClock.registerSystem(this);
        }
    }

    tick() {
        // Диспетчеризация новых рейсов на фиксированном тике (каждые 10 тиков = 3 раза/сек)
        this._dispatchTickCounter++;
        if (this._dispatchTickCounter >= 10) {
            this._dispatchTickCounter = 0;
            this._dispatchOrders();
        }
    }

    _dispatchOrders() {
        if (this.drones.length >= this.maxDrones) return;

        const buildings = this.buildingManager.buildings;
        const supplies = [];
        const demands = [];
        const def = BuildingRegistry.get('logistics_station');
        const maxPerStation = def?.maxDrones ?? 4;

        for (const b of buildings.values()) {
            if (b.typeId !== 'logistics_station') continue;

            const sat = this.powerGrid ? this.powerGrid.getSatisfactionForBuilding(b) : 1.0;
            b.powerSatisfaction = sat;
            b.isPowered = sat > 0.001;
            b.isWorking = b.isPowered && b.activeDrones > 0;
            if (!b.isPowered) continue;

            if (b.logisticsMode === 'supply' && b.outputs.size > 0 && b.activeDrones < maxPerStation) {
                supplies.push(b);
            } else if (b.logisticsMode === 'demand' && b.getTotalOutputCount() < def.outputCapacity) {
                demands.push(b);
            }
        }

        if (supplies.length === 0 || demands.length === 0) return;

        for (let i = 0; i < demands.length; i++) {
            const dem = demands[i];
            const space = def.outputCapacity - dem.getTotalOutputCount();
            if (space <= 0) continue;

            for (let j = 0; j < supplies.length; j++) {
                const sup = supplies[j];
                if (sup.id === dem.id || sup.activeDrones >= maxPerStation) continue;

                let chosenItem = null;
                if (dem.logisticsFilterItemId) {
                    if ((sup.outputs.get(dem.logisticsFilterItemId) ?? 0) > 0) {
                        chosenItem = dem.logisticsFilterItemId;
                    }
                } else {
                    for (const [itemId, cnt] of sup.outputs) {
                        if (cnt > 0 && (!sup.logisticsFilterItemId || sup.logisticsFilterItemId === itemId)) {
                            chosenItem = itemId;
                            break;
                        }
                    }
                }

                if (!chosenItem) continue;

                const count = sup.extractItem(chosenItem, Math.min(DRONE_CARGO_CAP, space));
                if (count <= 0) continue;

                this._launchDrone(sup, dem, chosenItem, count);
                break;
            }
        }
    }

    _launchDrone(fromStation, toStation, itemId, count) {
        const planetPos = this.planet.transform.position;
        const startDir = new THREE.Vector3().subVectors(fromStation.worldPos, planetPos).normalize();
        const endDir = new THREE.Vector3().subVectors(toStation.worldPos, planetPos).normalize();

        const dot = THREE.MathUtils.clamp(startDir.dot(endDir), -1, 1);
        const angle = Math.acos(dot);
        const arcLength = Math.max(4.0, angle * this.planet.radius);

        const startPadR = fromStation.worldPos.distanceTo(planetPos) + 9.35;
        const endPadR = toStation.worldPos.distanceTo(planetPos) + 9.35;

        fromStation.activeDrones++;

        this.drones.push({
            fromStation,
            toStation,
            startDir,
            endDir,
            angle,
            sinAngle: Math.sin(angle),
            startPadR,
            endPadR,
            arcLength,
            phase: 'takeoff', // 'takeoff' -> 'cruise' -> 'landing'
            phaseTimer: 0,
            progress: 0,
            currentR: startPadR,
            quaternion: fromStation.quaternion.clone(),
            isReturning: false,
            itemId,
            count
        });
    }

    _smoothstep(t) {
        const x = THREE.MathUtils.clamp(t, 0, 1);
        return x * x * (3 - 2 * x);
    }

    _slerpDir(startDir, endDir, angle, sinAngle, t, out) {
        if (angle < 1e-4 || sinAngle < 1e-4) {
            return out.copy(startDir);
        }
        const a = Math.sin((1.0 - t) * angle) / sinAngle;
        const b = Math.sin(t * angle) / sinAngle;
        return out
            .set(
                startDir.x * a + endDir.x * b,
                startDir.y * a + endDir.y * b,
                startDir.z * a + endDir.z * b
            )
            .normalize();
    }

    /**
     * Вычисляет целевую крейсерскую высоту над рельефом с учётом упреждения и препятствий.
     */
    _sampleSafeCruiseR(dir, lookaheadDir) {
        const rHere = this.planet.getSurfaceRadiusAt(dir);
        const rAhead = this.planet.getSurfaceRadiusAt(lookaheadDir);
        let maxR = Math.max(rHere, rAhead) + CRUISE_CLEARANCE;

        // Проверка препятствий (построек) прямо под точкой полёта
        const grid = this.buildingManager.grid;
        const cell = grid.directionToCell(dir);
        const b = this.buildingManager.getBuildingAt(cell.cellId);
        if (b) {
            const def = BuildingRegistry.get(b.typeId);
            const bHeight = def?.colliderHeight ?? 2.5;
            maxR = Math.max(maxR, rHere + bHeight + 5.0);
        }

        return maxR;
    }

    _computeFlightQuaternion(dir, nextDir, outQuat) {
        this._tmpForward.subVectors(nextDir, dir);
        if (this._tmpForward.lengthSq() < 1e-8) {
            this._tmpForward.set(0, 0, -1).applyQuaternion(outQuat);
        }
        this._tmpForward.addScaledVector(dir, -this._tmpForward.dot(dir));
        if (this._tmpForward.lengthSq() < 1e-8) {
            this._tmpForward.set(0, 0, -1);
        } else {
            this._tmpForward.normalize();
        }

        this._tmpRight.crossVectors(this._tmpForward, dir).normalize();
        this._tmpBasis.makeBasis(this._tmpRight, dir, this._tmpForward.clone().negate());
        return outQuat.setFromRotationMatrix(this._tmpBasis);
    }

    update(deltaTime) {
        if (!this._droneMesh) return;

        const simScale = (this.simClock && !this.simClock.isPaused) ? this.simClock.timeScale : 0;
        const dt = Math.min(deltaTime, 0.05) * simScale;
        const planetPos = this.planet.transform.position;

        // 1. Обновляем плавную кинематику всех дронов
        for (let i = this.drones.length - 1; i >= 0; i--) {
            const d = this.drones[i];
            if (dt > 0) {
                this._updateDroneState(d, i, dt);
            }
        }

        // 2. Заполняем InstancedMesh для видимых дронов
        const count = Math.min(this.drones.length, this.maxDrones);
        for (let i = 0; i < count; i++) {
            const d = this.drones[i];

            this._slerpDir(d.startDir, d.endDir, d.angle, d.sinAngle, d.progress, this._tmpDir);
            this._tmpPos.copy(planetPos).addScaledVector(this._tmpDir, d.currentR);

            this._tmpMatrix.compose(this._tmpPos, d.quaternion, this._tmpScale);
            this._droneMesh.setMatrixAt(i, this._tmpMatrix);

            if (d.isReturning) {
                // Пустой дрон возвращается нейтрально-серым
                this._tmpColor.setHex(0x94a3b8);
            } else {
                const itemDef = ItemRegistry.get(d.itemId);
                this._tmpColor.setHex(itemDef ? itemDef.color : 0x8b5cf6);
            }
            this._droneMesh.setColorAt(i, this._tmpColor);
        }

        this._droneMesh.count = count;
        this._droneMesh.instanceMatrix.needsUpdate = true;
        if (this._droneMesh.instanceColor) {
            this._droneMesh.instanceColor.needsUpdate = true;
        }
    }

    _updateDroneState(d, index, dt) {
        this._slerpDir(d.startDir, d.endDir, d.angle, d.sinAngle, d.progress, this._tmpDir);
        const lookT = Math.min(1.0, d.progress + 0.03);
        this._slerpDir(d.startDir, d.endDir, d.angle, d.sinAngle, lookT, this._tmpLookaheadDir);

        if (d.phase === 'takeoff') {
            d.phaseTimer += dt;
            const k = this._smoothstep(d.phaseTimer / TAKEOFF_DURATION);

            // Плавный подъём от площадки до крейсерской высоты над рельефом
            const targetCruiseR = Math.max(d.startPadR + 6.0, this._sampleSafeCruiseR(d.startDir, this._tmpLookaheadDir));
            d.currentR = d.startPadR + (targetCruiseR - d.startPadR) * k;

            // Плавный разворот в сторону целевой башни
            this._computeFlightQuaternion(d.startDir, this._tmpLookaheadDir, this._tmpTargetQuat);
            d.quaternion.slerp(this._tmpTargetQuat, Math.min(1.0, dt * 6.0));

            if (d.phaseTimer >= TAKEOFF_DURATION) {
                d.phase = 'cruise';
                d.phaseTimer = 0;
            }
        } else if (d.phase === 'cruise') {
            const step = (DRONE_SPEED * dt) / Math.max(1.0, d.arcLength);
            d.progress = Math.min(1.0, d.progress + step);

            this._slerpDir(d.startDir, d.endDir, d.angle, d.sinAngle, d.progress, this._tmpDir);
            const nextT = Math.min(1.0, d.progress + 0.03);
            this._slerpDir(d.startDir, d.endDir, d.angle, d.sinAngle, nextT, this._tmpNextDir);

            // Полёт параллельно рельефу с плавным огибанием холмов и построек
            const targetCruiseR = this._sampleSafeCruiseR(this._tmpDir, this._tmpNextDir);
            const blend = 1.0 - Math.exp(-5.5 * dt);
            d.currentR += (targetCruiseR - d.currentR) * blend;

            this._computeFlightQuaternion(this._tmpDir, this._tmpNextDir, this._tmpTargetQuat);
            d.quaternion.slerp(this._tmpTargetQuat, Math.min(1.0, dt * 10.0));

            if (d.progress >= 1.0) {
                d.phase = 'landing';
                d.phaseTimer = 0;
                d.landingStartR = d.currentR;
            }
        } else if (d.phase === 'landing') {
            d.phaseTimer += dt;
            const k = this._smoothstep(d.phaseTimer / LANDING_DURATION);
            d.currentR = d.landingStartR + (d.endPadR - d.landingStartR) * k;

            if (d.phaseTimer >= LANDING_DURATION) {
                if (!d.isReturning) {
                    // Доставили груз -> выгружаем и отправляемся пустыми обратно
                    if (this.buildingManager.buildings.has(d.toStation.cellId)) {
                        d.toStation.insertItem(d.itemId, d.count);
                    }
                    const tmpDir = d.startDir;
                    d.startDir = d.endDir;
                    d.endDir = tmpDir;

                    const tmpPad = d.startPadR;
                    d.startPadR = d.endPadR;
                    d.endPadR = tmpPad;

                    d.isReturning = true;
                    d.progress = 0;
                    d.phase = 'takeoff';
                    d.phaseTimer = 0;
                } else {
                    // Вернулись на родную станцию
                    if (d.fromStation) {
                        d.fromStation.activeDrones = Math.max(0, d.fromStation.activeDrones - 1);
                    }
                    this.drones.splice(index, 1);
                }
            }
        }
    }
}
