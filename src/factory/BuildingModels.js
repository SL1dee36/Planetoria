// src/factory/BuildingModels.js
// Генератор составных 3D-моделей построек (merged BufferGeometry) для InstancedMesh.
// Каждая модель ориентирована так, что +Y — вверх от поверхности, -Z — выходной порт.

import * as THREE from 'three';

/**
 * Объединяет массив неиндексированных/индексированных BufferGeometry в один BufferGeometry
 * (с поддержкой position и normal) для рендера через один InstancedMesh.
 * @param {THREE.BufferGeometry[]} geometries
 * @returns {THREE.BufferGeometry}
 */
export function mergeBufferGeometries(geometries) {
    const nonIndexed = geometries.map((g) => (g.index ? g.toNonIndexed() : g));

    let totalVerts = 0;
    for (let i = 0; i < nonIndexed.length; i++) {
        totalVerts += nonIndexed[i].attributes.position.count;
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);

    let offset = 0;
    for (let i = 0; i < nonIndexed.length; i++) {
        const g = nonIndexed[i];
        const pos = g.attributes.position.array;
        if (!g.attributes.normal) g.computeVertexNormals();
        const norm = g.attributes.normal.array;

        positions.set(pos, offset * 3);
        normals.set(norm, offset * 3);
        offset += g.attributes.position.count;
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.computeBoundingSphere();
    return merged;
}

/**
 * Бур: опорная рама, буровая колонна, конус бура и выходной желоб (-Z).
 */
export function createMinerGeometry() {
    const parts = [];

    // Основание-платформа
    const base = new THREE.BoxGeometry(2.3, 0.35, 2.3);
    base.translate(0, 0.175, 0);
    parts.push(base);

    // 4 угловые опоры
    const legOffsets = [[-0.85, -0.85], [0.85, -0.85], [-0.85, 0.85], [0.85, 0.85]];
    for (const [lx, lz] of legOffsets) {
        const leg = new THREE.BoxGeometry(0.28, 1.9, 0.28);
        leg.translate(lx, 1.1, lz);
        parts.push(leg);
    }

    // Верхняя перекладина (моторный блок)
    const top = new THREE.BoxGeometry(2.0, 0.55, 2.0);
    top.translate(0, 2.25, 0);
    parts.push(top);

    // Буровой шнек (перевёрнутый конус к земле)
    const drill = new THREE.ConeGeometry(0.55, 1.5, 8);
    drill.rotateX(Math.PI);
    drill.translate(0, 1.05, 0);
    parts.push(drill);

    // Выходной желоб (-Z)
    const chute = new THREE.BoxGeometry(0.75, 0.55, 0.65);
    chute.translate(0, 0.65, -1.2);
    parts.push(chute);

    return mergeBufferGeometries(parts);
}

/**
 * Плавильня: массивная печь, цилиндрическая камера сгорания, дымоход и порт (-Z).
 */
export function createSmelterGeometry() {
    const parts = [];

    const base = new THREE.BoxGeometry(2.4, 0.4, 2.4);
    base.translate(0, 0.2, 0);
    parts.push(base);

    const body = new THREE.BoxGeometry(2.0, 1.5, 1.9);
    body.translate(0, 1.15, 0.1);
    parts.push(body);

    const dome = new THREE.CylinderGeometry(0.85, 1.0, 0.7, 10);
    dome.translate(0, 2.25, 0.1);
    parts.push(dome);

    // Дымоход
    const chimney = new THREE.CylinderGeometry(0.28, 0.36, 1.2, 8);
    chimney.translate(0.55, 2.9, 0.55);
    parts.push(chimney);

    // Выходной порт (-Z)
    const port = new THREE.BoxGeometry(0.8, 0.65, 0.55);
    port.translate(0, 0.75, -1.15);
    parts.push(port);

    return mergeBufferGeometries(parts);
}

/**
 * Сборщик: технологический корпус, 2 боковых манипулятора и верхний пресс.
 */
export function createAssemblerGeometry() {
    const parts = [];

    const base = new THREE.BoxGeometry(2.5, 0.38, 2.5);
    base.translate(0, 0.19, 0);
    parts.push(base);

    const core = new THREE.BoxGeometry(1.7, 1.2, 1.7);
    core.translate(0, 0.98, 0);
    parts.push(core);

    // Боковые арки
    const archL = new THREE.BoxGeometry(0.32, 1.65, 2.1);
    archL.translate(-1.02, 1.18, 0);
    parts.push(archL);

    const archR = new THREE.BoxGeometry(0.32, 1.65, 2.1);
    archR.translate(1.02, 1.18, 0);
    parts.push(archR);

    // Верхняя крышка
    const roof = new THREE.BoxGeometry(2.35, 0.35, 2.1);
    roof.translate(0, 2.05, 0);
    parts.push(roof);

    // Выходной порт (-Z)
    const port = new THREE.BoxGeometry(0.8, 0.6, 0.5);
    port.translate(0, 0.7, -1.2);
    parts.push(port);

    return mergeBufferGeometries(parts);
}

/**
 * Склад: усиленный контейнер с рёбрами жёсткости.
 */
export function createStorageGeometry() {
    const parts = [];

    const base = new THREE.BoxGeometry(2.3, 0.3, 2.3);
    base.translate(0, 0.15, 0);
    parts.push(base);

    const tank = new THREE.BoxGeometry(2.05, 1.4, 2.05);
    tank.translate(0, 1.0, 0);
    parts.push(tank);

    const cap = new THREE.CylinderGeometry(0.75, 0.9, 0.35, 8);
    cap.translate(0, 1.88, 0);
    parts.push(cap);

    return mergeBufferGeometries(parts);
}

/**
 * Конвейерная лента (прямая): вход +Z, выход -Z.
 */
export function createConveyorGeometry() {
    const parts = [];

    const bed = new THREE.BoxGeometry(1.3, 0.22, 3.14);
    bed.translate(0, 0.26, 0);
    parts.push(bed);

    const railL = new THREE.BoxGeometry(0.14, 0.36, 3.14);
    railL.translate(-0.7, 0.34, 0);
    parts.push(railL);

    const railR = new THREE.BoxGeometry(0.14, 0.36, 3.14);
    railR.translate(0.7, 0.34, 0);
    parts.push(railR);

    const legF = new THREE.BoxGeometry(1.2, 0.18, 0.25);
    legF.translate(0, 0.09, -1.0);
    parts.push(legF);

    const legB = new THREE.BoxGeometry(1.2, 0.18, 0.25);
    legB.translate(0, 0.09, 1.0);
    parts.push(legB);

    const arrow = new THREE.ConeGeometry(0.32, 0.65, 3);
    arrow.rotateX(-Math.PI * 0.5);
    arrow.scale(1.0, 0.25, 1.0);
    arrow.translate(0, 0.42, -0.4);
    parts.push(arrow);

    return mergeBufferGeometries(parts);
}

/**
 * Конвейерная лента (поворот слева направо: вход с -X, выход в -Z).
 */
export function createConveyorTurnLeftGeometry() {
    const parts = [];

    // Входная секция (-X -> центр)
    const bedIn = new THREE.BoxGeometry(1.6, 0.22, 1.3);
    bedIn.translate(-0.8, 0.26, 0);
    parts.push(bedIn);

    // Выходная секция (центр -> -Z)
    const bedOut = new THREE.BoxGeometry(1.3, 0.22, 2.25);
    bedOut.translate(0, 0.26, -0.475);
    parts.push(bedOut);

    // Направляющие бортики
    const railOuter = new THREE.BoxGeometry(0.14, 0.36, 2.2);
    railOuter.translate(0.7, 0.34, -0.4);
    parts.push(railOuter);

    const railBack = new THREE.BoxGeometry(2.2, 0.36, 0.14);
    railBack.translate(-0.4, 0.34, 0.7);
    parts.push(railBack);

    const railInnerIn = new THREE.BoxGeometry(0.9, 0.36, 0.14);
    railInnerIn.translate(-1.1, 0.34, -0.7);
    parts.push(railInnerIn);

    const railInnerOut = new THREE.BoxGeometry(0.14, 0.36, 0.9);
    railInnerOut.translate(-0.7, 0.34, -1.1);
    parts.push(railInnerOut);

    const arrow = new THREE.ConeGeometry(0.32, 0.65, 3);
    arrow.rotateX(-Math.PI * 0.5);
    arrow.scale(1.0, 0.25, 1.0);
    arrow.translate(0, 0.42, -0.6);
    parts.push(arrow);

    return mergeBufferGeometries(parts);
}

/**
 * Конвейерная лента (поворот справа налево: вход с +X, выход в -Z).
 */
export function createConveyorTurnRightGeometry() {
    const parts = [];

    const bedIn = new THREE.BoxGeometry(1.6, 0.22, 1.3);
    bedIn.translate(0.8, 0.26, 0);
    parts.push(bedIn);

    const bedOut = new THREE.BoxGeometry(1.3, 0.22, 2.25);
    bedOut.translate(0, 0.26, -0.475);
    parts.push(bedOut);

    const railOuter = new THREE.BoxGeometry(0.14, 0.36, 2.2);
    railOuter.translate(-0.7, 0.34, -0.4);
    parts.push(railOuter);

    const railBack = new THREE.BoxGeometry(2.2, 0.36, 0.14);
    railBack.translate(0.4, 0.34, 0.7);
    parts.push(railBack);

    const railInnerIn = new THREE.BoxGeometry(0.9, 0.36, 0.14);
    railInnerIn.translate(1.1, 0.34, -0.7);
    parts.push(railInnerIn);

    const railInnerOut = new THREE.BoxGeometry(0.14, 0.36, 0.9);
    railInnerOut.translate(0.7, 0.34, -1.1);
    parts.push(railInnerOut);

    const arrow = new THREE.ConeGeometry(0.32, 0.65, 3);
    arrow.rotateX(-Math.PI * 0.5);
    arrow.scale(1.0, 0.25, 1.0);
    arrow.translate(0, 0.42, -0.6);
    parts.push(arrow);

    return mergeBufferGeometries(parts);
}

export function createInserterGeometry() {
    const parts = [];

    const base = new THREE.CylinderGeometry(0.48, 0.58, 0.35, 8);
    base.translate(0, 0.175, 0);
    parts.push(base);

    const turret = new THREE.BoxGeometry(0.45, 0.55, 0.55);
    turret.translate(0, 0.62, 0);
    parts.push(turret);

    const arm = new THREE.BoxGeometry(0.22, 0.22, 1.5);
    arm.translate(0, 0.95, -0.3);
    parts.push(arm);

    const claw = new THREE.ConeGeometry(0.24, 0.45, 4);
    claw.rotateX(-Math.PI * 0.5);
    claw.translate(0, 0.95, -1.15);
    parts.push(claw);

    return mergeBufferGeometries(parts);
}

export function createSolarPanelGeometry() {
    const parts = [];

    const base = new THREE.CylinderGeometry(0.6, 0.75, 0.3, 8);
    base.translate(0, 0.15, 0);
    parts.push(base);

    const stand = new THREE.CylinderGeometry(0.18, 0.22, 1.1, 8);
    stand.translate(0, 0.75, 0);
    parts.push(stand);

    const panel = new THREE.BoxGeometry(2.3, 0.12, 2.3);
    panel.rotateX(0.25);
    panel.translate(0, 1.38, 0);
    parts.push(panel);

    return mergeBufferGeometries(parts);
}

export function createPowerPoleGeometry() {
    const parts = [];

    const base = new THREE.BoxGeometry(0.85, 0.35, 0.85);
    base.translate(0, 0.175, 0);
    parts.push(base);

    const mast = new THREE.CylinderGeometry(0.14, 0.28, 4.6, 6);
    mast.translate(0, 2.5, 0);
    parts.push(mast);

    const crossArm = new THREE.BoxGeometry(1.2, 0.16, 0.2);
    crossArm.translate(0, 4.5, 0);
    parts.push(crossArm);

    const coil = new THREE.SphereGeometry(0.26, 8, 6);
    coil.translate(0, 4.95, 0);
    parts.push(coil);

    return mergeBufferGeometries(parts);
}

export function createLogisticsStationGeometry() {
    const parts = [];

    // Массивное основание
    const base = new THREE.CylinderGeometry(1.55, 1.75, 0.5, 8);
    base.translate(0, 0.25, 0);
    parts.push(base);

    // Несущая башня
    const tower = new THREE.CylinderGeometry(0.95, 1.25, 3.2, 8);
    tower.translate(0, 2.1, 0);
    parts.push(tower);

    // Верхняя посадочная платформа для дронов
    const pad = new THREE.CylinderGeometry(1.65, 1.45, 0.35, 8);
    pad.translate(0, 3.85, 0);
    parts.push(pad);

    // Маяк-антенна
    const antenna = new THREE.CylinderGeometry(0.08, 0.14, 1.1, 6);
    antenna.translate(0.9, 4.55, 0.9);
    parts.push(antenna);

    return mergeBufferGeometries(parts);
}

export function createBuildingGeometry(typeId) {
    switch (typeId) {
        case 'miner': return createMinerGeometry();
        case 'smelter': return createSmelterGeometry();
        case 'assembler': return createAssemblerGeometry();
        case 'storage': return createStorageGeometry();
        case 'conveyor': return createConveyorGeometry();
        case 'conveyor_left': return createConveyorTurnLeftGeometry();
        case 'conveyor_right': return createConveyorTurnRightGeometry();
        case 'inserter': return createInserterGeometry();
        case 'solar_panel': return createSolarPanelGeometry();
        case 'power_pole': return createPowerPoleGeometry();
        case 'logistics_station': return createLogisticsStationGeometry();
        default: return new THREE.BoxGeometry(2, 2, 2);
    }
}
