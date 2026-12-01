// src/factory/BuildingModels.js
// Генератор детализированных составных 3D-моделей построек (merged BufferGeometry с UV и Vertex Colors).
// Единый стандарт: +Y вверх от поверхности, -Z выходной порт, высота полотна конвейера = 0.65 м.

import * as THREE from 'three';

const C_BASE = 0x334155;      // Тёмная стальная станина
const C_STEEL = 0x64748b;     // Светлый промышленный металл
const C_DARK = 0x1e293b;      // Тёмный каркас / узлы
const C_YELLOW = 0xf59e0b;    // Промышленный жёлтый акцент (Satisfactory-стиль)
const C_ORANGE = 0xea580c;    // Оранжевый корпус
const C_GLOW = 0xff7b00;      // Раскалённый элемент печи
const C_BLUE = 0x2563eb;      // Синий корпус сборщика
const C_CYAN = 0x0ea5e9;      // Голубой технологический акцент
const C_GREEN = 0x10b981;     // Зелёный акцент сортировщика
const C_PURPLE = 0x7c3aed;    // Фиолетовый акцент логистики дронов
const C_WHITE = 0xf1f5f9;     // Белые элементы / текстурируемые поверхности

/**
 * Объединяет массив `{ geo, color }` в один BufferGeometry с position, normal, uv и color.
 * @param {Array<{ geo: THREE.BufferGeometry, color: number }>} parts
 * @returns {THREE.BufferGeometry}
 */
