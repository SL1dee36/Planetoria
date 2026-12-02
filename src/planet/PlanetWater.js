// src/planet/PlanetWater.js
// Реалистичная сферическая вода в стиле Three.js Ocean / Subnautica:
// - Двухслойная скроллящаяся карта нормалей (Dual Normal Map) для чёткой живой ряби и бликов.
// - Реальные 3D Gerstner-волны в вершинном шейдере, плавно затухающие к берегу по глубине.
// - Пена прибоя у берега, закон Бугера–Ламберта (цвет от глубины), SSS в гребнях,
//   Френель Шлика и подводный шейдер с окном Снеллиуса и туманом.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { createWaterNormalMap } from '../factory/ProceduralTextures.js';

const WATER_VERTEX_SHADER = /* glsl */ `
    attribute float aWaterDepth;
    attribute float aEdgeFade;
    attribute vec2 aWaveUV;

    uniform float uTime;
    uniform vec3 uPlanetCenter;
    uniform float uWaveHeight;
    uniform float uWaveFreq;
    uniform float uWaveSpeed;
    uniform float uSteepness;
    uniform float uShallowDepth;

    varying vec3 vWorldPos;
    varying vec3 vRadialNormal;
    varying vec3 vWaveNormal;
    varying vec3 vTanU;
    varying vec3 vTanV;
    varying vec2 vWaveUV;
    varying float vWaterDepth;
    varying float vWaveCrest;
    varying float vEdgeFade;

    void evalGerstner(vec2 uv, float t, float ampScale, out float dispY, out vec2 dispXZ, out vec2 grad) {
        dispY = 0.0;
        dispXZ = vec2(0.0);
        grad = vec2(0.0);

        vec2 d0 = normalize(vec2( 0.85,  0.52));
        vec2 d1 = normalize(vec2(-0.62,  0.78));
        vec2 d2 = normalize(vec2( 0.35, -0.93));
        vec2 d3 = normalize(vec2(-0.91, -0.41));

        float ts = t * uWaveSpeed;
        float k0 = 0.14 * uWaveFreq; float a0 = 1.15 * ampScale * uWaveHeight; float p0 = dot(d0, uv) * k0 + ts * 1.45;
        float k1 = 0.23 * uWaveFreq; float a1 = 0.72 * ampScale * uWaveHeight; float p1 = dot(d1, uv) * k1 + ts * 1.85;
        float k2 = 0.37 * uWaveFreq; float a2 = 0.38 * ampScale * uWaveHeight; float p2 = dot(d2, uv) * k2 + ts * 2.35;
        float k3 = 0.58 * uWaveFreq; float a3 = 0.18 * ampScale * uWaveHeight; float p3 = dot(d3, uv) * k3 + ts * 2.95;

        dispY += sin(p0) * a0 + sin(p1) * a1 + sin(p2) * a2 + sin(p3) * a3;

        dispXZ += d0 * (cos(p0) * a0 * uSteepness) + d1 * (cos(p1) * a1 * uSteepness * 0.92)
                + d2 * (cos(p2) * a2 * uSteepness * 0.75) + d3 * (cos(p3) * a3 * uSteepness * 0.62);

        grad += d0 * (cos(p0) * a0 * k0) + d1 * (cos(p1) * a1 * k1)
              + d2 * (cos(p2) * a2 * k2) + d3 * (cos(p3) * a3 * k3);
    }

    void main() {
        vec4 worldBase = modelMatrix * vec4(position, 1.0);
        vec3 wp = worldBase.xyz;
        vec3 n = normalize(wp - uPlanetCenter);

        vec3 ref = abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 tanU = normalize(cross(ref, n));
        vec3 tanV = normalize(cross(n, tanU));

        float depthAtten = mix(0.12, 1.0, smoothstep(0.4, max(1.0, uShallowDepth), aWaterDepth)) * smoothstep(-0.2, 0.5, aWaterDepth) * aEdgeFade;

        float dispY;
        vec2 dispXZ;
        vec2 grad;
        evalGerstner(aWaveUV, uTime, depthAtten, dispY, dispXZ, grad);

        vec3 displaced = position + n * dispY + tanU * dispXZ.x + tanV * dispXZ.y;
        vec4 finalWorld = modelMatrix * vec4(displaced, 1.0);

        vec3 waveN = normalize(n - tanU * grad.x - tanV * grad.y);

        vWorldPos = finalWorld.xyz;
        vRadialNormal = n;
        vWaveNormal = waveN;
        vTanU = tanU;
        vTanV = tanV;
        vWaveUV = aWaveUV;
        vWaterDepth = aWaterDepth;
        vWaveCrest = clamp(dispY / max(0.1, 1.9 * depthAtten * max(0.2, uWaveHeight)), -1.0, 1.0) * depthAtten;
        vEdgeFade = aEdgeFade;

        gl_Position = projectionMatrix * viewMatrix * finalWorld;
    }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
    uniform float uTime;
    uniform vec3 uSunDir;
    uniform vec3 uPlanetCenter;
    uniform sampler2D uNormalMap;
    uniform float uWaveSpeed;
    uniform float uNormalStrength;
    uniform float uFoamAmount;
    uniform float uFresnelPower;
    uniform float uSpecular;
    uniform float uClarity;

    varying vec3 vWorldPos;
    varying vec3 vRadialNormal;
    varying vec3 vWaveNormal;
    varying vec3 vTanU;
    varying vec3 vTanV;
    varying vec2 vWaveUV;
    varying float vWaterDepth;
    varying float vWaveCrest;
    varying float vEdgeFade;

    vec3 sampleWaterNormal(vec2 uv, float t, vec3 baseN, vec3 tU, vec3 tV) {
        float ts = t * uWaveSpeed;
        vec3 n0 = texture2D(uNormalMap, uv * 0.032 + vec2( ts * 0.022,  ts * 0.015)).xyz * 2.0 - 1.0;
        vec3 n1 = texture2D(uNormalMap, uv * 0.075 + vec2(-ts * 0.028,  ts * 0.021)).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormalMap, uv * 0.175 + vec2( ts * 0.016, -ts * 0.034)).xyz * 2.0 - 1.0;

        vec2 detailXY = n0.xy * 0.45 + n1.xy * 0.35 + n2.xy * 0.22;
        return normalize(baseN + tU * detailXY.x * uNormalStrength + tV * detailXY.y * uNormalStrength);
    }

    vec3 evalSkyReflection(vec3 reflDir, vec3 radialUp, vec3 sunDir, float dayFactor) {
        float up = clamp(dot(reflDir, radialUp), 0.0, 1.0);
        vec3 zenith = vec3(0.08, 0.24, 0.52);
        vec3 horizon = vec3(0.48, 0.72, 0.92);
        vec3 daySky = mix(horizon, zenith, pow(up, 0.55));

        float sunGlow = pow(max(0.0, dot(reflDir, sunDir)), 18.0);
        daySky += vec3(1.0, 0.92, 0.78) * sunGlow * 0.45;

        vec3 nightSky = vec3(0.02, 0.05, 0.11);
        return mix(nightSky, daySky, dayFactor);
    }

    void main() {
        if (vWaterDepth <= 0.01) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        vec3 R = normalize(vRadialNormal);
        vec3 N = sampleWaterNormal(vWaveUV, uTime, normalize(vWaveNormal), normalize(vTanU), normalize(vTanV));

        float dayFactor = smoothstep(-0.18, 0.28, dot(R, L));
        float safeDepth = max(0.0, vWaterDepth);

        if (!gl_FrontFacing) {
            // Отсекаем задние склоны волн при взгляде сверху (убирает просвечивание за волнами),
            // но всегда рисуем нижнюю поверхность воды над головой, когда камера под водой или полупогружена.
            float rCam = length(cameraPosition - uPlanetCenter);
            float rFrag = length(vWorldPos - uPlanetCenter);
            if (rCam >= rFrag - 0.04) discard;

            vec3 Ndown = -N;
            float upDot = max(0.0, dot(Ndown, V));
            float snell = smoothstep(0.22, 0.82, upDot);
            vec3 sky = evalSkyReflection(refract(-V, Ndown, 1.33), R, L, dayFactor);
            vec3 abyss = vec3(0.015, 0.14, 0.26);
            vec3 col = mix(abyss, sky * 0.98, snell);

            vec3 H = normalize(L + V);
            float glints = pow(max(0.0, dot(N, H)), 96.0) * 1.15 * uSpecular * dayFactor;
            col += vec3(0.75, 0.95, 1.0) * glints;
            gl_FragColor = vec4(col, mix(0.78, 0.22, snell) * vEdgeFade);
            return;
        }

        // 1. Поглощение света с глубиной
        vec3 absorption = exp(-safeDepth * vec3(uClarity, uClarity * 0.30, uClarity * 0.12));
        vec3 shallowColor = vec3(0.06, 0.52, 0.56);
        vec3 deepColor = vec3(0.015, 0.10, 0.22);
        vec3 waterBody = mix(deepColor, shallowColor, clamp(absorption.g, 0.0, 1.0));

        // 2. Освещение воды + SSS в гребнях волн
        float ndotl = max(0.0, dot(N, L));
        float ambient = mix(0.16, 0.40, dayFactor);
        float backScatter = pow(max(0.0, dot(V, -L)), 3.0);
        float sss = (max(0.0, vWaveCrest) * 0.75 + 0.12) * (0.35 + backScatter * 0.85) * dayFactor;
        vec3 litBody = waterBody * (ambient + ndotl * 0.75 * dayFactor) + vec3(0.05, 0.62, 0.58) * sss * 0.45;

        // 3. Физический Френель Шлика
        float fresnel = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(N, V)), uFresnelPower);
        vec3 reflDir = reflect(-V, N);
        vec3 skyRefl = evalSkyReflection(reflDir, R, L, dayFactor);

        vec3 col = mix(litBody, skyRefl, clamp(fresnel * 0.92, 0.0, 0.94));

        // 4. Солнечные блики
        vec3 H = normalize(L + V);
        float specTight = pow(max(0.0, dot(N, H)), 320.0) * 3.2 * uSpecular * dayFactor;
        float specWide = pow(max(0.0, dot(N, H)), 36.0) * 0.25 * uSpecular * dayFactor;
        col += vec3(1.0, 0.96, 0.88) * (specTight + specWide);

        // 5. Мягкая полупрозрачная пена только у самой кромки воды (без грубой текстурной ряби)
        float softWave = sin(vWaveUV.x * 0.25 + vWaveUV.y * 0.19 + uTime * 1.1) * 0.12
                       + cos(vWaveUV.y * 0.31 - vWaveUV.x * 0.22 - uTime * 0.9) * 0.08;
        float contactFoam = 1.0 - smoothstep(0.05, 0.95, safeDepth + softWave);
        float gentleSurf = (1.0 - smoothstep(0.2, 2.2, safeDepth))
                         * smoothstep(0.55, 0.95, sin(safeDepth * 2.4 - uTime * 1.6 * uWaveSpeed + softWave * 3.0))
                         * 0.22;
        float crestFoam = smoothstep(0.72, 0.98, vWaveCrest) * 0.42;
        float foam = clamp((contactFoam * 0.78 + gentleSurf * 1.25 + crestFoam) * uFoamAmount, 0.0, 0.85);

        vec3 foamCol = vec3(0.96, 0.99, 1.0) * (ambient + ndotl * 0.85 * dayFactor);
        col = mix(col, foamCol, foam);

        // Плавная прозрачность у кромки берега
        float shoreAlpha = smoothstep(0.02, 0.8, vWaterDepth);
        float bodyAlpha = mix(0.35, 0.93, clamp((1.0 - absorption.r * 0.72) + fresnel * 0.55, 0.0, 1.0));
        float alpha = clamp(max(bodyAlpha, foam * 0.82) * shoreAlpha * vEdgeFade, 0.0, 0.96);

        gl_FragColor = vec4(col, alpha);
    }
`;

