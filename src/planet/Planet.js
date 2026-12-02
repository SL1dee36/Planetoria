// src/planet/Planet.js
// Компонент сферической планеты на базе Marching Cubes (3D SDF + динамический стриминг 3D-чанков).
// Поддерживает крупные планеты (R >= 2000 м) за счёт разреженного кэша чанков вокруг камеры,
// 3 уровней LOD, Frustum Culling и Horizon Culling.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { PlanetGenerator } from './PlanetGenerator.js';
import { buildMarchingCubesChunk } from '../math/MarchingCubes.js';
import {
    createTerrainDetailTexture,
    createTerrainSandTexture,
    createTerrainCliffTexture,
    createTerrainSnowTexture,
    createTerrainBasaltTexture
} from '../factory/ProceduralTextures.js';

// 8 плавных уровней LOD для 3D Marching Cubes (chunkWorldSize = 64 м, viewRadius = 1400 м)
const LOD_CONFIGS = [
    { cellsPerAxis: 32, maxDistance: 95 },      // LOD 0: ультра-детализация (шаг 2.0 м)
    { cellsPerAxis: 24, maxDistance: 165 },     // LOD 1: высокая детализация (шаг 2.67 м)
    { cellsPerAxis: 16, maxDistance: 270 },     // LOD 2: ближний план (шаг 4.0 м)
    { cellsPerAxis: 12, maxDistance: 410 },     // LOD 3: средний план (шаг 5.33 м)
    { cellsPerAxis: 8,  maxDistance: 600 },     // LOD 4: средне-дальний (шаг 8.0 м)
    { cellsPerAxis: 6,  maxDistance: 840 },     // LOD 5: дальний (шаг 10.67 м)
    { cellsPerAxis: 4,  maxDistance: 1120 },    // LOD 6: очень дальний (шаг 16.0 м)
    { cellsPerAxis: 2,  maxDistance: Infinity } // LOD 7: переход к гибридному горизонту (шаг 32.0 м)
];

