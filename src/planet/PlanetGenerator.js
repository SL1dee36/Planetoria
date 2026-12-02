// src/planet/PlanetGenerator.js
// Многослойный процедурный генератор сферической планеты:
// континенты/океаны, горные хребты (ridged), разломы, речные ложбины, ударные кратеры,
// температурные пояса (полюса -> экватор), влажность и разметка водных зон.

import * as THREE from 'three';
import { Noise3D } from '../math/Noise3D.js';

export class PlanetGenerator {
    /**
     * @param {Object} options
     */
    constructor(options = {}) {
        this.seed = options.seed ?? 4201;
        this.radius = options.radius ?? 10000;
        this.seaLevel = options.seaLevel ?? 0.0; // Базовый уровень мирового океана
        this.maxAmplitude = options.maxAmplitude ?? 260.0; // Глубокие океаны (-165 м) и высокие горные пики (+230 м)
        this.preset = options.preset ?? 'temperate'; // 'temperate' | 'volcanic' | 'cryo'
        this.hasWater = options.hasWater ?? (this.preset !== 'volcanic');
        this.tempOffsetC = options.tempOffsetC ?? (this.preset === 'volcanic' ? 42.0 : (this.preset === 'cryo' ? -45.0 : 0.0));

        // Независимые слои 3D-шума с разными сидами
        this.continentNoise = new Noise3D(this.seed);
        this.mountainRegionNoise = new Noise3D(this.seed + 53);
        this.mountainNoise = new Noise3D(this.seed + 101);
        this.riftNoise = new Noise3D(this.seed + 211);
        this.riverNoise = new Noise3D(this.seed + 307);
        this.tempNoise = new Noise3D(this.seed + 409);
        this.moistureNoise = new Noise3D(this.seed + 521);
        this.detailNoise = new Noise3D(this.seed + 631);

        // Каталог кратеров/карьеров, разбитый по 6 граням куба для O(1) выборки
        this.craters = [];
        this._cratersByFace = [[], [], [], [], [], []];
        this._generateCraters(options.craterCount ?? 64);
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

    _getFaceId(dx, dy, dz) {
        const ax = Math.abs(dx);
        const ay = Math.abs(dy);
        const az = Math.abs(dz);
        if (ax >= ay && ax >= az) return dx >= 0 ? 0 : 1;
        if (ay >= ax && ay >= az) return dy >= 0 ? 2 : 3;
        return dz >= 0 ? 4 : 5;
    }

    _generateCraters(count) {
        const rand = this._createPrng(this.seed + 999);
        for (let i = 0; i < count; i++) {
            const theta = rand() * Math.PI * 2;
            const phi = Math.acos(2 * rand() - 1);
            const dx = Math.sin(phi) * Math.cos(theta);
            const dy = Math.sin(phi) * Math.sin(theta);
            const dz = Math.cos(phi);

            // Угловой радиус кратера на сфере (от ~20 до ~110 м при R=2000)
            const angRadius = 0.012 + Math.pow(rand(), 1.8) * 0.045;
            const depth = 6.0 + rand() * 16.0;
            const rimHeight = depth * (0.25 + rand() * 0.25);

            const crater = {
                dx,
                dy,
                dz,
                angRadius,
                outerRadius: angRadius * 1.35,
                depth,
                rimHeight
            };

            this.craters.push(crater);
            const faceId = this._getFaceId(dx, dy, dz);
            this._cratersByFace[faceId].push(crater);
        }
    }

    _smoothstep(edge0, edge1, x) {
        const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
        return t * t * (3 - 2 * t);
    }

    /**
     * Вычисляет высоту рельефа и полные геологические/климатические параметры
     * для единичного направления (dx, dy, dz) от центра планеты.
     */
    sampleTerrain(dx, dy, dz) {
        // Масштабный коэффициент частот рельефа относительно радиуса планеты (R=10000 -> 4.0x),
        // чтобы холмы, горы, реки и каньоны сохраняли живой 3D-масштаб в метрах,
        // а континенты и климатические пояса оставались глобальными по сфере.
        const geoScale = Math.max(1.0, this.radius / 2500.0);

        // 1. Глобальные континенты и глубокие океанические котловины
        const contRaw = this.continentNoise.fbm(dx * 3.2, dy * 3.2, dz * 3.2, 4, 2.0, 0.5);
        const continent = contRaw + 0.08;

        let height;
        if (continent < 0) {
            const cNeg = -continent;
            // Пологий прибрежный шельф + глубокий континентальный склон до -145..-170 м
            const shelf = Math.pow(cNeg, 1.05) * 62.0;
            const abyssMask = this._smoothstep(0.08, 0.42, cNeg);
            const abyss = abyssMask * (52.0 + Math.pow(cNeg, 1.35) * 120.0);
            const tf = 2.6 * geoScale;
            const trenchRaw = 1.0 - Math.abs(this.riftNoise.fbm(dx * tf + 7.1, dy * tf, dz * tf, 3, 2.0, 0.48));
            const trench = Math.pow(this._smoothstep(0.60, 0.94, trenchRaw), 1.9) * 38.0 * abyssMask;
            height = -(shelf + abyss + trench);
        } else {
            // Континентальная основа с пологим подъёмом вглубь материка
            height = Math.pow(continent, 0.92) * 36.0;
        }

        // 2. Живые холмы и волнистые долины (чтобы равнины не были "плоским столом")
        const landMask = this._smoothstep(0.01, 0.18, continent);
        const hillFreq = 6.5 * geoScale;
        const hills = this.detailNoise.fbm(dx * hillFreq, dy * hillFreq, dz * hillFreq, 3, 2.0, 0.5);
        // Мягкие холмы +6..+24 м на суше, плавно сходящие на нет у берега
        height += hills * 16.0 * landMask;

        // 3. Отвесные скалы и террасированные плато (вертикальные уступы +26..+52 м)
        const cliffFreq = 3.1 * geoScale;
        const cliffRaw = this.riftNoise.fbm(dx * cliffFreq - 4.7, dy * cliffFreq + 2.3, dz * cliffFreq, 3, 2.0, 0.5);
        // Резкая S-кривая создаёт чёткие отвесные скальные стены с ровным плато наверху
        const cliffStep1 = this._smoothstep(0.14, 0.24, cliffRaw);
        const cliffStep2 = this._smoothstep(0.42, 0.50, cliffRaw);
        const cliffMask = (cliffStep1 * 0.65 + cliffStep2 * 0.55) * landMask;
        height += cliffMask * 44.0;

        // 4. Отдельные выразительные горные массивы и пики со скальными уступами
        const mRegFreq = 2.2 * geoScale;
        const regionRaw = this.mountainRegionNoise.fbm(dx * mRegFreq + 3.1, dy * mRegFreq, dz * mRegFreq - 1.9, 3, 2.0, 0.5);
        const mountainRegion = this._smoothstep(0.08, 0.48, regionRaw) * landMask;

        let mountainHeight = 0;
        let mountainMask = 0;
        if (mountainRegion > 0.001) {
            const pkFreq = 7.8 * geoScale;
            const peakNoise = this.mountainNoise.fbm(dx * pkFreq, dy * pkFreq, dz * pkFreq, 4, 2.08, 0.52);
            const peakBase = THREE.MathUtils.clamp((peakNoise + 0.42) / 1.15, 0, 1);
            const sharpPeaks = Math.pow(peakBase, 1.85);

            const rdFreq = 5.4 * geoScale;
            const ridgeNoise = 1.0 - Math.abs(this.mountainNoise.fbm(dx * rdFreq + 19.3, dy * rdFreq, dz * rdFreq, 3, 2.0, 0.48));
            const ridgeAccent = Math.pow(this._smoothstep(0.45, 0.90, ridgeNoise), 1.65) * 0.45;

            mountainMask = THREE.MathUtils.clamp((sharpPeaks * 0.80 + ridgeAccent) * mountainRegion, 0, 1);
            // Ступенчатые скальные карнизы на склонах гор
            const rawM = (mountainRegion * 36.0) + mountainMask * 185.0;
            const terrace = Math.floor(rawM / 34.0) * 34.0 + this._smoothstep(0.15, 0.85, (rawM % 34.0) / 34.0) * 34.0;
            mountainHeight = rawM * 0.72 + terrace * 0.28;
            height += mountainHeight;
        }

        // 5. Внутренние озёра в низинах (вне скальных плато и гор)
        const lkFreq = 5.2 * geoScale;
        const lakeRaw = this.moistureNoise.fbm(dx * lkFreq + 11.3, dy * lkFreq, dz * lkFreq, 3, 2.0, 0.48);
        const lakeMask = this._smoothstep(0.34, 0.60, lakeRaw) * landMask * (1.0 - mountainRegion) * (1.0 - cliffStep1);
        if (lakeMask > 0.01 && height < 24.0) {
            height -= lakeMask * 32.0;
        }

        // 5. Мелкая микро-фактура склонов (шаг ~40–80 м)
        const microFreq = 19.0 * geoScale;
        const detail = this.detailNoise.fbm(dx * microFreq, dy * microFreq, dz * microFreq, 2, 2.0, 0.5);
        height += detail * (3.2 + mountainRegion * 8.5);

        // 7. Редкие каньоны/разломы (только в отдельных локальных зонах, вне горных пиков)
        const rfFreq = 2.6 * geoScale;
        const riftRegion = this._smoothstep(0.26, 0.56, this.riftNoise.fbm(dx * 1.8 * geoScale + 9.4, dy * 1.8 * geoScale, dz * 1.8 * geoScale, 2, 2.0, 0.5));
        const riftVal = Math.abs(this.riftNoise.fbm(dx * rfFreq, dy * rfFreq, dz * rfFreq, 3, 2.0, 0.48));
        const riftMask = (1.0 - this._smoothstep(0.0, 0.015, riftVal)) * riftRegion * landMask * (1.0 - mountainRegion * 0.8);
        if (riftMask > 0.001) {
            height -= riftMask * 26.0;
        }

        // 8. Редкие русла рек (только во влажных регионах на равнинах)
        const rvFreq = 2.8 * geoScale;
        const riverRegion = this._smoothstep(0.18, 0.52, this.moistureNoise.fbm(dx * 2.1 * geoScale - 5.2, dy * 2.1 * geoScale, dz * 2.1 * geoScale, 2, 2.0, 0.5));
        const riverVal = Math.abs(this.riverNoise.fbm(dx * rvFreq, dy * rvFreq, dz * rvFreq, 3, 2.0, 0.45));
        const riverMask = (1.0 - this._smoothstep(0.0, 0.014, riverVal)) * riverRegion * this._smoothstep(0.0, 0.16, continent) * (1.0 - mountainRegion);
        if (riverMask > 0.01) {
            height -= riverMask * 16.0;
        }

        // 7. Кратеры и карьеры (чаша + приподнятый вал)
        let craterMask = 0;
        const faceId = this._getFaceId(dx, dy, dz);
        const faceCraters = this._cratersByFace[faceId];
        for (let i = 0; i < faceCraters.length; i++) {
            const c = faceCraters[i];
            const dot = dx * c.dx + dy * c.dy + dz * c.dz;
            const minDot = 1.0 - c.outerRadius * c.outerRadius * 0.55;
            if (dot < minDot) continue;

            const angDist = Math.acos(THREE.MathUtils.clamp(dot, -1, 1));
            if (angDist >= c.outerRadius) continue;

            const normR = angDist / c.angRadius;
            if (normR < 1.0) {
                const bowl = (1.0 - normR * normR);
                height -= bowl * c.depth * 1.15;
                craterMask = Math.max(craterMask, bowl);
            } else {
                const rimT = (normR - 1.0) / 0.35;
                const rim = Math.sin(rimT * Math.PI);
                height += rim * c.rimHeight * 1.05;
                craterMask = Math.max(craterMask, rim * 0.55);
            }
        }

        // 8. Плавный климатический профиль (°C) без резких скачков:
        // Широтный градиент (-32°C на полюсах -> +32°C на экваторе) + мягкая региональная вариация (±4.5°C) + высотное охлаждение
        const absLat = Math.abs(dy);
        const cosLat = Math.sqrt(Math.max(0, 1.0 - absLat * absLat));
        const baseTempC = -32.0 + Math.pow(cosLat, 0.9) * 64.0 + this.tempOffsetC;
        const regionalTempC = this.tempNoise.fbm(dx * 1.35, dy * 1.35, dz * 1.35, 2, 2.0, 0.5) * 4.5;
        const altCoolingC = Math.max(0, height) * 0.14;
        const temperatureCelsius = Math.round(baseTempC + regionalTempC - altCoolingC);
        const temperature = THREE.MathUtils.clamp((temperatureCelsius + 40.0) / 84.0, 0, 1);

        // 9. Влажность
        const moisture = THREE.MathUtils.clamp(
            0.5 + this.moistureNoise.fbm(dx * 3.5, dy * 3.5, dz * 3.5, 3, 2.0, 0.5) * 0.65,
            0,
            1
        );

        // 10. Разметка водных зон: вода естественно заполняет ВСЕ низины ниже seaLevel
        // (океаны, заливы, фьорды, озёра и русла рек), кроме сухих метеоритных кратеров в глубине суши
        let isWater = false;
        let waterType = null;
        let waterDepth = 0;
        let waterSurfaceLevel = this.seaLevel;

        if (this.hasWater && height < waterSurfaceLevel) {
            const isDryCrater = craterMask > 0.35 && continent > 0.10;
            const isDryCanyon = riftMask > 0.45 && continent > 0.14;
            if (!isDryCrater && !isDryCanyon) {
                isWater = true;
                waterDepth = waterSurfaceLevel - height;
                if (riverMask > 0.25 && continent > 0.04) {
                    waterType = 'river';
                } else if (lakeMask > 0.22 && continent > 0.04) {
                    waterType = 'lake';
                } else {
                    waterType = waterDepth > 20.0 ? 'ocean' : 'sea';
                }
            }
        }

        // 11. Определение биома
        let biomeId = 'temperate_plains';
        if (this.preset === 'volcanic') {
            if (riftMask > 0.38 || height < -18.0) biomeId = 'magma_basin';
            else if (height > 40.0) biomeId = 'obsidian_peaks';
            else if (craterMask > 0.4) biomeId = 'ash_crater';
            else biomeId = temperatureCelsius > 45 ? 'scorched_desert' : 'red_canyon';
        } else if (this.preset === 'cryo') {
            if (isWater) biomeId = waterType === 'ocean' ? 'cryo_abyss' : 'frozen_sea';
            else if (height > 36.0) biomeId = 'glacier_peaks';
            else if (riftMask > 0.42) biomeId = 'ice_chasm';
            else biomeId = 'cryo_tundra';
        } else if (isWater) {
            biomeId = waterType === 'river' ? 'river' : (waterType === 'lake' ? 'lake' : (waterType === 'ocean' ? 'deep_ocean' : 'coastal_sea'));
        } else if (riftMask > 0.45 || craterMask > 0.45) {
            biomeId = 'canyon_rock';
        } else if (height > 42.0) {
            biomeId = temperatureCelsius < 0 ? 'snow_peaks' : 'alpine_rock';
        } else if (temperatureCelsius < -5) {
            biomeId = 'polar_ice';
        } else if (temperatureCelsius < 6) {
            biomeId = 'tundra';
        } else if (temperatureCelsius > 24) {
            biomeId = moisture < 0.48 ? 'equatorial_desert' : 'tropical_jungle';
        } else {
            biomeId = moisture > 0.55 ? 'temperate_forest' : 'temperate_plains';
        }

        return {
            height,
            temperature,
            temperatureCelsius,
            moisture,
            biomeId,
            isWater,
            waterType,
            waterDepth,
            waterSurfaceLevel,
            riftMask,
            craterMask
        };
    }

    /**
     * Быстрая выборка только высоты (для SDF и физики).
     */
    sampleHeightXYZ(dx, dy, dz) {
        return this.sampleTerrain(dx, dy, dz).height;
    }

    /**
     * Плавное многослойное смешивание цвета вершины рельефа (без резких ступенчатых границ биомов).
     */
    sampleBiomeColor(dx, dy, dz, out, offset) {
        const d = this.sampleTerrain(dx, dy, dz);
        const lerp = (a, b, t) => a + (b - a) * t;
        const shade = 0.95 + (this.detailNoise.noise(dx * 36, dy * 36, dz * 36) * 0.05);

        if (this.preset === 'volcanic') {
            const hotT = this._smoothstep(0.25, 0.85, d.moisture);
            let r = lerp(0.58, 0.74, hotT);
            let g = lerp(0.26, 0.38, hotT);
            let b = lerp(0.16, 0.20, hotT);

            const basalt = Math.max(
                this._smoothstep(18.0, 42.0, d.height),
                this._smoothstep(0.25, 0.75, d.craterMask)
            );
            r = lerp(r, 0.22, basalt);
            g = lerp(g, 0.19, basalt);
            b = lerp(b, 0.20, basalt);

            const magma = Math.max(
                this._smoothstep(0.35, 0.78, d.riftMask),
                1.0 - this._smoothstep(-48.0, -14.0, d.height)
            );
            r = lerp(r, 0.92, magma * 0.65);
            g = lerp(g, 0.30, magma * 0.65);
            b = lerp(b, 0.08, magma * 0.65);

            out[offset]     = THREE.MathUtils.clamp(r * shade, 0, 1);
            out[offset + 1] = THREE.MathUtils.clamp(g * shade, 0, 1);
            out[offset + 2] = THREE.MathUtils.clamp(b * shade, 0, 1);
            return;
        }

        if (this.preset === 'cryo') {
            const iceT = this._smoothstep(0.25, 0.75, d.moisture);
            let r = lerp(0.72, 0.86, iceT);
            let g = lerp(0.82, 0.92, iceT);
            let b = lerp(0.92, 0.98, iceT);

            const rock = this._smoothstep(20.0, 46.0, d.height);
            r = lerp(r, 0.36, rock * 0.75);
            g = lerp(g, 0.44, rock * 0.75);
            b = lerp(b, 0.56, rock * 0.75);

            const chasm = this._smoothstep(0.2, 0.7, d.riftMask);
            r = lerp(r, 0.16, chasm);
            g = lerp(g, 0.38, chasm);
            b = lerp(b, 0.62, chasm);

            const seaBlend = 1.0 - this._smoothstep(-16.0, 1.5, d.height);
            r = lerp(r, 0.09, seaBlend);
            g = lerp(g, 0.24, seaBlend);
            b = lerp(b, 0.44, seaBlend);

            out[offset]     = THREE.MathUtils.clamp(r * shade, 0, 1);
            out[offset + 1] = THREE.MathUtils.clamp(g * shade, 0, 1);
            out[offset + 2] = THREE.MathUtils.clamp(b * shade, 0, 1);
            return;
        }

        // 1. Базовый цвет суши по температуре и влажности (плавные переходы)
        // Холодная тундра -> Умеренные равнины/леса -> Экваториальная пустыня/джунгли
        const wetT = this._smoothstep(0.32, 0.68, d.moisture);
        const warmT = this._smoothstep(0.30, 0.72, d.temperature);

        // Холодный пояс (тундра / тайга)
        const coldR = lerp(0.45, 0.28, wetT);
        const coldG = lerp(0.49, 0.43, wetT);
        const coldB = lerp(0.46, 0.36, wetT);

        // Тёплый/экваториальный пояс (пустыня <-> джунгли)
        const hotR = lerp(0.76, 0.19, wetT);
        const hotG = lerp(0.60, 0.47, wetT);
        const hotB = lerp(0.36, 0.24, wetT);

        // Умеренный пояс (луга <-> лес)
        const midR = lerp(0.38, 0.22, wetT);
        const midG = lerp(0.51, 0.43, wetT);
        const midB = lerp(0.31, 0.26, wetT);

        let r, g, b;
        if (warmT < 0.5) {
            const k = warmT * 2.0;
            r = lerp(coldR, midR, k);
            g = lerp(coldG, midG, k);
            b = lerp(coldB, midB, k);
        } else {
            const k = (warmT - 0.5) * 2.0;
            r = lerp(midR, hotR, k);
            g = lerp(midG, hotG, k);
            b = lerp(midB, hotB, k);
        }

        // 2. Плавный переход в высокогорные скалы
        const rockBlend = Math.max(
            this._smoothstep(16.0, 32.0, d.height),
            this._smoothstep(0.2, 0.7, Math.max(d.riftMask, d.craterMask))
        );
        r = lerp(r, 0.42, rockBlend);
        g = lerp(g, 0.40, rockBlend);
        b = lerp(b, 0.41, rockBlend);

        // 3. Плавный переход в снег/лёд (на полюсах и высокогорных пиках)
        const polarSnow = 1.0 - this._smoothstep(0.14, 0.34, d.temperature);
        const peakSnow = this._smoothstep(24.0, 42.0, d.height) * (1.0 - this._smoothstep(0.35, 0.65, d.temperature));
        const snowBlend = Math.max(polarSnow, peakSnow);
        r = lerp(r, 0.86, snowBlend);
        g = lerp(g, 0.90, snowBlend);
        b = lerp(b, 0.95, snowBlend);

        // 4. Плавный переход в прибрежный песок -> море -> глубокий океан
        const shoreBlend = 1.0 - this._smoothstep(-2.0, 4.0, d.height);
        r = lerp(r, 0.66, shoreBlend * 0.55);
        g = lerp(g, 0.60, shoreBlend * 0.55);
        b = lerp(b, 0.45, shoreBlend * 0.55);

        const seaBlend = 1.0 - this._smoothstep(-12.0, 1.5, d.height);
        r = lerp(r, 0.13, seaBlend);
        g = lerp(g, 0.28, seaBlend);
        b = lerp(b, 0.40, seaBlend);

        const deepBlend = 1.0 - this._smoothstep(-26.0, -8.0, d.height);
        r = lerp(r, 0.07, deepBlend);
        g = lerp(g, 0.14, deepBlend);
        b = lerp(b, 0.25, deepBlend);

        // 5. Плавная маркировка русла рек
        if (d.waterType === 'river') {
            r = lerp(r, 0.16, 0.72);
            g = lerp(g, 0.36, 0.72);
            b = lerp(b, 0.45, 0.72);
        }

        out[offset]     = THREE.MathUtils.clamp(r * shade, 0, 1);
        out[offset + 1] = THREE.MathUtils.clamp(g * shade, 0, 1);
        out[offset + 2] = THREE.MathUtils.clamp(b * shade, 0, 1);
    }

    /**
     * Находит точку суши на заданной широте (с приоритетом на освещённой Солнцем дневной стороне).
     */
    findLandDirectionAtLatitude(latDeg = 32, sunDir = null) {
        const latRad = THREE.MathUtils.degToRad(latDeg);
        const y = Math.sin(latRad);
        const horiz = Math.cos(latRad);
        let fallback = null;

        for (let step = 0; step < 72; step++) {
            const lon = (step / 72) * Math.PI * 2;
            const dir = new THREE.Vector3(Math.cos(lon) * horiz, y, Math.sin(lon) * horiz).normalize();
            const data = this.sampleTerrain(dir.x, dir.y, dir.z);
            if (!data.isWater && data.height > 2.0 && data.height < 22.0) {
                if (!sunDir || dir.dot(sunDir) > 0.28) {
                    return dir;
                }
                if (!fallback) fallback = dir;
            }
        }
        return fallback ?? new THREE.Vector3(0, 1, 0);
    }
}