const UNDERWATER_QUAD_VERTEX = /* glsl */ `
    varying vec2 vNdc;
    void main() {
        vNdc = position.xy;
        gl_Position = vec4(position.xy, 0.0, 1.0);
    }
`;

const UNDERWATER_QUAD_FRAGMENT = /* glsl */ `
    uniform sampler2D uSceneTex;
    uniform vec2 uResolution;
    uniform mat4 uInvViewProj;
    uniform vec3 uPlanetCenter;
    uniform float uSeaRadius;
    uniform float uTime;
    uniform float uWaveHeight;
    uniform float uWaveFreq;
    uniform float uWaveSpeed;
    uniform float uDepthAtten;
    uniform vec3 uPatchCenterPos;
    uniform vec3 uPatchTanU;
    uniform vec3 uPatchTanV;
    uniform vec2 uPatchBaseUV;

    varying vec2 vNdc;

    float evalWaveY(vec2 uv, float t, float ampScale) {
        vec2 d0 = normalize(vec2( 0.85,  0.52));
        vec2 d1 = normalize(vec2(-0.62,  0.78));
        vec2 d2 = normalize(vec2( 0.35, -0.93));
        vec2 d3 = normalize(vec2(-0.91, -0.41));

        float ts = t * uWaveSpeed;
        float k0 = 0.14 * uWaveFreq; float a0 = 1.15 * ampScale * uWaveHeight; float p0 = dot(d0, uv) * k0 + ts * 1.45;
        float k1 = 0.23 * uWaveFreq; float a1 = 0.72 * ampScale * uWaveHeight; float p1 = dot(d1, uv) * k1 + ts * 1.85;
        float k2 = 0.37 * uWaveFreq; float a2 = 0.38 * ampScale * uWaveHeight; float p2 = dot(d2, uv) * k2 + ts * 2.35;
        float k3 = 0.58 * uWaveFreq; float a3 = 0.18 * ampScale * uWaveHeight; float p3 = dot(d3, uv) * k3 + ts * 2.95;

        return sin(p0) * a0 + sin(p1) * a1 + sin(p2) * a2 + sin(p3) * a3;
    }

    void main() {
        // Мировая координата текущего пикселя на ближней плоскости камеры (near plane)
        vec4 nearWorld = uInvViewProj * vec4(vNdc, -1.0, 1.0);
        vec3 pNear = nearWorld.xyz / nearWorld.w;

        vec3 rel = pNear - uPatchCenterPos;
        vec2 nearUV = uPatchBaseUV + vec2(dot(rel, uPatchTanU), dot(rel, uPatchTanV));
        float waveH = evalWaveY(nearUV, uTime, uDepthAtten);

        float rNear = length(pNear - uPlanetCenter);
        float submersion = (uSeaRadius + waveH) - rNear;

        // Пиксели выше полигона волны — полностью чистый воздух
        if (submersion < -0.025) discard;

        // Тонкая светлая линия мениска прямо на границе раздела воды и воздуха
        float meniscus = 1.0 - smoothstep(0.0, 0.055, abs(submersion));
        float underMask = smoothstep(-0.015, 0.035, submersion);

        vec2 screenUV = vNdc * 0.5 + 0.5;
        vec2 texel = 1.0 / max(uResolution, vec2(1.0));
        float depthT = clamp(submersion / 110.0, 0.0, 1.0);

        // Лёгкое живое преломление под водой (слабое, без "желе")
        vec2 wobble = vec2(
            sin(screenUV.y * 22.0 + uTime * 2.1) * 0.0014 + cos(screenUV.x * 16.0 - uTime * 1.6) * 0.0008,
            cos(screenUV.x * 20.0 + uTime * 1.8) * 0.0012
        ) * (0.75 + 0.65 * depthT + meniscus * 1.4);
        vec2 baseUV = clamp(screenUV + wobble * underMask, vec2(0.002), vec2(0.998));

        // Сила размытия: базовая мягкость под водой + усиление вдаль (ближе к горизонту/верхней зоне воды) и на глубине
        float distViewFactor = smoothstep(-0.85, 0.35, vNdc.y); // вдали к горизонту размытие заметно сильнее, чем у самого дна под ногами
        float edgeFactor = clamp(dot(vNdc, vNdc) * 0.45, 0.0, 1.0);
        float blurPx = mix(2.2, 5.6, depthT * 0.55 + distViewFactor * 0.35 + edgeFactor * 0.25) * underMask;

        // 9-tap мягкое дисковое размытие (центр + 8 точек по кольцам) + лёгкая подводная хроматическая аберрация
        vec2 rStep = texel * blurPx;
        vec3 acc = texture2D(uSceneTex, baseUV).rgb * 0.20;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2( 1.0,  0.0) * rStep, 0.001, 0.999)).rgb * 0.10;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2(-1.0,  0.0) * rStep, 0.001, 0.999)).rgb * 0.10;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2( 0.0,  1.0) * rStep, 0.001, 0.999)).rgb * 0.10;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2( 0.0, -1.0) * rStep, 0.001, 0.999)).rgb * 0.10;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2( 0.707,  0.707) * rStep * 1.65, 0.001, 0.999)).rgb * 0.10;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2(-0.707,  0.707) * rStep * 1.65, 0.001, 0.999)).rgb * 0.10;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2( 0.707, -0.707) * rStep * 1.65, 0.001, 0.999)).rgb * 0.10;
        acc += texture2D(uSceneTex, clamp(baseUV + vec2(-0.707, -0.707) * rStep * 1.65, 0.001, 0.999)).rgb * 0.10;

        // Тонкая хроматическая дисперсия воды (красный и синий слегка разнесены к краям)
        vec2 caOffset = (vNdc * 1.15 + vec2(0.35, 0.0)) * texel * (0.9 + depthT * 0.9) * underMask;
        acc.r = mix(acc.r, texture2D(uSceneTex, clamp(baseUV + caOffset, 0.001, 0.999)).r, 0.35);
        acc.b = mix(acc.b, texture2D(uSceneTex, clamp(baseUV - caOffset, 0.001, 0.999)).b, 0.35);

        float depthDark = clamp(submersion / 95.0, 0.0, 0.56);
        float vig = dot(vNdc, vNdc) * 0.18;

        // Мягкий перелив подводного света (слабеет на большой глубине)
        float lightFade = 1.0 - clamp(submersion / 85.0, 0.0, 0.85);
        float caustic = sin(vNdc.x * 7.0 + uTime * 1.8) * cos(vNdc.y * 6.0 - uTime * 1.4) * 0.032 * lightFade;

        vec3 shallowUnderCol = vec3(0.02, 0.23, 0.35) + vec3(0.02, 0.08, 0.10) * caustic;
        vec3 abyssUnderCol = vec3(0.004, 0.030, 0.068);
        vec3 deepCol = mix(shallowUnderCol, abyssUnderCol, depthT);
        vec3 meniscusCol = vec3(0.58, 0.90, 0.98);

        float tintAmt = clamp(0.18 + depthDark + vig, 0.0, 0.78);
        vec3 col = mix(acc, deepCol, tintAmt);
        col = mix(col, meniscusCol, meniscus * 0.58);

        float outAlpha = clamp(max(underMask, meniscus * 0.82), 0.0, 1.0);
        gl_FragColor = vec4(col, outAlpha);
    }
`;

