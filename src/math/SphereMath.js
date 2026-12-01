// src/math/SphereMath.js
// Математические утилиты для Cube-Sphere и локальных ортонормированных базисов на сфере.

import * as THREE from 'three';

// 6 граней куба: локальные оси (normal, axisU, axisV)
// Порядок: +X, -X, +Y, -Y, +Z, -Z
export const CUBE_FACES = [
    { id: 0, name: '+X', normal: new THREE.Vector3( 1,  0,  0), axisU: new THREE.Vector3( 0,  0, -1), axisV: new THREE.Vector3( 0,  1,  0) },
    { id: 1, name: '-X', normal: new THREE.Vector3(-1,  0,  0), axisU: new THREE.Vector3( 0,  0,  1), axisV: new THREE.Vector3( 0,  1,  0) },
    { id: 2, name: '+Y', normal: new THREE.Vector3( 0,  1,  0), axisU: new THREE.Vector3( 1,  0,  0), axisV: new THREE.Vector3( 0,  0, -1) },
    { id: 3, name: '-Y', normal: new THREE.Vector3( 0, -1,  0), axisU: new THREE.Vector3( 1,  0,  0), axisV: new THREE.Vector3( 0,  0,  1) },
    { id: 4, name: '+Z', normal: new THREE.Vector3( 0,  0,  1), axisU: new THREE.Vector3( 1,  0,  0), axisV: new THREE.Vector3( 0,  1,  0) },
    { id: 5, name: '-Z', normal: new THREE.Vector3( 0,  0, -1), axisU: new THREE.Vector3(-1,  0,  0), axisV: new THREE.Vector3( 0,  1,  0) }
];

const _tmpDeltaQuat = new THREE.Quaternion();
const _tmpCurrentUp = new THREE.Vector3();
const _localUp = new THREE.Vector3(0, 1, 0);

/**
 * Проецирует точку на поверхности единичного куба (x, y, z в [-1, 1])
 * на единичную сферу с минимизацией угловых и площадных искажений на углах граней.
 * @param {THREE.Vector3} cubePos
 * @param {THREE.Vector3} out
 * @returns {THREE.Vector3}
 */
export function cubePointToSphereDir(cubePos, out = new THREE.Vector3()) {
    const x = cubePos.x;
    const y = cubePos.y;
    const z = cubePos.z;
    const x2 = x * x;
    const y2 = y * y;
    const z2 = z * z;

    out.set(
        x * Math.sqrt(Math.max(0, 1 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3)),
        y * Math.sqrt(Math.max(0, 1 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3)),
        z * Math.sqrt(Math.max(0, 1 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3))
    );

    return out.normalize();
}

/**
 * Выравнивает локальную ось +Y кватерниона `currentQuat` по направлению `targetUp`
 * через кратчайший поворот (без gimbal lock на полюсах).
 * @param {THREE.Quaternion} currentQuat
 * @param {THREE.Vector3} targetUp - Нормализованный вектор "вверх" от центра планеты.
 * @param {number} slerpFactor - Коэффициент сглаживания (1.0 = мгновенное выравнивание).
 */
export function alignQuaternionToUp(currentQuat, targetUp, slerpFactor = 1.0) {
    _tmpCurrentUp.copy(_localUp).applyQuaternion(currentQuat).normalize();
    _tmpDeltaQuat.setFromUnitVectors(_tmpCurrentUp, targetUp);

    if (slerpFactor >= 1.0) {
        currentQuat.premultiply(_tmpDeltaQuat).normalize();
    } else {
        const targetQuat = _tmpDeltaQuat.clone().multiply(currentQuat).normalize();
        currentQuat.slerp(targetQuat, slerpFactor);
    }
}

/**
 * Вычисляет географические координаты (широта/долгота в градусах) по единичному направлению.
 */
export function directionToLatLon(dir) {
    const lat = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) * (180 / Math.PI);
    const lon = Math.atan2(dir.z, dir.x) * (180 / Math.PI);
    return { lat, lon };
}
