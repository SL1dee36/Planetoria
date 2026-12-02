// src/grid/SphericalGrid.js
// Топология сферической строительной сетки на базе Equiangular Cube-Sphere.
// Обеспечивает взаимно-однозначное O(1) преобразование WorldPos <-> (faceId, u, v),
// расчёт локального трансформа ячейки на поверхности и поиск 4 соседей (включая стыки граней).

import * as THREE from 'three';
import { CUBE_FACES } from '../math/SphereMath.js';

const QUARTER_PI = Math.PI * 0.25;
const INV_QUARTER_PI = 1.0 / QUARTER_PI;

export class SphericalGrid {
    /**
     * @param {Planet} planet - Ссылка на компонент планеты.
     * @param {number} gridSize - Число ячеек по каждой оси одной грани куба (например, 24).
     */
    constructor(planet, gridSize = 24) {
        this.planet = planet;
        this.gridSize = gridSize;

        // Примерный размер ячейки на экваторе в метрах
        this.cellSize = (planet.radius * Math.PI * 0.5) / gridSize;

        this._tmpDir = new THREE.Vector3();
        this._tmpNorth = new THREE.Vector3();
        this._tmpRight = new THREE.Vector3();
        this._tmpBasis = new THREE.Matrix4();
        this._tmpRotQuat = new THREE.Quaternion();
    }

    /**
     * Упаковывает координаты ячейки в уникальное целое число (без строковых аллокаций).
     * Поддерживает gridSize до 16384 (3 бит faceId + 14 бит u + 14 бит v = 31 бит).
     */
    packCellId(faceId, u, v) {
        return faceId * 268435456 + u * 16384 + v;
    }

    /**
     * Распаковывает числовой cellId обратно в { faceId, u, v }.
     */
    unpackCellId(cellId) {
        const faceId = Math.floor(cellId / 268435456);
        const rem = cellId - faceId * 268435456;
        const u = Math.floor(rem / 16384);
        const v = rem - u * 16384;
        return { faceId, u, v };
    }

    /**
     * Форматирует ключ ячейки для отладки.
     */
    formatCell(cell) {
        return `${CUBE_FACES[cell.faceId].name} [${cell.u}, ${cell.v}]`;
    }

    /**
     * Преобразует мировую позицию в координаты ячейки { faceId, u, v, cellId }.
     * @param {THREE.Vector3} worldPos
     */
    worldPosToCell(worldPos) {
        this._tmpDir.subVectors(worldPos, this.planet.transform.position).normalize();
        return this.directionToCell(this._tmpDir);
    }

    /**
     * Преобразует единичное направление от центра планеты в ячейку сетки.
     * @param {THREE.Vector3} unitDir
     */
    directionToCell(unitDir) {
        const ax = Math.abs(unitDir.x);
        const ay = Math.abs(unitDir.y);
        const az = Math.abs(unitDir.z);

        let faceId = 0;
        let dominant = ax;

        if (ax >= ay && ax >= az) {
            faceId = unitDir.x >= 0 ? 0 : 1;
            dominant = ax;
        } else if (ay >= ax && ay >= az) {
            faceId = unitDir.y >= 0 ? 2 : 3;
            dominant = ay;
        } else {
            faceId = unitDir.z >= 0 ? 4 : 5;
            dominant = az;
        }

        const face = CUBE_FACES[faceId];
        const invDom = dominant > 1e-6 ? 1.0 / dominant : 1.0;

        // Проекция на плоскость грани единичного куба [-1, 1]
        const cubeU = unitDir.dot(face.axisU) * invDom;
        const cubeV = unitDir.dot(face.axisV) * invDom;

        // Обратное Equiangular-преобразование в [0, 1]
        const normU = (Math.atan(cubeU) * INV_QUARTER_PI + 1.0) * 0.5;
        const normV = (Math.atan(cubeV) * INV_QUARTER_PI + 1.0) * 0.5;

        const u = THREE.MathUtils.clamp(Math.floor(normU * this.gridSize), 0, this.gridSize - 1);
        const v = THREE.MathUtils.clamp(Math.floor(normV * this.gridSize), 0, this.gridSize - 1);

        return {
            faceId,
            u,
            v,
            cellId: this.packCellId(faceId, u, v)
        };
    }

