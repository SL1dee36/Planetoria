// src/factory/SplineConveyorSystem.js
// Свободные 3D-сплайновые конвейеры (в стиле Satisfactory) на сферической планете:
// - Кубические кривые Безье от порта к порту / от точки к точке с огибанием сферы.
// - Экструдированная 3D-геометрия металлической рамы/бортиков + анимированное полотно ленты.
// - Автоматические опоры-стойки (InstancedMesh) и предметы на лентах (InstancedMesh + Horizon Culling).

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';
import { computeHorizonData, isAboveHorizon } from '../math/SphereMath.js';
import { createConveyorBeltTexture, createIndustrialMetalTexture } from './ProceduralTextures.js';

const BELT_HEIGHT_OFFSET = 0.68;     // Высота полотна конвейера над поверхностью / портом
const BELT_SPEED_MPS = 3.2;          // Скорость движения предметов (м/с)
const ITEM_MIN_SPACING_M = 1.05;     // Минимальный интервал между предметами (м)
const MAX_SPLINE_LENGTH = 68.0;      // Максимальная длина одного пролёта (м)
const MIN_SPLINE_LENGTH = 2.0;       // Минимальная длина одного пролёта (м)
const MAX_RENDERED_ITEMS = 2048;
const MAX_SUPPORTS = 1024;