export function mergeBufferGeometries(parts) {
    const prepared = parts.map(({ geo, color }) => ({
        geo: geo.index ? geo.toNonIndexed() : geo,
        color: new THREE.Color(color ?? 0xffffff)
    }));

    let totalVerts = 0;
    for (let i = 0; i < prepared.length; i++) {
        totalVerts += prepared[i].geo.attributes.position.count;
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const colors = new Float32Array(totalVerts * 3);

    let offset = 0;
    for (let i = 0; i < prepared.length; i++) {
        const { geo, color } = prepared[i];
        const count = geo.attributes.position.count;

        if (!geo.attributes.normal) geo.computeVertexNormals();
        positions.set(geo.attributes.position.array, offset * 3);
        normals.set(geo.attributes.normal.array, offset * 3);

        if (geo.attributes.uv) {
            uvs.set(geo.attributes.uv.array, offset * 2);
        }

        for (let v = 0; v < count; v++) {
            const cIdx = (offset + v) * 3;
            colors[cIdx]     = color.r;
            colors[cIdx + 1] = color.g;
            colors[cIdx + 2] = color.b;
        }

        offset += count;
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    merged.computeBoundingSphere();
    return merged;
}

function addPart(parts, geo, color) {
    parts.push({ geo, color });
}

function addPortFrame(parts, zPos, accentColor = C_YELLOW) {
    const outer = new THREE.BoxGeometry(1.45, 0.9, 0.35);
    outer.translate(0, 0.78, zPos);
    addPart(parts, outer, accentColor);

    const inner = new THREE.BoxGeometry(1.1, 0.6, 0.42);
    inner.translate(0, 0.78, zPos);
    addPart(parts, inner, C_DARK);
}

/**
 * Бур (Miner): 2.8 x 4.6 x 2.8 м — высокая буровая вышка с рамой, шнеком и портом (-Z).
 */
export function createMinerGeometry() {
    const parts = [];

    // Глубокий фундамент (-1.6 м под землю, чтобы на крутых склонах не было висящих углов)
    const plinth = new THREE.BoxGeometry(2.8, 1.95, 2.8);
    plinth.translate(0, -0.625, 0);
    addPart(parts, plinth, C_BASE);

    // 4 массивные опоры вышки
    const legs = [[-1.05, -1.05], [1.05, -1.05], [-1.05, 1.05], [1.05, 1.05]];
    for (const [lx, lz] of legs) {
        const leg = new THREE.BoxGeometry(0.36, 3.6, 0.36);
        leg.translate(lx, 2.1, lz);
        addPart(parts, leg, C_DARK);
    }

    // Моторная платформа наверху
    const head = new THREE.BoxGeometry(2.5, 0.9, 2.5);
    head.translate(0, 4.15, 0);
    addPart(parts, head, C_YELLOW);

    // Верхний кожух двигателя
    const motor = new THREE.CylinderGeometry(0.7, 0.85, 0.6, 8);
    motor.translate(0, 4.8, 0);
    addPart(parts, motor, C_STEEL);

    // Выходной порт (-Z) на высоте 0.78 м
    addPortFrame(parts, -1.35, C_YELLOW);

    return mergeBufferGeometries(parts);
}

/**
 * Вращающаяся режущая коронка бура (анимируется в BuildingManager при работе).
 */
export function createMinerDrillHeadGeometry() {
    const parts = [];

    // Центральный приводной вал
    const shaft = new THREE.CylinderGeometry(0.26, 0.26, 3.2, 8);
    shaft.translate(0, 2.25, 0);
    addPart(parts, shaft, C_STEEL);

    // Тяжёлый барабан режущей головки
    const drum = new THREE.CylinderGeometry(0.66, 0.72, 0.85, 8);
    drum.translate(0, 0.85, 0);
    addPart(parts, drum, C_DARK);

    // Усиленное верхнее кольцо коронки
    const collar = new THREE.CylinderGeometry(0.74, 0.74, 0.22, 8);
    collar.translate(0, 1.32, 0);
    addPart(parts, collar, C_YELLOW);

    // 6 радиальных режущих лопастей + вольфрамовые зубья внизу
    for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const blade = new THREE.BoxGeometry(0.16, 1.05, 0.42);
        blade.translate(0, 0.82, -0.62);
        blade.rotateY(angle);
        addPart(parts, blade, C_ORANGE);

        const tooth = new THREE.BoxGeometry(0.18, 0.35, 0.28);
        tooth.translate(0, 0.32, -0.68);
        tooth.rotateY(angle);
        addPart(parts, tooth, C_WHITE);
    }

    return mergeBufferGeometries(parts);
}

/**
 * Плавильня (Smelter): 2.7 x 5.4 x 2.8 м — печь со светящейся топкой и высоким дымоходом.
 */
export function createSmelterGeometry() {
    const parts = [];

    const plinth = new THREE.BoxGeometry(2.75, 1.95, 2.85);
    plinth.translate(0, -0.625, 0);
    addPart(parts, plinth, C_BASE);

    // Основной корпус печи
    const body = new THREE.BoxGeometry(2.3, 2.4, 2.3);
    body.translate(0, 1.55, 0);
    addPart(parts, body, C_ORANGE);

    // Рёбра жёсткости по бокам
    for (const sx of [-1.2, 1.2]) {
        const rib = new THREE.BoxGeometry(0.2, 2.5, 1.6);
        rib.translate(sx, 1.55, 0);
        addPart(parts, rib, C_DARK);
    }

    // Смотровое окно раскалённой топки
    const glow = new THREE.BoxGeometry(2.42, 0.5, 0.9);
    glow.translate(0, 1.75, 0);
    addPart(parts, glow, C_GLOW);

    // Верхняя купольная камера
    const dome = new THREE.CylinderGeometry(0.95, 1.18, 0.9, 10);
    dome.translate(0, 3.2, 0);
    addPart(parts, dome, C_STEEL);

    // Прочное основание дымохода (фланец в куполе)
    const flueBase = new THREE.CylinderGeometry(0.55, 0.68, 0.45, 8);
    flueBase.translate(0, 3.72, 0.32);
    addPart(parts, flueBase, C_DARK);

    // Труба дымохода с радиаторными кольцами (до 5.5 м)
    const chimney = new THREE.CylinderGeometry(0.36, 0.46, 1.75, 8);
    chimney.translate(0, 4.65, 0.32);
    addPart(parts, chimney, C_DARK);

    for (const ry of [4.25, 4.95]) {
        const ring = new THREE.CylinderGeometry(0.49, 0.49, 0.12, 8);
        ring.translate(0, ry, 0.32);
        addPart(parts, ring, C_YELLOW);
    }

    // Оголовок дымохода с просветом для выхода дыма
    const rim = new THREE.CylinderGeometry(0.44, 0.38, 0.16, 8);
    rim.translate(0, 5.52, 0.32);
    addPart(parts, rim, C_STEEL);

    // Входной (+Z) и выходной (-Z) порты
    addPortFrame(parts, 1.35, C_STEEL);
    addPortFrame(parts, -1.35, C_YELLOW);

    return mergeBufferGeometries(parts);
}

/**
 * Сборщик (Assembler): 2.9 x 3.8 x 2.9 м — портальный цех с двойной аркой и прессом.
 */
export function createAssemblerGeometry() {
    const parts = [];

    const plinth = new THREE.BoxGeometry(2.9, 1.95, 2.9);
    plinth.translate(0, -0.625, 0);
    addPart(parts, plinth, C_BASE);

    // Рабочий стол внутри
    const table = new THREE.BoxGeometry(2.1, 0.85, 2.2);
    table.translate(0, 0.78, 0);
    addPart(parts, table, C_STEEL);

    // Боковые портальные фермы
    for (const sx of [-1.18, 1.18]) {
        const wall = new THREE.BoxGeometry(0.45, 2.8, 2.5);
        wall.translate(sx, 1.75, 0);
        addPart(parts, wall, C_BLUE);
    }

    // Крыша с вентиляционным блоком
    const roof = new THREE.BoxGeometry(2.85, 0.55, 2.55);
    roof.translate(0, 3.35, 0);
    addPart(parts, roof, C_DARK);

    const vent = new THREE.BoxGeometry(1.4, 0.4, 1.4);
    vent.translate(0, 3.75, 0);
    addPart(parts, vent, C_CYAN);

    // Центральный вертикальный пресс
    const press = new THREE.CylinderGeometry(0.45, 0.55, 1.1, 8);
    press.translate(0, 2.55, 0);
    addPart(parts, press, C_YELLOW);

    addPortFrame(parts, 1.35, C_STEEL);
    addPortFrame(parts, -1.35, C_YELLOW);

    return mergeBufferGeometries(parts);
}

/**
 * Склад (Storage): 2.8 x 3.2 x 2.8 м — усиленный грузовой контейнер.
 */
export function createStorageGeometry() {
    const parts = [];

    const plinth = new THREE.BoxGeometry(2.8, 1.95, 2.8);
    plinth.translate(0, -0.625, 0);
    addPart(parts, plinth, C_BASE);

    const container = new THREE.BoxGeometry(2.45, 2.4, 2.45);
    container.translate(0, 1.55, 0);
    addPart(parts, container, C_STEEL);

    // Угловые бамперы
    const corners = [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]];
    for (const [cx, cz] of corners) {
        const strut = new THREE.BoxGeometry(0.32, 2.65, 0.32);
        strut.translate(cx, 1.65, cz);
        addPart(parts, strut, C_YELLOW);
    }

    // Верхний люк
    const hatch = new THREE.CylinderGeometry(0.75, 0.9, 0.45, 8);
    hatch.translate(0, 2.95, 0);
    addPart(parts, hatch, C_DARK);

    addPortFrame(parts, 1.35, C_STEEL);
    addPortFrame(parts, -1.35, C_STEEL);

    return mergeBufferGeometries(parts);
}

