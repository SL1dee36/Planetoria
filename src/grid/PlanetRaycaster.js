// src/grid/PlanetRaycaster.js
// Raycast по видимым чанкам Marching Cubes планеты и определение активной ячейки сетки.

import * as THREE from 'three';

export class PlanetRaycaster {
    /**
     * @param {Planet} planet
     * @param {SphericalGrid} grid
     * @param {number} maxDistance - Максимальная дистанция взаимодействия от игрока/камеры.
     */
    constructor(planet, grid, maxDistance = 42.0) {
        this.planet = planet;
        this.grid = grid;
        this.maxDistance = maxDistance;

        this._raycaster = new THREE.Raycaster();
        this._ndc = new THREE.Vector2(0, 0);
    }

    /**
     * Выполняет raycast от камеры к поверхности планеты.
     * @param {THREE.Camera} camera
     * @param {InputManager} inputManager
     * @param {THREE.Vector3} originRefPos - Позиция игрока для проверки дальности строительства.
     * @returns {{ point: THREE.Vector3, cell: Object, distance: number, inRange: boolean } | null}
     */
    cast(camera, inputManager, originRefPos) {
        if (inputManager.isPointerLocked()) {
            this._ndc.set(0, 0);
        } else {
            this._ndc.copy(inputManager.mousePos);
        }

        this._raycaster.setFromCamera(this._ndc, camera);
        const targets = this.planet.getRaycastTargets();
        if (targets.length === 0) return null;

        const hits = this._raycaster.intersectObjects(targets, false);
        if (hits.length === 0) return null;

        const hit = hits[0];
        const distFromPlayer = originRefPos ? hit.point.distanceTo(originRefPos) : hit.distance;
        const cell = this.grid.worldPosToCell(hit.point);

        return {
            point: hit.point,
            cell,
            distance: distFromPlayer,
            inRange: distFromPlayer <= this.maxDistance
        };
    }
}
