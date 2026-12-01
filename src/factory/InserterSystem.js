// src/factory/InserterSystem.js
// Анимированный сортировщик-манипулятор: забирает предмет сзади (+Z),
// плавно разворачивает руку на 180° с видимым грузом в захвате, выкладывает вперёд (-Z)
// и возвращает пустую руку обратно. Вся графика рендерится через InstancedMesh.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';
import { createInserterArmGeometry } from './BuildingModels.js';
import { createIndustrialMetalTexture } from './ProceduralTextures.js';

const DIR_OFFSETS = [
    [ 0,  1],
    [ 1,  0],
    [ 0, -1],
    [-1,  0]
];

const SWING_SPEED = 2.4; // Полуциклов в секунду (при 100% энергии ~0.83 с на полный цикл)

export class InserterSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.grid = options.grid;
        this.buildingManager = options.buildingManager;
        this.powerGrid = options.powerGrid;
        this.simClock = options.simClock;
        this.maxInserters = options.maxInserters ?? 1024;
        this.renderDistance = options.renderDistance ?? 220;

        this._armMesh = null;
        this._heldItemMesh = null;

        this._tmpMatrix = new THREE.Matrix4();
        this._tmpPos = new THREE.Vector3();
        this._tmpUp = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
        this._tmpYawQuat = new THREE.Quaternion();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpClawOffset = new THREE.Vector3();
        this._tmpColor = new THREE.Color();
    }

    start() {
        const armGeo = createInserterArmGeometry();
        const armMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            map: createIndustrialMetalTexture(),
            roughness: 0.45,
            metalness: 0.45
        });

        this._armMesh = new THREE.InstancedMesh(armGeo, armMat, this.maxInserters);
        this._armMesh.castShadow = true;
        this._armMesh.receiveShadow = true;
        this._armMesh.frustumCulled = false;
        this._armMesh.count = 0;
        this.transform.add(this._armMesh);

        const itemGeo = new THREE.BoxGeometry(0.42, 0.32, 0.42);
        const itemMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.35,
            metalness: 0.4
        });

        this._heldItemMesh = new THREE.InstancedMesh(itemGeo, itemMat, this.maxInserters);
        this._heldItemMesh.castShadow = true;
        this._heldItemMesh.frustumCulled = false;
        this._heldItemMesh.count = 0;
        this.transform.add(this._heldItemMesh);

        if (this.simClock) {
            this.simClock.registerSystem(this);
        }
    }

    tick(tickCount, tickDelta) {
        const buildings = this.buildingManager.buildings;

        for (const ins of buildings.values()) {
            if (ins.typeId !== 'inserter') continue;

            // Инициализация состояния манипулятора
            if (!ins.armState) {
                ins.armState = 'idle'; // 'idle' (у +Z) | 'swinging' (+Z -> -Z с грузом) | 'returning' (-Z -> +Z пустой)
                ins.armAngle = Math.PI; // Math.PI = повёрнут назад (+Z), 0 = вперёд (-Z)
                ins.heldItemId = null;
            }

            const sat = this.powerGrid ? this.powerGrid.getSatisfactionForBuilding(ins) : 1.0;
            ins.powerSatisfaction = sat;
            ins.isPowered = sat > 0.001;

            if (!ins.isPowered) {
                ins.isWorking = false;
                continue;
            }

            const rot = ins.rotationIndex & 3;
            const [fDu, fDv] = DIR_OFFSETS[rot];
            const [bDu, bDv] = DIR_OFFSETS[(rot + 2) & 3];

            const backCell = this.grid.getNeighbor(ins.faceId, ins.u, ins.v, bDu, bDv);
            const frontCell = this.grid.getNeighbor(ins.faceId, ins.u, ins.v, fDu, fDv);

            const source = buildings.get(backCell.cellId);
            const target = buildings.get(frontCell.cellId);

            if (ins.armState === 'idle') {
                ins.armAngle = Math.PI;
                if (!source || !target) {
                    ins.isWorking = false;
                    continue;
                }
                const picked = this._tryPickFromSource(ins, source);
                if (picked) {
                    ins.heldItemId = picked;
                    ins.armState = 'swinging';
                    ins.isWorking = true;
                } else {
                    ins.isWorking = false;
                }
            } else if (ins.armState === 'swinging') {
                ins.isWorking = true;
                ins.armAngle = Math.max(0, ins.armAngle - Math.PI * SWING_SPEED * tickDelta * sat);

                if (ins.armAngle <= 0.001) {
                    ins.armAngle = 0;
                    if (target && this._pushToTarget(target, ins.heldItemId)) {
                        ins.heldItemId = null;
                        ins.armState = 'returning';
                    }
                }
            } else if (ins.armState === 'returning') {
                ins.isWorking = true;
                ins.armAngle = Math.min(Math.PI, ins.armAngle + Math.PI * SWING_SPEED * tickDelta * sat);

                if (ins.armAngle >= Math.PI - 0.001) {
                    ins.armAngle = Math.PI;
                    ins.armState = 'idle';
                }
            }
        }
    }

    _tryPickFromSource(inserter, source) {
        const filter = inserter.filterItemId;

        if (source.typeId === 'conveyor') {
            if (!source.beltItems || source.beltItems.length === 0) return null;
            for (let i = 0; i < source.beltItems.length; i++) {
                const itemId = source.beltItems[i].itemId;
                if (!filter || itemId === filter) {
                    source.beltItems.splice(i, 1);
                    return itemId;
                }
            }
            return null;
        }

        if (source.outputs && source.outputs.size > 0) {
            for (const [itemId, count] of source.outputs) {
                if (count > 0 && (!filter || itemId === filter)) {
                    const taken = source.extractItem(itemId, 1);
                    if (taken > 0) return itemId;
                }
            }
        }

        return null;
    }

    _pushToTarget(target, itemId) {
        if (target.typeId === 'conveyor') {
            if (!target.beltItems) target.beltItems = [];
            if (target.beltItems.length >= 3) return false;
            if (target.beltItems.length > 0 && target.beltItems[target.beltItems.length - 1].progress < 0.33) {
                return false;
            }
            target.beltItems.push({ itemId, progress: 0.25 });
            return true;
        }

        if (
            target.typeId === 'smelter' ||
            target.typeId === 'assembler' ||
            target.typeId === 'storage' ||
            target.typeId === 'logistics_station'
        ) {
            return target.insertItem(itemId, 1) > 0;
        }

        return false;
    }

    update() {
        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._armMesh || !this._heldItemMesh) return;

        const maxDistSq = this.renderDistance * this.renderDistance;
        const camPos = camera.position;
        let armCount = 0;
        let itemCount = 0;

        for (const ins of this.buildingManager.buildings.values()) {
            if (ins.typeId !== 'inserter') continue;
            if (ins.worldPos.distanceToSquared(camPos) > maxDistSq) continue;
            if (armCount >= this.maxInserters) break;

            const angle = ins.armAngle ?? Math.PI;
            this._tmpUp.set(0, 1, 0).applyQuaternion(ins.quaternion);
            this._tmpYawQuat.setFromAxisAngle(this._tmpUp, angle);
            this._tmpQuat.copy(this._tmpYawQuat).multiply(ins.quaternion);

            // Позиция шарнира руки на высоте 0.72 м над основанием
            this._tmpPos.copy(ins.worldPos).addScaledVector(this._tmpUp, 0.72);
            this._tmpMatrix.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
            this._armMesh.setMatrixAt(armCount, this._tmpMatrix);
            armCount++;

            // Если манипулятор держит предмет — рисуем его в захвате клешни
            if (ins.heldItemId && itemCount < this.maxInserters) {
                this._tmpClawOffset.set(0, 0.08, -1.42).applyQuaternion(this._tmpQuat);
                this._tmpPos.add(this._tmpClawOffset);
                this._tmpMatrix.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
                this._heldItemMesh.setMatrixAt(itemCount, this._tmpMatrix);

                const def = ItemRegistry.get(ins.heldItemId);
                this._tmpColor.setHex(def ? def.color : 0xffffff);
                this._heldItemMesh.setColorAt(itemCount, this._tmpColor);
                itemCount++;
            }
        }

        this._armMesh.count = armCount;
        this._armMesh.instanceMatrix.needsUpdate = true;

        this._heldItemMesh.count = itemCount;
        this._heldItemMesh.instanceMatrix.needsUpdate = true;
        if (this._heldItemMesh.instanceColor) {
            this._heldItemMesh.instanceColor.needsUpdate = true;
        }
    }
}