/**
 * Конвейер (прямой) — только металлическая рама, опоры и бортики.
 */
export function createConveyorGeometry() {
    const parts = [];

    // Нижняя подложка под лентой
    const subBed = new THREE.BoxGeometry(1.36, 0.14, 3.16);
    subBed.translate(0, 0.56, 0);
    addPart(parts, subBed, C_BASE);

    // Высокие металлические бортики
    for (const sx of [-0.71, 0.71]) {
        const rail = new THREE.BoxGeometry(0.14, 0.34, 3.16);
        rail.translate(sx, 0.73, 0);
        addPart(parts, rail, C_STEEL);
    }

    // Опорные стойки с заглублением -1.4 м для крутых склонов
    for (const sz of [-1.05, 1.05]) {
        const leg = new THREE.BoxGeometry(1.42, 1.95, 0.24);
        leg.translate(0, -0.42, sz);
        addPart(parts, leg, C_DARK);
    }

    return mergeBufferGeometries(parts);
}

/**
 * Конвейер (прямой) — только движущаяся лента (UV направлены к -Z).
 */
export function createConveyorBeltSurfaceGeometry() {
    const parts = [];
    const belt = new THREE.BoxGeometry(1.26, 0.08, 3.16);
    belt.translate(0, 0.68, 0);
    addPart(parts, belt, C_WHITE);
    return mergeBufferGeometries(parts);
}