const UNDERWATER_DUST_VERTEX = /* glsl */ `
    attribute float aSize;
    attribute float aPhase;

    uniform float uTime;
    uniform vec3 uCamPos;
    uniform vec3 uPlanetCenter;
    uniform float uSeaRadius;
    uniform float uBoxSize;
    uniform float uDepthT;

    varying float vAlpha;
    varying float vSpark;

    void main() {
        // Плавный дрейф взвеси в течении + бесконечное 3D-оборачивание вокруг камеры на GPU
        vec3 drift = vec3(
            sin(uTime * 0.35 + aPhase) * 1.4 + uTime * 0.22,
            cos(uTime * 0.28 + aPhase * 1.7) * 0.9,
            sin(uTime * 0.31 + aPhase * 2.3) * 1.4 - uTime * 0.16
        );
        vec3 halfBox = vec3(uBoxSize * 0.5);
        vec3 wrapped = mod(position + drift - uCamPos + halfBox, uBoxSize) - halfBox;
        vec3 worldPos = uCamPos + wrapped;

        // Пыль видна только ниже поверхности воды (не вылетает в воздух)
        float rPart = length(worldPos - uPlanetCenter);
        float underWater = smoothstep(uSeaRadius - 0.25, uSeaRadius - 1.2, rPart);

        float dist = length(wrapped);
        float edgeFade = (1.0 - smoothstep(uBoxSize * 0.30, uBoxSize * 0.49, dist))
                       * smoothstep(0.6, 2.4, dist);

        // На большой глубине часть пылинок слабо мерцает как биолюминесцентный планктон
        float shimmer = 0.65 + 0.35 * sin(uTime * 1.6 + aPhase * 3.1);
        vSpark = step(0.84, fract(aPhase * 1.37)) * smoothstep(0.25, 0.85, uDepthT) * shimmer;
        vAlpha = underWater * edgeFade * mix(0.55, 0.38, uDepthT) * shimmer;

        vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
        gl_Position = projectionMatrix * mvPos;
        gl_PointSize = clamp(aSize * (260.0 / max(1.0, -mvPos.z)), 1.5, 9.0);
    }
`;

