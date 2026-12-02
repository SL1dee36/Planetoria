// src/factory/BuildingManager.js
// Менеджер построек на планете: размещение, снос, симуляция на тике (30 TPS)
// и пакетный рендер всех зданий через THREE.InstancedMesh.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { BUILDINGS, BuildingRegistry } from '../data/BuildingRegistry.js';
import { BuildingInstance } from './BuildingInstance.js';
import { createBuildingGeometry } from './BuildingModels.js';
import { computeHorizonData, isAboveHorizon } from '../math/SphereMath.js';
import {
    createIndustrialMetalTexture,
    createConveyorBeltTexture,
    createSolarCellTexture
} from './ProceduralTextures.js';

export class BuildingManager extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.grid = options.grid;
        this.resourceField = options.resourceField;
        this.simClock = options.simClock;
        this.powerGrid = options.powerGrid ?? null;
        this.renderDistance = options.renderDistance ?? 350;
        this.maxInstancesPerType = options.maxInstancesPerType ?? 1024;

        /** @type {Map<number, BuildingInstance>} cellId -> BuildingInstance */
        this.buildings = new Map();
        this._nextId = 1;
        this._simContext = { resourceField: this.resourceField, powerSatisfaction: 1.0 };

        /** @type {Map<string, THREE.InstancedMesh>} */
        this._meshesByType = new Map();
        this._portMesh = null;
        this._minerDrillMesh = null;
        this._smelterGlowMesh = null;
        this._glowPhase = 0;

        this._dirty = true;
        this._isFarHidden = false;
        this._lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
        this._tmpCamDir = new THREE.Vector3();
        this._tmpMatrix = new THREE.Matrix4();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpDrillPos = new THREE.Vector3();
        this._tmpDrillQuat = new THREE.Quaternion();
        this._tmpSpinQuat = new THREE.Quaternion();
        this._tmpRayOrigin = new THREE.Vector3();
        this._tmpRayDir = new THREE.Vector3();
        this._tmpToCenter = new THREE.Vector3();
        this._tmpBackDir = new THREE.Vector3();
        this._tmpFrontDir = new THREE.Vector3();
        this._tmpBackPos = new THREE.Vector3();
        this._tmpFrontPos = new THREE.Vector3();
        this._tmpFwd = new THREE.Vector3();
        this._tmpRight = new THREE.Vector3();
        this._tmpUp = new THREE.Vector3();
        this._tmpBasis = new THREE.Matrix4();
        this._typeCounts = new Map();
    }

    start() {
        this._createInstancedMeshes();
        if (this.simClock) {
            this.simClock.registerSystem(this);
        }
    }

    /**
     * Вызывается SimulationClock на фиксированном тике (30 TPS).
     */
    tick() {
        for (const building of this.buildings.values()) {
            this._simContext.powerSatisfaction = this.powerGrid
                ? this.powerGrid.getSatisfactionForBuilding(building)
                : 1.0;
            building.tick(this._simContext);
        }
    }

    update(deltaTime) {
        const dt = Math.min(deltaTime, 0.05);
        const simActive = !this.simClock || !this.simClock.isPaused;
        const scale = this.simClock ? this.simClock.timeScale : 1.0;

        // Анимация движения текстуры конвейерной ленты
        if (this._conveyorTexture && simActive) {
            this._conveyorTexture.offset.y = (this._conveyorTexture.offset.y - dt * 0.9 * scale) % 1.0;
        }

        const camera = this.engine?.renderer?.camera;
        if (!camera) return;

        // Ранний выход для дальних планет (экономим CPU/GPU, когда камера на другой планете)
        const planet = this.grid.planet;
        const planetPos = planet.transform.position;
        const { camDist, horizonCos } = computeHorizonData(camera.position, planetPos, planet.radius, 0.08, this._tmpCamDir);
        if (camDist > planet.radius + this.renderDistance + 220.0) {
            if (!this._isFarHidden) {
                this._isFarHidden = true;
                for (const mesh of this._meshesByType.values()) mesh.count = 0;
                if (this._portMesh) this._portMesh.count = 0;
                if (this._minerDrillMesh) this._minerDrillMesh.count = 0;
                if (this._smelterGlowMesh) this._smelterGlowMesh.count = 0;
            }
            return;
        }
        if (this._isFarHidden) {
            this._isFarHidden = false;
            this._dirty = true;
        }

        // Анимация вращения режущих коронок работающих буров и пульсация топок плавилен
        if (this._minerDrillMesh) {
            this._updateMinerDrills(camera.position, simActive ? dt * scale : 0);
        }
        if (this._smelterGlowMesh) {
            this._updateSmelterGlows(camera.position, simActive ? dt * scale : 0);
        }

        if (!this._dirty && camera.position.distanceToSquared(this._lastCamPos) < 144) {
            return;
        }

        this._lastCamPos.copy(camera.position);
        this._dirty = false;
        this._rebuildVisibleInstances(camera.position, planetPos, horizonCos);
    }

    _updateMinerDrills(camPos, dt) {
        const maxDistSq = this.renderDistance * this.renderDistance;
        let count = 0;

        for (const b of this.buildings.values()) {
            if (b.typeId !== 'miner') continue;
            if (b.worldPos.distanceToSquared(camPos) > maxDistSq) continue;
            if (count >= this.maxInstancesPerType) break;

            if (b.drillAngle === undefined) b.drillAngle = 0;
            if (b.isWorking && dt > 0) {
                b.drillAngle += dt * 7.5 * (b.powerSatisfaction ?? 1.0);
            }

            const plunge = b.isWorking ? Math.sin(b.drillAngle * 1.6) * 0.09 : 0;
            this._tmpUp.set(0, 1, 0).applyQuaternion(b.quaternion);
            this._tmpDrillPos.copy(b.worldPos).addScaledVector(this._tmpUp, plunge);

            this._tmpSpinQuat.setFromAxisAngle(this._tmpUp, b.drillAngle);
            this._tmpDrillQuat.copy(this._tmpSpinQuat).multiply(b.quaternion);

            this._tmpScale.set(1, 1, 1);
            this._tmpMatrix.compose(this._tmpDrillPos, this._tmpDrillQuat, this._tmpScale);
            this._minerDrillMesh.setMatrixAt(count, this._tmpMatrix);
            count++;
        }

        this._minerDrillMesh.count = count;
        this._minerDrillMesh.instanceMatrix.needsUpdate = true;
    }

    _updateSmelterGlows(camPos, dt) {
        this._glowPhase += dt * 5.0;
        const pulse = 0.92 + Math.sin(this._glowPhase) * 0.12;
        const maxDistSq = this.renderDistance * this.renderDistance;
        let count = 0;

        for (const b of this.buildings.values()) {
            if (b.typeId !== 'smelter' || !b.isWorking) continue;
            if (b.worldPos.distanceToSquared(camPos) > maxDistSq) continue;
            if (count >= this.maxInstancesPerType) break;

            this._tmpUp.set(0, 1, 0).applyQuaternion(b.quaternion);
            this._tmpDrillPos.copy(b.worldPos).addScaledVector(this._tmpUp, 1.75);
            this._tmpScale.set(1.02, pulse, 1.0);
            this._tmpMatrix.compose(this._tmpDrillPos, b.quaternion, this._tmpScale);
            this._smelterGlowMesh.setMatrixAt(count, this._tmpMatrix);
            count++;
        }

        this._smelterGlowMesh.count = count;
        this._smelterGlowMesh.instanceMatrix.needsUpdate = true;
    }

    getBuildingAt(cellId) {
        return this.buildings.get(cellId) ?? null;
    }

    /**
     * Быстрый raycast по сферам/цилиндрам построек от камеры в пределах maxDist,
     * чтобы наведение на корпус здания работало даже если за ним виден террейн другой ячейки.
     * @param {THREE.Camera} camera
     * @param {number} maxDist
     * @returns {BuildingInstance | null}
     */
    raycastBuilding(camera, maxDist = 42.0) {
        camera.getWorldPosition(this._tmpRayOrigin);
        camera.getWorldDirection(this._tmpRayDir);

        let best = null;
        let bestDist = maxDist;

        for (const building of this.buildings.values()) {
            const def = BuildingRegistry.get(building.typeId);
            const isBelt = building.typeId === 'conveyor';
            const radius = isBelt ? 0.6 : (def?.colliderRadius > 0 ? def.colliderRadius : 1.1);
            const height = isBelt ? 0.45 : (def?.colliderHeight ?? 1.2);

            // Центр объёма здания приподнят на половину высоты по нормали
            this._tmpToCenter.set(0, 1, 0).applyQuaternion(building.quaternion);
            this._tmpToCenter.multiplyScalar(height * 0.5).add(building.worldPos).sub(this._tmpRayOrigin);

            const proj = this._tmpToCenter.dot(this._tmpRayDir);
            if (proj < 0 || proj > bestDist) continue;

            const perpDistSq = this._tmpToCenter.lengthSq() - proj * proj;
            const hitR = isBelt ? 0.65 : Math.max(radius, height * 0.55);
            if (perpDistSq <= hitR * hitR) {
                bestDist = proj;
                best = building;
            }
        }

        return best;
    }

    /**
     * Проверяет, можно ли построить здание данного типа в ячейке cellId.
     */
    canPlace(typeId, cellId) {
        if (this.buildings.has(cellId)) return false;

        const def = BuildingRegistry.get(typeId);
        if (!def) return false;

        if (def.requiresDeposit) {
            const deposit = this.resourceField?.getDepositAt(cellId);
            if (!deposit || deposit.amount <= 0) return false;
        }

        return true;
    }

    /**
     * Обновляет поворот существующего здания (используется при авто-стыковке конвейеров).
     */
    setBuildingRotation(cellId, rotationIndex) {
        const building = this.buildings.get(cellId);
        if (!building) return;

        building.rotationIndex = rotationIndex & 3;
        this.grid.getCellTransform(
            building.faceId,
            building.u,
            building.v,
            building.rotationIndex,
            building.worldPos,
            building.quaternion
        );
        this._updateConveyorShapesAround(building.faceId, building.u, building.v);
        this._dirty = true;
    }

    /**
     * Размещает здание на ячейке сетки. Возвращает созданный BuildingInstance или null.
     */
    placeBuilding(typeId, cell, rotationIndex = 0) {
        if (!this.canPlace(typeId, cell.cellId)) return null;

        const worldPos = new THREE.Vector3();
        const quaternion = new THREE.Quaternion();
        this.grid.getCellTransform(cell.faceId, cell.u, cell.v, rotationIndex, worldPos, quaternion);

        const instance = new BuildingInstance({
            id: this._nextId++,
            typeId,
            cellId: cell.cellId,
            faceId: cell.faceId,
            u: cell.u,
            v: cell.v,
            rotationIndex,
            worldPos,
            quaternion
        });

        this.buildings.set(cell.cellId, instance);
        this._updateConveyorShapesAround(cell.faceId, cell.u, cell.v);
        if (this.powerGrid) this.powerGrid.markDirty();
        this._dirty = true;
        return instance;
    }

    /**
     * Сносит здание в ячейке cellId. Возвращает удалённый BuildingInstance или null.
     */
    removeBuilding(cellId) {
        const existing = this.buildings.get(cellId);
        if (!existing) return null;

        this.buildings.delete(cellId);
        this._updateConveyorShapesAround(existing.faceId, existing.u, existing.v);
        if (this.powerGrid) this.powerGrid.markDirty();
        this._dirty = true;
        return existing;
    }

    /**
     * Определяет форму конвейера (прямой / поворот слева / поворот справа)
     * в зависимости от входящих в него соседних конвейеров/портов.
     */
    _updateConveyorShapesAround(faceId, u, v) {
        const dirOffsets = [[0, 1], [1, 0], [0, -1], [-1, 0]];

        for (let dv = -1; dv <= 1; dv++) {
            for (let du = -1; du <= 1; du++) {
                const cell = this.grid.getNeighbor(faceId, u, v, du, dv);
                const belt = this.buildings.get(cell.cellId);
                if (!belt || belt.typeId !== 'conveyor') continue;

                const rot = belt.rotationIndex & 3;
                const [backDu, backDv] = dirOffsets[(rot + 2) & 3];
                const [leftDu, leftDv] = dirOffsets[(rot + 3) & 3];
                const [rightDu, rightDv] = dirOffsets[(rot + 1) & 3];

                const feedsIntoMe = (nDu, nDv, expectedRot) => {
                    const nCell = this.grid.getNeighbor(belt.faceId, belt.u, belt.v, nDu, nDv);
                    const nB = this.buildings.get(nCell.cellId);
                    return nB && (nB.rotationIndex & 3) === expectedRot && nB.typeId !== 'storage';
                };

                const hasBack = feedsIntoMe(backDu, backDv, rot);
                const hasLeft = feedsIntoMe(leftDu, leftDv, (rot + 1) & 3);
                const hasRight = feedsIntoMe(rightDu, rightDv, (rot + 3) & 3);

                if (!hasBack && hasLeft && !hasRight) {
                    belt.conveyorShape = 'conveyor_left';
                } else if (!hasBack && hasRight && !hasLeft) {
                    belt.conveyorShape = 'conveyor_right';
                } else {
                    belt.conveyorShape = 'conveyor';
                }

                this._applyConveyorSlopeTransform(belt);
            }
        }
    }

    /**
     * Наклоняет конвейер точно по уклону рельефа между входным (+Z) и выходным (-Z)
     * краями ячейки, устраняя «ступеньки» на подъёмах и спусках.
     */
    _applyConveyorSlopeTransform(belt) {
        const planet = this.grid.planet;
        const planetPos = planet.transform.position;
        const halfLen = this.grid.cellSize * 0.5;

        // Базовый сферический трансформ ячейки
        this.grid.getCellTransform(
            belt.faceId,
            belt.u,
            belt.v,
            belt.rotationIndex,
            belt.worldPos,
            belt.quaternion
        );

        this._tmpFwd.set(0, 0, -1).applyQuaternion(belt.quaternion);
        this._tmpUp.set(0, 1, 0).applyQuaternion(belt.quaternion);

        if ((belt.conveyorShape ?? 'conveyor') === 'conveyor') {
            // Замеряем точную высоту поверхности на входе (+Z) и выходе (-Z) сегмента
            this._tmpBackPos.copy(belt.worldPos).addScaledVector(this._tmpFwd, -halfLen);
            this._tmpBackDir.subVectors(this._tmpBackPos, planetPos).normalize();
            const backR = planet.getSurfaceRadiusAt(this._tmpBackDir);
            this._tmpBackPos.copy(planetPos).addScaledVector(this._tmpBackDir, backR);

            this._tmpFrontPos.copy(belt.worldPos).addScaledVector(this._tmpFwd, halfLen);
            this._tmpFrontDir.subVectors(this._tmpFrontPos, planetPos).normalize();
            const frontR = planet.getSurfaceRadiusAt(this._tmpFrontDir);
            this._tmpFrontPos.copy(planetPos).addScaledVector(this._tmpFrontDir, frontR);

            // Центр сегмента — ровно посередине между входом и выходом
            belt.worldPos.addVectors(this._tmpBackPos, this._tmpFrontPos).multiplyScalar(0.5);

            // Вектор вдоль уклона и масштабирование длины под гипотенузу склона
            this._tmpFwd.subVectors(this._tmpFrontPos, this._tmpBackPos);
            const segLen = this._tmpFwd.length();
            if (segLen > 0.1) {
                this._tmpFwd.divideScalar(segLen);
                this._tmpRight.crossVectors(this._tmpFwd, this._tmpUp).normalize();
                this._tmpUp.crossVectors(this._tmpRight, this._tmpFwd).normalize();

                this._tmpBasis.makeBasis(
                    this._tmpRight,
                    this._tmpUp,
                    this._tmpFwd.clone().negate()
                );
                belt.quaternion.setFromRotationMatrix(this._tmpBasis);
                belt.slopeScaleZ = segLen / this.grid.cellSize;
            } else {
                belt.slopeScaleZ = 1.0;
            }
        } else {
            // Для угловых сегментов выравниваем нормаль +Y по локальному градиенту поверхности
            const localX = belt.worldPos.x - planetPos.x;
            const localY = belt.worldPos.y - planetPos.y;
            const localZ = belt.worldPos.z - planetPos.z;
            const eps = 1.2;
            const nx = planet.sampleSDF(localX + eps, localY, localZ) - planet.sampleSDF(localX - eps, localY, localZ);
            const ny = planet.sampleSDF(localX, localY + eps, localZ) - planet.sampleSDF(localX, localY - eps, localZ);
            const nz = planet.sampleSDF(localX, localY, localZ + eps) - planet.sampleSDF(localX, localY, localZ - eps);
            this._tmpUp.set(nx, ny, nz).normalize();

            this._tmpFwd.addScaledVector(this._tmpUp, -this._tmpFwd.dot(this._tmpUp)).normalize();
            this._tmpRight.crossVectors(this._tmpFwd, this._tmpUp).normalize();
            this._tmpBasis.makeBasis(this._tmpRight, this._tmpUp, this._tmpFwd.clone().negate());
            belt.quaternion.setFromRotationMatrix(this._tmpBasis);
            belt.slopeScaleZ = 1.0;
        }
    }

    _createInstancedMeshes() {
        this._metalTexture = createIndustrialMetalTexture();
        this._conveyorTexture = createConveyorBeltTexture();
        this._solarTexture = createSolarCellTexture();

        const visualKeys = [
            ...Object.keys(BUILDINGS),
            'conveyor_left',
            'conveyor_right',
            'conveyor_belt',
            'conveyor_left_belt',
            'conveyor_right_belt',
            'solar_panel_cells'
        ];

        for (const key of visualKeys) {
            const geo = createBuildingGeometry(key);

            const isBeltSurface = key.endsWith('_belt');
            const isSolarCells = key === 'solar_panel_cells';

            const mat = new THREE.MeshStandardMaterial({
                color: 0xffffff,
                vertexColors: true,
                map: isBeltSurface
                    ? this._conveyorTexture
                    : (isSolarCells ? this._solarTexture : this._metalTexture),
                roughness: isBeltSurface ? 0.72 : (isSolarCells ? 0.2 : 0.48),
                metalness: isBeltSurface ? 0.15 : (isSolarCells ? 0.6 : 0.42)
            });

            const instanced = new THREE.InstancedMesh(geo, mat, this.maxInstancesPerType);
            instanced.castShadow = !isBeltSurface && !isSolarCells;
            instanced.receiveShadow = true;
            instanced.frustumCulled = false;
            instanced.count = 0;

            this._meshesByType.set(key, instanced);
            this._typeCounts.set(key, 0);
            this.transform.add(instanced);
        }

        // Общий индикатор выходного порта (-Z) на стандартной высоте 0.8 м
        const portGeo = new THREE.ConeGeometry(0.28, 0.6, 4);
        portGeo.rotateX(-Math.PI * 0.5);
        portGeo.translate(0, 0.85, -1.55);

        const portMat = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            emissive: 0x0284c7,
            emissiveIntensity: 0.5,
            roughness: 0.3
        });

        this._portMesh = new THREE.InstancedMesh(portGeo, portMat, this.maxInstancesPerType * 2);
        this._portMesh.frustumCulled = false;
        this._portMesh.count = 0;
        this.transform.add(this._portMesh);

        // Вращающиеся режущие коронки буров (отдельный InstancedMesh)
        const drillGeo = createBuildingGeometry('miner_drill');
        const drillMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            map: this._metalTexture,
            roughness: 0.4,
            metalness: 0.55
        });
        this._minerDrillMesh = new THREE.InstancedMesh(drillGeo, drillMat, this.maxInstancesPerType);
        this._minerDrillMesh.castShadow = true;
        this._minerDrillMesh.receiveShadow = true;
        this._minerDrillMesh.frustumCulled = false;
        this._minerDrillMesh.count = 0;
        this.transform.add(this._minerDrillMesh);

        // Светящееся раскалённое ядро топки работающих плавилен
        const glowGeo = new THREE.BoxGeometry(2.48, 0.56, 0.96);
        const glowMat = new THREE.MeshStandardMaterial({
            color: 0xffaa33,
            emissive: 0xff5500,
            emissiveIntensity: 1.8,
            roughness: 0.2
        });
        this._smelterGlowMesh = new THREE.InstancedMesh(glowGeo, glowMat, this.maxInstancesPerType);
        this._smelterGlowMesh.frustumCulled = false;
        this._smelterGlowMesh.count = 0;
        this.transform.add(this._smelterGlowMesh);
    }

    _rebuildVisibleInstances(camPos, planetPos, horizonCos) {
        const maxDistSq = this.renderDistance * this.renderDistance;

        for (const typeId of this._typeCounts.keys()) {
            this._typeCounts.set(typeId, 0);
        }
        let portCount = 0;

        for (const building of this.buildings.values()) {
            if (building.worldPos.distanceToSquared(camPos) > maxDistSq) continue;
            if (!isAboveHorizon(building.worldPos, planetPos, this._tmpCamDir, horizonCos)) continue;

            const meshKey = building.typeId === 'conveyor'
                ? (building.conveyorShape ?? 'conveyor')
                : building.typeId;
            const mesh = this._meshesByType.get(meshKey);
            if (!mesh) continue;

            const idx = this._typeCounts.get(meshKey);
            if (idx >= this.maxInstancesPerType) continue;

            const sz = building.typeId === 'conveyor' ? (building.slopeScaleZ ?? 1.0) : 1.0;
            this._tmpScale.set(1, 1, sz);
            this._tmpMatrix.compose(building.worldPos, building.quaternion, this._tmpScale);
            mesh.setMatrixAt(idx, this._tmpMatrix);
            this._typeCounts.set(meshKey, idx + 1);

            // Отдельный текстурированный слой для полотна конвейера и фотоэлементов солнечной панели
            let overlayKey = null;
            if (building.typeId === 'conveyor') {
                overlayKey = `${meshKey}_belt`;
            } else if (building.typeId === 'solar_panel') {
                overlayKey = 'solar_panel_cells';
            }

            if (overlayKey) {
                const overlayMesh = this._meshesByType.get(overlayKey);
                const overlayIdx = this._typeCounts.get(overlayKey);
                if (overlayMesh && overlayIdx < this.maxInstancesPerType) {
                    overlayMesh.setMatrixAt(overlayIdx, this._tmpMatrix);
                    this._typeCounts.set(overlayKey, overlayIdx + 1);
                }
            }

            // Выходной порт рисуется только для производственных машин и бура
            const hasPort = building.typeId === 'miner' || building.typeId === 'smelter' || building.typeId === 'assembler';
            if (hasPort && portCount < this._portMesh.instanceMatrix.count) {
                this._portMesh.setMatrixAt(portCount, this._tmpMatrix);
                portCount++;
            }
        }

        for (const [typeId, mesh] of this._meshesByType) {
            mesh.count = this._typeCounts.get(typeId);
            mesh.instanceMatrix.needsUpdate = true;
        }

        this._portMesh.count = portCount;
        this._portMesh.instanceMatrix.needsUpdate = true;
    }
}