export class SplineConveyorSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet;
        this.buildingManager = options.buildingManager;
        this.simClock = options.simClock;
        this.renderDistance = options.renderDistance ?? 260;

        /** @type {Array<Object>} Список построенных сплайновых конвейеров */
        this.splines = [];
        this._nextId = 1;

        this._beltTex = null;
        this._metalTex = null;
        this._beltMat = null;
        this._frameMat = null;
        this._previewMatValid = null;
        this._previewMatInvalid = null;

        this._splinesGroup = new THREE.Group();
        this._previewMesh = null;
        this._supportMesh = null;
        this._itemMesh = null;
        this._supportsDirty = true;

        this._tmpMatrix = new THREE.Matrix4();
        this._tmpPos = new THREE.Vector3();
        this._tmpTangent = new THREE.Vector3();
        this._tmpUp = new THREE.Vector3();
        this._tmpRight = new THREE.Vector3();
        this._tmpBasis = new THREE.Matrix4();
        this._tmpQuat = new THREE.Quaternion();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpColor = new THREE.Color();
        this._tmpCamDir = new THREE.Vector3();
        this._tmpRayOrigin = new THREE.Vector3();
        this._tmpRayDir = new THREE.Vector3();
        this._tmpToPt = new THREE.Vector3();
    }

    start() {
        this.transform.add(this._splinesGroup);

        this._beltTex = createConveyorBeltTexture();
        this._metalTex = createIndustrialMetalTexture();

        this._beltMat = new THREE.MeshStandardMaterial({
            map: this._beltTex,
            roughness: 0.72,
            metalness: 0.15
        });

        this._frameMat = new THREE.MeshStandardMaterial({
            map: this._metalTex,
            color: 0x94a3b8,
            roughness: 0.52,
            metalness: 0.58
        });

        this._previewMatValid = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            emissive: 0x0ea5e9,
            emissiveIntensity: 0.5,
            transparent: true,
            opacity: 0.52,
            depthWrite: false
        });

        this._previewMatInvalid = new THREE.MeshStandardMaterial({
            color: 0xef4444,
            emissive: 0xdc2626,
            emissiveIntensity: 0.5,
            transparent: true,
            opacity: 0.52,
            depthWrite: false
        });

        // Инстансированные опоры-стойки вдоль сплайнов
        const supGeo = new THREE.BoxGeometry(0.28, 2.8, 0.28);
        supGeo.translate(0, -1.4, 0);
        const supMat = new THREE.MeshStandardMaterial({
            map: this._metalTex,
            color: 0x475569,
            roughness: 0.65,
            metalness: 0.45
        });
        this._supportMesh = new THREE.InstancedMesh(supGeo, supMat, MAX_SUPPORTS);
        this._supportMesh.castShadow = true;
        this._supportMesh.receiveShadow = true;
        this._supportMesh.frustumCulled = false;
        this._supportMesh.count = 0;
        this.transform.add(this._supportMesh);

        // Инстансированные предметы на сплайновых лентах
        const itemGeo = new THREE.BoxGeometry(0.46, 0.34, 0.46);
        const itemMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.45,
            metalness: 0.35
        });
        this._itemMesh = new THREE.InstancedMesh(itemGeo, itemMat, MAX_RENDERED_ITEMS);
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
     * Вычисляет мировую позицию и касательную порта здания ('output' = -Z, 'input' = +Z).
     */
    getBuildingPort(building, portType = 'output') {
        const def = BuildingRegistry.get(building.typeId);
        const halfZ = (def?.size?.[2] ?? 2.8) * 0.5 + 0.12;
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(building.quaternion).normalize();
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(building.quaternion).normalize();

        const sign = portType === 'output' ? 1 : -1;
        const pos = building.worldPos.clone()
            .addScaledVector(up, BELT_HEIGHT_OFFSET)
            .addScaledVector(fwd, halfZ * sign);

        // Касательная выхода всегда направлена по fwd (-Z), входа — тоже по fwd (-Z внутрь здания)
        return { pos, tangent: fwd, up, building };
    }

    /**
     * Находит ближайший подходящий порт здания или свободный конец сплайна рядом с worldPos.
     */
    findSnapAnchor(worldPos, mode = 'start', maxDist = 3.2) {
        const maxDistSq = maxDist * maxDist;
        let best = null;
        let bestDistSq = maxDistSq;

        // 1. Проверяем порты зданий
        if (this.buildingManager) {
            for (const b of this.buildingManager.buildings.values()) {
                if (b.typeId === 'conveyor' || b.typeId === 'power_pole' || b.typeId === 'solar_panel') continue;
                const canBeSrc = (b.typeId === 'miner' || b.typeId === 'smelter' || b.typeId === 'assembler' || b.typeId === 'storage' || b.typeId === 'logistics_station' || b.typeId === 'interplanetary_tower');
                const canBeDst = (b.typeId === 'smelter' || b.typeId === 'assembler' || b.typeId === 'storage' || b.typeId === 'logistics_station' || b.typeId === 'interplanetary_tower');

                if (mode === 'start' && canBeSrc) {
                    const port = this.getBuildingPort(b, 'output');
                    const d2 = port.pos.distanceToSquared(worldPos);
                    if (d2 < bestDistSq) {
                        bestDistSq = d2;
                        best = { ...port, kind: 'building_out' };
                    }
                } else if (mode === 'end' && canBeDst) {
                    const port = this.getBuildingPort(b, 'input');
                    const d2 = port.pos.distanceToSquared(worldPos);
                    if (d2 < bestDistSq) {
                        bestDistSq = d2;
                        best = { ...port, kind: 'building_in' };
                    }
                }
            }
        }

        // 2. Проверяем свободные концы существующих сплайнов (для цепочек)
        for (let i = 0; i < this.splines.length; i++) {
            const s = this.splines[i];
            if (mode === 'start' && !s.nextSpline && !s.dstBuilding) {
                const last = s.samples[s.samples.length - 1];
                const d2 = last.pos.distanceToSquared(worldPos);
                if (d2 < bestDistSq) {
                    bestDistSq = d2;
                    best = {
                        pos: last.pos.clone(),
                        tangent: last.tangent.clone(),
                        up: last.up.clone(),
                        spline: s,
                        kind: 'spline_end'
                    };
                }
            } else if (mode === 'end' && !s.prevSpline && !s.srcBuilding) {
                const first = s.samples[0];
                const d2 = first.pos.distanceToSquared(worldPos);
                if (d2 < bestDistSq) {
                    bestDistSq = d2;
                    best = {
                        pos: first.pos.clone(),
                        tangent: first.tangent.clone(),
                        up: first.up.clone(),
                        spline: s,
                        kind: 'spline_start'
                    };
                }
            }
        }

        return best;
    }

    /**
     * Строит дискретные сэмплы плавной 3D-кривой Безье с огибанием поверхности сферы.
     */
    buildSplineSamples(startAnchor, endAnchor) {
        const p0 = startAnchor.pos.clone();
        const p3 = endAnchor.pos.clone();
        const straightDist = p0.distanceTo(p3);

        if (straightDist < MIN_SPLINE_LENGTH || straightDist > MAX_SPLINE_LENGTH) {
            return { valid: false, reason: straightDist < MIN_SPLINE_LENGTH ? 'Слишком короткий' : 'Слишком длинный (>68 м)', samples: [], length: straightDist };
        }

        const handleLen = Math.min(straightDist * 0.42, 16.0);
        const startTan = startAnchor.tangent
            ? startAnchor.tangent.clone().normalize()
            : p3.clone().sub(p0).normalize();
        const endTan = endAnchor.tangent
            ? endAnchor.tangent.clone().normalize()
            : p3.clone().sub(p0).normalize();

        const p1 = p0.clone().addScaledVector(startTan, handleLen);
        const p2 = p3.clone().addScaledVector(endTan, -handleLen);

        const segCount = Math.max(8, Math.min(48, Math.ceil(straightDist / 1.4)));
        const planetPos = this.planet.transform.position;
        const rawPts = [];

        for (let i = 0; i <= segCount; i++) {
            const t = i / segCount;
            const u = 1.0 - t;
            const pt = new THREE.Vector3()
                .addScaledVector(p0, u * u * u)
                .addScaledVector(p1, 3 * u * u * t)
                .addScaledVector(p2, 3 * u * t * t)
                .addScaledVector(p3, t * t * t);

            // Не даём ленте проваливаться под рельеф сферы (кроме самых крайних точек портов)
            const dir = pt.clone().sub(planetPos).normalize();
            const minR = this.planet.getSurfaceRadiusAt(dir) + BELT_HEIGHT_OFFSET;
            const curR = pt.distanceTo(planetPos);
            if (curR < minR) {
                pt.copy(planetPos).addScaledVector(dir, minR);
            }
            rawPts.push(pt);
        }

        const samples = [];
        let totalLen = 0;
        let maxSlope = 0;

        for (let i = 0; i < rawPts.length; i++) {
            const pos = rawPts[i];
            if (i > 0) {
                totalLen += pos.distanceTo(rawPts[i - 1]);
            }
            const up = pos.clone().sub(planetPos).normalize();
            const tangent = new THREE.Vector3();
            if (i === 0) tangent.subVectors(rawPts[1], rawPts[0]);
            else if (i === rawPts.length - 1) tangent.subVectors(rawPts[i], rawPts[i - 1]);
            else tangent.subVectors(rawPts[i + 1], rawPts[i - 1]);

            if (tangent.lengthSq() < 1e-6) tangent.copy(startTan);
            else tangent.normalize();

            maxSlope = Math.max(maxSlope, Math.abs(tangent.dot(up)));
            const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
            const orthoUp = new THREE.Vector3().crossVectors(right, tangent).normalize();

            samples.push({
                pos,
                tangent,
                up: orthoUp,
                radialUp: up,
                right,
                dist: totalLen
            });
        }

        const valid = totalLen >= MIN_SPLINE_LENGTH && totalLen <= MAX_SPLINE_LENGTH * 1.25 && maxSlope < 0.78;
        return {
            valid,
            reason: !valid ? (maxSlope >= 0.78 ? 'Слишком крутой уклон' : 'Некорректная длина') : '',
            samples,
            length: totalLen
        };
    }

    /**
     * Экструдирует 3D-геометрию полотна ленты и металлической рамы/бортиков
     * в ЛОКАЛЬНЫХ координатах планеты (чтобы меш жёстко следовал за орбитой через _splinesGroup.position).
     */
    _buildSplineGeometries(samples, length) {
        const n = samples.length;
        const planetPos = this.planet.transform.position;
        // 1. Полотно ленты (ширина 1.18 м, верхняя поверхность y = +0.02)
        const beltPos = [];
        const beltNorm = [];
        const beltUV = [];
        const beltIdx = [];

        const halfW = 0.59;
        for (let i = 0; i < n; i++) {
            const s = samples[i];
            const vCoord = s.dist / 3.0;
            const bx = s.pos.x - planetPos.x;
            const by = s.pos.y - planetPos.y;
            const bz = s.pos.z - planetPos.z;

            const lx = bx - s.right.x * halfW + s.up.x * 0.03;
            const ly = by - s.right.y * halfW + s.up.y * 0.03;
            const lz = bz - s.right.z * halfW + s.up.z * 0.03;

            const rx = bx + s.right.x * halfW + s.up.x * 0.03;
            const ry = by + s.right.y * halfW + s.up.y * 0.03;
            const rz = bz + s.right.z * halfW + s.up.z * 0.03;

            beltPos.push(lx, ly, lz, rx, ry, rz);
            beltNorm.push(s.up.x, s.up.y, s.up.z, s.up.x, s.up.y, s.up.z);
            beltUV.push(0, vCoord, 1, vCoord);

            if (i < n - 1) {
                const a = i * 2;
                const b = a + 1;
                const c = a + 2;
                const d = a + 3;
                beltIdx.push(a, b, d, a, d, c);
            }
        }

        const beltGeo = new THREE.BufferGeometry();
        beltGeo.setAttribute('position', new THREE.Float32BufferAttribute(beltPos, 3));
        beltGeo.setAttribute('normal', new THREE.Float32BufferAttribute(beltNorm, 3));
        beltGeo.setAttribute('uv', new THREE.Float32BufferAttribute(beltUV, 2));
        beltGeo.setIndex(beltIdx);

        // 2. Металлическая рама: подложка + 2 высоких бортика по бокам
        const framePos = [];
        const frameUV = [];
        const frameIdx = [];
        const profile = [
            [-0.72,  0.18],
            [-0.60,  0.18],
            [-0.60, -0.14],
            [ 0.60, -0.14],
            [ 0.60,  0.18],
            [ 0.72,  0.18],
            [ 0.72, -0.18],
            [-0.72, -0.18]
        ];
        const pCount = profile.length;

        for (let i = 0; i < n; i++) {
            const s = samples[i];
            const vCoord = s.dist * 0.35;
            const bx = s.pos.x - planetPos.x;
            const by = s.pos.y - planetPos.y;
            const bz = s.pos.z - planetPos.z;
            for (let k = 0; k < pCount; k++) {
                const [px, py] = profile[k];
                framePos.push(
                    bx + s.right.x * px + s.up.x * py,
                    by + s.right.y * px + s.up.y * py,
                    bz + s.right.z * px + s.up.z * py
                );
                frameUV.push(k / pCount, vCoord);
            }
            if (i < n - 1) {
                const base0 = i * pCount;
                const base1 = (i + 1) * pCount;
                for (let k = 0; k < pCount; k++) {
                    const kn = (k + 1) % pCount;
                    frameIdx.push(base0 + k, base0 + kn, base1 + kn, base0 + k, base1 + kn, base1 + k);
                }
            }
        }

        const frameGeo = new THREE.BufferGeometry();
        frameGeo.setAttribute('position', new THREE.Float32BufferAttribute(framePos, 3));
        frameGeo.setAttribute('uv', new THREE.Float32BufferAttribute(frameUV, 2));
        frameGeo.setIndex(frameIdx);
        frameGeo.computeVertexNormals();

        return { beltGeo, frameGeo };
    }

    /**
     * Обновляет живую 3D-голограмму сплайнового конвейера при строительстве.
     */
    updatePreview(startAnchor, endAnchor) {
        if (!startAnchor || !endAnchor) {
            this.clearPreview();
            return null;
        }

        const built = this.buildSplineSamples(startAnchor, endAnchor);
        if (built.samples.length < 2) {
            this.clearPreview();
            return built;
        }

        const { beltGeo } = this._buildSplineGeometries(built.samples, built.length);
        if (!this._previewMesh) {
            this._previewMesh = new THREE.Mesh(beltGeo, built.valid ? this._previewMatValid : this._previewMatInvalid);
            this._previewMesh.frustumCulled = false;
            this._splinesGroup.add(this._previewMesh);
        } else {
            this._previewMesh.geometry.dispose();
            this._previewMesh.geometry = beltGeo;
            this._previewMesh.material = built.valid ? this._previewMatValid : this._previewMatInvalid;
            this._previewMesh.visible = true;
        }
        return built;
    }

    clearPreview() {
        if (this._previewMesh) {
            this._previewMesh.visible = false;
        }
    }

    /**
     * Создаёт постоянный сплайновый конвейер между двумя якорями.
     */
    placeSpline(startAnchor, endAnchor) {
        const built = this.buildSplineSamples(startAnchor, endAnchor);
        if (!built.valid) return null;

        const { beltGeo, frameGeo } = this._buildSplineGeometries(built.samples, built.length);
        const beltMesh = new THREE.Mesh(beltGeo, this._beltMat);
        beltMesh.receiveShadow = true;
        beltMesh.frustumCulled = false;

        const frameMesh = new THREE.Mesh(frameGeo, this._frameMat);
        frameMesh.castShadow = true;
        frameMesh.receiveShadow = true;
        frameMesh.frustumCulled = false;

        const group = new THREE.Group();
        group.add(beltMesh);
        group.add(frameMesh);
        this._splinesGroup.add(group);

        const spline = {
            id: this._nextId++,
            samples: built.samples,
            length: built.length,
            srcBuilding: startAnchor.kind === 'building_out' ? startAnchor.building : null,
            dstBuilding: endAnchor.kind === 'building_in' ? endAnchor.building : null,
            prevSpline: startAnchor.kind === 'spline_end' ? startAnchor.spline : null,
            nextSpline: endAnchor.kind === 'spline_start' ? endAnchor.spline : null,
            items: [], // [{ itemId, dist }] отсортированы от головы (больший dist) к хвосту
            group,
            beltMesh,
            frameMesh
        };

        if (spline.prevSpline) spline.prevSpline.nextSpline = spline;
        if (spline.nextSpline) spline.nextSpline.prevSpline = spline;

        this.splines.push(spline);
        this._supportsDirty = true;
        return spline;
    }

    /**
     * Сносит сплайновый конвейер и очищает его GPU-ресурсы.
     */
    removeSpline(spline) {
        const idx = this.splines.indexOf(spline);
        if (idx === -1) return false;

        if (spline.prevSpline) spline.prevSpline.nextSpline = null;
        if (spline.nextSpline) spline.nextSpline.prevSpline = null;

        this._splinesGroup.remove(spline.group);
        spline.beltMesh.geometry.dispose();
        spline.frameMesh.geometry.dispose();
        this.splines.splice(idx, 1);
        this._supportsDirty = true;
        return true;
    }

    /**
     * Быстрый raycast по всем сплайновым конвейерам (для сноса по ПКМ).
     */
    raycastSpline(camera, maxDist = 42.0) {
        camera.getWorldPosition(this._tmpRayOrigin);
        camera.getWorldDirection(this._tmpRayDir);

        let best = null;
        let bestDist = maxDist;

        for (let i = 0; i < this.splines.length; i++) {
            const s = this.splines[i];
            for (let k = 0; k < s.samples.length; k += 2) {
                const pt = s.samples[k].pos;
                this._tmpToPt.subVectors(pt, this._tmpRayOrigin);
                const proj = this._tmpToPt.dot(this._tmpRayDir);
                if (proj < 0 || proj > bestDist) continue;
                const perpSq = this._tmpToPt.lengthSq() - proj * proj;
                if (perpSq <= 0.72 * 0.72) {
                    bestDist = proj;
                    best = s;
                }
            }
        }
        return best;
    }

    /**
     * Сдвигает мировые координаты сэмплов сплайнов при орбитальном движении планеты.
     * Сами меши находятся в _splinesGroup (в локальных координатах планеты) и следуют за planetPos автоматически.
     */
    shiftBy(delta) {
        if (this.splines.length === 0) return;
        for (let i = 0; i < this.splines.length; i++) {
            const s = this.splines[i];
            for (let k = 0; k < s.samples.length; k++) {
                s.samples[k].pos.add(delta);
            }
        }
        this._supportsDirty = true;
    }

    /**
     * Вычисляет интерполированную точку и ориентацию на сплайне на дистанции dist (в метрах).
     */
    _sampleAtDist(spline, dist, outPos, outQuat) {
        const samples = spline.samples;
        const lastIdx = samples.length - 1;
        if (dist <= 0) {
            outPos.copy(samples[0].pos).addScaledVector(samples[0].up, 0.22);
            this._tmpBasis.makeBasis(samples[0].right, samples[0].up, samples[0].tangent);
            outQuat.setFromRotationMatrix(this._tmpBasis);
            return;
        }
        if (dist >= spline.length) {
            outPos.copy(samples[lastIdx].pos).addScaledVector(samples[lastIdx].up, 0.22);
            this._tmpBasis.makeBasis(samples[lastIdx].right, samples[lastIdx].up, samples[lastIdx].tangent);
            outQuat.setFromRotationMatrix(this._tmpBasis);
            return;
        }

        // Линейный поиск по сегменту (обычно 8–32 сегмента — мгновенно)
        let lo = 0;
        for (let i = 0; i < lastIdx; i++) {
            if (samples[i + 1].dist >= dist) {
                lo = i;
                break;
            }
        }
        const a = samples[lo];
        const b = samples[lo + 1];
        const segLen = Math.max(1e-5, b.dist - a.dist);
        const t = (dist - a.dist) / segLen;

        outPos.lerpVectors(a.pos, b.pos, t);
        this._tmpUp.lerpVectors(a.up, b.up, t).normalize();
        outPos.addScaledVector(this._tmpUp, 0.22);

        this._tmpRight.lerpVectors(a.right, b.right, t).normalize();
        this._tmpTangent.lerpVectors(a.tangent, b.tangent, t).normalize();
        this._tmpBasis.makeBasis(this._tmpRight, this._tmpUp, this._tmpTangent);
        outQuat.setFromRotationMatrix(this._tmpBasis);
    }

    _canAcceptItem(spline) {
        if (spline.items.length === 0) return true;
        const tail = spline.items[spline.items.length - 1];
        return tail.dist >= ITEM_MIN_SPACING_M;
    }

    /**
     * Логический тик движения предметов по сплайновым конвейерам (30 TPS).
     */
    tick() {
        const dt = 1.0 / (this.simClock?.tickRate ?? 30);
        const stepM = BELT_SPEED_MPS * dt;

        for (let i = 0; i < this.splines.length; i++) {
            const s = this.splines[i];

            // 1. Забор предметов из выходного порта подключённого здания
            if (s.srcBuilding && this._canAcceptItem(s)) {
                const b = s.srcBuilding;
                const canOutput = (b.typeId !== 'logistics_station' && b.typeId !== 'interplanetary_tower') || b.logisticsMode === 'demand';
                if (canOutput && b.outputs && b.outputs.size > 0) {
                    for (const [itemId, count] of b.outputs) {
                        if (count > 0) {
                            const taken = b.extractItem(itemId, 1);
                            if (taken > 0) {
                                s.items.push({ itemId, dist: 0.05 });
                                break;
                            }
                        }
                    }
                }
            }

            // 2. Продвижение предметов от головы (индекс 0) к хвосту
            const items = s.items;
            for (let k = 0; k < items.length; k++) {
                const it = items[k];
                const maxAllowed = k === 0 ? s.length : items[k - 1].dist - ITEM_MIN_SPACING_M;
                it.dist = Math.min(maxAllowed, it.dist + stepM);
            }

            // 3. Передача головного предмета в целевое здание или следующий сплайн
            if (items.length > 0 && items[0].dist >= s.length - 0.08) {
                const head = items[0];
                let transferred = false;

                if (s.nextSpline && this._canAcceptItem(s.nextSpline)) {
                    s.nextSpline.items.push({ itemId: head.itemId, dist: 0.02 });
                    transferred = true;
                } else if (s.dstBuilding) {
                    const accepted = s.dstBuilding.insertItem(head.itemId, 1);
                    transferred = accepted > 0;
                }

                if (transferred) {
                    items.shift();
                } else {
                    head.dist = s.length - 0.08;
                }
            }
        }
    }

    _rebuildSupports() {
        if (!this._supportMesh) return;
        let count = 0;
        const upAxis = new THREE.Vector3(0, 1, 0);

        for (let i = 0; i < this.splines.length; i++) {
            const s = this.splines[i];
            let nextSupDist = s.srcBuilding ? 5.5 : 0.2;
            const endLimit = s.dstBuilding ? s.length - 2.5 : s.length;

            for (let k = 0; k < s.samples.length; k++) {
                if (count >= MAX_SUPPORTS) break;
                const pt = s.samples[k];
                if (pt.dist >= nextSupDist && pt.dist <= endLimit) {
                    this._tmpQuat.setFromUnitVectors(upAxis, pt.radialUp);
                    this._tmpScale.set(1, 1, 1);
                    this._tmpMatrix.compose(pt.pos, this._tmpQuat, this._tmpScale);
                    this._supportMesh.setMatrixAt(count, this._tmpMatrix);
                    count++;
                    nextSupDist = pt.dist + 6.5;
                }
            }
        }

        this._supportMesh.count = count;
        this._supportMesh.instanceMatrix.needsUpdate = true;
    }

    update(deltaTime) {
        const simActive = !this.simClock || !this.simClock.isPaused;
        const scale = this.simClock ? this.simClock.timeScale : 1.0;

        // Анимация бегущей резиновой ленты (синхронна со скоростью предметов 3.2 м/с)
        if (this._beltTex && simActive) {
            this._beltTex.offset.y = (this._beltTex.offset.y - Math.min(deltaTime, 0.05) * (BELT_SPEED_MPS / 3.0) * scale) % 1.0;
        }

        if (this._supportsDirty) {
            this._supportsDirty = false;
            this._rebuildSupports();
        }

        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._itemMesh) return;

        const planetPos = this.planet.transform.position;
        this._splinesGroup.position.copy(planetPos);
        const { camDist, horizonCos } = computeHorizonData(camera.position, planetPos, this.planet.radius, 0.07, this._tmpCamDir);
        const isFar = camDist > this.planet.radius + this.renderDistance + 220.0;
        this._splinesGroup.visible = !isFar;
        if (this._supportMesh) this._supportMesh.visible = !isFar;

        if (isFar) {
            if (this._itemMesh.count !== 0) this._itemMesh.count = 0;
            return;
        }

        const maxDistSq = this.renderDistance * this.renderDistance;
        const camPos = camera.position;
        let count = 0;

        for (let i = 0; i < this.splines.length; i++) {
            const s = this.splines[i];
            const midPt = s.samples[Math.floor(s.samples.length * 0.5)].pos;
            const visible = midPt.distanceToSquared(camPos) <= maxDistSq
                && isAboveHorizon(midPt, planetPos, this._tmpCamDir, horizonCos);

            // Выгружаем/скрываем сам 3D-меш сплайна за дальностью отрисовки и за горизонтом
            s.group.visible = visible;
            if (!visible || s.items.length === 0) continue;

            for (let k = 0; k < s.items.length; k++) {
                if (count >= MAX_RENDERED_ITEMS) break;
                const it = s.items[k];
                this._sampleAtDist(s, it.dist, this._tmpPos, this._tmpQuat);
                this._tmpScale.set(1, 1, 1);
                this._tmpMatrix.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
                this._itemMesh.setMatrixAt(count, this._tmpMatrix);

                const itemDef = ItemRegistry.get(it.itemId);
                this._tmpColor.setHex(itemDef ? itemDef.color : 0xffffff);
                this._itemMesh.setColorAt(count, this._tmpColor);
                count++;
            }
        }

        this._itemMesh.count = count;
        if (count > 0) {
            this._itemMesh.instanceMatrix.needsUpdate = true;
            if (this._itemMesh.instanceColor) this._itemMesh.instanceColor.needsUpdate = true;
        }
    }
}