const UNDERWATER_DUST_FRAGMENT = /* glsl */ `
    uniform float uDepthT;

    varying float vAlpha;
    varying float vSpark;

    void main() {
        if (vAlpha <= 0.01) discard;
        vec2 c = gl_PointCoord - vec2(0.5);
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;

        float soft = exp(-r2 * 14.0);
        vec3 shallowDust = vec3(0.62, 0.86, 0.94);
        vec3 deepDust = vec3(0.20, 0.46, 0.62);
        vec3 bioCol = vec3(0.22, 0.88, 0.96);

        vec3 col = mix(mix(shallowDust, deepDust, uDepthT), bioCol, vSpark);
        float alpha = soft * vAlpha + soft * vSpark * 0.35;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.9));
    }
`;

const FAR_OCEAN_VERTEX = /* glsl */ `
    attribute float aWaterDepth;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vDepth;
    void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(position);
        vDepth = aWaterDepth;
        gl_Position = projectionMatrix * viewMatrix * wp;
    }
`;

const FAR_OCEAN_FRAGMENT = /* glsl */ `
    uniform vec3 uSunDir;
    uniform float uPatchActive;
    uniform float uFadeStart;
    uniform float uFadeEnd;
    uniform float uFresnelPower;
    uniform float uSpecular;
    uniform float uClarity;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vDepth;

    vec3 evalFarSky(vec3 reflDir, vec3 up, vec3 sunDir, float dayFactor) {
        float u = clamp(dot(reflDir, up), 0.0, 1.0);
        vec3 zenith = vec3(0.08, 0.24, 0.52);
        vec3 horizon = vec3(0.48, 0.72, 0.92);
        vec3 daySky = mix(horizon, zenith, pow(u, 0.55));
        float sunGlow = pow(max(0.0, dot(reflDir, sunDir)), 18.0);
        daySky += vec3(1.0, 0.92, 0.78) * sunGlow * 0.45;
        return mix(vec3(0.02, 0.05, 0.11), daySky, dayFactor);
    }

    void main() {
        if (vDepth <= 0.02) discard;

        float distCam = distance(vWorldPos, cameraPosition);
        float blendMask = 1.0;
        if (uPatchActive > 0.5) {
            if (distCam < uFadeStart) discard;
            blendMask = smoothstep(uFadeStart, uFadeEnd, distCam);
        }

        vec3 N = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        float dayFactor = smoothstep(-0.18, 0.28, dot(N, L));

        vec3 absorption = exp(-max(0.0, vDepth) * vec3(uClarity, uClarity * 0.30, uClarity * 0.12));
        vec3 waterBody = mix(vec3(0.015, 0.10, 0.22), vec3(0.06, 0.52, 0.56), clamp(absorption.g, 0.0, 1.0));
        float ndotl = max(0.0, dot(N, L));
        vec3 litBody = waterBody * (mix(0.16, 0.40, dayFactor) + ndotl * 0.75 * dayFactor);

        float fresnel = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(N, V)), uFresnelPower);
        vec3 skyRefl = evalFarSky(reflect(-V, N), N, L, dayFactor);
        vec3 col = mix(litBody, skyRefl, clamp(fresnel * 0.92, 0.0, 0.94));

        vec3 H = normalize(L + V);
        float spec = pow(max(0.0, dot(N, H)), 140.0) * 1.4 * uSpecular * dayFactor;
        col += vec3(1.0, 0.96, 0.88) * spec;

        float shoreAlpha = smoothstep(0.02, 1.2, vDepth);
        float alpha = clamp(mix(0.65, 0.94, fresnel) * shoreAlpha * blendMask, 0.0, 0.96);
        gl_FragColor = vec4(col, alpha);
    }
`;

