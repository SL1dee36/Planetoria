// src/planet/Planet.js
// Компонент сферической планеты на базе Marching Cubes (3D SDF + динамический стриминг 3D-чанков).
// Поддерживает крупные планеты (R >= 2000 м) за счёт разреженного кэша чанков вокруг камеры,
// 3 уровней LOD, Frustum Culling и Horizon Culling.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { Noise3D } from '../math/Noise3D.js';
import { buildMarchingCubesChunk } from '../math/MarchingCubes.js';

const LOD_CONFIGS = [
    { cellsPerAxis: 16, maxDistance: 110 }, // LOD 0: высокая детализация вблизи (шаг 2.0 м)
    { cellsPerAxis: 8,  maxDistance: 230 }, // LOD 1: средняя детализация (шаг 4.0 м)
    { cellsPerAxis: 4,  maxDistance: Infinity } // LOD 2: дальний горизонт (шаг 8.0 м)
];

export class Planet extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.radius = options.radius ?? 2000;
        this.noiseScale = options.noiseScale ?? 14.0;
        this.heightAmplitude = options.heightAmplitude ?? 16.0;
        this.gravity = options.gravity ?? 32.0;
        this.seed = options.seed ?? 4201;

        this.chunkWorldSize = options.chunkWorldSize ?? 32;
        this.viewRadius = options.viewRadius ?? 380;
        this.maxChunksPerFrame = options.maxChunksPerFrame ?? 6;

        this.noise = new Noise3D(this.seed);
        this.chunksGroup = new THREE.Group();
        this.chunks = new Map();
        this.material = null;
        this.coreMesh = null;

        this._frustum = new THREE.Frustum();
        this._projScreenMatrix = new THREE.Matrix4();
        this._camLocalPos = new THREE.Vector3();
        this._camDir = new THREE.Vector3();
        this._chunkDir = new THREE.Vector3();
        this._isFirstUpdate = true;
    }

    start() {
        this.transform.add(this.chunksGroup);
        this.material = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.88,
            metalness: 0.06
        });

        // Базовая сфера-подложка чуть ниже минимального рельефа, чтобы не было просветов на горизонте
        const coreGeo = new THREE.SphereGeometry(this.radius - this.heightAmplitude - 2.0, 64, 48);
        const coreMat = new THREE.MeshStandardMaterial({
            color: 0x1b2638,
            roughness: 0.95,
            metalness: 0.05
        });
        this.coreMesh = new THREE.Mesh(coreGeo, coreMat);
        this.coreMesh.receiveShadow = true;
        this.transform.add(this.coreMesh);
    }

    update() {
        const camera = this.engine?.renderer?.camera;
        if (!camera) return;

        camera.updateMatrixWorld();
        this._projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        this._frustum.setFromProjectionMatrix(this._projScreenMatrix);

        this._camLocalPos.copy(camera.position).sub(this.transform.position);
        const camDist = this._camLocalPos.length();
        this._camDir.copy(this._camLocalPos).normalize();

        const size = this.chunkWorldSize;
        const boundingRadius = size * Math.sqrt(3) * 0.5;
        const maxSurfaceR = this.radius + this.heightAmplitude + 4.0;
        const minSurfaceR = Math.max(0, this.radius - this.heightAmplitude - 4.0);

        // Вычисляем диапазон индексов чанков только в пределах viewRadius вокруг камеры
        const minCx = Math.floor((this._camLocalPos.x - this.viewRadius) / size);
        const maxCx = Math.floor((this._camLocalPos.x + this.viewRadius) / size);
        const minCy = Math.floor((this._camLocalPos.y - this.viewRadius) / size);
        const maxCy = Math.floor((this._camLocalPos.y + this.viewRadius) / size);
        const minCz = Math.floor((this._camLocalPos.z - this.viewRadius) / size);
        const maxCz = Math.floor((this._camLocalPos.z + this.viewRadius) / size);

        // Косинус горизонта (с запасом под размер чанка)
        const horizonCos = camDist > maxSurfaceR
            ? -(maxSurfaceR / camDist) - 0.25
            : -0.35;

        // 1. Выгружаем чанки, ушедшие далеко за пределы viewRadius
        const unloadDistSq = (this.viewRadius * 1.3) ** 2;
        for (const [key, chunk] of this.chunks) {
            if (chunk.center.distanceToSquared(this._camLocalPos) > unloadDistSq) {
                if (chunk.mesh) {
                    this.chunksGroup.remove(chunk.mesh);
                    chunk.mesh.geometry.dispose();
                }
                this.chunks.delete(key);
            }
        }

        const rebuildQueue = [];
        const viewRadiusSq = this.viewRadius * this.viewRadius;

        // 2. Регистрируем и проверяем только чанки поверхностной оболочки в радиусе обзора
        for (let cz = minCz; cz <= maxCz; cz++) {
            const oz = cz * size;
            const centerZ = oz + size * 0.5;

            for (let cy = minCy; cy <= maxCy; cy++) {
                const oy = cy * size;
                const centerY = oy + size * 0.5;

                for (let cx = minCx; cx <= maxCx; cx++) {
                    const ox = cx * size;
                    const centerX = ox + size * 0.5;

                    // Отсечение по сфере поверхности планеты (O(1))
                    const distToOrigin = Math.sqrt(centerX * centerX + centerY * centerY + centerZ * centerZ);
                    if (distToOrigin + boundingRadius < minSurfaceR) continue;
                    if (distToOrigin - boundingRadius > maxSurfaceR) continue;

                    // Отсечение по дистанции обзора от камеры
                    const dx = centerX - this._camLocalPos.x;
                    const dy = centerY - this._camLocalPos.y;
                    const dz = centerZ - this._camLocalPos.z;
                    const distToCamSq = dx * dx + dy * dy + dz * dz;
                    if (distToCamSq > viewRadiusSq) continue;

                    const key = `${cx},${cy},${cz}`;
                    let chunk = this.chunks.get(key);
                    if (!chunk) {
                        const center = new THREE.Vector3(centerX, centerY, centerZ);
                        chunk = {
                            originX: ox,
                            originY: oy,
                            originZ: oz,
                            center,
                            boundingSphere: new THREE.Sphere(center.clone(), boundingRadius),
                            currentLod: -1,
                            isEmpty: false,
                            mesh: null
                        };
                        this.chunks.set(key, chunk);
                    }

                    // Horizon Culling
                    this._chunkDir.copy(chunk.center).normalize();
                    const isBehindHorizon = this._chunkDir.dot(this._camDir) < horizonCos;

                    // Frustum Culling
                    const inFrustum = !isBehindHorizon && this._frustum.intersectsSphere(chunk.boundingSphere);
                    if (!inFrustum) {
                        if (chunk.mesh) chunk.mesh.visible = false;
                        continue;
                    }

                    if (chunk.mesh) chunk.mesh.visible = true;

                    const dist = Math.sqrt(distToCamSq);
                    let targetLod = LOD_CONFIGS.length - 1;
                    for (let l = 0; l < LOD_CONFIGS.length; l++) {
                        if (dist <= LOD_CONFIGS[l].maxDistance) {
                            targetLod = l;
                            break;
                        }
                    }

                    if (chunk.currentLod !== targetLod && !chunk.isEmpty) {
                        rebuildQueue.push({ chunk, targetLod, dist });
                    }
                }
            }
        }

        // 3. Потоковая генерация ближайших видимых чанков в рамках бюджета кадра
        if (rebuildQueue.length > 0) {
            rebuildQueue.sort((a, b) => a.dist - b.dist);
            const budget = this._isFirstUpdate ? 24 : this.maxChunksPerFrame;
            const count = Math.min(budget, rebuildQueue.length);

            for (let i = 0; i < count; i++) {
                const { chunk, targetLod } = rebuildQueue[i];
                this._buildChunkAtLod(chunk, targetLod);
            }
        }

        this._isFirstUpdate = false;
    }

    /**
     * Возвращает массив видимых мешей чанков для Raycasting.
     * @returns {THREE.Mesh[]}
     */
    getRaycastTargets() {
        const targets = [];
        for (const chunk of this.chunks.values()) {
            if (chunk.mesh && chunk.mesh.visible) {
                targets.push(chunk.mesh);
            }
        }
        return targets;
    }

    /**
     * Высота рельефа (смещение от базового радиуса) по единичному направлению.
     */
    sampleHeightXYZ(dx, dy, dz) {
        const nx = dx * this.noiseScale;
        const ny = dy * this.noiseScale;
        const nz = dz * this.noiseScale;

        const base = this.noise.fbm(nx, ny, nz, 4, 2.1, 0.5);
        const shaped = Math.sign(base) * Math.pow(Math.abs(base), 1.2);
        return shaped * this.heightAmplitude;
    }

    sampleHeight(unitDir) {
        return this.sampleHeightXYZ(unitDir.x, unitDir.y, unitDir.z);
    }

    getSurfaceRadiusAt(unitDir) {
        return this.radius + this.sampleHeightXYZ(unitDir.x, unitDir.y, unitDir.z);
    }

    /**
     * 3D Signed Distance Field планеты (< 0 внутри грунта, > 0 воздух).
     */
    sampleSDF(x, y, z) {
        const r = Math.sqrt(x * x + y * y + z * z);
        if (r < 1e-4) return -this.radius;

        const invR = 1.0 / r;
        const surfaceR = this.radius + this.sampleHeightXYZ(x * invR, y * invR, z * invR);
        return r - surfaceR;
    }

    _sampleNormal(x, y, z, out, offset) {
        const eps = 0.45;
        const nx = this.sampleSDF(x + eps, y, z) - this.sampleSDF(x - eps, y, z);
        const ny = this.sampleSDF(x, y + eps, z) - this.sampleSDF(x, y - eps, z);
        const nz = this.sampleSDF(x, y, z + eps) - this.sampleSDF(x, y, z - eps);

        const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (len > 1e-6) {
            const inv = 1.0 / len;
            out[offset]     = nx * inv;
            out[offset + 1] = ny * inv;
            out[offset + 2] = nz * inv;
        } else {
            out[offset]     = 0;
            out[offset + 1] = 1;
            out[offset + 2] = 0;
        }
    }

    _sampleColor(x, y, z, out, offset) {
        const r = Math.sqrt(x * x + y * y + z * z);
        const heightOffset = r - this.radius;
        const t = THREE.MathUtils.clamp(
            (heightOffset + this.heightAmplitude) / (this.heightAmplitude * 2),
            0,
            1
        );

        let cr, cg, cb;
        if (t < 0.35) {
            const k = t / 0.35;
            cr = 0.18 + (0.24 - 0.18) * k;
            cg = 0.25 + (0.42 - 0.25) * k;
            cb = 0.36 + (0.38 - 0.36) * k;
        } else if (t < 0.7) {
            const k = (t - 0.35) / 0.35;
            cr = 0.24 + (0.55 - 0.24) * k;
            cg = 0.42 + (0.48 - 0.42) * k;
            cb = 0.38 + (0.34 - 0.38) * k;
        } else {
            const k = (t - 0.7) / 0.3;
            cr = 0.55 + (0.76 - 0.55) * k;
            cg = 0.48 + (0.78 - 0.48) * k;
            cb = 0.34 + (0.82 - 0.34) * k;
        }

        out[offset]     = cr;
        out[offset + 1] = cg;
        out[offset + 2] = cb;
    }

    _buildChunkAtLod(chunk, lodIndex) {
        const cellsPerAxis = LOD_CONFIGS[lodIndex].cellsPerAxis;
        const voxelSize = this.chunkWorldSize / cellsPerAxis;

        const meshData = buildMarchingCubesChunk({
            originX: chunk.originX,
            originY: chunk.originY,
            originZ: chunk.originZ,
            cellsPerAxis,
            voxelSize,
            sampleSDF: (x, y, z) => this.sampleSDF(x, y, z),
            sampleNormal: (x, y, z, out, off) => this._sampleNormal(x, y, z, out, off),
            sampleColor: (x, y, z, out, off) => this._sampleColor(x, y, z, out, off)
        });

        if (!meshData) {
            if (chunk.mesh) {
                this.chunksGroup.remove(chunk.mesh);
                chunk.mesh.geometry.dispose();
                chunk.mesh = null;
            }
            chunk.currentLod = lodIndex;
            if (lodIndex === 0) chunk.isEmpty = true;
            return;
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(meshData.colors, 3));
        geometry.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
        geometry.computeBoundingSphere();

        if (chunk.mesh) {
            chunk.mesh.geometry.dispose();
            chunk.mesh.geometry = geometry;
        } else {
            const mesh = new THREE.Mesh(geometry, this.material);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            chunk.mesh = mesh;
            this.chunksGroup.add(mesh);
        }

        chunk.mesh.visible = true;
        chunk.currentLod = lodIndex;
    }
}
