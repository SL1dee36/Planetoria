// src/planet/Planet.js
// Компонент сферической планеты на базе Marching Cubes (3D SDF + 3D-чанки)
// с системой LOD (3 уровня детализации), Frustum Culling, Horizon Culling
// и инкрементальной потоковой подгрузкой чанков без фризов.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { Noise3D } from '../math/Noise3D.js';
import { buildMarchingCubesChunk } from '../math/MarchingCubes.js';

const LOD_CONFIGS = [
    { cellsPerAxis: 16, maxDistance: 44 }, // LOD 0: высокая детализация рядом с камерой
    { cellsPerAxis: 8,  maxDistance: 80 }, // LOD 1: средняя детализация
    { cellsPerAxis: 4,  maxDistance: Infinity } // LOD 2: дальние чанки у горизонта
];

export class Planet extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.radius = options.radius ?? 45;
        this.noiseScale = options.noiseScale ?? 2.2;
        this.heightAmplitude = options.heightAmplitude ?? 3.2;
        this.gravity = options.gravity ?? 32.0;
        this.seed = options.seed ?? 4201;

        this.chunkWorldSize = options.chunkWorldSize ?? 24;
        this.maxChunksPerFrame = options.maxChunksPerFrame ?? 5;

        this.noise = new Noise3D(this.seed);
        this.chunksGroup = new THREE.Group();
        this.chunks = [];
        this.material = null;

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
            roughness: 0.85,
            metalness: 0.08
        });
        this._initChunkDescriptors();
    }

    update() {
        const camera = this.engine?.renderer?.camera;
        if (!camera) return;

        // Обновляем матрицу фрустума камеры
        camera.updateMatrixWorld();
        this._projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        this._frustum.setFromProjectionMatrix(this._projScreenMatrix);

        // Позиция камеры в локальном пространстве планеты
        this._camLocalPos.copy(camera.position).sub(this.transform.position);
        const camDist = this._camLocalPos.length();
        this._camDir.copy(this._camLocalPos).normalize();

        // Косинус угла отсечения обратной стороны сферы (с запасом под высоту рельефа и размер чанка)
        const maxSurfaceR = this.radius + this.heightAmplitude;
        const horizonCos = camDist > maxSurfaceR
            ? -(maxSurfaceR / camDist) - 0.35
            : -1.0;

        const rebuildQueue = [];

        for (let i = 0; i < this.chunks.length; i++) {
            const chunk = this.chunks[i];

            // 1. Проверка горизонта (отсечение обратной стороны планеты)
            this._chunkDir.copy(chunk.center).normalize();
            const isBehindHorizon = this._chunkDir.dot(this._camDir) < horizonCos;

            // 2. Проверка Frustum Culling
            const inFrustum = !isBehindHorizon && this._frustum.intersectsSphere(chunk.boundingSphere);

            if (!inFrustum) {
                if (chunk.mesh) chunk.mesh.visible = false;
                continue;
            }

            if (chunk.mesh) {
                chunk.mesh.visible = true;
            }

            // 3. Расчёт требуемого LOD по расстоянию от камеры до центра чанка
            const dist = chunk.center.distanceTo(this._camLocalPos);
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

        // 4. Потоковая генерация ближайших видимых чанков в рамках бюджета кадра
        if (rebuildQueue.length > 0) {
            rebuildQueue.sort((a, b) => a.dist - b.dist);
            const budget = this._isFirstUpdate ? 20 : this.maxChunksPerFrame;
            const count = Math.min(budget, rebuildQueue.length);

            for (let i = 0; i < count; i++) {
                const { chunk, targetLod } = rebuildQueue[i];
                this._buildChunkAtLod(chunk, targetLod);
            }
        }

        this._isFirstUpdate = false;
    }

    /**
     * Высота рельефа (смещение от базового радиуса) по единичному направлению.
     */
    sampleHeightXYZ(dx, dy, dz) {
        const nx = dx * this.noiseScale;
        const ny = dy * this.noiseScale;
        const nz = dz * this.noiseScale;

        const base = this.noise.fbm(nx, ny, nz, 4, 2.05, 0.5);
        const shaped = Math.sign(base) * Math.pow(Math.abs(base), 1.15);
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
        const eps = 0.35;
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

    /**
     * Регистрирует только дескрипторы чанков оболочки без генерации полигонов на старте.
     */
    _initChunkDescriptors() {
        const size = this.chunkWorldSize;
        const maxRadius = this.radius + this.heightAmplitude + 4.0;
        const minRadius = Math.max(0, this.radius - this.heightAmplitude - 4.0);
        const boundingRadius = size * Math.sqrt(3) * 0.5;

        const minIdx = -Math.ceil(maxRadius / size);
        const maxIdx = Math.ceil(maxRadius / size) - 1;

        for (let cz = minIdx; cz <= maxIdx; cz++) {
            const oz = cz * size;
            const centerZ = oz + size * 0.5;

            for (let cy = minIdx; cy <= maxIdx; cy++) {
                const oy = cy * size;
                const centerY = oy + size * 0.5;

                for (let cx = minIdx; cx <= maxIdx; cx++) {
                    const ox = cx * size;
                    const centerX = ox + size * 0.5;

                    const distToCenter = Math.sqrt(centerX * centerX + centerY * centerY + centerZ * centerZ);
                    if (distToCenter + boundingRadius < minRadius) continue;
                    if (distToCenter - boundingRadius > maxRadius) continue;

                    const center = new THREE.Vector3(centerX, centerY, centerZ);
                    this.chunks.push({
                        originX: ox,
                        originY: oy,
                        originZ: oz,
                        center,
                        boundingSphere: new THREE.Sphere(center.clone(), boundingRadius),
                        currentLod: -1,
                        isEmpty: false,
                        mesh: null
                    });
                }
            }
        }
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
