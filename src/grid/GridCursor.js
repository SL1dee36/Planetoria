// src/grid/GridCursor.js
// Компонент визуального курсора строительной сетки и голограммы предпросмотра.
// Поддерживает включение/выключение режима строительства (B) и поворот постройки (R).

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';

export class GridCursor extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.grid = options.grid;
        this.raycaster = options.raycaster;
        this.playerObject = options.playerObject ?? null;
        this.resourceField = options.resourceField ?? null;

        this.isBuildMode = true;
        this.rotationIndex = 0; // 0..3 (по 90° вокруг нормали сферы)
        this.currentHit = null;

        this._cellFrameMesh = null;
        this._ghostGroup = null;
        this._ghostMat = null;
        this._frameMat = null;
        this._debugGridEl = null;

        this._tmpPos = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
    }

    start() {
        this._debugGridEl = document.getElementById('debug-grid');
        this._createVisuals();
    }

    _createVisuals() {
        const size = this.grid.cellSize * 0.94;

        // 1. Контурная рамка ячейки на поверхности
        const frameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size, 0.08, size));
        this._frameMat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
        this._cellFrameMesh = new THREE.LineSegments(frameGeo, this._frameMat);
        this._cellFrameMesh.position.y = 0.12;
        this.transform.add(this._cellFrameMesh);

        // 2. Голограмма предпросмотра здания (основание + стрелка направления выхода -Z)
        this._ghostGroup = new THREE.Group();
        this._ghostMat = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            emissive: 0x0ea5e9,
            emissiveIntensity: 0.45,
            transparent: true,
            opacity: 0.48,
            depthWrite: false
        });

        const bodyGeo = new THREE.BoxGeometry(size * 0.78, 1.3, size * 0.78);
        const bodyMesh = new THREE.Mesh(bodyGeo, this._ghostMat);
        bodyMesh.position.y = 0.7;
        this._ghostGroup.add(bodyMesh);

        // Индикатор направления ("выход" / передняя часть вдоль локальной -Z)
        const arrowGeo = new THREE.ConeGeometry(size * 0.22, size * 0.45, 4);
        arrowGeo.rotateX(-Math.PI * 0.5);
        const arrowMesh = new THREE.Mesh(arrowGeo, this._ghostMat);
        arrowMesh.position.set(0, 1.5, -size * 0.28);
        this._ghostGroup.add(arrowMesh);

        this.transform.add(this._ghostGroup);
    }

    update() {
        const input = this.engine.inputManager;

        // Переключение режима строительства (KeyB)
        if (input.wasKeyJustPressed('KeyB')) {
            this.isBuildMode = !this.isBuildMode;
        }

        // Поворот голограммы на 90° вокруг локальной нормали сферы (KeyR)
        if (this.isBuildMode && input.wasKeyJustPressed('KeyR')) {
            this.rotationIndex = (this.rotationIndex + 1) & 3;
        }

        if (!this.isBuildMode) {
            this.transform.visible = false;
            this.currentHit = null;
            this._updateHUD(null);
            return;
        }

        const camera = this.engine.renderer.camera;
        const refPos = this.playerObject ? this.playerObject.transform.position : camera.position;
        const hit = this.raycaster.cast(camera, input, refPos);
        this.currentHit = hit;

        if (!hit) {
            this.transform.visible = false;
            this._updateHUD(null);
            return;
        }

        this.transform.visible = true;
        this.grid.getCellTransform(
            hit.cell.faceId,
            hit.cell.u,
            hit.cell.v,
            this.rotationIndex,
            this._tmpPos,
            this._tmpQuat
        );

        this.transform.position.copy(this._tmpPos);
        this.transform.quaternion.copy(this._tmpQuat);

        // Цвет валидности: голубой — в радиусе строительства, красный — слишком далеко
        const colorHex = hit.inRange ? 0x38bdf8 : 0xef4444;
        const emissiveHex = hit.inRange ? 0x0ea5e9 : 0x991b1b;
        this._ghostMat.color.setHex(colorHex);
        this._ghostMat.emissive.setHex(emissiveHex);
        this._frameMat.color.setHex(colorHex);

        this._updateHUD(hit);
    }

    _updateHUD(hit) {
        if (!this._debugGridEl) return;
        if (!this.isBuildMode) {
            this._debugGridEl.textContent = 'Сетка: выкл (B — включить)';
            return;
        }
        if (!hit) {
            this._debugGridEl.textContent = 'Сетка: наведите на планету';
            return;
        }
        const cellText = this.grid.formatCell(hit.cell);
        const rangeText = hit.inRange ? 'OK' : 'Далеко';
        let resText = '';
        if (this.resourceField) {
            const dep = this.resourceField.getDepositAt(hit.cell.cellId);
            if (dep) {
                const item = ItemRegistry.get(dep.itemId);
                resText = ` | Жила: ${item ? item.name : dep.itemId} (${dep.amount})`;
            }
        }
        this._debugGridEl.textContent =
            `Ячейка: ${cellText} | Поворот: ${this.rotationIndex * 90}° | Дист: ${hit.distance.toFixed(1)} м (${rangeText})${resText}`;
    }
}
