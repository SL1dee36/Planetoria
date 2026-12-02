// src/factory/ConveyorSystem.js
// Логика движения предметов по сферическим конвейерам (30 TPS) и пакетный рендер
// через THREE.InstancedMesh (без создания GameObject на каждый предмет).

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';
import { computeHorizonData, isAboveHorizon } from '../math/SphereMath.js';

// Смещения (du, dv) в локальной сетке грани для rotationIndex 0, 1, 2, 3 (направление -Z)
const DIR_OFFSETS = [
    [ 0,  1], // 0: Север (+V)
    [ 1,  0], // 1: Восток (+U)
    [ 0, -1], // 2: Юг (-V)
    [-1,  0]  // 3: Запад (-U)
];

const BELT_SPEED_PER_TICK = 0.035; // ~1.05 ячейки/сек при 30 TPS
const ITEM_MIN_SPACING = 0.33;     // До 3 предметов на 1 сегменте конвейера
const MAX_ITEMS_PER_BELT = 3;

export class ConveyorSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.grid = options.grid;
        this.buildingManager = options.buildingManager;
        this.simClock = options.simClock;
        this.renderDistance = options.renderDistance ?? 220;
        this.maxRenderedItems = options.maxRenderedItems ?? 4096;

        this._itemMesh = null;
        this._tmpMatrix = new THREE.Matrix4();
        this._tmpPos = new THREE.Vector3();
        this._tmpForward = new THREE.Vector3();
        this._tmpRight = new THREE.Vector3();
        this._tmpUp = new THREE.Vector3();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpColor = new THREE.Color();
    }

    start() {
        const geo = new THREE.BoxGeometry(0.46, 0.34, 0.46);
        const mat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.35,
            metalness: 0.4
        });

        this._itemMesh = new THREE.InstancedMesh(geo, mat, this.maxRenderedItems);
        this._itemMesh.castShadow = true;
        this._itemMesh.receiveShadow = true;
        this._itemMesh.frustumCulled = false;
        this._itemMesh.count = 0;
        this.transform.add(this._itemMesh);

        if (this.simClock) {
            this.simClock.registerSystem(this);
        }
    }

    /**
     * Один логический тик движения предметов по конвейерам (30 TPS).
     */
    tick() {
        const buildings = this.buildingManager.buildings;

        // 1. Выгрузка из выходных портов производственных зданий (-Z) и Demand-станций на конвейер
        for (const building of buildings.values()) {
            if (building.typeId === 'conveyor' || building.typeId === 'storage' || building.outputs.size === 0) continue;
            if ((building.typeId === 'logistics_station' || building.typeId === 'interplanetary_tower') && building.logisticsMode !== 'demand') continue;

            const [du, dv] = DIR_OFFSETS[building.rotationIndex & 3];
            const frontCell = this.grid.getNeighbor(building.faceId, building.u, building.v, du, dv);
            const target = buildings.get(frontCell.cellId);

            if (target && target.typeId === 'conveyor') {
                this._tryPushBuildingOutputToBelt(building, target);
            }
        }

        // 2. Продвижение предметов по всем конвейерам и передача на следующий сегмент / в здание
        for (const belt of buildings.values()) {
            if (belt.typeId !== 'conveyor' || !belt.beltItems || belt.beltItems.length === 0) continue;

            const items = belt.beltItems;
            const [du, dv] = DIR_OFFSETS[belt.rotationIndex & 3];
            const frontCell = this.grid.getNeighbor(belt.faceId, belt.u, belt.v, du, dv);
            const nextBuilding = buildings.get(frontCell.cellId);

            // Двигаем с головы (индекс 0 — самый ближний к выходу)
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                const maxAllowed = i === 0 ? 1.0 : items[i - 1].progress - ITEM_MIN_SPACING;
                item.progress = Math.min(maxAllowed, item.progress + BELT_SPEED_PER_TICK);
            }

            // Пытаемся передать головной предмет дальше
            if (items.length > 0 && items[0].progress >= 0.96) {
                const head = items[0];
                let transferred = false;

                if (nextBuilding) {
                    if (nextBuilding.typeId === 'conveyor') {
                        transferred = this._canAcceptBeltItem(nextBuilding);
                        if (transferred) {
                            this._pushBeltItem(nextBuilding, head.itemId, 0.02);
                        }
                    } else if (
                        nextBuilding.typeId === 'smelter' ||
                        nextBuilding.typeId === 'assembler' ||
                        nextBuilding.typeId === 'storage' ||
                        nextBuilding.typeId === 'logistics_station' ||
                        nextBuilding.typeId === 'interplanetary_tower'
                    ) {
                        const accepted = nextBuilding.insertItem(head.itemId, 1);
                        transferred = accepted > 0;
                    }
                }

                if (transferred) {
                    items.shift();
                } else {
                    head.progress = 0.96;
                }
            }
        }
    }

    _tryPushBuildingOutputToBelt(building, belt) {
        if (!this._canAcceptBeltItem(belt)) return;

        for (const [itemId, count] of building.outputs) {
            if (count > 0) {
                const taken = building.extractItem(itemId, 1);
                if (taken > 0) {
                    this._pushBeltItem(belt, itemId, 0.05);
                    return;
                }
            }
        }
    }

    _canAcceptBeltItem(belt) {
        if (!belt.beltItems) belt.beltItems = [];
        if (belt.beltItems.length >= MAX_ITEMS_PER_BELT) return false;
        if (belt.beltItems.length === 0) return true;
        const tail = belt.beltItems[belt.beltItems.length - 1];
        return tail.progress >= ITEM_MIN_SPACING;
    }

    _pushBeltItem(belt, itemId, startProgress) {
        if (!belt.beltItems) belt.beltItems = [];
        belt.beltItems.push({ itemId, progress: startProgress });
    }

    update() {
        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._itemMesh) return;

        const planet = this.grid.planet;
        const planetPos = planet.transform.position;
        if (!this._tmpCamDir) this._tmpCamDir = new THREE.Vector3();
        const { camDist, horizonCos } = computeHorizonData(camera.position, planetPos, planet.radius, 0.06, this._tmpCamDir);
        if (camDist > planet.radius + this.renderDistance + 180.0) {
            if (this._itemMesh.count !== 0) this._itemMesh.count = 0;
            return;
        }

        const maxDistSq = this.renderDistance * this.renderDistance;
        const camPos = camera.position;
        let count = 0;

        for (const belt of this.buildingManager.buildings.values()) {
            if (belt.typeId !== 'conveyor' || !belt.beltItems || belt.beltItems.length === 0) continue;
            if (belt.worldPos.distanceToSquared(camPos) > maxDistSq) continue;
            if (!isAboveHorizon(belt.worldPos, planetPos, this._tmpCamDir, horizonCos)) continue;

            // Локальный базис конвейера: -Z (вперёд), +X (вправо), +Y (вверх)
            this._tmpForward.set(0, 0, -1).applyQuaternion(belt.quaternion);
            this._tmpRight.set(1, 0, 0).applyQuaternion(belt.quaternion);
            this._tmpUp.set(0, 1, 0).applyQuaternion(belt.quaternion);

            const shape = belt.conveyorShape ?? 'conveyor';

            for (let i = 0; i < belt.beltItems.length; i++) {
                if (count >= this.maxRenderedItems) break;

                const item = belt.beltItems[i];
                let fwdOffset = 0;
                let rightOffset = 0;

                if (shape === 'conveyor_left') {
                    // Движение по плавной 90°-дуге (пивот -1.58, -1.58, радиус 1.58)
                    const a = item.progress * Math.PI * 0.5;
                    rightOffset = -1.58 + 1.58 * Math.sin(a);
                    fwdOffset = 1.58 - 1.58 * Math.cos(a);
                } else if (shape === 'conveyor_right') {
                    const a = item.progress * Math.PI * 0.5;
                    rightOffset = 1.58 - 1.58 * Math.sin(a);
                    fwdOffset = 1.58 - 1.58 * Math.cos(a);
                } else {
                    fwdOffset = (item.progress - 0.5) * 2.8;
                }

                this._tmpPos
                    .copy(belt.worldPos)
                    .addScaledVector(this._tmpForward, fwdOffset)
                    .addScaledVector(this._tmpRight, rightOffset)
                    .addScaledVector(this._tmpUp, 0.90);

                this._tmpMatrix.compose(this._tmpPos, belt.quaternion, this._tmpScale);
                this._itemMesh.setMatrixAt(count, this._tmpMatrix);

                const def = ItemRegistry.get(item.itemId);
                this._tmpColor.setHex(def ? def.color : 0xffffff);
                this._itemMesh.setColorAt(count, this._tmpColor);
                count++;
            }
        }

        this._itemMesh.count = count;
        this._itemMesh.instanceMatrix.needsUpdate = true;
        if (this._itemMesh.instanceColor) {
            this._itemMesh.instanceColor.needsUpdate = true;
        }
    }
}
