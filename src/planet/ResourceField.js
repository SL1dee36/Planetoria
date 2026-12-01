// src/planet/ResourceField.js
// Генерация и хранение ресурсных жил (руда, уголь, камень) на сферической сетке.
// Отрисовка всех видимых жил выполняется одним draw call через THREE.InstancedMesh.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';

const PATCH_RESOURCE_TYPES = ['iron_ore', 'copper_ore', 'coal', 'stone'];

export class ResourceField extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet;
        this.grid = options.grid;
        this.seed = options.seed ?? 7731;
        this.patchCount = options.patchCount ?? 260;
        this.renderDistance = options.renderDistance ?? 320;
        this.maxVisibleInstances = options.maxVisibleInstances ?? 2048;

        /** @type {Map<number, Object>} cellId -> deposit */
        this.deposits = new Map();
        this._depositList = [];

        this._instancedMesh = null;
        this._lastUpdatePos = new THREE.Vector3(Infinity, Infinity, Infinity);
        this._dirty = true;

        this._tmpMatrix = new THREE.Matrix4();
        this._tmpPos = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
        this._tmpScale = new THREE.Vector3();
        this._tmpDir = new THREE.Vector3();
        this._tmpColor = new THREE.Color();
    }

    start() {
        this._generatePatches();
        this._createInstancedMesh();
    }

    update() {
        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._instancedMesh) return;

        // Обновляем инстансы только при смещении камеры > 12 м или при изменении жил
        if (!this._dirty && camera.position.distanceToSquared(this._lastUpdatePos) < 144) {
            return;
        }

        this._lastUpdatePos.copy(camera.position);
        this._dirty = false;
        this._rebuildVisibleInstances(camera.position);
    }

    /**
     * Возвращает жилу в заданной ячейке или null.
     * @param {number} cellId
     */
    getDepositAt(cellId) {
        return this.deposits.get(cellId) ?? null;
    }

    /**
     * Добывает указанное количество ресурса из ячейки. Возвращает фактически добытое количество.
     * @param {number} cellId
     * @param {number} requested
     * @returns {number}
     */
    extractFrom(cellId, requested = 1) {
        const dep = this.deposits.get(cellId);
        if (!dep || dep.amount <= 0) return 0;

        const taken = Math.min(dep.amount, requested);
        dep.amount -= taken;

        if (dep.amount <= 0) {
            this.deposits.delete(cellId);
            const idx = this._depositList.indexOf(dep);
            if (idx !== -1) this._depositList.splice(idx, 1);
            this._dirty = true;
        }

        return taken;
    }

    _createPrng(seed) {
        let s = seed >>> 0;
        return () => {
            s += 0x6D2B79F5;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    _generatePatches() {
        const rand = this._createPrng(this.seed);

        // 1. Гарантированные стартовые жилы в окрестности северного полюса (точка спавна)
        const starterDirs = [
            { itemId: 'iron_ore',   dir: new THREE.Vector3( 0.012, 1,  0.004).normalize(), radiusCells: 2 },
            { itemId: 'copper_ore', dir: new THREE.Vector3(-0.011, 1,  0.008).normalize(), radiusCells: 2 },
            { itemId: 'coal',       dir: new THREE.Vector3( 0.005, 1, -0.013).normalize(), radiusCells: 2 },
            { itemId: 'stone',      dir: new THREE.Vector3(-0.009, 1, -0.010).normalize(), radiusCells: 1 }
        ];

        for (let i = 0; i < starterDirs.length; i++) {
            const s = starterDirs[i];
            const centerCell = this.grid.directionToCell(s.dir);
            this._spawnPatch(centerCell, s.itemId, s.radiusCells, 15000, rand);
        }

        // 2. Случайные месторождения по всей поверхности планеты
        for (let i = 0; i < this.patchCount; i++) {
            const theta = rand() * Math.PI * 2;
            const phi = Math.acos(2 * rand() - 1);
            this._tmpDir.set(
                Math.sin(phi) * Math.cos(theta),
                Math.sin(phi) * Math.sin(theta),
                Math.cos(phi)
            );

            const centerCell = this.grid.directionToCell(this._tmpDir);
            const itemId = PATCH_RESOURCE_TYPES[Math.floor(rand() * PATCH_RESOURCE_TYPES.length)];
            const radiusCells = 1 + Math.floor(rand() * 3); // 1..3 ячейки радиус
            const baseAmount = 8000 + Math.floor(rand() * 22000);

            this._spawnPatch(centerCell, itemId, radiusCells, baseAmount, rand);
        }
    }

    _spawnPatch(centerCell, itemId, radiusCells, baseAmount, rand) {
        for (let dv = -radiusCells; dv <= radiusCells; dv++) {
            for (let du = -radiusCells; du <= radiusCells; du++) {
                // Скруглённая форма пятна
                if (du * du + dv * dv > radiusCells * radiusCells + 0.5) continue;

                const cell = this.grid.getNeighbor(centerCell.faceId, centerCell.u, centerCell.v, du, dv);
                if (this.deposits.has(cell.cellId)) continue;

                const pos = new THREE.Vector3();
                const quat = new THREE.Quaternion();
                this.grid.getCellTransform(cell.faceId, cell.u, cell.v, Math.floor(rand() * 4), pos, quat);

                const distFactor = 1.0 - (Math.sqrt(du * du + dv * dv) / (radiusCells + 1)) * 0.5;
                const amount = Math.max(500, Math.round(baseAmount * distFactor * (0.85 + rand() * 0.3)));

                const deposit = {
                    cellId: cell.cellId,
                    faceId: cell.faceId,
                    u: cell.u,
                    v: cell.v,
                    itemId,
                    amount,
                    worldPos: pos,
                    quaternion: quat,
                    scale: 0.75 + rand() * 0.45
                };

                this.deposits.set(cell.cellId, deposit);
                this._depositList.push(deposit);
            }
        }
    }

    _createInstancedMesh() {
        // Низкополигональный кристаллический выход руды
        const geo = new THREE.DodecahedronGeometry(0.95, 0);
        geo.scale(1.15, 0.52, 1.15);
        geo.translate(0, 0.2, 0);

        const mat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.55,
            metalness: 0.35
        });

        this._instancedMesh = new THREE.InstancedMesh(geo, mat, this.maxVisibleInstances);
        this._instancedMesh.castShadow = true;
        this._instancedMesh.receiveShadow = true;
        this._instancedMesh.frustumCulled = false; // Видимость фильтруется по дистанции до камеры
        this._instancedMesh.count = 0;

        this.transform.add(this._instancedMesh);
    }

    _rebuildVisibleInstances(camPos) {
        const maxDistSq = this.renderDistance * this.renderDistance;
        let count = 0;

        for (let i = 0; i < this._depositList.length; i++) {
            if (count >= this.maxVisibleInstances) break;

            const dep = this._depositList[i];
            if (dep.worldPos.distanceToSquared(camPos) > maxDistSq) continue;

            this._tmpScale.setScalar(dep.scale);
            this._tmpMatrix.compose(dep.worldPos, dep.quaternion, this._tmpScale);
            this._instancedMesh.setMatrixAt(count, this._tmpMatrix);

            const itemDef = ItemRegistry.get(dep.itemId);
            this._tmpColor.setHex(itemDef ? itemDef.color : 0xffffff);
            this._instancedMesh.setColorAt(count, this._tmpColor);

            count++;
        }

        this._instancedMesh.count = count;
        this._instancedMesh.instanceMatrix.needsUpdate = true;
        if (this._instancedMesh.instanceColor) {
            this._instancedMesh.instanceColor.needsUpdate = true;
        }
    }
}
