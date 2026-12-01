// src/factory/BuildingManager.js
// Менеджер построек на планете: размещение, снос, симуляция на тике (30 TPS)
// и пакетный рендер всех зданий через THREE.InstancedMesh.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { BUILDINGS, BuildingRegistry } from '../data/BuildingRegistry.js';
import { BuildingInstance } from './BuildingInstance.js';
import { createBuildingGeometry } from './BuildingModels.js';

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

        this._dirty = true;
        this._lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
        this._tmpMatrix = new THREE.Matrix4();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpRayOrigin = new THREE.Vector3();
        this._tmpRayDir = new THREE.Vector3();
        this._tmpToCenter = new THREE.Vector3();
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

    update() {
        const camera = this.engine?.renderer?.camera;
        if (!camera) return;

        if (!this._dirty && camera.position.distanceToSquared(this._lastCamPos) < 144) {
            return;
        }

        this._lastCamPos.copy(camera.position);
        this._dirty = false;
        this._rebuildVisibleInstances(camera.position);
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
            }
        }
    }

    _createInstancedMeshes() {
        const visualKeys = [...Object.keys(BUILDINGS), 'conveyor_left', 'conveyor_right'];
        for (const key of visualKeys) {
            const def = BUILDINGS[key] ?? BUILDINGS.conveyor;
            const geo = createBuildingGeometry(key);

            const mat = new THREE.MeshStandardMaterial({
                color: def.color,
                roughness: 0.45,
                metalness: 0.35
            });

            const instanced = new THREE.InstancedMesh(geo, mat, this.maxInstancesPerType);
            instanced.castShadow = true;
            instanced.receiveShadow = true;
            instanced.frustumCulled = false;
            instanced.count = 0;

            this._meshesByType.set(key, instanced);
            this._typeCounts.set(key, 0);
            this.transform.add(instanced);
        }

        // Общий индикатор выходного порта (-Z) для всех построек
        const portGeo = new THREE.ConeGeometry(0.32, 0.7, 4);
        portGeo.rotateX(-Math.PI * 0.5);
        portGeo.translate(0, 0.7, -1.25);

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
    }

    _rebuildVisibleInstances(camPos) {
        const maxDistSq = this.renderDistance * this.renderDistance;

        for (const typeId of this._typeCounts.keys()) {
            this._typeCounts.set(typeId, 0);
        }
        let portCount = 0;

        for (const building of this.buildings.values()) {
            if (building.worldPos.distanceToSquared(camPos) > maxDistSq) continue;

            const meshKey = building.typeId === 'conveyor'
                ? (building.conveyorShape ?? 'conveyor')
                : building.typeId;
            const mesh = this._meshesByType.get(meshKey);
            if (!mesh) continue;

            const idx = this._typeCounts.get(meshKey);
            if (idx >= this.maxInstancesPerType) continue;

            this._tmpMatrix.compose(building.worldPos, building.quaternion, this._tmpScale);
            mesh.setMatrixAt(idx, this._tmpMatrix);
            this._typeCounts.set(meshKey, idx + 1);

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