/**
 * Строит плоскую 90°-дугу ленты с двумерным разбиением (segments x radialSteps)
 * и целым числом периодов UV (vScale = 1.0), чтобы:
 * 1) исключить диагональное искажение текстуры на трапециях;
 * 2) фаза шевронов на входе (v=0) и выходе (v=1) идеально совпадала со стыками.
 */
function buildCurvedStripGeometry(pivotX, pivotZ, dirSign, rInner, rOuter, yTop, segments = 16, radialSteps = 4, vScale = 1.0) {
    const positions = [];
    const normals = [];
    const uvs = [];

    for (let i = 0; i < segments; i++) {
        const t0 = i / segments;
        const t1 = (i + 1) / segments;
        const a0 = t0 * Math.PI * 0.5;
        const a1 = t1 * Math.PI * 0.5;

        const rx0 = dirSign * Math.sin(a0);
        const rz0 = Math.cos(a0);
        const rx1 = dirSign * Math.sin(a1);
        const rz1 = Math.cos(a1);

        const v0 = t0 * vScale;
        const v1 = t1 * vScale;

        for (let j = 0; j < radialSteps; j++) {
            const f0 = j / radialSteps;
            const f1 = (j + 1) / radialSteps;

            const r0 = rInner + (rOuter - rInner) * f0;
            const r1 = rInner + (rOuter - rInner) * f1;

            const x00 = pivotX + r0 * rx0;
            const z00 = pivotZ + r0 * rz0;
            const x01 = pivotX + r1 * rx0;
            const z01 = pivotZ + r1 * rz0;

            const x10 = pivotX + r0 * rx1;
            const z10 = pivotZ + r0 * rz1;
            const x11 = pivotX + r1 * rx1;
            const z11 = pivotZ + r1 * rz1;

            const u0 = dirSign > 0 ? f0 : (1.0 - f0);
            const u1 = dirSign > 0 ? f1 : (1.0 - f1);

            if (dirSign > 0) {
                positions.push(x00, yTop, z00,  x01, yTop, z01,  x11, yTop, z11);
                positions.push(x00, yTop, z00,  x11, yTop, z11,  x10, yTop, z10);
                uvs.push(u0, v0,  u1, v0,  u1, v1);
                uvs.push(u0, v0,  u1, v1,  u0, v1);
            } else {
                positions.push(x01, yTop, z01,  x00, yTop, z00,  x10, yTop, z10);
                positions.push(x01, yTop, z01,  x10, yTop, z10,  x11, yTop, z11);
                uvs.push(u1, v0,  u0, v0,  u0, v1);
                uvs.push(u1, v0,  u0, v1,  u1, v1);
            }

            for (let k = 0; k < 6; k++) normals.push(0, 1, 0);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
}

/**
 * Строит плавную дуговую металлическую балку (для бортиков и подложки поворота).
 */
function addCurvedRailParts(parts, pivotX, pivotZ, dirSign, radius, width, height, yCenter, color, segments = 8) {
    const segArcLen = (Math.PI * 0.5 * radius) / segments;
    for (let i = 0; i < segments; i++) {
        const a = ((i + 0.5) / segments) * Math.PI * 0.5;
        const px = pivotX + radius * dirSign * Math.sin(a);
        const pz = pivotZ + radius * Math.cos(a);

        // Касательный угол сегмента
        const tx = dirSign * Math.cos(a);
        const tz = -Math.sin(a);
        const yaw = Math.atan2(-tx, -tz);

        const seg = new THREE.BoxGeometry(width, height, segArcLen * 1.12);
        seg.rotateY(yaw);
        seg.translate(px, yCenter, pz);
        addPart(parts, seg, color);
    }
}

/**
 * Конвейер (поворот слева: вход -X, выход -Z) — плавная дуговая рама и бортики.
 */
export function createConveyorTurnLeftGeometry() {
    const parts = [];
    const pivotX = -1.58;
    const pivotZ = -1.58;

    // Дуговая подложка
    addCurvedRailParts(parts, pivotX, pivotZ, 1, 1.58, 1.38, 0.14, 0.58, C_BASE, 8);
    // Внутренний и внешний дуговые бортики
    addCurvedRailParts(parts, pivotX, pivotZ, 1, 1.58 - 0.71, 0.14, 0.34, 0.73, C_STEEL, 8);
    addCurvedRailParts(parts, pivotX, pivotZ, 1, 1.58 + 0.71, 0.14, 0.34, 0.73, C_STEEL, 8);

    // Опора в центре дуги с глубоким заглублением для склонов
    const leg = new THREE.BoxGeometry(1.25, 1.95, 1.25);
    leg.translate(-0.45, -0.42, -0.45);
    addPart(parts, leg, C_DARK);

    return mergeBufferGeometries(parts);
}

/**
 * Конвейер (поворот слева) — плавная дуговая лента с непрерывным UV.
 */
export function createConveyorTurnLeftBeltGeometry() {
    const parts = [];
    const belt = buildCurvedStripGeometry(-1.58, -1.58, 1, 1.58 - 0.63, 1.58 + 0.63, 0.72, 16, 4, 1.0);
    addPart(parts, belt, C_WHITE);
    return mergeBufferGeometries(parts);
}

/**
 * Конвейер (поворот справа: вход +X, выход -Z) — плавная дуговая рама и бортики.
 */
export function createConveyorTurnRightGeometry() {
    const parts = [];
    const pivotX = 1.58;
    const pivotZ = -1.58;

    addCurvedRailParts(parts, pivotX, pivotZ, -1, 1.58, 1.38, 0.14, 0.58, C_BASE, 8);
    addCurvedRailParts(parts, pivotX, pivotZ, -1, 1.58 - 0.71, 0.14, 0.34, 0.73, C_STEEL, 8);
    addCurvedRailParts(parts, pivotX, pivotZ, -1, 1.58 + 0.71, 0.14, 0.34, 0.73, C_STEEL, 8);

    const leg = new THREE.BoxGeometry(1.25, 1.95, 1.25);
    leg.translate(0.45, -0.42, -0.45);
    addPart(parts, leg, C_DARK);

    return mergeBufferGeometries(parts);
}

/**
 * Конвейер (поворот справа) — плавная дуговая лента с непрерывным UV.
 */
export function createConveyorTurnRightBeltGeometry() {
    const parts = [];
    const belt = buildCurvedStripGeometry(1.58, -1.58, -1, 1.58 - 0.63, 1.58 + 0.63, 0.72, 16, 4, 1.0);
    addPart(parts, belt, C_WHITE);
    return mergeBufferGeometries(parts);
}

/**
 * Сортировщик (Inserter): неподвижная тумба-пьедестал (рука анимируется отдельно в InserterSystem).
 */
export function createInserterGeometry() {
    const parts = [];

    const base = new THREE.CylinderGeometry(0.55, 0.72, 0.85, 8);
    base.translate(0, 0.08, 0);
    addPart(parts, base, C_BASE);

    const ring = new THREE.CylinderGeometry(0.46, 0.52, 0.25, 8);
    ring.translate(0, 0.62, 0);
    addPart(parts, ring, C_GREEN);

    // Маленькая стрелка направления на станине (-Z)
    const dirMark = new THREE.ConeGeometry(0.22, 0.45, 3);
    dirMark.rotateX(-Math.PI * 0.5);
    dirMark.scale(1.0, 0.3, 1.0);
    dirMark.translate(0, 0.54, -0.58);
    addPart(parts, dirMark, C_YELLOW);

    return mergeBufferGeometries(parts);
}

/**
 * Анимируемая рука манипулятора (шарнир в 0,0,0, вылет вдоль -Z на ~1.5 м).
 */
export function createInserterArmGeometry() {
    const parts = [];

    const turret = new THREE.BoxGeometry(0.46, 0.42, 0.46);
    turret.translate(0, 0.15, 0);
    addPart(parts, turret, C_DARK);

    const upperArm = new THREE.BoxGeometry(0.2, 0.22, 1.35);
    upperArm.translate(0, 0.48, -0.55);
    addPart(parts, upperArm, C_YELLOW);

    const elbow = new THREE.CylinderGeometry(0.18, 0.18, 0.28, 8);
    elbow.rotateZ(Math.PI * 0.5);
    elbow.translate(0, 0.48, -1.2);
    addPart(parts, elbow, C_STEEL);

    const wrist = new THREE.BoxGeometry(0.16, 0.42, 0.16);
    wrist.translate(0, 0.28, -1.35);
    addPart(parts, wrist, C_DARK);

    const clawL = new THREE.BoxGeometry(0.08, 0.16, 0.32);
    clawL.translate(-0.14, 0.06, -1.42);
    addPart(parts, clawL, C_CYAN);

    const clawR = new THREE.BoxGeometry(0.08, 0.16, 0.32);
    clawR.translate(0.14, 0.06, -1.42);
    addPart(parts, clawR, C_CYAN);

    return mergeBufferGeometries(parts);
}

/**
 * Солнечная панель — только опора и металлическая рамка (под текстуру металла).
 */
export function createSolarPanelGeometry() {
    const parts = [];

    const base = new THREE.CylinderGeometry(0.75, 0.95, 1.95, 8);
    base.translate(0, -0.625, 0);
    addPart(parts, base, C_BASE);

    const stand = new THREE.CylinderGeometry(0.22, 0.28, 1.5, 8);
    stand.translate(0, 1.0, 0);
    addPart(parts, stand, C_STEEL);

    // Металлическая окантовка панели
    const frame = new THREE.BoxGeometry(2.86, 0.14, 2.86);
    frame.rotateX(0.32);
    frame.translate(0, 1.82, 0);
    addPart(parts, frame, C_DARK);

    return mergeBufferGeometries(parts);
}

/**
 * Солнечная панель — только верхняя плоскость фотоэлементов (под синюю текстуру ячеек).
 */
export function createSolarPanelCellsGeometry() {
    const parts = [];
    const cells = new THREE.BoxGeometry(2.66, 0.06, 2.66);
    cells.rotateX(0.32);
    cells.translate(0, 1.89, 0);
    addPart(parts, cells, C_WHITE);
    return mergeBufferGeometries(parts);
}

/**
 * Опора ЛЭП: 1.1 x 8.5 x 1.1 м (провода идут на высоте 8.1 м над крышами зданий).
 */
export function createPowerPoleGeometry() {
    const parts = [];

    const base = new THREE.BoxGeometry(1.15, 2.0, 1.15);
    base.translate(0, -0.55, 0);
    addPart(parts, base, C_BASE);

    const mast = new THREE.CylinderGeometry(0.18, 0.42, 7.6, 6);
    mast.translate(0, 4.15, 0);
    addPart(parts, mast, C_STEEL);

    const cross1 = new THREE.BoxGeometry(1.8, 0.2, 0.24);
    cross1.translate(0, 7.6, 0);
    addPart(parts, cross1, C_YELLOW);

    const cross2 = new THREE.BoxGeometry(0.24, 0.2, 1.8);
    cross2.translate(0, 7.6, 0);
    addPart(parts, cross2, C_YELLOW);

    const coil = new THREE.SphereGeometry(0.36, 8, 6);
    coil.translate(0, 8.2, 0);
    addPart(parts, coil, C_CYAN);

    return mergeBufferGeometries(parts);
}

/**
 * Логистическая станция дронов: 3.0 x 10.5 x 3.0 м — монументальная башня-ориентир.
 */
export function createLogisticsStationGeometry() {
    const parts = [];

    // Массивный восьмигранный цоколь с заглублением -1.6 м
    const base = new THREE.CylinderGeometry(1.75, 1.95, 2.65, 8);
    base.translate(0, -0.275, 0);
    addPart(parts, base, C_BASE);

    // Порты в цоколе
    addPortFrame(parts, 1.55, C_STEEL);
    addPortFrame(parts, -1.55, C_PURPLE);

    // Высокая несущая колонна
    const tower = new THREE.CylinderGeometry(1.05, 1.45, 7.4, 8);
    tower.translate(0, 4.75, 0);
    addPart(parts, tower, C_STEEL);

    // Акцентное кольцо
    const ring = new THREE.CylinderGeometry(1.42, 1.42, 0.65, 8);
    ring.translate(0, 6.2, 0);
    addPart(parts, ring, C_PURPLE);

    // Широкая посадочная площадка дронов (y = 8.95 м)
    const pad = new THREE.CylinderGeometry(2.15, 1.75, 0.55, 8);
    pad.translate(0, 8.75, 0);
    addPart(parts, pad, C_DARK);

    const padSurface = new THREE.CylinderGeometry(1.85, 1.85, 0.12, 8);
    padSurface.translate(0, 9.08, 0);
    addPart(parts, padSurface, C_YELLOW);

    // Антенна-маяк (до 10.5 м)
    const antenna = new THREE.CylinderGeometry(0.08, 0.14, 1.6, 6);
    antenna.translate(1.4, 9.75, 1.4);
    addPart(parts, antenna, C_CYAN);

    return mergeBufferGeometries(parts);
}

/**
 * Межпланетная башня / Космопорт: 3.2 x 13.5 x 3.2 м — пусковая шахта и стартовые фермы ракет.
 */
export function createInterplanetaryTowerGeometry() {
    const parts = [];

    // Массивный стартовый цоколь с заглублением -1.6 м
    const base = new THREE.CylinderGeometry(2.15, 2.35, 2.75, 8);
    base.translate(0, -0.225, 0);
    addPart(parts, base, C_BASE);

    // Порты загрузки/выгрузки
    addPortFrame(parts, 1.8, C_STEEL);
    addPortFrame(parts, -1.8, C_CYAN);

    // Пусковое кольцо-платформа
    const deck = new THREE.CylinderGeometry(2.0, 2.1, 0.5, 8);
    deck.translate(0, 1.35, 0);
    addPart(parts, deck, C_DARK);

    // Центральный газоотводный колодец
    const pit = new THREE.CylinderGeometry(1.15, 1.35, 0.35, 8);
    pit.translate(0, 1.68, 0);
    addPart(parts, pit, C_YELLOW);

    // 4 вертикальные стартовые мачты-фермы по периметру
    const mastAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
    for (const ang of mastAngles) {
        const mx = Math.cos(ang) * 1.65;
        const mz = Math.sin(ang) * 1.65;
        const mast = new THREE.BoxGeometry(0.32, 10.6, 0.32);
        mast.translate(mx, 6.85, mz);
        addPart(parts, mast, C_STEEL);

        const beacon = new THREE.BoxGeometry(0.38, 0.45, 0.38);
        beacon.translate(mx, 12.35, mz);
        addPart(parts, beacon, C_CYAN);
    }

    // Две обвязочные кольцевые фермы на высоте 6 м и 10.8 м
    for (const ry of [6.0, 10.8]) {
        const ring = new THREE.TorusGeometry(1.72, 0.16, 6, 8);
        ring.rotateX(Math.PI * 0.5);
        ring.translate(0, ry, 0);
        addPart(parts, ring, C_DARK);
    }

    // Верхний радар-шпиль (13.5 м)
    const spire = new THREE.CylinderGeometry(0.06, 0.14, 1.4, 6);
    spire.translate(1.65, 12.9, 1.65);
    addPart(parts, spire, C_YELLOW);

    return mergeBufferGeometries(parts);
}

export function createBuildingGeometry(typeId) {
    switch (typeId) {
        case 'miner': return createMinerGeometry();
        case 'miner_drill': return createMinerDrillHeadGeometry();
        case 'smelter': return createSmelterGeometry();
        case 'assembler': return createAssemblerGeometry();
        case 'storage': return createStorageGeometry();
        case 'conveyor': return createConveyorGeometry();
        case 'conveyor_left': return createConveyorTurnLeftGeometry();
        case 'conveyor_right': return createConveyorTurnRightGeometry();
        case 'conveyor_belt': return createConveyorBeltSurfaceGeometry();
        case 'conveyor_left_belt': return createConveyorTurnLeftBeltGeometry();
        case 'conveyor_right_belt': return createConveyorTurnRightBeltGeometry();
        case 'inserter': return createInserterGeometry();
        case 'inserter_arm': return createInserterArmGeometry();
        case 'solar_panel': return createSolarPanelGeometry();
        case 'solar_panel_cells': return createSolarPanelCellsGeometry();
        case 'power_pole': return createPowerPoleGeometry();
        case 'logistics_station': return createLogisticsStationGeometry();
        case 'interplanetary_tower': return createInterplanetaryTowerGeometry();
        default: return new THREE.BoxGeometry(2, 2, 2);
    }
}
