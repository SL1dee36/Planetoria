// src/planet/ResourceField.js
// Генератор органических ресурсных жил случайной формы и размера на сферической планете.
// Смешивается с землёй в Marching Cubes (sampleTerrainTint) и рендерит
// естественные выходы породы + кристаллические вкрапления через 2 InstancedMesh.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';
import { Noise3D } from '../math/Noise3D.js';
import { computeHorizonData, isAboveHorizon } from '../math/SphereMath.js';
import { createOreRockTexture } from '../factory/ProceduralTextures.js';

const PATCH_RESOURCE_TYPES = ['iron_ore', 'copper_ore', 'coal', 'stone'];

// Минеральные оттенки для смешивания с землёй и породой
const ORE_PALETTES = {
    iron_ore:   { ground: 0x3b4d63, rock: 0x475569, crystal: 0x7dd3fc },
    copper_ore: { ground: 0x7c3f21, rock: 0x5c4033, crystal: 0xf97316 },
    coal:       { ground: 0x1e2229, rock: 0x262b33, crystal: 0x111827 },
    stone:      { ground: 0x6b7075, rock: 0x787d82, crystal: 0xb4bac2 }
};

export class ResourceField extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet;
        this.grid = options.grid;
        this.spawnDir = (options.spawnDir ?? new THREE.Vector3(0, 1, 0)).clone().normalize();
        this.seed = options.seed ?? 7731;
        this.patchCount = options.patchCount ?? 240;
        this.renderDistance = options.renderDistance ?? 320;
        this.maxRockInstances = options.maxRockInstances ?? 4096;
        this.maxCrystalInstances = options.maxCrystalInstances ?? 6144;

        this.shapeNoise = new Noise3D(this.seed + 91);

        /** @type {Map<number, Object>} cellId -> deposit */
        this.deposits = new Map();
        /** @type {Array<Object>} Единые геологические пятна жил */
        this.patches = [];
        /** @type {Array<Array<Object>>} Пространственное разбиение жил по 6 граням куба для O(1) смешивания с землёй */
        this._patchesByFace = [[], [], [], [], [], []];

        this._rockProps = [];
        this._crystalProps = [];

        this._rockMesh = null;
        this._crystalMesh = null;
        this._lastUpdatePos = new THREE.Vector3(Infinity, Infinity, Infinity);
        this._dirty = true;

        this._tmpMatrix = new THREE.Matrix4();
        this._tmpDir = new THREE.Vector3();
        this._tmpCamDir = new THREE.Vector3();
        this._tmpColor = new THREE.Color();
        this._isFarHidden = false;
    }

    start() {
        this._generatePatches();
        this._createInstancedMeshes();
    }

    update() {
        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._rockMesh || !this._crystalMesh) return;

        const planetPos = this.planet.transform.position;
        const { camDist, horizonCos } = computeHorizonData(camera.position, planetPos, this.planet.radius, 0.06, this._tmpCamDir);
        if (camDist > this.planet.radius + this.renderDistance + 220.0) {
            if (!this._isFarHidden) {
                this._isFarHidden = true;
                this._rockMesh.count = 0;
                this._crystalMesh.count = 0;
            }
            return;
        }
        if (this._isFarHidden) {
            this._isFarHidden = false;
            this._dirty = true;
        }

        if (!this._dirty && camera.position.distanceToSquared(this._lastUpdatePos) < 144) {
            return;
        }

        this._lastUpdatePos.copy(camera.position);
        this._dirty = false;
        this._rebuildVisibleInstances(camera.position, planetPos, horizonCos);
    }

    getDepositAt(cellId) {
        return this.deposits.get(cellId) ?? null;
    }

    extractFrom(cellId, requested = 1) {
        const dep = this.deposits.get(cellId);
        if (!dep || dep.amount <= 0) return 0;

        const taken = Math.min(dep.amount, requested);
        dep.amount -= taken;

        if (dep.amount <= 0) {
            this.deposits.delete(cellId);
            this._dirty = true;
        }

        return taken;
    }

    /**
     * Вычисляет примесь минерального цвета жилы для вершины рельефа Marching Cubes (x, y, z).
     * Возвращает null, если точка вне всех жил, либо { r, g, b, blend }.
     */
    sampleTerrainTint(x, y, z, out) {
        // Определяем доминирующую грань куба для быстрого отсечения
        const ax = Math.abs(x);
        const ay = Math.abs(y);
        const az = Math.abs(z);
        let faceId = 0;
        if (ax >= ay && ax >= az) faceId = x >= 0 ? 0 : 1;
        else if (ay >= ax && ay >= az) faceId = y >= 0 ? 2 : 3;
        else faceId = z >= 0 ? 4 : 5;

        const list = this._patchesByFace[faceId];
        if (list.length === 0) return false;

        for (let i = 0; i < list.length; i++) {
            const p = list[i];
            const dx = x - p.center.x;
            const dy = y - p.center.y;
            const dz = z - p.center.z;
            const distSq = dx * dx + dy * dy + dz * dz;

            if (distSq > p.blendRadiusSq) continue;

            const dist = Math.sqrt(distSq);
            // Шумовое искажение границы пятна для естественного рваного края
            const warp = this.shapeNoise.noise(x * 0.14 + p.seedOffset, y * 0.14, z * 0.14) * p.baseRadius * 0.42;
            const effectiveDist = dist + warp;

            if (effectiveDist >= p.blendRadius) continue;

            const t = THREE.MathUtils.clamp(1.0 - effectiveDist / p.blendRadius, 0, 1);
            const blend = t * t * (3 - 2 * t) * 0.82; // Плавный smoothstep в землю

            out[0] = p.groundR;
            out[1] = p.groundG;
            out[2] = p.groundB;
            out[3] = blend;
            return true;
        }

        return false;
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

        // 1. Гарантированные стартовые жилы в окрестности точки спавна игрока
        const ref = Math.abs(this.spawnDir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const tanU = new THREE.Vector3().crossVectors(ref, this.spawnDir).normalize();
        const tanV = new THREE.Vector3().crossVectors(this.spawnDir, tanU).normalize();

        const starterSpecs = [
            { itemId: 'iron_ore',   ou:  0.011, ov:  0.005, radiusMeters: 7.5 },
            { itemId: 'copper_ore', ou: -0.011, ov:  0.008, radiusMeters: 6.8 },
            { itemId: 'coal',       ou:  0.006, ov: -0.012, radiusMeters: 6.2 },
            { itemId: 'stone',      ou: -0.009, ov: -0.010, radiusMeters: 5.5 }
        ];

        for (let i = 0; i < starterSpecs.length; i++) {
            const s = starterSpecs[i];
            const dir = this.spawnDir.clone()
                .addScaledVector(tanU, s.ou)
                .addScaledVector(tanV, s.ov)
                .normalize();
            this._createOrganicPatch(dir, s.itemId, s.radiusMeters, 18000, rand);
        }

        // 2. Случайные органические месторождения на суше по всей сфере
        let placed = 0;
        let attempts = 0;
        while (placed < this.patchCount && attempts < this.patchCount * 4) {
            attempts++;
            const theta = rand() * Math.PI * 2;
            const phi = Math.acos(2 * rand() - 1);
            this._tmpDir.set(
                Math.sin(phi) * Math.cos(theta),
                Math.sin(phi) * Math.sin(theta),
                Math.cos(phi)
            );

            // Не размещаем жилы под водой (океаны/моря/реки)
            if (this.planet.sampleBiomeAt && this.planet.sampleBiomeAt(this._tmpDir).isWater) {
                continue;
            }

            const itemId = PATCH_RESOURCE_TYPES[Math.floor(rand() * PATCH_RESOURCE_TYPES.length)];
            const radiusMeters = 4.5 + rand() * 7.5;
            const baseAmount = 9000 + Math.floor(rand() * 26000);

            this._createOrganicPatch(this._tmpDir.clone(), itemId, radiusMeters, baseAmount, rand);
            placed++;
        }
    }

    _createOrganicPatch(centerDir, itemId, radiusMeters, baseAmount, rand) {
        const planetPos = this.planet.transform.position;
        const surfaceR = this.planet.getSurfaceRadiusAt(centerDir);
        const center = planetPos.clone().addScaledVector(centerDir, surfaceR);
        const centerCell = this.grid.directionToCell(centerDir);

        const palette = ORE_PALETTES[itemId] ?? ORE_PALETTES.stone;
        const groundCol = new THREE.Color(palette.ground);
        const seedOffset = rand() * 500;
        const blendRadius = radiusMeters * 1.45;

        const patch = {
            itemId,
            center,
            centerDir,
            faceId: centerCell.faceId,
            baseRadius: radiusMeters,
            blendRadius,
            blendRadiusSq: blendRadius * blendRadius,
            seedOffset,
            groundR: groundCol.r,
            groundG: groundCol.g,
            groundB: groundCol.b
        };

        this.patches.push(patch);
        this._patchesByFace[centerCell.faceId].push(patch);

        // 1. Привязываем ячейки сетки внутри органического контура к жиле (для буров)
        const cellSpan = Math.ceil(radiusMeters / this.grid.cellSize) + 1;
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();

        for (let dv = -cellSpan; dv <= cellSpan; dv++) {
            for (let du = -cellSpan; du <= cellSpan; du++) {
                const cell = this.grid.getNeighbor(centerCell.faceId, centerCell.u, centerCell.v, du, dv);
                if (this.deposits.has(cell.cellId)) continue;

                this.grid.getCellTransform(cell.faceId, cell.u, cell.v, 0, pos, quat);
                const dist = pos.distanceTo(center);
                const warp = this.shapeNoise.noise(pos.x * 0.14 + seedOffset, pos.y * 0.14, pos.z * 0.14) * radiusMeters * 0.42;

                if (dist + warp <= radiusMeters) {
                    const richness = Math.max(0.25, 1.0 - (dist / radiusMeters) * 0.65);
                    this.deposits.set(cell.cellId, {
                        cellId: cell.cellId,
                        faceId: cell.faceId,
                        u: cell.u,
                        v: cell.v,
                        itemId,
                        amount: Math.max(800, Math.round(baseAmount * richness))
                    });
                }
            }
        }

        // 2. Генерируем органический кластер (единая неровная скальная корка + вкрапления кристаллов)
        // Строим локальный касательный базис в центре жилы
        const refAxis = Math.abs(centerDir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const tangentU = new THREE.Vector3().crossVectors(refAxis, centerDir).normalize();
        const tangentV = new THREE.Vector3().crossVectors(centerDir, tangentU).normalize();

        const rockCount = Math.round(5 + radiusMeters * 1.4);
        const crystalCount = Math.round(8 + radiusMeters * 2.2);

        const placeProp = (list, count, isOreSeam) => {
            for (let i = 0; i < count; i++) {
                const angle = rand() * Math.PI * 2;
                const radialFrac = Math.pow(rand(), isOreSeam ? 0.8 : 0.65);
                const dist = radialFrac * radiusMeters * 0.9;

                const samplePos = center.clone()
                    .addScaledVector(tangentU, Math.cos(angle) * dist)
                    .addScaledVector(tangentV, Math.sin(angle) * dist);

                const dir = samplePos.clone().sub(planetPos).normalize();
                const rSurf = this.planet.getSurfaceRadiusAt(dir);
                const worldPos = planetPos.clone().addScaledVector(dir, rSurf);

                const warp = this.shapeNoise.noise(worldPos.x * 0.14 + seedOffset, worldPos.y * 0.14, worldPos.z * 0.14) * radiusMeters * 0.42;
                if (dist + warp > radiusMeters) continue;

                const edgeFade = THREE.MathUtils.clamp(1.0 - (dist / radiusMeters) * 0.7, 0.35, 1.0);

                // Выравниваем по локальной нормали рельефа (градиент SDF), чтобы пласт плотно прилегал к склону
                const lx = worldPos.x - planetPos.x;
                const ly = worldPos.y - planetPos.y;
                const lz = worldPos.z - planetPos.z;
                const eps = 1.0;
                const surfNormal = new THREE.Vector3(
                    this.planet.sampleSDF(lx + eps, ly, lz) - this.planet.sampleSDF(lx - eps, ly, lz),
                    this.planet.sampleSDF(lx, ly + eps, lz) - this.planet.sampleSDF(lx, ly - eps, lz),
                    this.planet.sampleSDF(lx, ly, lz + eps) - this.planet.sampleSDF(lx, ly, lz - eps)
                ).normalize();

                const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), surfNormal);
                const yawQ = new THREE.Quaternion().setFromEuler(
                    new THREE.Euler(
                        (rand() - 0.5) * 0.16,
                        rand() * Math.PI * 2,
                        (rand() - 0.5) * 0.16
                    )
                );
                q.multiply(yawQ);

                // Глубоко утапливаем основание под аппроксимацию Marching Cubes, чтобы исключить левитацию
                worldPos.addScaledVector(surfNormal, isOreSeam ? -0.18 : -0.26);

                const scale = isOreSeam
                    ? new THREE.Vector3(
                        (0.65 + rand() * 0.85) * edgeFade,
                        (0.32 + rand() * 0.35) * edgeFade,
                        (0.55 + rand() * 0.75) * edgeFade
                    )
                    : new THREE.Vector3(
                        (1.4 + rand() * 1.5) * edgeFade,
                        (0.45 + rand() * 0.35) * edgeFade,
                        (1.3 + rand() * 1.4) * edgeFade
                    );

                list.push({
                    worldPos,
                    quaternion: q,
                    scale,
                    colorHex: isOreSeam ? palette.crystal : palette.rock
                });
            }
        };

        placeProp(this._rockProps, rockCount, false);
        placeProp(this._crystalProps, crystalCount, true);
    }

    _createDisplacedRockGeo(baseGeo, noiseAmp, bottomDepth) {
        const geo = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const y = pos.getY(i);
            const z = pos.getZ(i);

            const n = this.shapeNoise.noise(x * 2.1 + 3.7, y * 2.1, z * 2.1 - 1.4);
            const scaleXZ = 1.0 + n * noiseAmp;
            // Нижнюю часть вытягиваем глубоко под землю, верхнюю слегка ломаем
            const newY = y < 0 ? (y * bottomDepth) : (y * (0.85 + Math.abs(n) * 0.35));
            pos.setXYZ(i, x * scaleXZ, newY, z * scaleXZ);
        }
        geo.computeVertexNormals();
        return geo;
    }

    _createInstancedMeshes() {
        const rockTex = createOreRockTexture();

        // 1. Низкие слоистые пласты материнской породы (глубоко вросли в грунт, не висят на склонах)
        const rawSlab = new THREE.CylinderGeometry(0.85, 1.15, 0.9, 7, 2);
        const rockGeo = this._createDisplacedRockGeo(rawSlab, 0.24, 1.8);
        const rockMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: rockTex,
            roughness: 0.92,
            metalness: 0.08,
            flatShading: true
        });

        this._rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, this.maxRockInstances);
        this._rockMesh.castShadow = true;
        this._rockMesh.receiveShadow = true;
        this._rockMesh.frustumCulled = false;
        this._rockMesh.count = 0;
        this.transform.add(this._rockMesh);

        // 2. Рваные рудные выходы / металлические самородки (вплавлены в пласт, без торчащих кристаллов)
        const rawSeam = new THREE.IcosahedronGeometry(0.75, 1);
        const seamGeo = this._createDisplacedRockGeo(rawSeam, 0.32, 1.4);
        const seamMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: rockTex,
            roughness: 0.35,
            metalness: 0.72,
            flatShading: true
        });

        this._crystalMesh = new THREE.InstancedMesh(seamGeo, seamMat, this.maxCrystalInstances);
        this._crystalMesh.castShadow = true;
        this._crystalMesh.receiveShadow = true;
        this._crystalMesh.frustumCulled = false;
        this._crystalMesh.count = 0;
        this.transform.add(this._crystalMesh);
    }

    _rebuildVisibleInstances(camPos, planetPos, horizonCos) {
        const maxDistSq = this.renderDistance * this.renderDistance;

        const fillMesh = (mesh, list, maxCap) => {
            let count = 0;
            for (let i = 0; i < list.length; i++) {
                if (count >= maxCap) break;
                const prop = list[i];
                if (prop.worldPos.distanceToSquared(camPos) > maxDistSq) continue;
                if (!isAboveHorizon(prop.worldPos, planetPos, this._tmpCamDir, horizonCos)) continue;

                this._tmpMatrix.compose(prop.worldPos, prop.quaternion, prop.scale);
                mesh.setMatrixAt(count, this._tmpMatrix);

                this._tmpColor.setHex(prop.colorHex);
                mesh.setColorAt(count, this._tmpColor);
                count++;
            }
            mesh.count = count;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        };

        fillMesh(this._rockMesh, this._rockProps, this.maxRockInstances);
        fillMesh(this._crystalMesh, this._crystalProps, this.maxCrystalInstances);
    }
}