export class PlanetWater extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet;
        this.sunDir = (options.sunDir ?? new THREE.Vector3(0.65, 0.55, 0.52)).clone().normalize();
        this.patchSize = options.patchSize ?? 520;
        this.patchRes = options.patchRes ?? 104;
        this.isCameraUnderwater = false;

        this._patchMesh = null;
        this._patchGeo = null;
        this._patchMat = null;
        this._farOceanMesh = null;
        this._farOceanMat = null;
        this._underwaterQuad = null;
        this._underwaterMat = null;
        this._screenTex = null;
        this._screenTexW = 0;
        this._screenTexH = 0;
        this._fbPos = new THREE.Vector2(0, 0);
        this._fbSize = new THREE.Vector2(1, 1);
        this._dustPoints = null;
        this._dustMat = null;
        this._underwaterFog = new THREE.FogExp2(0x08405e, 0.008);
        this._spaceBg = new THREE.Color(0x04070d);
        this._underwaterBg = new THREE.Color(0x08405e);
        this._fogShallowColor = new THREE.Color(0x08405e);
        this._fogMidColor = new THREE.Color(0x031d33);
        this._fogAbyssColor = new THREE.Color(0x010812);
        this._time = 0;

        this._lastPatchCenterLocal = new THREE.Vector3(Infinity, Infinity, Infinity);
        this._camLocalPos = new THREE.Vector3();
        this._patchCenterLocal = new THREE.Vector3();
        this._patchCenterPos = new THREE.Vector3();
        this._patchTanU = new THREE.Vector3(1, 0, 0);
        this._patchTanV = new THREE.Vector3(0, 0, 1);
        this._patchBaseUV = new THREE.Vector2();
        this._invViewProj = new THREE.Matrix4();
        this._tmpDir = new THREE.Vector3();
        this._tmpRef = new THREE.Vector3();
        this._tmpTanU = new THREE.Vector3();
        this._tmpTanV = new THREE.Vector3();
        this._tmpPt = new THREE.Vector3();
        this._camDir = new THREE.Vector3();
    }

    start() {
        this._initLocalWaterPatch();
        this._initFarOceanSphere();
        this._initUnderwaterQuad();
        this._initUnderwaterDust();
    }

    _initFarOceanSphere() {
        const seaLevel = this.planet.generator.seaLevel;
        const seaRadius = this.planet.radius + seaLevel;
        const farOceanR = seaRadius - 0.15;
        const baseGeo = new THREE.IcosahedronGeometry(farOceanR, 7);
        const nonIdx = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
        const srcPos = nonIdx.attributes.position;
        const triCount = srcPos.count / 3;

        const outPos = [];
        const outDepth = [];
        const d0 = new THREE.Vector3();
        const d1 = new THREE.Vector3();
        const d2 = new THREE.Vector3();

        for (let t = 0; t < triCount; t++) {
            const i0 = t * 3;
            d0.set(srcPos.getX(i0), srcPos.getY(i0), srcPos.getZ(i0)).normalize();
            d1.set(srcPos.getX(i0 + 1), srcPos.getY(i0 + 1), srcPos.getZ(i0 + 1)).normalize();
            d2.set(srcPos.getX(i0 + 2), srcPos.getY(i0 + 2), srcPos.getZ(i0 + 2)).normalize();

            const s0 = this.planet.generator.sampleTerrain(d0.x, d0.y, d0.z);
            const s1 = this.planet.generator.sampleTerrain(d1.x, d1.y, d1.z);
            const s2 = this.planet.generator.sampleTerrain(d2.x, d2.y, d2.z);

            if (!s0.isWater && !s1.isWater && !s2.isWater) continue;

            outPos.push(
                d0.x * seaRadius, d0.y * seaRadius, d0.z * seaRadius,
                d1.x * seaRadius, d1.y * seaRadius, d1.z * seaRadius,
                d2.x * seaRadius, d2.y * seaRadius, d2.z * seaRadius
            );
            outDepth.push(
                s0.isWater ? s0.waterDepth : Math.min(-0.01, seaLevel - s0.height),
                s1.isWater ? s1.waterDepth : Math.min(-0.01, seaLevel - s1.height),
                s2.isWater ? s2.waterDepth : Math.min(-0.01, seaLevel - s2.height)
            );
        }

        nonIdx.dispose();
        if (baseGeo !== nonIdx) baseGeo.dispose();

        const farGeo = new THREE.BufferGeometry();
        farGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
        farGeo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(outDepth, 1));

        this._farOceanMat = new THREE.ShaderMaterial({
            vertexShader: FAR_OCEAN_VERTEX,
            fragmentShader: FAR_OCEAN_FRAGMENT,
            uniforms: {
                uSunDir: { value: this.sunDir },
                uPatchActive: { value: 1.0 },
                uFadeStart: { value: this.patchSize * 0.36 },
                uFadeEnd: { value: this.patchSize * 0.49 },
                uFresnelPower: { value: 4.5 },
                uSpecular: { value: 1.0 },
                uClarity: { value: 0.22 }
            },
            transparent: true,
            depthWrite: true,
            side: THREE.FrontSide
        });

        this._farOceanMesh = new THREE.Mesh(farGeo, this._farOceanMat);
        this._farOceanMesh.frustumCulled = false;
        this._farOceanMesh.renderOrder = 1;
        this.transform.add(this._farOceanMesh);
    }

    _initLocalWaterPatch() {
        const res = this.patchRes;
        const vertCount = (res + 1) * (res + 1);

        const positions = new Float32Array(vertCount * 3);
        const depths = new Float32Array(vertCount);
        const edgeFades = new Float32Array(vertCount);
        const waveUVs = new Float32Array(vertCount * 2);
        const indices = new Uint32Array(res * res * 6);

        let v = 0;
        for (let iz = 0; iz <= res; iz++) {
            const nz = (iz / res) * 2 - 1;
            for (let ix = 0; ix <= res; ix++) {
                const nx = (ix / res) * 2 - 1;
                const rNorm = Math.sqrt(nx * nx + nz * nz);
                edgeFades[v++] = 1.0 - THREE.MathUtils.smoothstep(rNorm, 0.78, 1.0);
            }
        }

        this._patchGeo = new THREE.BufferGeometry();
        this._patchGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        this._patchGeo.setAttribute('aWaterDepth', new THREE.BufferAttribute(depths, 1));
        this._patchGeo.setAttribute('aEdgeFade', new THREE.BufferAttribute(edgeFades, 1));
        this._patchGeo.setAttribute('aWaveUV', new THREE.BufferAttribute(waveUVs, 2));
        this._patchGeo.setIndex(new THREE.BufferAttribute(indices, 1));
        this._patchGeo.setDrawRange(0, 0);

        const normalMap = createWaterNormalMap();

        this._patchMat = new THREE.ShaderMaterial({
            vertexShader: WATER_VERTEX_SHADER,
            fragmentShader: WATER_FRAGMENT_SHADER,
            uniforms: {
                uTime: { value: 0 },
                uSunDir: { value: this.sunDir },
                uPlanetCenter: { value: this.planet.transform.position },
                uNormalMap: { value: normalMap },
                uWaveHeight: { value: 1.0 },
                uWaveFreq: { value: 1.0 },
                uWaveSpeed: { value: 1.0 },
                uSteepness: { value: 0.85 },
                uShallowDepth: { value: 9.5 },
                uNormalStrength: { value: 0.2 },
                uFoamAmount: { value: 1.0 },
                uFresnelPower: { value: 4.5 },
                uSpecular: { value: 1.0 },
                uClarity: { value: 0.22 }
            },
            transparent: true,
            depthWrite: true,
            side: THREE.DoubleSide
        });

        this._patchMesh = new THREE.Mesh(this._patchGeo, this._patchMat);
        this._patchMesh.frustumCulled = false;
        this._patchMesh.renderOrder = 2;
        this.transform.add(this._patchMesh);
    }

    /**
     * Обновляет параметр шейдера воды в реальном времени.
     */
    setParam(uniformName, value) {
        if (this._patchMat?.uniforms[uniformName]) {
            this._patchMat.uniforms[uniformName].value = value;
        }
        if (this._underwaterMat?.uniforms[uniformName]) {
            this._underwaterMat.uniforms[uniformName].value = value;
        }
    }

    /**
     * Возвращает JSON-объект текущих настроек шейдера воды для копирования.
     */
    getParamsSnapshot() {
        const u = this._patchMat?.uniforms;
        if (!u) return {};
        return {
            uWaveHeight: u.uWaveHeight.value,
            uWaveFreq: u.uWaveFreq.value,
            uWaveSpeed: u.uWaveSpeed.value,
            uSteepness: u.uSteepness.value,
            uShallowDepth: u.uShallowDepth.value,
            uNormalStrength: u.uNormalStrength.value,
            uFoamAmount: u.uFoamAmount.value,
            uFresnelPower: u.uFresnelPower.value,
            uSpecular: u.uSpecular.value,
            uClarity: u.uClarity.value
        };
    }

    _rebuildPatchAround(camPos) {
        const planetPos = this.planet.transform.position;
        const seaLevel = this.planet.generator.seaLevel;
        const seaRadius = this.planet.radius + seaLevel;
        const res = this.patchRes;
        const halfSize = this.patchSize * 0.5;

        this._tmpDir.subVectors(camPos, planetPos).normalize();
        if (Math.abs(this._tmpDir.y) < 0.9) this._tmpRef.set(0, 1, 0);
        else this._tmpRef.set(1, 0, 0);

        this._tmpTanU.crossVectors(this._tmpRef, this._tmpDir).normalize();
        this._tmpTanV.crossVectors(this._tmpDir, this._tmpTanU).normalize();

        // Сферические метрические координаты центра патча (чтобы волны не «прыгали» при перестройке)
        const baseLatM = Math.asin(THREE.MathUtils.clamp(this._tmpDir.y, -1, 1)) * seaRadius;
        const baseLonM = Math.atan2(this._tmpDir.z, this._tmpDir.x) * seaRadius;

        // Сохраняем локальный базис патча для точной синхронизации с подводным шейдером near plane
        this._patchCenterLocal.copy(this._tmpDir).multiplyScalar(seaRadius);
        this._patchCenterPos.copy(planetPos).add(this._patchCenterLocal);
        this._patchTanU.copy(this._tmpTanU);
        this._patchTanV.copy(this._tmpTanV);
        this._patchBaseUV.set(baseLonM, baseLatM);

        const posAttr = this._patchGeo.attributes.position;
        const depthAttr = this._patchGeo.attributes.aWaterDepth;
        const uvAttr = this._patchGeo.attributes.aWaveUV;
        const indexAttr = this._patchGeo.index;

        const posArr = posAttr.array;
        const depthArr = depthAttr.array;
        const uvArr = uvAttr.array;
        const idxArr = indexAttr.array;

        let v = 0;
        for (let iz = 0; iz <= res; iz++) {
            const ov = ((iz / res) * 2 - 1) * halfSize;
            for (let ix = 0; ix <= res; ix++) {
                const ou = ((ix / res) * 2 - 1) * halfSize;

                this._tmpPt
                    .copy(this._tmpDir)
                    .multiplyScalar(seaRadius)
                    .addScaledVector(this._tmpTanU, ou)
                    .addScaledVector(this._tmpTanV, ov)
                    .normalize();

                const data = this.planet.generator.sampleTerrain(this._tmpPt.x, this._tmpPt.y, this._tmpPt.z);
                // Точная знаковая глубина в водных зонах (плавная интерполяция до 0 на кромке берега!)
                depthArr[v] = data.isWater ? data.waterDepth : Math.min(-0.01, seaLevel - data.height);

                const pIdx = v * 3;
                // Вершины в локальных координатах планеты (сам _patchMesh следует за planetPos каждый кадр!)
                posArr[pIdx]     = this._tmpPt.x * seaRadius;
                posArr[pIdx + 1] = this._tmpPt.y * seaRadius;
                posArr[pIdx + 2] = this._tmpPt.z * seaRadius;

                // Непрерывные метрические UV-координаты волн на поверхности
                const uvIdx = v * 2;
                uvArr[uvIdx]     = baseLonM + ou;
                uvArr[uvIdx + 1] = baseLatM + ov;
                v++;
            }
        }

        let idxCount = 0;
        for (let z = 0; z < res; z++) {
            for (let x = 0; x < res; x++) {
                const i00 = z * (res + 1) + x;
                const i10 = i00 + 1;
                const i01 = i00 + (res + 1);
                const i11 = i01 + 1;

                if (
                    depthArr[i00] > 0.0 ||
                    depthArr[i10] > 0.0 ||
                    depthArr[i01] > 0.0 ||
                    depthArr[i11] > 0.0
                ) {
                    // CCW при взгляде сверху (+_tmpDir): tanU × tanV = +_tmpDir
                    idxArr[idxCount++] = i00;
                    idxArr[idxCount++] = i10;
                    idxArr[idxCount++] = i11;
                    idxArr[idxCount++] = i00;
                    idxArr[idxCount++] = i11;
                    idxArr[idxCount++] = i01;
                }
            }
        }

        posAttr.needsUpdate = true;
        depthAttr.needsUpdate = true;
        uvAttr.needsUpdate = true;
        indexAttr.needsUpdate = true;
        this._patchGeo.setDrawRange(0, idxCount);
        this._patchGeo.computeBoundingSphere();
    }

    _initUnderwaterQuad() {
        const seaRadius = this.planet.radius + this.planet.generator.seaLevel;
        const geo = new THREE.PlaneGeometry(2, 2);

        this._screenTex = new THREE.FramebufferTexture(2, 2);
        this._screenTex.minFilter = THREE.LinearFilter;
        this._screenTex.magFilter = THREE.LinearFilter;
        this._screenTexW = 2;
        this._screenTexH = 2;

        this._underwaterMat = new THREE.ShaderMaterial({
            vertexShader: UNDERWATER_QUAD_VERTEX,
            fragmentShader: UNDERWATER_QUAD_FRAGMENT,
            uniforms: {
                uSceneTex: { value: this._screenTex },
                uResolution: { value: new THREE.Vector2(2, 2) },
                uInvViewProj: { value: this._invViewProj },
                uPlanetCenter: { value: this.planet.transform.position },
                uSeaRadius: { value: seaRadius },
                uTime: { value: 0 },
                uWaveHeight: { value: 1.0 },
                uWaveFreq: { value: 1.0 },
                uWaveSpeed: { value: 1.0 },
                uDepthAtten: { value: 1.0 },
                uPatchCenterPos: { value: this._patchCenterPos },
                uPatchTanU: { value: this._patchTanU },
                uPatchTanV: { value: this._patchTanV },
                uPatchBaseUV: { value: this._patchBaseUV }
            },
            transparent: true,
            depthTest: false,
            depthWrite: false,
            toneMapped: false
        });

        this._underwaterQuad = new THREE.Mesh(geo, this._underwaterMat);
        this._underwaterQuad.frustumCulled = false;
        this._underwaterQuad.renderOrder = 999;
        this._underwaterQuad.visible = false;

        // Копируем уже отрендеренный framebuffer сцены перед наложением подводного размытия
        this._underwaterQuad.onBeforeRender = (renderer) => {
            renderer.getDrawingBufferSize(this._fbSize);
            const w = Math.max(2, Math.floor(this._fbSize.x));
            const h = Math.max(2, Math.floor(this._fbSize.y));
            if (w !== this._screenTexW || h !== this._screenTexH) {
                this._screenTex.dispose();
                this._screenTex = new THREE.FramebufferTexture(w, h);
                this._screenTex.minFilter = THREE.LinearFilter;
                this._screenTex.magFilter = THREE.LinearFilter;
                this._screenTexW = w;
                this._screenTexH = h;
                this._underwaterMat.uniforms.uSceneTex.value = this._screenTex;
            }
            this._underwaterMat.uniforms.uResolution.value.set(w, h);
            renderer.copyFramebufferToTexture(this._fbPos, this._screenTex);
        };

        this.transform.add(this._underwaterQuad);
    }

    _initUnderwaterDust() {
        const count = 700;
        const boxSize = 36.0;
        const seaRadius = this.planet.radius + this.planet.generator.seaLevel;

        const positions = new Float32Array(count * 3);
        const sizes = new Float32Array(count);
        const phases = new Float32Array(count);

        for (let i = 0; i < count; i++) {
            positions[i * 3]     = (Math.random() - 0.5) * boxSize;
            positions[i * 3 + 1] = (Math.random() - 0.5) * boxSize;
            positions[i * 3 + 2] = (Math.random() - 0.5) * boxSize;
            sizes[i] = 0.06 + Math.random() * 0.14;
            phases[i] = Math.random() * Math.PI * 2;
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

        this._dustMat = new THREE.ShaderMaterial({
            vertexShader: UNDERWATER_DUST_VERTEX,
            fragmentShader: UNDERWATER_DUST_FRAGMENT,
            uniforms: {
                uTime: { value: 0 },
                uCamPos: { value: new THREE.Vector3() },
                uPlanetCenter: { value: this.planet.transform.position },
                uSeaRadius: { value: seaRadius },
                uBoxSize: { value: boxSize },
                uDepthT: { value: 0 }
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });

        this._dustPoints = new THREE.Points(geo, this._dustMat);
        this._dustPoints.frustumCulled = false;
        this._dustPoints.renderOrder = 10;
        this._dustPoints.visible = false;
        this.transform.add(this._dustPoints);
    }

    update(deltaTime) {
        if (!this._patchMat) return;

        this._time += Math.min(deltaTime, 0.05);
        this._patchMat.uniforms.uTime.value = this._time;

        const camera = this.engine?.renderer?.camera;
        const scene = this.engine?.renderer?.scene;
        if (!camera || !scene) return;

        const planetPos = this.planet.transform.position;
        const seaRadius = this.planet.radius + this.planet.generator.seaLevel;
        this._camLocalPos.subVectors(camera.position, planetPos);
        const camDist = this._camLocalPos.length();

        if (this._farOceanMesh) {
            this._farOceanMesh.position.copy(planetPos);
        }

        // Дальняя сфера океана (_farOceanMesh) видна ТОЛЬКО из космоса;
        // на поверхности планеты рендерится только локальный детальный патч волн (_patchMesh)
        const isFarSpace = camDist > seaRadius + 900.0;
        if (this._farOceanMesh) {
            this._farOceanMesh.visible = isFarSpace;
        }
        if (isFarSpace) {
            if (this._patchMesh) this._patchMesh.visible = false;
            if (this._farOceanMat) this._farOceanMat.uniforms.uPatchActive.value = 0.0;
            if (this._underwaterQuad) this._underwaterQuad.visible = false;
            if (this._dustPoints) this._dustPoints.visible = false;
            if (this.isCameraUnderwater) {
                this.isCameraUnderwater = false;
                scene.fog = null;
                scene.background = this._spaceBg;
            }
            return;
        }
        if (this._patchMesh) {
            this._patchMesh.visible = true;
            // Привязываем меш воды к текущему орбитальному положению планеты каждый кадр
            this._patchMesh.position.copy(planetPos);
        }

        // Проверяем смещение камеры в ЛОКАЛЬНЫХ координатах планеты (чтобы орбитальное движение не сдвигало воду!)
        if (this._camLocalPos.distanceToSquared(this._lastPatchCenterLocal) > 576) {
            this._lastPatchCenterLocal.copy(this._camLocalPos);
            this._rebuildPatchAround(camera.position);
        }
        this._patchCenterPos.copy(planetPos).add(this._patchCenterLocal);

        this._camDir.copy(this._camLocalPos).normalize();
        const camBiome = this.planet.sampleBiomeAt(this._camDir);

        // Показываем попиксельный подводный шейдер, когда камера рядом с водой или под волной
        const nearWaterSurface = camBiome.isWater && camDist < seaRadius + 3.2;
        if (this._underwaterQuad && this._underwaterMat) {
            this._underwaterQuad.visible = nearWaterSurface;
            if (nearWaterSurface) {
                camera.updateMatrixWorld();
                this._invViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
                this._underwaterMat.uniforms.uTime.value = this._time;
                const shallowD = this._patchMat.uniforms.uShallowDepth.value;
                const atten = 0.12 + 0.88 * THREE.MathUtils.smoothstep(camBiome.waterDepth, 0.4, Math.max(1.0, shallowD));
                this._underwaterMat.uniforms.uDepthAtten.value = atten;
            }
        }

        // Подводный туман, фон и взвесь (пыль/планктон) с плавным усилением и потемнением по глубине
        const depthUnder = Math.max(0, seaRadius - camDist);
        const nowUnderwater = camBiome.isWater && camDist < seaRadius - 0.35;

        if (nowUnderwater) {
            const depthT = THREE.MathUtils.clamp(depthUnder / 120.0, 0, 1);

            // Цвет дымки: бирюзовый у поверхности -> глубокий синий (~45 м) -> тёмная бездна (~120 м)
            if (depthT < 0.4) {
                this._underwaterFog.color.lerpColors(this._fogShallowColor, this._fogMidColor, depthT / 0.4);
            } else {
                this._underwaterFog.color.lerpColors(this._fogMidColor, this._fogAbyssColor, (depthT - 0.4) / 0.6);
            }
            this._underwaterBg.copy(this._underwaterFog.color);

            // Плотность дымки плавно нарастает от 0.008 у поверхности до 0.038 в глубоких впадинах
            const surfaceRamp = THREE.MathUtils.smoothstep(depthUnder, 0.35, 3.0);
            this._underwaterFog.density = (0.008 + Math.pow(depthT, 0.85) * 0.030) * (0.45 + 0.55 * surfaceRamp);

            if (this._dustPoints && this._dustMat) {
                this._dustPoints.visible = true;
                this._dustMat.uniforms.uTime.value = this._time;
                this._dustMat.uniforms.uCamPos.value.copy(camera.position);
                this._dustMat.uniforms.uDepthT.value = depthT;
            }
        } else if (this._dustPoints) {
            this._dustPoints.visible = false;
        }

        if (nowUnderwater !== this.isCameraUnderwater) {
            this.isCameraUnderwater = nowUnderwater;

            if (nowUnderwater) {
                scene.fog = this._underwaterFog;
                scene.background = this._underwaterBg;
            } else {
                scene.fog = null;
                scene.background = this._spaceBg;
            }
        }
    }
}