export class Planet extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planetId = options.planetId ?? 'terra_alpha';
        this.planetName = options.planetName ?? 'Терра-Альфа';
        this.preset = options.preset ?? 'temperate';
        this.atmosphereColor = options.atmosphereColor ?? 0x4ca6ff;
        this.solarMultiplier = options.solarMultiplier ?? 1.0;
        this.sunDir = new THREE.Vector3(0.65, 0.55, 0.52).normalize();

        this.radius = options.radius ?? 10000;
        this.gravity = options.gravity ?? 32.0;
        this.seed = options.seed ?? 4201;

        this.generator = new PlanetGenerator({
            seed: this.seed,
            radius: this.radius,
            seaLevel: options.seaLevel ?? 0.0,
            maxAmplitude: options.heightAmplitude ?? 260.0,
            craterCount: options.craterCount ?? 64,
            preset: this.preset,
            hasWater: options.hasWater,
            tempOffsetC: options.tempOffsetC
        });
        this.heightAmplitude = this.generator.maxAmplitude;

        this.chunkWorldSize = options.chunkWorldSize ?? 64;
        this.viewRadius = options.viewRadius ?? 1400;
        this.lodDistanceScale = options.lodDistanceScale ?? 1.0;
        this.maxChunksPerFrame = options.maxChunksPerFrame ?? 8;

        this.resourceField = options.resourceField ?? null;
        this.chunksGroup = new THREE.Group();
        this.chunks = new Map();
        this.material = null;
        this.coreMesh = null;
        this._farMesh = null;
        this._atmoMesh = null;
        this._isFarMode = false;

        this._frustum = new THREE.Frustum();
        this._projScreenMatrix = new THREE.Matrix4();
        this._camLocalPos = new THREE.Vector3();
        this._camDir = new THREE.Vector3();
        this._chunkDir = new THREE.Vector3();
        this._tmpSphere = new THREE.Sphere();
        this._tmpTint = new Float32Array(4);
        this._isFirstUpdate = true;
    }

    start() {
        this.transform.add(this.chunksGroup);

        const detailTex = createTerrainDetailTexture();
        const sandTex = createTerrainSandTexture();
        const cliffTex = createTerrainCliffTexture();
        const snowTex = createTerrainSnowTexture();
        const basaltTex = createTerrainBasaltTexture();
        const seaRadius = this.radius + this.generator.seaLevel;
        const presetMode = this.preset === 'volcanic' ? 1.0 : (this.preset === 'cryo' ? 2.0 : 0.0);

        this.material = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.9,
            metalness: 0.05
        });

        // 5-слойное трипланарное текстурирование (трава/почва, песок, слоистые скалы, снег/лёд, базальт)
        this.material.onBeforeCompile = (shader) => {
            shader.uniforms.uDetailMap = { value: detailTex };
            shader.uniforms.uSandMap = { value: sandTex };
            shader.uniforms.uCliffMap = { value: cliffTex };
            shader.uniforms.uSnowMap = { value: snowTex };
            shader.uniforms.uBasaltMap = { value: basaltTex };
            shader.uniforms.uPlanetCenter = { value: this.transform.position };
            shader.uniforms.uSeaRadius = { value: seaRadius };
            shader.uniforms.uPresetMode = { value: presetMode };

            shader.vertexShader = shader.vertexShader
                .replace(
                    '#include <common>',
                    `#include <common>
                    varying vec3 vTriWorldPos;
                    varying vec3 vTriWorldNormal;`
                )
                .replace(
                    '#include <begin_vertex>',
                    `#include <begin_vertex>
                    vec4 triWp = modelMatrix * vec4(transformed, 1.0);
                    vTriWorldPos = triWp.xyz;
                    vTriWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
                );

            shader.fragmentShader = shader.fragmentShader
                .replace(
                    '#include <common>',
                    `#include <common>
                    uniform sampler2D uDetailMap;
                    uniform sampler2D uSandMap;
                    uniform sampler2D uCliffMap;
                    uniform sampler2D uSnowMap;
                    uniform sampler2D uBasaltMap;
                    uniform vec3 uPlanetCenter;
                    uniform float uSeaRadius;
                    uniform float uPresetMode;
                    varying vec3 vTriWorldPos;
                    varying vec3 vTriWorldNormal;

                    vec3 sampleTriplanar(sampler2D tex, vec3 p, vec3 blend, float scale) {
                        vec3 cx = texture2D(tex, p.yz * scale).rgb;
                        vec3 cy = texture2D(tex, p.xz * scale).rgb;
                        vec3 cz = texture2D(tex, p.xy * scale).rgb;
                        return cx * blend.x + cy * blend.y + cz * blend.z;
                    }`
                )
                .replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
                    vec3 triN = normalize(vTriWorldNormal);
                    vec3 triBlend = pow(abs(triN), vec3(4.0));
                    triBlend /= (triBlend.x + triBlend.y + triBlend.z + 1e-5);
                    vec3 localTriPos = vTriWorldPos - uPlanetCenter;
                    float radialLen = length(localTriPos);
                    vec3 radialUp = localTriPos / max(1.0, radialLen);
                    float alt = radialLen - uSeaRadius;
                    float absLat = abs(radialUp.y);

                    // 5 трипланарных слоёв (разные масштабы для исключения тайлинга)
                    vec3 grassSample  = sampleTriplanar(uDetailMap, localTriPos, triBlend, 0.085);
                    vec3 sandSample   = sampleTriplanar(uSandMap,   localTriPos, triBlend, 0.065);
                    vec3 cliffSample  = sampleTriplanar(uCliffMap,  localTriPos, triBlend, 0.048);
                    vec3 snowSample   = sampleTriplanar(uSnowMap,   localTriPos, triBlend, 0.055);
                    vec3 basaltSample = sampleTriplanar(uBasaltMap, localTriPos, triBlend, 0.052);

                    float slopeFactor = smoothstep(0.11, 0.30, 1.0 - max(0.0, dot(triN, radialUp)));

                    // Маски смешивания слоёв по высоте, широте и пресету планеты
                    vec3 surfaceTex = grassSample;
                    if (uPresetMode > 1.5) {
                        // Криопланета: снег/лёд + базальтовые утёсы на склонах
                        surfaceTex = mix(snowSample, basaltSample, smoothstep(55.0, 110.0, alt) * 0.45);
                        surfaceTex = mix(surfaceTex, cliffSample, slopeFactor * 0.85);
                    } else if (uPresetMode > 0.5) {
                        // Вулканическая планета: песок/пепел + базальт на возвышенностях и склонах
                        surfaceTex = mix(sandSample, basaltSample, smoothstep(12.0, 48.0, alt));
                        surfaceTex = mix(surfaceTex, cliffSample * 0.85, slopeFactor * 0.88);
                    } else {
                        // Землеподобная планета: песок (берег/дно) -> трава/почва -> снег (полюса/пики) + слоистые скалы/базальт
                        float shoreMask = 1.0 - smoothstep(-10.0, 4.5, alt);
                        float deepSeaMask = 1.0 - smoothstep(-45.0, -14.0, alt);
                        float snowMask = max(smoothstep(0.76, 0.90, absLat), smoothstep(75.0, 130.0, alt));

                        surfaceTex = mix(grassSample, sandSample, shoreMask * 0.85);
                        surfaceTex = mix(surfaceTex, basaltSample, deepSeaMask * 0.75);
                        surfaceTex = mix(surfaceTex, snowSample, snowMask * 0.92);

                        // Крутые склоны: слоистые скалы внизу, тёмный базальт высоко в горах
                        vec3 cliffBlend = mix(cliffSample, basaltSample, smoothstep(65.0, 135.0, alt) * 0.65);
                        vec3 rockCol = vec3(0.42, 0.40, 0.41) * cliffBlend;
                        diffuseColor.rgb = mix(diffuseColor.rgb * surfaceTex, rockCol, slopeFactor * 0.88);
                        // Микро-контраст рельефа (убирает эффект "пластилина")
                        float microRelief = dot(surfaceTex, vec3(0.333)) - 0.72;
                        diffuseColor.rgb *= (1.0 + microRelief * 0.32);
                    }
                    if (uPresetMode > 0.5) {
                        diffuseColor.rgb *= surfaceTex;
                        float microRelief = dot(surfaceTex, vec3(0.333)) - 0.72;
                        diffuseColor.rgb *= (1.0 + microRelief * 0.30);
                    }`
                );
        };

        // Базовая сфера-подложка чуть ниже минимального рельефа, чтобы не было просветов на горизонте
        const coreGeo = new THREE.SphereGeometry(this.radius - this.heightAmplitude - 2.0, 64, 48);
        const coreMat = new THREE.MeshStandardMaterial({
            color: this.preset === 'volcanic' ? 0x2a1410 : (this.preset === 'cryo' ? 0x102238 : 0x1b2638),
            roughness: 0.95,
            metalness: 0.05
        });
        this.coreMesh = new THREE.Mesh(coreGeo, coreMat);
        this.coreMesh.receiveShadow = true;
        this.transform.add(this.coreMesh);

        // Дальний орбитальный LOD-меш планеты (рельеф + биомы для вида из космоса и с соседних планет)
        this._buildFarOrbitalMesh();
    }

    _buildFarOrbitalMesh() {
        // Высокодетализированный сферический меш планеты: служит и видом из космоса,
        // и бесшовным гибридным горизонтом за пределами viewRadius Marching Cubes
        const farGeo = new THREE.IcosahedronGeometry(this.radius, 6);
        const pos = farGeo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        const tmpColor = new Float32Array(3);
        const dir = new THREE.Vector3();

        for (let i = 0; i < pos.count; i++) {
            dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
            const d = this.generator.sampleTerrain(dir.x, dir.y, dir.z);
            const h = d.isWater ? (d.height - 2.4) : (d.height - 2.4);
            const r = this.radius + h;
            pos.setXYZ(i, dir.x * r, dir.y * r, dir.z * r);

            this.generator.sampleBiomeColor(dir.x, dir.y, dir.z, tmpColor, 0);
            colors[i * 3]     = tmpColor[0];
            colors[i * 3 + 1] = tmpColor[1];
            colors[i * 3 + 2] = tmpColor[2];
        }
        farGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        farGeo.computeVertexNormals();

        const farMat = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.9,
            metalness: 0.04,
            polygonOffset: true,
            polygonOffsetFactor: 4,
            polygonOffsetUnits: 6
        });
        this._farMesh = new THREE.Mesh(farGeo, farMat);
        this._farMesh.visible = true;
        this.transform.add(this._farMesh);

        // Атмосферная оболочка: небо + дымка горизонта с поверхности И сияющее гало из космоса
        const atmoGeo = new THREE.SphereGeometry(this.radius * 1.12, 48, 36);
        const atmoColor = new THREE.Color(this.atmosphereColor);
        const atmoMat = new THREE.ShaderMaterial({
            uniforms: {
                uColor: { value: atmoColor },
                uPlanetCenter: { value: this.transform.position },
                uPlanetRadius: { value: this.radius },
                uSunDir: { value: this.sunDir }
            },
            vertexShader: /* glsl */ `
                varying vec3 vWorldPos;
                varying vec3 vLocalNormal;
                void main() {
                    vec4 wp = modelMatrix * vec4(position, 1.0);
                    vWorldPos = wp.xyz;
                    vLocalNormal = normalize(normal);
                    gl_Position = projectionMatrix * viewMatrix * wp;
                }
            `,
            fragmentShader: /* glsl */ `
                uniform vec3 uColor;
                uniform vec3 uPlanetCenter;
                uniform float uPlanetRadius;
                uniform vec3 uSunDir;

                varying vec3 vWorldPos;
                varying vec3 vLocalNormal;

                void main() {
                    vec3 camRel = cameraPosition - uPlanetCenter;
                    float camAlt = length(camRel) - uPlanetRadius;
                    float inSpace = smoothstep(60.0, 420.0, camAlt);

                    vec3 viewDir = normalize(cameraPosition - vWorldPos);
                    vec3 rayDir = -viewDir;
                    vec3 radialUp = normalize(camRel);

                    float daySide = smoothstep(-0.28, 0.35, dot(vLocalNormal, normalize(uSunDir)));

                    // 1. Вид из космоса: яркое атмосферное кольцо по краю планеты
                    float spaceRim = pow(clamp(1.0 - abs(dot(vLocalNormal, viewDir)), 0.0, 1.0), 2.8);
                    float spaceAlpha = spaceRim * (0.22 + 0.58 * daySide);

                    // 2. Вид с поверхности планеты: голубое/цветное небо, яркое у горизонта и мягкое в зените
                    float elev = max(0.0, dot(rayDir, radialUp));
                    float horizonGlow = pow(1.0 - elev, 2.4);
                    float zenithGlow = 0.24 * (1.0 - elev * 0.55);
                    float surfaceDay = smoothstep(-0.22, 0.28, dot(radialUp, normalize(uSunDir)));
                    float surfaceAlpha = (horizonGlow * 0.58 + zenithGlow) * (0.14 + 0.86 * surfaceDay);

                    // Солнечный ореол в атмосфере при взгляде в сторону звезды
                    float sunHalo = pow(max(0.0, dot(rayDir, normalize(uSunDir))), 14.0) * 0.32 * surfaceDay * (1.0 - inSpace);

                    vec3 skyCol = mix(uColor * 0.55, uColor * 1.18 + vec3(0.18, 0.16, 0.12), horizonGlow * (1.0 - inSpace));
                    skyCol += vec3(1.0, 0.90, 0.70) * sunHalo;

                    float alpha = mix(surfaceAlpha, spaceAlpha, inSpace);
                    gl_FragColor = vec4(skyCol, clamp(alpha, 0.0, 0.85));
                }
            `,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.BackSide,
            fog: false
        });
        this._atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
        this._atmoMesh.frustumCulled = false;
        this.transform.add(this._atmoMesh);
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

        // Дальний орбитальный LOD: на поверхности рендерим только Marching Cubes, а в космосе — орбитальную сферу
        const farThreshold = this.radius + this.viewRadius * 1.45;
        const shouldBeFar = camDist > farThreshold;
        if (this._farMesh) {
            this._farMesh.visible = shouldBeFar;
        }
        if (this._atmoMesh) {
            this._atmoMesh.visible = true;
        }
        if (this.coreMesh) {
            this.coreMesh.visible = !shouldBeFar;
        }
        if (shouldBeFar) {
            if (!this._isFarMode) {
                this._isFarMode = true;
                for (const [key, chunk] of this.chunks) {
                    if (chunk.mesh) {
                        this.chunksGroup.remove(chunk.mesh);
                        chunk.mesh.geometry.dispose();
                    }
                    this.chunks.delete(key);
                }
            }
            return;
        }
        this._isFarMode = false;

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

                    // Frustum Culling (boundingSphere переводим в мировые координаты планеты)
                    this._tmpSphere.center.copy(chunk.center).add(this.transform.position);
                    this._tmpSphere.radius = boundingRadius;
                    const inFrustum = !isBehindHorizon && this._frustum.intersectsSphere(this._tmpSphere);
                    if (!inFrustum) {
                        if (chunk.mesh) chunk.mesh.visible = false;
                        continue;
                    }

                    if (chunk.mesh) chunk.mesh.visible = true;

                    const dist = Math.sqrt(distToCamSq);
                    let targetLod = LOD_CONFIGS.length - 1;
                    const lodScale = Math.max(0.1, this.lodDistanceScale);
                    for (let l = 0; l < LOD_CONFIGS.length; l++) {
                        if (dist <= LOD_CONFIGS[l].maxDistance * lodScale) {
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
        return this.generator.sampleHeightXYZ(dx, dy, dz);
    }

    /**
     * Возвращает полные данные биома, температуры и разметки воды в точке.
     * @param {THREE.Vector3} unitDir
     */
    sampleBiomeAt(unitDir) {
        return this.generator.sampleTerrain(unitDir.x, unitDir.y, unitDir.z);
    }

    sampleHeight(unitDir) {
        return this.generator.sampleHeightXYZ(unitDir.x, unitDir.y, unitDir.z);
    }

    getSurfaceRadiusAt(unitDir) {
        return this.radius + this.generator.sampleHeightXYZ(unitDir.x, unitDir.y, unitDir.z);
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
        const invR = r > 1e-4 ? 1.0 / r : 1.0;
        const dx = x * invR;
        const dy = y * invR;
        const dz = z * invR;

        this.generator.sampleBiomeColor(dx, dy, dz, out, offset);

        // Смешивание цвета земли с минеральным оттенком рудных жил (Marching Cubes vertex blend)
        if (this.resourceField && this.resourceField.sampleTerrainTint(x, y, z, this._tmpTint)) {
            const b = this._tmpTint[3];
            out[offset]     = out[offset]     + (this._tmpTint[0] - out[offset]) * b;
            out[offset + 1] = out[offset + 1] + (this._tmpTint[1] - out[offset + 1]) * b;
            out[offset + 2] = out[offset + 2] + (this._tmpTint[2] - out[offset + 2]) * b;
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