    /**
     * Возвращает единичное направление центра ячейки (faceId, u, v) на сфере.
     */
    cellToSphereDir(faceId, u, v, out = new THREE.Vector3()) {
        const face = CUBE_FACES[faceId];
        const normU = ((u + 0.5) / this.gridSize) * 2.0 - 1.0;
        const normV = ((v + 0.5) / this.gridSize) * 2.0 - 1.0;

        const cubeU = Math.tan(normU * QUARTER_PI);
        const cubeV = Math.tan(normV * QUARTER_PI);

        return out
            .copy(face.normal)
            .addScaledVector(face.axisU, cubeU)
            .addScaledVector(face.axisV, cubeV)
            .normalize();
    }

    /**
     * Вычисляет мировую позицию на поверхности планеты и кватернион ориентации
     * (локальный +Y = нормаль сферы, локальный -Z = направление постройки с учётом rotationIndex 0..3).
     * @param {number} faceId
     * @param {number} u
     * @param {number} v
     * @param {number} rotationIndex - Поворот 0..3 (кратно 90°).
     * @param {THREE.Vector3} outPos
     * @param {THREE.Quaternion} outQuat
     */
    getCellTransform(faceId, u, v, rotationIndex = 0, outPos = new THREE.Vector3(), outQuat = new THREE.Quaternion()) {
        const face = CUBE_FACES[faceId];
        const dir = this.cellToSphereDir(faceId, u, v, this._tmpDir);
        const surfaceR = this.planet.getSurfaceRadiusAt(dir);

        outPos.copy(this.planet.transform.position).addScaledVector(dir, surfaceR);

        // Ортонормированный базис: +Y = dir (нормаль сферы), -Z = локальный север грани
        this._tmpNorth.copy(face.axisV).addScaledVector(dir, -face.axisV.dot(dir)).normalize();
        this._tmpRight.crossVectors(this._tmpNorth, dir).normalize();
        // Пересчитываем forward (-Z), чтобы базис был строго ортогональным
        this._tmpNorth.crossVectors(dir, this._tmpRight).normalize();

        // В матрице Three.js: col0 = +X (right), col1 = +Y (up), col2 = +Z (-forward)
        this._tmpBasis.makeBasis(
            this._tmpRight,
            dir,
            this._tmpNorth.clone().negate()
        );
        outQuat.setFromRotationMatrix(this._tmpBasis);

        if (rotationIndex !== 0) {
            this._tmpRotQuat.setFromAxisAngle(dir, -rotationIndex * (Math.PI * 0.5));
            outQuat.premultiply(this._tmpRotQuat).normalize();
        }

        return { position: outPos, quaternion: outQuat };
    }

    /**
     * Возвращает соседа ячейки в локальном направлении (du, dv), корректно обрабатывая
     * переходы через рёбра между 6 гранями Cube-Sphere.
     */
    getNeighbor(faceId, u, v, du, dv) {
        const nu = u + du;
        const nv = v + dv;

        if (nu >= 0 && nu < this.gridSize && nv >= 0 && nv < this.gridSize) {
            return {
                faceId,
                u: nu,
                v: nv,
                cellId: this.packCellId(faceId, nu, nv)
            };
        }

        // Выход за пределы грани: вычисляем направление чуть за границей и проецируем на соседнюю грань
        const face = CUBE_FACES[faceId];
        const normU = ((nu + 0.5) / this.gridSize) * 2.0 - 1.0;
        const normV = ((nv + 0.5) / this.gridSize) * 2.0 - 1.0;

        this._tmpDir
            .copy(face.normal)
            .addScaledVector(face.axisU, Math.tan(normU * QUARTER_PI))
            .addScaledVector(face.axisV, Math.tan(normV * QUARTER_PI))
            .normalize();

        return this.directionToCell(this._tmpDir);
    }
}
