// src/grid/GridCursor.js
// Курсор строительной сетки, голограмма предпросмотра, размещение/снос построек
// и ручное взаимодействие с машинами (хотбар 1-4, ЛКМ/ПКМ, R, B, E, F).

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';
import { BuildingRegistry, HOTBAR_BUILDINGS } from '../data/BuildingRegistry.js';
import { RecipeRegistry } from '../data/RecipeRegistry.js';
import { createBuildingGeometry } from '../factory/BuildingModels.js';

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
        this.buildingManager = options.buildingManager ?? null;
        this.inventory = options.inventory ?? null;
        this.inventoryUI = options.inventoryUI ?? null;

        this.isBuildMode = true;
        this.selectedSlot = 0; // Индекс в HOTBAR_BUILDINGS
        this.rotationIndex = 0; // 0..3 (кратно 90° вокруг нормали сферы)
        this.currentHit = null;
        this._lastDraggedBeltCell = null;

        this._cellFrameMesh = null;
        this._ghostGroup = null;
        this._ghostBodyMesh = null;
        this._ghostGeometries = new Map();
        this._ghostMat = null;
        this._frameMat = null;

        this._debugGridEl = null;
        this._debugInvEl = null;
        this._debugBuildingEl = null;
        this._hotbarSlots = [];

        this._tmpPos = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
    }

    start() {
        this._debugGridEl = document.getElementById('debug-grid');
        this._debugInvEl = document.getElementById('debug-inv');
        this._debugBuildingEl = document.getElementById('debug-building');
        this._initHotbarDOM();
        this._createVisuals();
        this._refreshHotbarUI();
    }

    _initHotbarDOM() {
        const container = document.getElementById('hotbar');
        if (!container) return;
        container.innerHTML = '';
        this._hotbarSlots = [];

        for (let i = 0; i < HOTBAR_BUILDINGS.length; i++) {
            const def = BuildingRegistry.get(HOTBAR_BUILDINGS[i]);
            const keyLabel = (i === 9) ? '0' : String(i + 1);
            const slot = document.createElement('div');
            slot.className = 'hotbar-slot';
            slot.innerHTML = `<span class="key">${keyLabel}</span><span class="name">${def.name}</span>`;
            container.appendChild(slot);
            this._hotbarSlots.push(slot);
        }
    }

    _refreshHotbarUI() {
        for (let i = 0; i < this._hotbarSlots.length; i++) {
            this._hotbarSlots[i].classList.toggle('active', i === this.selectedSlot);
        }
        if (this._ghostBodyMesh) {
            const typeId = HOTBAR_BUILDINGS[this.selectedSlot];
            const geo = this._ghostGeometries.get(typeId);
            if (geo) this._ghostBodyMesh.geometry = geo;
        }
    }

    _createVisuals() {
        const size = this.grid.cellSize * 0.94;

        const frameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size, 0.08, size));
        this._frameMat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
        this._cellFrameMesh = new THREE.LineSegments(frameGeo, this._frameMat);
        this._cellFrameMesh.position.y = 0.12;
        this.transform.add(this._cellFrameMesh);

        this._ghostGroup = new THREE.Group();
        this._ghostMat = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            emissive: 0x0ea5e9,
            emissiveIntensity: 0.45,
            transparent: true,
            opacity: 0.48,
            depthWrite: false
        });

        for (const typeId of HOTBAR_BUILDINGS) {
            this._ghostGeometries.set(typeId, createBuildingGeometry(typeId));
        }

        const initialGeo = this._ghostGeometries.get(HOTBAR_BUILDINGS[this.selectedSlot]);
        this._ghostBodyMesh = new THREE.Mesh(initialGeo, this._ghostMat);
        this._ghostGroup.add(this._ghostBodyMesh);

        const arrowGeo = new THREE.ConeGeometry(size * 0.2, size * 0.42, 4);
        arrowGeo.rotateX(-Math.PI * 0.5);
        const arrowMesh = new THREE.Mesh(arrowGeo, this._ghostMat);
        arrowMesh.position.set(0, 1.0, -size * 0.52);
        this._ghostGroup.add(arrowMesh);

        this.transform.add(this._ghostGroup);
    }

    /**
     * Переключает строительный контекст на новую активную планету при межпланетном перелёте.
     */
    setPlanetContext(ctx) {
        if (!ctx) return;
        this.grid = ctx.grid;
        this.raycaster = ctx.raycaster;
        this.resourceField = ctx.resourceField;
        this.buildingManager = ctx.buildingManager;
        if (this.inventoryUI) {
            this.inventoryUI.powerGrid = ctx.powerGrid;
            if (this.inventoryUI.isOpen) {
                this.inventoryUI.close();
            }
        }
        this.currentHit = null;
        this._lastDraggedBeltCell = null;
    }

    update() {
        const input = this.engine.inputManager;

        // Переключение режима строительства (B)
        if (input.wasKeyJustPressed('KeyB')) {
            this.isBuildMode = !this.isBuildMode;
        }

        // Выбор здания в хотбаре (1..9, 0 или колесо мыши)
        for (let i = 0; i < HOTBAR_BUILDINGS.length; i++) {
            const code = (i === 9) ? 'Digit0' : `Digit${i + 1}`;
            if (input.wasKeyJustPressed(code)) {
                this.selectedSlot = i;
                this._refreshHotbarUI();
            }
        }
        const scroll = input.getScrollDelta();
        if (scroll !== 0 && input.isPointerLocked()) {
            const len = HOTBAR_BUILDINGS.length;
            this.selectedSlot = (this.selectedSlot + Math.sign(scroll) + len) % len;
            this._refreshHotbarUI();
        }

        // Поворот голограммы на 90° (R)
        if (this.isBuildMode && input.wasKeyJustPressed('KeyR')) {
            this.rotationIndex = (this.rotationIndex + 1) & 3;
        }

        const camera = this.engine.renderer.camera;
        const refPos = this.playerObject ? this.playerObject.transform.position : camera.position;

        // Сначала проверяем наведение на 3D-корпус существующего здания, затем — на поверхность планеты
        const rayBuilding = this.buildingManager ? this.buildingManager.raycastBuilding(camera, 42.0) : null;
        const hit = this.raycaster.cast(camera, input, refPos);
        this.currentHit = hit;

        const hoveredBuilding = rayBuilding ?? ((hit && this.buildingManager)
            ? this.buildingManager.getBuildingAt(hit.cell.cellId)
            : null);

        const canInteract = hoveredBuilding && (
            rayBuilding
                ? rayBuilding.worldPos.distanceTo(refPos) <= this.raycaster.maxDistance
                : hit?.inRange
        );
        this.hoveredBuilding = canInteract ? hoveredBuilding : null;

        // Взаимодействие со зданием (E — открыть инспектор здания, G — сменить рецепт)
        if (canInteract && input.isPointerLocked()) {
            if (input.wasKeyJustPressed('KeyE')) {
                if (this.inventoryUI) {
                    this.inventoryUI.open(hoveredBuilding);
                } else {
                    this._interactWithBuilding(hoveredBuilding);
                }
            }
            if (input.wasKeyJustPressed('KeyG')) {
                hoveredBuilding.cycleRecipe();
            }
        }

        if (!this.isBuildMode || (!hit && !hoveredBuilding)) {
            this.transform.visible = false;
            this._updateHUD(hit, hoveredBuilding, false);
            return;
        }

        const activeCell = hoveredBuilding
            ? { faceId: hoveredBuilding.faceId, u: hoveredBuilding.u, v: hoveredBuilding.v, cellId: hoveredBuilding.cellId }
            : hit.cell;
        const inRange = hoveredBuilding ? canInteract : hit.inRange;

        this.transform.visible = true;
        this.grid.getCellTransform(
            activeCell.faceId,
            activeCell.u,
            activeCell.v,
            hoveredBuilding ? hoveredBuilding.rotationIndex : this.rotationIndex,
            this._tmpPos,
            this._tmpQuat
        );
        this.transform.position.copy(this._tmpPos);
        this.transform.quaternion.copy(this._tmpQuat);

        const selectedTypeId = HOTBAR_BUILDINGS[this.selectedSlot];
        const canPlaceHere = inRange && this.buildingManager
            ? this.buildingManager.canPlace(selectedTypeId, activeCell.cellId)
            : inRange;

        // Скрываем объёмную голограмму, если наводим на уже построенное здание (показываем только рамку)
        this._ghostGroup.visible = !hoveredBuilding;

        const colorHex = canPlaceHere ? 0x38bdf8 : 0xef4444;
        const emissiveHex = canPlaceHere ? 0x0ea5e9 : 0x991b1b;
        this._ghostMat.color.setHex(colorHex);
        this._ghostMat.emissive.setHex(emissiveHex);
        this._frameMat.color.setHex(hoveredBuilding ? 0xfacc15 : colorHex);

        // Строительство (ЛКМ) и снос (ПКМ)
        if (input.isPointerLocked() && this.buildingManager && inRange) {
            if (selectedTypeId === 'conveyor' && input.isMouseButtonDown(0)) {
                this._handleConveyorDragBuild(activeCell, canPlaceHere);
            } else {
                this._lastDraggedBeltCell = null;
                if (input.wasMouseButtonJustPressed(0) && canPlaceHere) {
                    this.buildingManager.placeBuilding(selectedTypeId, activeCell, this.rotationIndex);
                }
            }
            if (input.wasMouseButtonJustPressed(2) && hoveredBuilding) {
                this.buildingManager.removeBuilding(hoveredBuilding.cellId);
            }
        } else {
            this._lastDraggedBeltCell = null;
        }

        this._updateHUD(hit, hoveredBuilding, canPlaceHere);
    }

    /**
     * Непрерывная протяжка конвейеров с автоматическим поворотом предыдущего сегмента
     * в сторону следующего шага (как в Factorio / DSP).
     */
    _handleConveyorDragBuild(activeCell, canPlaceHere) {
        if (this._lastDraggedBeltCell && this._lastDraggedBeltCell.cellId === activeCell.cellId) {
            return;
        }

        let targetRot = this.rotationIndex;

        if (this._lastDraggedBeltCell) {
            const prev = this._lastDraggedBeltCell;
            const dirOffsets = [[0, 1], [1, 0], [0, -1], [-1, 0]];
            for (let r = 0; r < 4; r++) {
                const n = this.grid.getNeighbor(prev.faceId, prev.u, prev.v, dirOffsets[r][0], dirOffsets[r][1]);
                if (n.cellId === activeCell.cellId) {
                    targetRot = r;
                    this.rotationIndex = r;
                    this.buildingManager.setBuildingRotation(prev.cellId, r);
                    break;
                }
            }
        }

        if (canPlaceHere) {
            this.buildingManager.placeBuilding('conveyor', activeCell, targetRot);
            this._lastDraggedBeltCell = { ...activeCell };
        }
    }

    _interactWithBuilding(building) {
        if (!this.inventory) return;

        // 1. Забираем всю готовую продукцию с выхода здания
        for (const [itemId, count] of [...building.outputs.entries()]) {
            const taken = building.extractItem(itemId, count);
            if (taken > 0) this.inventory.add(itemId, taken);
        }

        // 2. Если это плавильня или сборщик — догружаем нужные ресурсы из инвентаря
        if (building.recipeId) {
            const recipe = RecipeRegistry.get(building.recipeId);
            if (recipe) {
                for (let i = 0; i < recipe.inputs.length; i++) {
                    const req = recipe.inputs[i];
                    const have = this.inventory.getCount(req.itemId);
                    if (have > 0) {
                        const toInsert = Math.min(have, 10);
                        const accepted = building.insertItem(req.itemId, toInsert);
                        if (accepted > 0) this.inventory.remove(req.itemId, accepted);
                    }
                }
            }
        }
    }

    _formatBuffer(map) {
        if (map.size === 0) return '—';
        const parts = [];
        for (const [itemId, count] of map) {
            const item = ItemRegistry.get(itemId);
            parts.push(`${item ? item.name : itemId}: ${count}`);
        }
        return parts.join(', ');
    }

    _updateHUD(hit, hoveredBuilding) {
        if (this._debugInvEl && this.inventory) {
            this._debugInvEl.textContent = `Инвентарь: ${this.inventory.formatSummary()}`;
        }

        if (this._debugBuildingEl) {
            if (hoveredBuilding) {
                const def = BuildingRegistry.get(hoveredBuilding.typeId);
                const recipe = hoveredBuilding.recipeId ? RecipeRegistry.get(hoveredBuilding.recipeId) : null;
                const recipeStr = recipe ? ` | Рецепт (F): ${recipe.name}` : '';
                const prog = hoveredBuilding.isWorking ? `${hoveredBuilding.getProgressPercent()}%` : 'ожидание';
                this._debugBuildingEl.textContent =
                    `Здание: ${def.name}${recipeStr} | [${prog}] | Вход: ${this._formatBuffer(hoveredBuilding.inputs)} | Выход (E): ${this._formatBuffer(hoveredBuilding.outputs)}`;
            } else {
                this._debugBuildingEl.textContent = '';
            }
        }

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
