// src/space/Spaceship.js
// Космический корабль Valkyrie-MK2:
// - Детализированный 3D-корпус с текстурами обшивки, 24-сегментными гондолами и полноценной кабиной (интерьер 1-го лица).
// - Многослойные плазменные факелы двигателей (GLSL-шейдер) + эффекты взлёта (вибрация, «БУМ», дым и огонь).
// - Плавное следование корабля за смещением камеры (Freelancer/NMS-стиль) + вращение вокруг своей оси (крен Q/E).
// - Захват планеты (удержание Space) + Импульсный разгон (1300 км/с) -> Гиперскорость NMS (до 6000 км/с с Warp-лучами и FOV)
//   и автоматическим плавным торможением при подлёте (до 1300 м/с и ниже).

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { alignQuaternionToUp } from '../math/SphereMath.js';
import { createIndustrialMetalTexture } from '../factory/ProceduralTextures.js';
import { formatDistance } from './SpaceScale.js';

const GRAVITY_WELL_ALT = 4500.0;        // Граница гравитационного поля планеты (4.5 км)
const MAX_PLANET_SPEED = 600.0;         // Вокруг планеты: до 600 м/с
const MAX_SPACE_SPEED = 300_000.0;      // Свободный полёт в глубоком космосе: до 300 км/с
const PULSE_LOCK_SPEED = 1_300_000.0;   // Импульсный разгон при захвате планеты: 1300 км/с
const HYPER_MAX_SPEED = 6_000_000.0;    // Гиперскорость NMS: до 6000 км/с
const APPROACH_BRAKE_SPEED = 1300.0;    // Сброс скорости при подлёте к планете: 1300 м/с -> ещё меньше
const IGNITION_DURATION = 2.0;
const MAX_FX_PARTICLES = 360;
const WARP_STREAK_COUNT = 160;

const PLASMA_PLUME_VERTEX = /* glsl */ `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const PLASMA_PLUME_FRAGMENT = /* glsl */ `
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uOuterColor;
    uniform float uIntensity;
    varying vec2 vUv;

    void main() {
        // ConeGeometry / CylinderGeometry: vUv.y = 0.0 у основания (сопла), 1.0 на острие хвоста
        float along = 1.0 - vUv.y;
        float tipFade = pow(smoothstep(0.0, 0.92, along), 1.35);
        float nozzleHot = smoothstep(0.45, 1.0, along);
        // Ударные кольца Маха (shock diamonds) вдоль реактивной струи
        float diamonds = pow(max(0.0, sin(vUv.y * 22.0 - uTime * 48.0)), 3.0) * 0.45 * along;
        float shimmer = sin(vUv.y * 14.0 - uTime * 34.0) * 0.10;
        float coreMask = clamp(nozzleHot + diamonds + shimmer, 0.0, 1.0);
        vec3 col = mix(uOuterColor, uCoreColor, coreMask);
        float alpha = clamp(tipFade * (0.78 + diamonds + shimmer) * uIntensity, 0.0, 0.98);
        gl_FragColor = vec4(col, alpha);
    }
`;

function createSpacecraftHullTexture() {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#d8e1ec';
    ctx.fillRect(0, 0, size, size);

    // Крупные аэрокосмические бронеплиты разного тона
    const plates = [
        [0, 0, 256, 160, '#cfd9e6'],
        [256, 0, 256, 160, '#dde5ef'],
        [0, 160, 180, 190, '#c6d1df'],
        [180, 160, 332, 190, '#d5dfec'],
        [0, 350, 320, 162, '#dce4ee'],
        [320, 350, 192, 162, '#c8d3e2']
    ];
    for (const [x, y, w, h, col] of plates) {
        ctx.fillStyle = col;
        ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
    }

    // Чёткие расшивочные швы обшивки
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
    ctx.lineWidth = 2;
    for (const y of [64, 160, 256, 350, 440]) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(size, y);
        ctx.stroke();
    }
    for (const x of [96, 180, 256, 320, 420]) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, size);
        ctx.stroke();
    }

    // Технические лючки, вентиляционные жалюзи и заклёпки
    ctx.fillStyle = 'rgba(51, 65, 85, 0.55)';
    for (let i = 0; i < 8; i++) {
        ctx.fillRect(34 + i * 10, 182, 6, 26);
        ctx.fillRect(340 + i * 10, 376, 6, 26);
    }
    ctx.fillStyle = 'rgba(249, 115, 22, 0.85)';
    ctx.fillRect(192, 166, 52, 6);
    ctx.fillRect(16, 356, 44, 6);

    ctx.fillStyle = 'rgba(71, 85, 105, 0.45)';
    for (let y = 12; y < size; y += 32) {
        for (let x = 12; x < size; x += 32) {
            ctx.fillRect(x, y, 2, 2);
        }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Строит плавный скульптурный фюзеляж по поперечным аэродинамическим шпангоутам (Lofting).
 * Нос в -Z, корма в +Z, выемка под кабину пилота сверху спереди.
 */
function createLoftedHullGeometry() {
    // Каждый шпангоут: z, halfW (ширина по скуле), topY, midY (острая боковая грань-скула), botY, deckHalfW, cockpitDepth
    const stations = [
        { z: -9.40, hw: 0.04, topY: 1.78, midY: 1.76, botY: 1.74, dw: 0.02, tub: 0.0 },
        { z: -8.20, hw: 0.48, topY: 1.94, midY: 1.80, botY: 1.62, dw: 0.26, tub: 0.0 },
        { z: -6.40, hw: 1.05, topY: 2.22, midY: 1.92, botY: 1.46, dw: 0.62, tub: 0.0 },
        { z: -4.75, hw: 1.52, topY: 2.48, midY: 2.02, botY: 1.34, dw: 0.96, tub: 0.0 },
        { z: -4.35, hw: 1.64, topY: 2.42, midY: 2.04, botY: 1.30, dw: 1.04, tub: 0.62 },
        { z: -2.40, hw: 1.96, topY: 2.46, midY: 2.06, botY: 1.26, dw: 1.12, tub: 0.72 },
        { z: -0.75, hw: 2.15, topY: 2.58, midY: 2.10, botY: 1.26, dw: 1.08, tub: 0.55 },
        { z: -0.25, hw: 2.24, topY: 2.96, midY: 2.14, botY: 1.28, dw: 1.06, tub: 0.0 },
        { z:  2.20, hw: 2.32, topY: 3.05, midY: 2.16, botY: 1.30, dw: 1.24, tub: 0.0 },
        { z:  4.60, hw: 2.14, topY: 2.92, midY: 2.14, botY: 1.36, dw: 1.36, tub: 0.0 },
        { z:  6.15, hw: 1.86, topY: 2.72, midY: 2.12, botY: 1.48, dw: 1.28, tub: 0.0 }
    ];

    // 10 точек замкнутого контура каждого шпангоута (против часовой стрелки при взгляде сзади):
    // 0: верх-центр (или дно ванны кокпита), 1: верх-прав-борт, 2: скула-прав, 3: низ-прав,
    // 4: киль-низ-прав, 5: киль-низ-лев, 6: низ-лев, 7: скула-лев, 8: верх-лев-борт, 9: повтор 0 для UV
    const ringPts = 10;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let s = 0; s < stations.length; s++) {
        const st = stations[s];
        const centerTopY = st.topY - st.tub;
        const innerDeckW = st.tub > 0.05 ? st.dw * 0.78 : st.dw * 0.35;
        const pts = [
            [0.0,            centerTopY],
            [innerDeckW,     centerTopY],
            [st.dw,          st.topY],
            [st.hw,          st.midY],
            [st.dw * 0.92,   st.botY],
            [-st.dw * 0.92,  st.botY],
            [-st.hw,         st.midY],
            [-st.dw,         st.topY],
            [-innerDeckW,    centerTopY],
            [0.0,            centerTopY]
        ];
        const vCoord = (st.z + 9.4) / 5.0;
        for (let p = 0; p < ringPts; p++) {
            positions.push(pts[p][0], pts[p][1], st.z);
            uvs.push((p / (ringPts - 1)) * 2.0, vCoord);
        }

        if (s < stations.length - 1) {
            const b0 = s * ringPts;
            const b1 = (s + 1) * ringPts;
            for (let p = 0; p < ringPts - 1; p++) {
                const a = b0 + p;
                const b = b0 + p + 1;
                const c = b1 + p;
                const d = b1 + p + 1;
                indices.push(a, c, d, a, d, b);
            }
        }
    }

    // Кормовая переборка (z = 6.15)
    const lastBase = (stations.length - 1) * ringPts;
    const aftCenterIdx = positions.length / 3;
    positions.push(0, 2.12, 6.15);
    uvs.push(0.5, 0.5);
    for (let p = 0; p < ringPts - 1; p++) {
        indices.push(lastBase + p, lastBase + p + 1, aftCenterIdx);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

/**
 * Строит обтекаемый каплевидный/гранёный фонарь кабины, точно повторяющий вырез кокпита.
 */
function createCanopyGeometry() {
    const stations = [
        { z: -4.65, w: 0.72, baseY: 2.44, topY: 2.50 },
        { z: -3.60, w: 0.96, baseY: 2.44, topY: 3.12 },
        { z: -2.20, w: 1.04, baseY: 2.46, topY: 3.32 },
        { z: -0.95, w: 0.98, baseY: 2.56, topY: 3.24 },
        { z: -0.20, w: 0.76, baseY: 2.94, topY: 3.00 }
    ];
    const segs = 12;
    const positions = [];
    const indices = [];

    for (let s = 0; s < stations.length; s++) {
        const st = stations[s];
        const h = Math.max(0.02, st.topY - st.baseY);
        for (let i = 0; i <= segs; i++) {
            const ang = (i / segs) * Math.PI; // 0 (прав) -> PI (лев)
            const x = Math.cos(ang) * st.w;
            const y = st.baseY + Math.sin(ang) * h;
            positions.push(x, y, st.z);
        }
        if (s < stations.length - 1) {
            const r0 = s * (segs + 1);
            const r1 = (s + 1) * (segs + 1);
            for (let i = 0; i < segs; i++) {
                indices.push(r0 + i, r1 + i, r1 + i + 1, r0 + i, r1 + i + 1, r0 + i + 1);
            }
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function buildDetailedSpaceshipModel() {
    const group = new THREE.Group();
    const hullTex = createSpacecraftHullTexture();
    const metalTex = createIndustrialMetalTexture();
    metalTex.repeat.set(2, 2);

    const hullMat = new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        map: hullTex,
        bumpMap: hullTex,
        bumpScale: 0.025,
        roughness: 0.30,
        metalness: 0.55
    });
    const darkArmorMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        map: metalTex,
        roughness: 0.46,
        metalness: 0.68
    });
    const gunmetalMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        map: metalTex,
        roughness: 0.36,
        metalness: 0.78
    });
    const accentMat = new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        map: hullTex,
        roughness: 0.32,
        metalness: 0.52
    });
    const orangeMat = new THREE.MeshStandardMaterial({
        color: 0xf97316,
        roughness: 0.38,
        metalness: 0.35
    });
    const trimGlowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const nozzleGlowMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });

    const canopyGlassMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x075985,
        emissiveIntensity: 0.22,
        roughness: 0.06,
        metalness: 0.92,
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide
    });
    const dashMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.68,
        metalness: 0.35
    });
    const hudGlassMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false
    });
    const screenCyanMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const screenAmberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const screenGreenMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });

    // 1. Скульптурный несущий фюзеляж (Lofted Chine Hull, нос в -Z!)
    const hullMesh = new THREE.Mesh(createLoftedHullGeometry(), hullMat);
    hullMesh.castShadow = true;
    hullMesh.receiveShadow = true;
    group.add(hullMesh);

    // Тёмные носовые броне-накладки и остриё Радома (ориентировано СТРОГО в -Z!)
    const noseRadome = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.15, 16), darkArmorMat);
    noseRadome.rotation.x = -Math.PI * 0.5;
    noseRadome.position.set(0, 1.76, -9.55);
    group.add(noseRadome);

    // Верхний аэродинамический хребет за кабиной с воздухозаборником охлаждения реактора
    const spineShape = new THREE.Shape();
    spineShape.moveTo(0, 2.92);
    spineShape.lineTo(5.8, 2.68);
    spineShape.lineTo(6.1, 3.15);
    spineShape.lineTo(1.2, 3.42);
    spineShape.lineTo(-0.35, 3.00);
    spineShape.closePath();
    const spineGeo = new THREE.ExtrudeGeometry(spineShape, {
        depth: 0.86,
        bevelEnabled: true,
        bevelThickness: 0.12,
        bevelSize: 0.10,
        bevelSegments: 3
    });
    spineGeo.rotateY(-Math.PI * 0.5);
    spineGeo.translate(0.43, 0, 0);
    const spineMesh = new THREE.Mesh(spineGeo, accentMat);
    spineMesh.castShadow = true;
    group.add(spineMesh);

    // 2. Стреловидные аэродинамические крылья + наплывы LERX + двухкилевое V-оперение
    // Крыло строим в плоскости XZ через Shape (X — размах вправо, Y формы -> Z корабля) и выдавливаем по толщине Y
    const buildWingGeo = (isRight) => {
        const s = isRight ? 1 : -1;
        const sh = new THREE.Shape();
        sh.moveTo(s * 1.65, 3.2);    // корень у переднего воздухозаборника (z = -3.2)
        sh.lineTo(s * 3.10, 0.8);    // наплыв LERX (z = -0.8)
        sh.lineTo(s * 7.65, -3.55);  // законцовка передняя кромка (z = +3.55)
        sh.lineTo(s * 7.65, -5.05);  // законцовка задняя кромка (z = +5.05)
        sh.lineTo(s * 4.20, -4.55);  // излом задней кромки (обратная стреловидность закрылка)
        sh.lineTo(s * 1.95, -5.35);  // корень у кормы (z = +5.35)
        sh.closePath();

        const g = new THREE.ExtrudeGeometry(sh, {
            depth: 0.18,
            bevelEnabled: true,
            bevelThickness: 0.06,
            bevelSize: 0.12,
            bevelSegments: 2
        });
        // Поворачиваем так, чтобы X остался X, Y формы лёг в -Z (поэтому в Shape мы задали -z!), а depth лёг в +Y
        g.rotateX(-Math.PI * 0.5);
        return g;
    };

    for (const sx of [-1, 1]) {
        const wingMesh = new THREE.Mesh(buildWingGeo(sx > 0), hullMat);
        wingMesh.position.y = 1.92;
        wingMesh.rotation.z = sx * -0.045; // лёгкий отрицательный поперечный V (ангедрал истребителя)
        wingMesh.castShadow = true;
        wingMesh.receiveShadow = true;
        group.add(wingMesh);

        // Акцентная цветная полоса на крыле
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.06, 0.55), sx < 0 ? orangeMat : accentMat);
        stripe.position.set(sx * 4.8, 2.02, 2.8);
        stripe.rotation.y = sx * -0.58;
        stripe.rotation.z = sx * -0.045;
        group.add(stripe);

        // Законцовочный пилон / лазерная пушка-сенсор (остриём СТРОГО вперёд в -Z!)
        const tipPod = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 3.1, 12), gunmetalMat);
        tipPod.rotation.x = Math.PI * 0.5;
        tipPod.position.set(sx * 7.72, 1.72, 3.75);
        group.add(tipPod);

        const tipBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, 1.35, 10), darkArmorMat);
        tipBarrel.rotation.x = Math.PI * 0.5;
        tipBarrel.position.set(sx * 7.72, 1.72, 1.65);
        group.add(tipBarrel);

        // БАНО (навигационный строб на законцовке: левый — красный, правый — зелёный)
        const navLight = new THREE.Mesh(
            new THREE.BoxGeometry(0.12, 0.10, 0.55),
            new THREE.MeshBasicMaterial({ color: sx < 0 ? 0xef4444 : 0x22c55e })
        );
        navLight.position.set(sx * 7.86, 1.74, 4.1);
        group.add(navLight);

        // Наклонный V-образный киль (хвостовое оперение в стиле F-22 / Aegis Sabre)
        const tailShape = new THREE.Shape();
        tailShape.moveTo(0, 0);
        tailShape.lineTo(2.85, 0);
        tailShape.lineTo(3.45, 2.35);
        tailShape.lineTo(1.85, 2.45);
        tailShape.closePath();
        const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
            depth: 0.12,
            bevelEnabled: true,
            bevelThickness: 0.04,
            bevelSize: 0.05,
            bevelSegments: 2
        });
        tailGeo.rotateY(-Math.PI * 0.5);
        const tailMesh = new THREE.Mesh(tailGeo, darkArmorMat);
        tailMesh.position.set(sx * 2.15, 2.35, 2.75);
        tailMesh.rotation.z = sx * -0.46; // развал килей наружу ~26°
        tailMesh.castShadow = true;
        group.add(tailMesh);

        // Светящаяся голубая кромка на киле
        const tailGlow = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.85, 0.10), trimGlowMat);
        tailGlow.position.set(sx * 2.68, 3.35, 5.82);
        tailGlow.rotation.z = sx * -0.46;
        tailGlow.rotation.x = 0.24;
        group.add(tailGlow);

        // 3. Боковые скошенные воздухозаборники и мотогондолы главных двигателей
        const intakeHousing = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 3.6), darkArmorMat);
        intakeHousing.position.set(sx * 2.18, 1.88, 0.45);
        intakeHousing.rotation.y = sx * 0.08;
        intakeHousing.castShadow = true;
        group.add(intakeHousing);

        // Светящаяся решётка плазменного компрессора внутри воздухозаборника
        const intakeGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.68), trimGlowMat);
        intakeGlow.position.set(sx * 2.26, 1.88, -1.36);
        intakeGlow.rotation.y = Math.PI + sx * 0.18;
        group.add(intakeGlow);

        // Массивная цилиндрическая мотогондола главного двигателя
        const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.96, 4.6, 24), gunmetalMat);
        nacelle.rotation.x = Math.PI * 0.5;
        nacelle.position.set(sx * 1.42, 2.02, 4.15);
        nacelle.castShadow = true;
        group.add(nacelle);

        // Лепестковое реактивное сопло (сужается к корме +Z: radiusTop=0.72 -> +Z, radiusBottom=0.94 -> -Z!)
        const nozzleShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.95, 1.25, 20, 1, true), darkArmorMat);
        nozzleShroud.rotation.x = Math.PI * 0.5;
        nozzleShroud.position.set(sx * 1.42, 2.02, 6.85);
        group.add(nozzleShroud);

        // Внутреннее раскалённое плазменное кольцо турбины
        const nozzleRing = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.09, 10, 24), nozzleGlowMat);
        nozzleRing.position.set(sx * 1.42, 2.02, 7.15);
        group.add(nozzleRing);

        const nozzleCore = new THREE.Mesh(new THREE.CircleGeometry(0.64, 24), nozzleGlowMat);
        nozzleCore.position.set(sx * 1.42, 2.02, 7.22);
        group.add(nozzleCore);

        // Крыльевой маневровый импульсный двигатель
        const auxPod = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 2.3, 16), darkArmorMat);
        auxPod.rotation.x = Math.PI * 0.5;
        auxPod.position.set(sx * 3.55, 1.82, 4.25);
        group.add(auxPod);

        const auxCore = new THREE.Mesh(new THREE.CircleGeometry(0.32, 16), nozzleGlowMat);
        auxCore.position.set(sx * 3.55, 1.82, 5.42);
        group.add(auxCore);
    }

    // Центральное гипердвигательное сопло между двумя основными
    const centerBooster = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.68, 1.4, 20), darkArmorMat);
    centerBooster.rotation.x = Math.PI * 0.5;
    centerBooster.position.set(0, 2.28, 6.45);
    group.add(centerBooster);

    const centerCore = new THREE.Mesh(new THREE.CircleGeometry(0.48, 20), nozzleGlowMat);
    centerCore.position.set(0, 2.28, 7.18);
    group.add(centerCore);

    // 4. ВТОПЛЕННАЯ КАБИНА ПИЛОТА + ПОЛНОЦЕННЫЙ ИНТЕРЬЕР 1-ГО ЛИЦА + БЕСШОВНЫЙ ФОНАРЬ
    // Ванна пола кабины
    const tubFloor = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.12, 3.6), dashMat);
    tubFloor.position.set(0, 1.72, -2.45);
    group.add(tubFloor);

    // Анатомическое кресло пилота с подголовником
    const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.18, 0.78), darkArmorMat);
    seatBase.position.set(0, 1.88, -1.55);
    group.add(seatBase);

    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.12, 0.16), darkArmorMat);
    seatBack.position.set(0, 2.42, -1.16);
    seatBack.rotation.x = -0.18;
    group.add(seatBack);

    const headRest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.32, 0.16), orangeMat);
    headRest.position.set(0, 3.04, -1.04);
    headRest.rotation.x = -0.18;
    group.add(headRest);

    // Обтекаемый козырёк приборной панели (внутри выреза, ничто не торчит наружу!)
    const glareShield = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.42, 0.95), dashMat);
    glareShield.position.set(0, 2.30, -3.55);
    glareShield.rotation.x = 0.22;
    group.add(glareShield);

    // Прозрачный голографический ИЛС (HUD combiner) прямо перед глазами пилота!
    const hudCombiner = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.34), hudGlassMat);
    hudCombiner.position.set(0, 2.66, -3.22);
    hudCombiner.rotation.x = -0.36;
    group.add(hudCombiner);

    // 3 ярких многофункциональных дисплея (MFD)
    const mfdCenter = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.30), screenCyanMat);
    mfdCenter.position.set(0, 2.38, -3.06);
    mfdCenter.rotation.x = -0.38;
    group.add(mfdCenter);

    const mfdLeft = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), screenGreenMat);
    mfdLeft.position.set(-0.54, 2.35, -3.02);
    mfdLeft.rotation.set(-0.34, 0.30, 0);
    group.add(mfdLeft);

    const mfdRight = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), screenAmberMat);
    mfdRight.position.set(0.54, 2.35, -3.02);
    mfdRight.rotation.set(-0.34, -0.30, 0);
    group.add(mfdRight);

    // Боковые пульты управления и РУД (рычаг тяги слева)
    for (const sx of [-1, 1]) {
        const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.38, 2.4), dashMat);
        consoleBox.position.set(sx * 0.72, 2.02, -2.25);
        group.add(consoleBox);
    }
    const throttleGrip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.10, 0.14), orangeMat);
    throttleGrip.position.set(-0.72, 2.28, -2.35);
    group.add(throttleGrip);

    // Подвижный центральный штурвал (РУС — наклоняется при виражах!)
    const stickPivot = new THREE.Group();
    stickPivot.position.set(0, 1.86, -2.52);
    const stickShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.045, 0.50, 10), gunmetalMat);
    stickShaft.position.y = 0.25;
    stickPivot.add(stickShaft);
    const stickGrip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.09, 0.09), orangeMat);
    stickGrip.position.y = 0.50;
    stickPivot.add(stickGrip);
    group.add(stickPivot);

    // Плавный остеклённый фонарь кабины + 2 тонкие внутренние дуги переплёта
    const canopyMesh = new THREE.Mesh(createCanopyGeometry(), canopyGlassMat);
    group.add(canopyMesh);

    for (const zArch of [-3.58, -1.02]) {
        const arch = new THREE.Mesh(new THREE.TorusGeometry(0.96, 0.036, 8, 24, Math.PI), darkArmorMat);
        arch.position.set(0, 2.45, zArch);
        group.add(arch);
    }

    // 5. УБИРАЮЩЕЕСЯ ТРЁХСТОЕЧНОЕ ШАССИ (убирается в полёте!)
    const landingGearGroup = new THREE.Group();
    // Носовая стойка (z = -5.2) + 2 основные стойки (x = ±2.45, z = +2.1)
    const gearSpecs = [
        { x: 0.0,   z: -5.20, topY: 1.48 },
        { x: -2.45, z:  2.10, topY: 1.58 },
        { x:  2.45, z:  2.10, topY: 1.58 }
    ];
    for (const g of gearSpecs) {
        const strutH = g.topY - 0.16;
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, strutH, 12), gunmetalMat);
        strut.position.set(g.x, 0.16 + strutH * 0.5, g.z);
        landingGearGroup.add(strut);

        const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, strutH * 0.6, 10), hullMat);
        piston.position.set(g.x, 0.16 + strutH * 0.35, g.z + 0.10);
        piston.rotation.x = 0.16;
        landingGearGroup.add(piston);

        // Посадочная лыжа-опора (касается земли на y = 0!)
        const skid = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.16, 1.25), darkArmorMat);
        skid.position.set(g.x, 0.08, g.z);
        landingGearGroup.add(skid);

        const skidTrim = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.05, 0.32), orangeMat);
        skidTrim.position.set(g.x, 0.17, g.z - 0.38);
        landingGearGroup.add(skidTrim);
    }
    group.add(landingGearGroup);

    // 6. ДВУХСЛОЙНЫЕ ПЛАЗМЕННЫЕ ФАКЕЛЫ ДВИГАТЕЛЕЙ (с кольцами Маха!)
    const mainPlumeMat = new THREE.ShaderMaterial({
        vertexShader: PLASMA_PLUME_VERTEX,
        fragmentShader: PLASMA_PLUME_FRAGMENT,
        uniforms: {
            uTime: { value: 0 },
            uCoreColor: { value: new THREE.Color(0xf0f9ff) },
            uOuterColor: { value: new THREE.Color(0x0ea5e9) },
            uIntensity: { value: 1.0 }
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
    });

    const vtolPlumeMat = new THREE.ShaderMaterial({
        vertexShader: PLASMA_PLUME_VERTEX,
        fragmentShader: PLASMA_PLUME_FRAGMENT,
        uniforms: {
            uTime: { value: 0 },
            uCoreColor: { value: new THREE.Color(0xfef9c3) },
            uOuterColor: { value: new THREE.Color(0xf97316) },
            uIntensity: { value: 1.0 }
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
    });

    const mainPlumes = [];
    for (const [r, len, px, py, pz] of [
        [0.68, 7.6, -1.42, 2.02, 7.25], // левый главный
        [0.68, 7.6,  1.42, 2.02, 7.25], // правый главный
        [0.50, 6.2,  0.00, 2.28, 7.20], // центральный бустер
        [0.32, 4.2, -3.55, 1.82, 5.42], // левый крыльевой
        [0.32, 4.2,  3.55, 1.82, 5.42]  // правый крыльевой
    ]) {
        const plumeGroup = new THREE.Group();
        plumeGroup.position.set(px, py, pz);

        // Внешний широкий плазменный конус
        const outerGeo = new THREE.CylinderGeometry(0.06, r, len, 20, 1, true);
        outerGeo.rotateX(Math.PI * 0.5);
        outerGeo.translate(0, 0, len * 0.5);
        plumeGroup.add(new THREE.Mesh(outerGeo, mainPlumeMat));

        // Внутреннее яркое сжатое ядро струи
        const coreGeo = new THREE.CylinderGeometry(0.02, r * 0.52, len * 0.62, 16, 1, true);
        coreGeo.rotateX(Math.PI * 0.5);
        coreGeo.translate(0, 0, len * 0.31);
        plumeGroup.add(new THREE.Mesh(coreGeo, mainPlumeMat));

        plumeGroup.visible = false;
        group.add(plumeGroup);
        mainPlumes.push(plumeGroup);
    }

    const vtolPlumes = [];
    for (const [lx, lz] of [[-1.95, -2.2], [1.95, -2.2], [-2.2, 2.6], [2.2, 2.6]]) {
        // Внизу: основание конуса (v=0) у днища корабля, остриё (v=1) вниз (-Y)
        const geo = new THREE.CylinderGeometry(0.05, 0.58, 4.4, 16, 1, true);
        geo.rotateX(Math.PI);
        geo.translate(0, -2.2, 0);
        const m = new THREE.Mesh(geo, vtolPlumeMat);
        m.position.set(lx, 1.28, lz);
        m.visible = false;
        group.add(m);
        vtolPlumes.push(m);
    }

    return {
        group,
        mainPlumes,
        vtolPlumes,
        mainPlumeMat,
        vtolPlumeMat,
        nozzleGlowMat,
        stickPivot,
        landingGearGroup
    };
}

export class Spaceship extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.starSystem = options.starSystem;
        this.playerObject = options.playerObject;
        this.playerBody = options.playerBody;
        this.playerController = options.playerController;

        this.shipName = options.shipName ?? 'Valkyrie-MK2';
        this.isPlayerOnBoard = false;
        this.state = 'landed'; // 'landed' | 'igniting' | 'flying'
        this.isFirstPersonCam = false;

        this.velocity = new THREE.Vector3();
        this.speedScalar = 0;
        this.ignitionTimer = 0;
        this.cameraShake = 0;
        this.autopilotTarget = null;
        this.lockedPlanet = null;      // Захваченная планета при удержании Space
        this.hoveredPlanet = null;     // Планета под прицелом в космосе
        this.warpIntensity = 0;        // 0..1 эффект гиперскорости NMS
        this._time = 0;

        // Независимая ориентация камеры-прицела (корабль плавно поворачивает вслед за ней!)
        this._aimQuat = new THREE.Quaternion();
        this._rollVelocity = 0;
        this._visualBank = 0;
        this._steerPitch = 0;
        this._steerYaw = 0;

        this._modelGroup = null;
        this._mainPlumes = [];
        this._vtolPlumes = [];
        this._mainPlumeMat = null;
        this._vtolPlumeMat = null;
        this._nozzleGlowMat = null;
        this._stickPivot = null;
        this._landingGearGroup = null;
        this._gearDeploy = 1.0;

        // Пул частиц взлёта и приземного потока
        this._fxMesh = null;
        this._fxParticles = [];
        this._fxCursor = 0;
        this._fxEmitAccum = 0;
        this._washAccum = 0;
        this._tmpPlanetUp = new THREE.Vector3(0, 1, 0);
        this._tmpWashPos = new THREE.Vector3();
        this._tmpTanV = new THREE.Vector3();
        this._tmpPartVel = new THREE.Vector3();
        this._tmpPartPos = new THREE.Vector3();

        // Эффект гипертоннеля NMS (InstancedMesh лучей скорости)
        this._warpMesh = null;
        this._warpStreaks = [];

        this._hudEl = null;
        this._promptEl = null;

        this._up = new THREE.Vector3(0, 1, 0);
        this._fwd = new THREE.Vector3(0, 0, -1);
        this._right = new THREE.Vector3(1, 0, 0);
        this._camFwd = new THREE.Vector3();
        this._camUp = new THREE.Vector3();
        this._camRight = new THREE.Vector3();
        this._tmpVec = new THREE.Vector3();
        this._tmpVec2 = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
        this._tmpQuat2 = new THREE.Quaternion();
        this._tmpMatrix = new THREE.Matrix4();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpColor = new THREE.Color();
        this._camTarget = new THREE.Vector3();
    }

    start() {
        const built = buildDetailedSpaceshipModel();
        this._modelGroup = built.group;
        this._mainPlumes = built.mainPlumes;
        this._vtolPlumes = built.vtolPlumes;
        this._mainPlumeMat = built.mainPlumeMat;
        this._vtolPlumeMat = built.vtolPlumeMat;
        this._nozzleGlowMat = built.nozzleGlowMat;
        this._stickPivot = built.stickPivot;
        this._landingGearGroup = built.landingGearGroup;
        this.transform.add(this._modelGroup);

        this._initFxPool();
        this._initWarpStreaks();
        this._initShipHUD();
    }

    _initFxPool() {
        for (let i = 0; i < MAX_FX_PARTICLES; i++) {
            this._fxParticles.push({
                active: false,
                age: 0,
                life: 1.0,
                pos: new THREE.Vector3(),
                vel: new THREE.Vector3(),
                baseScale: 1.0,
                growRate: 2.0,
                colorHex: 0xffaa33
            });
        }
        const geo = new THREE.IcosahedronGeometry(0.45, 0);
        const mat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.78,
            depthWrite: false
        });
        this._fxMesh = new THREE.InstancedMesh(geo, mat, MAX_FX_PARTICLES);
        this._fxMesh.frustumCulled = false;
        this._fxMesh.count = 0;
        this.engine.renderer.scene.add(this._fxMesh);
    }

    _initWarpStreaks() {
        for (let i = 0; i < WARP_STREAK_COUNT; i++) {
            const ang = Math.random() * Math.PI * 2;
            const rad = 11.0 + Math.random() * 36.0;
            this._warpStreaks.push({
                x: Math.cos(ang) * rad,
                y: Math.sin(ang) * rad,
                z: -Math.random() * 190.0,
                speed: 140 + Math.random() * 220,
                len: 8 + Math.random() * 22,
                colorHex: Math.random() < 0.55 ? 0x38bdf8 : (Math.random() < 0.6 ? 0xc084fc : 0xf8fafc)
            });
        }

        const geo = new THREE.BoxGeometry(0.14, 0.14, 1.0);
        const mat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false
        });
        this._warpMesh = new THREE.InstancedMesh(geo, mat, WARP_STREAK_COUNT);
        this._warpMesh.frustumCulled = false;
        this._warpMesh.count = 0;
        this.engine.renderer.scene.add(this._warpMesh);
    }

    _initShipHUD() {
        const prompt = document.createElement('div');
        prompt.id = 'ship-prompt';
        prompt.style.cssText = [
            'position:fixed',
            'bottom:84px',
            'left:50%',
            'transform:translateX(-50%)',
            'padding:7px 14px',
            'border-radius:7px',
            'background:rgba(8,14,26,0.88)',
            'border:1px solid rgba(56,189,248,0.55)',
            'color:#e0f2fe',
            'font-size:13px',
            'font-family:"Segoe UI",system-ui,sans-serif',
            'display:none',
            'pointer-events:none',
            'z-index:20'
        ].join(';');
        document.body.appendChild(prompt);
        this._promptEl = prompt;

        const hud = document.createElement('div');
        hud.id = 'ship-hud';
        hud.style.cssText = [
            'position:fixed',
            'bottom:22px',
            'left:50%',
            'transform:translateX(-50%)',
            'min-width:500px',
            'padding:10px 18px',
            'border-radius:10px',
            'background:rgba(6,12,24,0.86)',
            'border:1px solid rgba(56,189,248,0.48)',
            'backdrop-filter:blur(8px)',
            'color:#e2e8f0',
            'font-family:"Segoe UI",system-ui,sans-serif',
            'font-size:12px',
            'display:none',
            'flex-direction:column',
            'gap:5px',
            'pointer-events:none',
            'z-index:22'
        ].join(';');
        document.body.appendChild(hud);
        this._hudEl = hud;
    }

    placeOnPlanet(ctx, unitDir) {
        if (!ctx) return;
        const surfR = ctx.planet.getSurfaceRadiusAt(unitDir);
        this.transform.position
            .copy(ctx.planetObj.transform.position)
            .addScaledVector(unitDir, surfR);
        alignQuaternionToUp(this.transform.quaternion, unitDir, 1.0);
        this._aimQuat.copy(this.transform.quaternion);
        this.velocity.set(0, 0, 0);
        this.state = 'landed';
    }

    board() {
        if (this.isPlayerOnBoard) return;
        this.isPlayerOnBoard = true;
        this.autopilotTarget = null;
        this.lockedPlanet = null;
        this._aimQuat.copy(this.transform.quaternion);
        if (this.playerController) this.playerController.inSpaceship = this;
        if (this.playerBody) {
            this.playerBody.velocity.set(0, 0, 0);
            this.playerBody.spaceFlight = false;
        }
        const hotbar = document.getElementById('hotbar');
        if (hotbar) hotbar.style.display = 'none';
        if (this._promptEl) this._promptEl.style.display = 'none';
        if (this._hudEl) this._hudEl.style.display = 'flex';
    }

    disembark() {
        if (!this.isPlayerOnBoard || this.state !== 'landed') return;
        this.isPlayerOnBoard = false;
        this.autopilotTarget = null;
        this.lockedPlanet = null;
        this.warpIntensity = 0;
        this._resetCameraFov();
        if (this.playerController) this.playerController.inSpaceship = null;

        const ctx = this.starSystem?.activePlanet;
        this._right.set(1, 0, 0).applyQuaternion(this.transform.quaternion).normalize();
        const exitPos = this.transform.position.clone().addScaledVector(this._right, 6.2);
        if (ctx) {
            const pCenter = ctx.planetObj.transform.position;
            this._up.subVectors(exitPos, pCenter).normalize();
            const surfR = ctx.planet.getSurfaceRadiusAt(this._up) + 1.2;
            exitPos.copy(pCenter).addScaledVector(this._up, surfR);
        }
        this.playerObject.transform.position.copy(exitPos);
        if (this.playerBody) {
            this.playerBody.velocity.set(0, 0, 0);
        }

        const hotbar = document.getElementById('hotbar');
        if (hotbar) hotbar.style.display = 'flex';
        if (this._hudEl) this._hudEl.style.display = 'none';
    }

    setAutopilot(planetCtx) {
        if (!this.isPlayerOnBoard || !planetCtx) return;
        this.autopilotTarget = planetCtx;
        if (this.state === 'landed') {
            this._startIgnition();
        }
        this.engine?.console?.log(`Автопилот корабля: курс на ${planetCtx.name}`, 'success');
    }

    _startIgnition() {
        if (this.state !== 'landed') return;
        this.state = 'igniting';
        this.ignitionTimer = 0;
        this.cameraShake = 0.08;
        this._aimQuat.copy(this.transform.quaternion);
    }

    _resetCameraFov() {
        const camera = this.engine?.renderer?.camera;
        if (camera && Math.abs(camera.fov - 75) > 0.1) {
            camera.fov = 75;
            camera.updateProjectionMatrix();
        }
    }

    _spawnParticle(pos, vel, life, baseScale, growRate, colorHex) {
        const p = this._fxParticles[this._fxCursor];
        this._fxCursor = (this._fxCursor + 1) % MAX_FX_PARTICLES;
        p.active = true;
        p.age = 0;
        p.life = life;
        p.pos.copy(pos);
        p.vel.copy(vel);
        p.baseScale = baseScale;
        p.growRate = growRate;
        p.colorHex = colorHex;
    }

    _emitLiftoffBlast(originPos, upDir, count, burstPower) {
        const ref = Math.abs(upDir.y) < 0.9 ? this._tmpVec.set(0, 1, 0) : this._tmpVec.set(1, 0, 0);
        const tanU = this._tmpVec2.crossVectors(ref, upDir).normalize();
        const tanV = new THREE.Vector3().crossVectors(upDir, tanU).normalize();

        for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = burstPower * (0.45 + Math.random() * 0.95);
            const isFire = Math.random() < 0.44;
            const vel = new THREE.Vector3()
                .addScaledVector(tanU, Math.cos(ang) * spd)
                .addScaledVector(tanV, Math.sin(ang) * spd)
                .addScaledVector(upDir, (0.8 + Math.random() * 2.6) * (isFire ? 1.45 : 0.65));

            const startPos = originPos.clone()
                .addScaledVector(tanU, Math.cos(ang) * (1.1 + Math.random() * 2.0))
                .addScaledVector(tanV, Math.sin(ang) * (1.1 + Math.random() * 2.0))
                .addScaledVector(upDir, 0.35 + Math.random() * 0.65);

            const col = isFire
                ? (Math.random() < 0.5 ? 0xff7b00 : 0xfde047)
                : (Math.random() < 0.5 ? 0xcbd5e1 : 0x94a3b8);

            this._spawnParticle(
                startPos,
                vel,
                isFire ? (0.45 + Math.random() * 0.45) : (1.1 + Math.random() * 1.3),
                isFire ? 0.95 : 1.5,
                isFire ? 1.9 : 4.4,
                col
            );
        }
    }

    shiftBy(delta) {
        this.transform.position.add(delta);
        for (let i = 0; i < MAX_FX_PARTICLES; i++) {
            if (this._fxParticles[i].active) {
                this._fxParticles[i].pos.add(delta);
            }
        }
    }

    /**
     * Находит планету, на которую сейчас наведён прицел корабля в космосе (в конусе < 14°).
     */
    _findPlanetUnderReticle() {
        if (!this.starSystem) return null;
        this._camFwd.set(0, 0, -1).applyQuaternion(this._aimQuat).normalize();
        const camPos = this.engine?.renderer?.camera?.position ?? this.transform.position;

        let best = null;
        let bestDot = Math.cos(THREE.MathUtils.degToRad(14));

        for (let i = 0; i < this.starSystem.planets.length; i++) {
            const ctx = this.starSystem.planets[i];
            const distSurf = this.starSystem.getDistanceToPlanetSurface(ctx);
            if (distSurf < GRAVITY_WELL_ALT) continue;

            this._tmpVec.subVectors(ctx.planetObj.transform.position, camPos).normalize();
            const d = this._camFwd.dot(this._tmpVec);
            if (d > bestDot) {
                bestDot = d;
                best = ctx;
            }
        }
        return best;
    }

    update(deltaTime) {
        const dt = Math.min(deltaTime, 0.05);
        this._time += dt;
        if (this._mainPlumeMat) this._mainPlumeMat.uniforms.uTime.value = this._time;
        if (this._vtolPlumeMat) this._vtolPlumeMat.uniforms.uTime.value = this._time;

        const input = this.engine?.inputManager;
        const ctx = this.starSystem?.activePlanet;

        this._updateFxPool(dt);

        // 1. Вход на борт по [E] снаружи
        if (!this.isPlayerOnBoard) {
            this._setPlumes(false, false, 1, 0);
            if (ctx?.water) ctx.water.setShipWash(null, 0.0);
            if (this._warpMesh) this._warpMesh.count = 0;
            if (this.playerObject && this._promptEl) {
                const dist = this.playerObject.transform.position.distanceTo(this.transform.position);
                const nearShip = dist < 9.5 && !this.playerController?.inSpaceship;
                if (nearShip) {
                    this._promptEl.textContent = `[E] Сесть на борт корабля ${this.shipName}`;
                    this._promptEl.style.display = 'block';
                    if (input?.isPointerLocked() && input.wasKeyJustPressed('KeyE')) {
                        this.board();
                    }
                } else {
                    this._promptEl.style.display = 'none';
                }
            }
            return;
        }

        // 2. Игрок на борту
        const pCenter = ctx ? ctx.planetObj.transform.position : this._tmpVec.set(0, 0, 0);
        const alt = ctx ? this.starSystem.getDistanceToPlanetSurface(ctx) : 999999;
        const inDeepSpace = alt >= GRAVITY_WELL_ALT;

        if (input?.wasKeyJustPressed('KeyV')) {
            this.isFirstPersonCam = !this.isFirstPersonCam;
        }
        if (input?.wasKeyJustPressed('KeyE') && this.state === 'landed') {
            this.disembark();
            return;
        }

        if (this.state === 'landed') {
            this._setPlumes(false, false, 1, 0);
            if (ctx?.water) ctx.water.setShipWash(null, 0.0);
            this.velocity.set(0, 0, 0);
            this.speedScalar = 0;
            this.cameraShake = 0;
            this.warpIntensity = 0;
            this.lockedPlanet = null;
            this.hoveredPlanet = null;

            if (input?.isPointerLocked() && input.wasKeyJustPressed('Space')) {
                this._startIgnition();
            }
        } else if (this.state === 'landing') {
            // Плавная автоматическая посадка по нажатию [G]
            this._up.subVectors(this.transform.position, pCenter);
            const curDist = this._up.length();
            if (curDist > 1.0) this._up.divideScalar(curDist);
            const surfR = ctx ? ctx.planet.getSurfaceRadiusAt(this._up) : curDist;

            alignQuaternionToUp(this._aimQuat, this._up, Math.min(1, dt * 6.0));
            this.transform.quaternion.slerp(this._aimQuat, Math.min(1, dt * 6.0));
            if (this._modelGroup) {
                this._modelGroup.rotation.z = THREE.MathUtils.lerp(this._modelGroup.rotation.z, 0, Math.min(1, dt * 8.0));
            }

            // Гасим горизонтальную скорость и мягко снижаемся
            const descentSpd = Math.min(28.0, Math.max(4.5, (curDist - surfR) * 1.1));
            this.velocity.lerp(this._tmpVec.copy(this._up).multiplyScalar(-descentSpd), Math.min(1, dt * 5.0));
            this.transform.position.addScaledVector(this.velocity, dt);
            this.speedScalar = this.velocity.length();
            this._setPlumes(false, true, 0.9, 0);
            this._updateGroundAndWaterWash(dt, ctx, pCenter);

            if (this.transform.position.distanceTo(pCenter) <= surfR + 0.35) {
                this.transform.position.copy(pCenter).addScaledVector(this._up, surfR);
                alignQuaternionToUp(this.transform.quaternion, this._up, 1.0);
                this._aimQuat.copy(this.transform.quaternion);
                if (this._modelGroup) this._modelGroup.rotation.z = 0;
                this.velocity.set(0, 0, 0);
                this.speedScalar = 0;
                this.state = 'landed';
                this._emitLiftoffBlast(this.transform.position, this._up, 24, 11.0);
            }
        } else if (this.state === 'igniting') {
            this.ignitionTimer += dt;
            const prog = Math.min(1.0, this.ignitionTimer / IGNITION_DURATION);

            this.cameraShake = 0.08 + prog * prog * 0.58;
            this._modelGroup.position.set(
                (Math.random() - 0.5) * prog * 0.25,
                (Math.random() - 0.5) * prog * 0.14,
                (Math.random() - 0.5) * prog * 0.25
            );
            this._setPlumes(false, true, 0.45 + prog * 1.45, 0);

            this._fxEmitAccum += dt;
            if (this._fxEmitAccum >= 0.038) {
                this._fxEmitAccum = 0;
                this._up.subVectors(this.transform.position, pCenter).normalize();
                this._emitLiftoffBlast(this.transform.position, this._up, 9, 6.5 + prog * 15.0);
            }

            if (this.ignitionTimer >= IGNITION_DURATION) {
                this.state = 'flying';
                this._modelGroup.position.set(0, 0, 0);
                this._up.subVectors(this.transform.position, pCenter).normalize();
                this._emitLiftoffBlast(this.transform.position, this._up, 78, 28.0);
                this.velocity.copy(this._up).multiplyScalar(82.0);
                this.cameraShake = 0.9;
            }
        } else if (this.state === 'flying') {
            this.cameraShake = Math.max(0, this.cameraShake - dt * 1.8);
            this._updateFlight(dt, input, ctx, pCenter, alt, inDeepSpace);
        }

        // Плавная уборка/выпуск шасси (на высоте > 16 м шасси убирается внутрь корпуса!)
        const wantGear = (this.state !== 'flying' || alt < 16.0) ? 1.0 : 0.0;
        this._gearDeploy = THREE.MathUtils.lerp(this._gearDeploy, wantGear, Math.min(1, dt * 4.5));
        if (this._landingGearGroup) {
            this._landingGearGroup.visible = this._gearDeploy > 0.03;
            this._landingGearGroup.position.y = (1.0 - this._gearDeploy) * 1.15;
            this._landingGearGroup.scale.y = Math.max(0.05, this._gearDeploy);
        }

        if (this.playerObject) {
            this.playerObject.transform.position.copy(this.transform.position);
        }

        this._updateWarpStreaks(dt);
        this._updateShipCamera();
        this._updateShipHUD(ctx, alt, inDeepSpace);
    }

    _updateFlight(dt, input, ctx, pCenter, alt, inDeepSpace) {
        const spaceHeld = Boolean(input?.isKeyDown('Space'));
        const shiftHeld = Boolean(input?.isKeyDown('ShiftLeft'));

        // Поиск планеты под прицелом в глубоком космосе
        this.hoveredPlanet = inDeepSpace ? this._findPlanetUnderReticle() : null;

        // Захват цели при удержании Space (как в No Man's Sky!)
        if (inDeepSpace && spaceHeld) {
            if (!this.lockedPlanet && this.hoveredPlanet) {
                this.lockedPlanet = this.hoveredPlanet;
            }
        } else {
            this.lockedPlanet = null;
        }

        // Сброс автопилота ручным вводом
        if (this.autopilotTarget && input && (input.isKeyDown('KeyW') || input.isKeyDown('KeyS') || input.isKeyDown('KeyA') || input.isKeyDown('KeyD'))) {
            this.autopilotTarget = null;
        }

        const activeTarget = this.lockedPlanet ?? this.autopilotTarget;
        let targetWarp = 0;

        if (activeTarget) {
            // --- РЕЖИМ ЗАХВАТА ПЛАНЕТЫ (Space + Shift = 1300 км/с -> Гиперскорость NMS до 6000 км/с!) ---
            const pSpace = this.starSystem.getPlayerSpacePos();
            const dx = activeTarget.spacePos.x - pSpace.x;
            const dy = activeTarget.spacePos.y - pSpace.y;
            const dz = activeTarget.spacePos.z - pSpace.z;
            const distCenter = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const distSurf = Math.max(0, distCenter - activeTarget.planet.radius);

            // Фиксируем камеру (_aimQuat) точно на визуальную позицию целевой планеты
            const camPos = this.engine?.renderer?.camera?.position ?? this.transform.position;
            const visDir = this._tmpVec.subVectors(activeTarget.planetObj.transform.position, camPos).normalize();
            const lockQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), visDir);
            this._aimQuat.slerp(lockQ, Math.min(1, dt * 6.5));
            this.transform.quaternion.slerp(this._aimQuat, Math.min(1, dt * 4.5));

            // Истинный вектор движения к планете в float64
            const trueDir = this._tmpVec2.set(dx / distCenter, dy / distCenter, dz / distCenter);
            const engageHyper = this.autopilotTarget ? true : shiftHeld;

            if (engageHyper) {
                const curSpd = this.velocity.length();
                let desiredSpd;

                if (distSurf < 160_000) {
                    // Плавное торможение при подлёте к планете: до 1300 м/с, а затем ещё меньше (< 600 м/с)
                    if (distSurf > 22_000) {
                        desiredSpd = THREE.MathUtils.lerp(APPROACH_BRAKE_SPEED, 120_000, (distSurf - 22_000) / 138_000);
                    } else if (distSurf > GRAVITY_WELL_ALT) {
                        desiredSpd = THREE.MathUtils.lerp(MAX_PLANET_SPEED, APPROACH_BRAKE_SPEED, (distSurf - GRAVITY_WELL_ALT) / (22_000 - GRAVITY_WELL_ALT));
                    } else {
                        desiredSpd = Math.min(MAX_PLANET_SPEED, Math.max(120, distSurf * 0.14));
                        this.autopilotTarget = null;
                        this.lockedPlanet = null;
                    }
                    const nextSpd = THREE.MathUtils.lerp(curSpd, desiredSpd, Math.min(1, dt * 4.2));
                    this.velocity.copy(trueDir).multiplyScalar(nextSpd);
                } else {
                    // Разгон до 1300 км/с, затем плавно в NMS Гиперскорость до 6000 км/с!
                    const isHyperPhase = curSpd >= PULSE_LOCK_SPEED * 0.88;
                    const accel = isHyperPhase ? 1_450_000.0 : 950_000.0;
                    const nextSpd = Math.min(HYPER_MAX_SPEED, curSpd + accel * dt);
                    this.velocity.copy(trueDir).multiplyScalar(nextSpd);
                    targetWarp = THREE.MathUtils.smoothstep(nextSpd, PULSE_LOCK_SPEED * 0.75, HYPER_MAX_SPEED * 0.65);
                }

                this._setPlumes(true, false, 1.8 + targetWarp * 2.4, targetWarp);
                this.cameraShake = Math.max(this.cameraShake, targetWarp * 0.16);
            } else {
                // Просто держим захват цели (Space без Shift) — плавно гасим скорость
                this.velocity.multiplyScalar(Math.pow(0.94, dt * 60));
                this._setPlumes(false, false, 1.0, 0);
            }
        } else if (input) {
            // --- РУЧНОЕ ПИЛОТИРОВАНИЕ: камера смещается мышью, корабль плавно поворачивает вслед! ---
            let mouseDx = 0;
            let mouseDy = 0;
            if (input.isPointerLocked()) {
                const delta = input.getMouseDelta();
                mouseDx = delta.x;
                mouseDy = delta.y;
                const sens = 0.0021;
                if (mouseDx !== 0 || mouseDy !== 0) {
                    if (!inDeepSpace && ctx) {
                        // На планете: рыскание вокруг радиальной нормали планеты, тангаж ограничен (нельзя перевернуться через зенит!)
                        this._tmpPlanetUp.subVectors(this.transform.position, pCenter).normalize();
                        const yawQ = this._tmpQuat.setFromAxisAngle(this._tmpPlanetUp, -mouseDx * sens);
                        this._aimQuat.premultiply(yawQ).normalize();

                        this._camFwd.set(0, 0, -1).applyQuaternion(this._aimQuat).normalize();
                        const curPitchSin = this._camFwd.dot(this._tmpPlanetUp);
                        const nextDeltaPitch = -mouseDy * sens;
                        if ((nextDeltaPitch > 0 && curPitchSin < 0.86) || (nextDeltaPitch < 0 && curPitchSin > -0.86)) {
                            const pitchQ = this._tmpQuat2.setFromAxisAngle(new THREE.Vector3(1, 0, 0), nextDeltaPitch);
                            this._aimQuat.multiply(pitchQ).normalize();
                        }
                    } else {
                        const yawQ = this._tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -mouseDx * sens);
                        const pitchQ = this._tmpQuat2.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -mouseDy * sens);
                        this._aimQuat.multiply(yawQ).multiply(pitchQ).normalize();
                    }
                }
            }

            // Вращение корабля вокруг своей продольной оси (крен Q / E)
            let rollInput = 0;
            if (input.isKeyDown('KeyQ')) rollInput += 1;
            if (input.isKeyDown('KeyE')) rollInput -= 1;

            if (!inDeepSpace && ctx) {
                // В атмосфере планеты выравниваем корабль брюхом к поверхности, чтобы он не летал вверх тормашками!
                this._tmpPlanetUp.subVectors(this.transform.position, pCenter).normalize();
                this._camUp.set(0, 1, 0).applyQuaternion(this._aimQuat).normalize();
                const upAlignment = this._camUp.dot(this._tmpPlanetUp);

                // Разрешаем управляемый крен Q/E в пределах ±55°, а если перевёрнут или Q/E отпущены — плавно выравниваем к горизонту
                if (rollInput !== 0 && upAlignment > 0.45) {
                    this._rollVelocity = THREE.MathUtils.lerp(this._rollVelocity, rollInput * 1.8, Math.min(1, dt * 7.0));
                    const rollQ = this._tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), this._rollVelocity * dt);
                    this._aimQuat.multiply(rollQ).normalize();
                } else {
                    this._rollVelocity = THREE.MathUtils.lerp(this._rollVelocity, 0, Math.min(1, dt * 8.0));
                    const levelSpeed = upAlignment < 0.2 ? 6.5 : 3.2;
                    alignQuaternionToUp(this._aimQuat, this._tmpPlanetUp, Math.min(1, dt * levelSpeed));
                }
            } else {
                this._rollVelocity = THREE.MathUtils.lerp(this._rollVelocity, rollInput * 2.2, Math.min(1, dt * 7.0));
                if (Math.abs(this._rollVelocity) > 0.001) {
                    const rollQ = this._tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), this._rollVelocity * dt);
                    this._aimQuat.multiply(rollQ).normalize();
                }
            }

            // Плавный поворот корпуса корабля вслед за смещённой камерой (_aimQuat)
            const turnFollowRate = inDeepSpace ? 4.8 : 5.6;
            this.transform.quaternion.slerp(this._aimQuat, Math.min(1, dt * turnFollowRate));

            // Визуальный наклон штурвала и лёгкий банковский крен модели при вираже
            this._steerYaw = THREE.MathUtils.lerp(this._steerYaw, THREE.MathUtils.clamp(-mouseDx * 0.04, -0.45, 0.45), Math.min(1, dt * 10));
            this._steerPitch = THREE.MathUtils.lerp(this._steerPitch, THREE.MathUtils.clamp(mouseDy * 0.04, -0.4, 0.4), Math.min(1, dt * 10));
            this._visualBank = THREE.MathUtils.lerp(this._visualBank, this._steerYaw * 0.55, Math.min(1, dt * 6));
            if (this._modelGroup) {
                this._modelGroup.rotation.z = this._visualBank;
            }
            if (this._stickPivot) {
                this._stickPivot.rotation.z = this._steerYaw * 0.7;
                this._stickPivot.rotation.x = this._steerPitch * 0.7;
            }

            this._fwd.set(0, 0, -1).applyQuaternion(this.transform.quaternion).normalize();
            this._right.set(1, 0, 0).applyQuaternion(this.transform.quaternion).normalize();
            this._up.set(0, 1, 0).applyQuaternion(this.transform.quaternion).normalize();

            let thrustF = 0;
            let thrustR = 0;
            let thrustU = 0;
            if (input.isKeyDown('KeyW')) thrustF += 1;
            if (input.isKeyDown('KeyS')) thrustF -= 1;
            if (input.isKeyDown('KeyD')) thrustR += 1;
            if (input.isKeyDown('KeyA')) thrustR -= 1;
            if (!inDeepSpace && spaceHeld) thrustU += 1;
            if (input.isKeyDown('KeyC') || input.isKeyDown('ControlLeft')) thrustU -= 1;

            const maxSpd = inDeepSpace
                ? (shiftHeld ? MAX_SPACE_SPEED : 65_000.0)
                : (shiftHeld ? MAX_PLANET_SPEED : 240.0);

            const accelRate = inDeepSpace
                ? (shiftHeld ? 85_000.0 : 22_000.0)
                : (shiftHeld ? 280.0 : 130.0);

            const hasThrust = thrustF !== 0 || thrustR !== 0 || thrustU !== 0;
            if (hasThrust) {
                this._tmpVec.set(0, 0, 0)
                    .addScaledVector(this._fwd, thrustF)
                    .addScaledVector(this._right, thrustR * 0.5)
                    .addScaledVector(this._up, thrustU * 0.65)
                    .normalize();
                this.velocity.addScaledVector(this._tmpVec, accelRate * dt);
            } else {
                const damp = Math.pow(inDeepSpace ? 0.96 : 0.92, dt * 60);
                this.velocity.multiplyScalar(damp);
            }

            const curSpd = this.velocity.length();
            if (curSpd > maxSpd) {
                const nextSpd = THREE.MathUtils.lerp(curSpd, maxSpd, Math.min(1, dt * 3.5));
                this.velocity.setLength(nextSpd);
            }

            this._setPlumes(thrustF > 0, thrustU > 0 || alt < 120, shiftHeld ? (inDeepSpace ? 2.4 : 1.7) : 1.0, 0);
        }

        // Плавная интерполяция интенсивности гиперскорости NMS
        this.warpIntensity = THREE.MathUtils.lerp(this.warpIntensity, targetWarp, Math.min(1, dt * 3.2));

        // Интеграция движения (на космических скоростях — напрямую через float64 Floating Origin!)
        this.speedScalar = this.velocity.length();
        const stepDist = this.speedScalar * dt;

        if (stepDist > 3500 && this.starSystem) {
            this.starSystem.originSpacePos.x += this.velocity.x * dt;
            this.starSystem.originSpacePos.y += this.velocity.y * dt;
            this.starSystem.originSpacePos.z += this.velocity.z * dt;
        } else {
            this.transform.position.addScaledVector(this.velocity, dt);
        }

        // Над поверхностью планеты: воздушная подушка (НЕ садится от случайного касания!), посадка по [G] и эффекты земли/воды
        if (ctx && !inDeepSpace) {
            this._up.subVectors(this.transform.position, pCenter);
            const curDist = this._up.length();
            if (curDist > 1.0) this._up.divideScalar(curDist);

            const biome = ctx.planet.sampleBiomeAt ? ctx.planet.sampleBiomeAt(this._up) : null;
            const seaR = ctx.planet.radius + (ctx.planet.generator?.seaLevel ?? 0);
            const groundR = ctx.planet.getSurfaceRadiusAt(this._up);
            const isOverWater = Boolean(biome?.isWater && seaR > groundR);
            const surfaceR = isOverWater ? seaR : groundR;

            // Воздушная подушка: при касании земли/воды корабль НЕ садится сам, а мягко отталкивается и скользит дальше!
            const minHoverR = surfaceR + 2.6;
            if (curDist < minHoverR) {
                this.transform.position.copy(pCenter).addScaledVector(this._up, minHoverR);
                const vRad = this.velocity.dot(this._up);
                if (vRad < 0) {
                    this.velocity.addScaledVector(this._up, -vRad * 1.15);
                }
            }

            // Команда посадки по клавише [G] (только над сушей на высоте < 75 м)
            const altAboveGround = curDist - surfaceR;
            if (!isOverWater && altAboveGround < 75.0 && input?.wasKeyJustPressed('KeyG')) {
                this.state = 'landing';
                this.autopilotTarget = null;
                this.lockedPlanet = null;
            }

            this._updateGroundAndWaterWash(dt, ctx, pCenter);
        } else if (ctx?.water) {
            ctx.water.setShipWash(null, 0.0);
        }
    }

    /**
     * Эффекты реактивной струи под кораблём на малой высоте:
     * - Над сушей: радиальный вихрь пыли/песка/снега по цвету планеты.
     * - Над водой: реальное продавливание воронки в шейдере воды + веер водяных брызг.
     */
    _updateGroundAndWaterWash(dt, ctx, pCenter) {
        if (!ctx) return;
        this._tmpPlanetUp.subVectors(this.transform.position, pCenter);
        const curDist = this._tmpPlanetUp.length();
        if (curDist < 1.0) return;
        this._tmpPlanetUp.divideScalar(curDist);

        const biome = ctx.planet.sampleBiomeAt ? ctx.planet.sampleBiomeAt(this._tmpPlanetUp) : null;
        const seaR = ctx.planet.radius + (ctx.planet.generator?.seaLevel ?? 0);
        const groundR = ctx.planet.getSurfaceRadiusAt(this._tmpPlanetUp);
        const isOverWater = Boolean(biome?.isWater && seaR > groundR);
        const surfR = isOverWater ? seaR : groundR;
        const hAbove = curDist - surfR;

        const maxWashAlt = 34.0;
        if (hAbove > maxWashAlt || hAbove < -2.0) {
            if (ctx.water) ctx.water.setShipWash(null, 0.0);
            return;
        }

        const strength = THREE.MathUtils.clamp(1.0 - hAbove / maxWashAlt, 0.0, 1.0);
        this._tmpWashPos.copy(pCenter).addScaledVector(this._tmpPlanetUp, surfR);

        // Включаем VTOL-сопла при бреющем полёте у самой поверхности
        if (hAbove < 22.0 && this.state === 'flying') {
            for (let i = 0; i < this._vtolPlumes.length; i++) {
                this._vtolPlumes[i].visible = true;
                this._vtolPlumes[i].scale.set(1, (0.45 + strength * 0.85) * (0.9 + Math.random() * 0.2), 1);
            }
        }

        if (isOverWater && ctx.water) {
            // Продавливаем 3D-поверхность воды и пускаем пенные кольца в шейдере PlanetWater
            ctx.water.setShipWash(this._tmpWashPos, strength * strength * 1.15);
        } else if (ctx.water) {
            ctx.water.setShipWash(null, 0.0);
        }

        // Частицы пыли/камней над сушей или водяных брызг над водой
        this._washAccum += dt * (0.6 + strength * 2.4);
        if (this._washAccum < 0.032) return;
        this._washAccum = 0;

        const ref = Math.abs(this._tmpPlanetUp.y) < 0.9 ? this._tmpVec.set(0, 1, 0) : this._tmpVec.set(1, 0, 0);
        const tanU = this._tmpVec2.crossVectors(ref, this._tmpPlanetUp).normalize();
        const tanV = this._tmpTanV.crossVectors(this._tmpPlanetUp, tanU).normalize();

        const emitCount = Math.max(2, Math.round(strength * 7));
        const preset = ctx.planet.preset;

        for (let i = 0; i < emitCount; i++) {
            const ang = Math.random() * Math.PI * 2;
            const outSpd = (8.0 + strength * 20.0) * (0.6 + Math.random() * 0.7);
            this._tmpPartVel.set(0, 0, 0)
                .addScaledVector(tanU, Math.cos(ang) * outSpd)
                .addScaledVector(tanV, Math.sin(ang) * outSpd)
                .addScaledVector(this._tmpPlanetUp, isOverWater ? (2.0 + Math.random() * 5.5 * strength) : (0.8 + Math.random() * 3.0));

            const startR = 0.8 + Math.random() * 2.4;
            this._tmpPartPos.copy(this._tmpWashPos)
                .addScaledVector(tanU, Math.cos(ang) * startR)
                .addScaledVector(tanV, Math.sin(ang) * startR)
                .addScaledVector(this._tmpPlanetUp, 0.25);

            let col;
            if (isOverWater) {
                col = Math.random() < 0.6 ? 0xe0f2fe : 0x7dd3fc;
            } else if (preset === 'volcanic') {
                col = Math.random() < 0.35 ? 0xf97316 : 0x78716c;
            } else if (preset === 'cryo') {
                col = Math.random() < 0.6 ? 0xf1f5f9 : 0xbae6fd;
            } else {
                col = Math.random() < 0.5 ? 0xd6c7a9 : 0x9ca3af;
            }

            this._spawnParticle(
                this._tmpPartPos,
                this._tmpPartVel,
                isOverWater ? (0.45 + Math.random() * 0.45) : (0.65 + Math.random() * 0.7),
                isOverWater ? (0.65 + strength * 0.55) : (0.85 + strength * 0.75),
                isOverWater ? 2.4 : 3.6,
                col
            );
        }
    }

    _setPlumes(mainOn, vtolOn, scale, warpFactor) {
        const flicker = 0.88 + Math.random() * 0.24;
        if (this._mainPlumeMat) {
            this._mainPlumeMat.uniforms.uIntensity.value = mainOn ? (0.85 + warpFactor * 0.65) : 0.0;
            this._mainPlumeMat.uniforms.uOuterColor.value.setHex(warpFactor > 0.25 ? 0xa855f7 : 0x0ea5e9);
        }
        if (this._nozzleGlowMat) {
            this._nozzleGlowMat.color.setHex(warpFactor > 0.25 ? 0xc084fc : (mainOn ? 0x38bdf8 : 0x1e3a5f));
        }
        for (let i = 0; i < this._mainPlumes.length; i++) {
            this._mainPlumes[i].visible = mainOn;
            if (mainOn) this._mainPlumes[i].scale.set(1.0 + warpFactor * 0.35, 1.0 + warpFactor * 0.35, scale * flicker);
        }
        for (let i = 0; i < this._vtolPlumes.length; i++) {
            this._vtolPlumes[i].visible = vtolOn;
            if (vtolOn) this._vtolPlumes[i].scale.set(1, scale * flicker, 1);
        }
    }

    _updateWarpStreaks(dt) {
        if (!this._warpMesh) return;
        if (this.warpIntensity < 0.03) {
            this._warpMesh.count = 0;
            return;
        }

        const intensity = this.warpIntensity;
        const shipPos = this.transform.position;
        const shipQuat = this.transform.quaternion;
        const count = Math.floor(WARP_STREAK_COUNT * Math.min(1, intensity * 1.4));

        for (let i = 0; i < count; i++) {
            const st = this._warpStreaks[i];
            st.z += st.speed * (0.6 + intensity * 2.4) * dt;
            if (st.z > 30) {
                st.z = -180 - Math.random() * 60;
            }

            this._tmpVec.set(st.x, st.y, st.z).applyQuaternion(shipQuat).add(shipPos);
            this._tmpScale.set(0.8 + intensity * 0.7, 0.8 + intensity * 0.7, st.len * (0.5 + intensity * 2.2));
            this._tmpMatrix.compose(this._tmpVec, shipQuat, this._tmpScale);
            this._warpMesh.setMatrixAt(i, this._tmpMatrix);

            this._tmpColor.setHex(st.colorHex);
            this._warpMesh.setColorAt(i, this._tmpColor);
        }

        this._warpMesh.count = count;
        this._warpMesh.instanceMatrix.needsUpdate = true;
        if (this._warpMesh.instanceColor) this._warpMesh.instanceColor.needsUpdate = true;
    }

    _updateFxPool(dt) {
        if (!this._fxMesh) return;
        let count = 0;

        for (let i = 0; i < MAX_FX_PARTICLES; i++) {
            const p = this._fxParticles[i];
            if (!p.active) continue;
            p.age += dt;
            if (p.age >= p.life) {
                p.active = false;
                continue;
            }
            const t = p.age / p.life;
            p.pos.addScaledVector(p.vel, dt);
            p.vel.multiplyScalar(Math.pow(0.92, dt * 60));

            const s = (p.baseScale + t * p.growRate) * (1.0 - t * 0.75);
            this._tmpScale.setScalar(Math.max(0.05, s));
            this._tmpQuat.identity();
            this._tmpMatrix.compose(p.pos, this._tmpQuat, this._tmpScale);
            this._fxMesh.setMatrixAt(count, this._tmpMatrix);

            this._tmpColor.setHex(p.colorHex);
            this._fxMesh.setColorAt(count, this._tmpColor);
            count++;
        }

        this._fxMesh.count = count;
        if (count > 0) {
            this._fxMesh.instanceMatrix.needsUpdate = true;
            if (this._fxMesh.instanceColor) this._fxMesh.instanceColor.needsUpdate = true;
        }
    }

    _updateShipCamera() {
        const camera = this.engine?.renderer?.camera;
        if (!camera) return;

        // Динамический FOV при гиперскорости NMS (75° -> 104°)
        const targetFov = 75.0 + this.warpIntensity * 29.0;
        if (Math.abs(camera.fov - targetFov) > 0.08) {
            camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 0.14);
            camera.updateProjectionMatrix();
        }

        // Камера ориентирована по _aimQuat (чуть опережает поворот корпуса корабля!)
        this._camFwd.set(0, 0, -1).applyQuaternion(this._aimQuat).normalize();
        this._camUp.set(0, 1, 0).applyQuaternion(this._aimQuat).normalize();
        this._camRight.set(1, 0, 0).applyQuaternion(this._aimQuat).normalize();

        if (this.isFirstPersonCam) {
            // Вид глазами пилота из утопленной кабины (перед глазами ИЛС HUD, 3 дисплея MFD, штурвал и острый нос!)
            this._fwd.set(0, 0, -1).applyQuaternion(this.transform.quaternion).normalize();
            this._up.set(0, 1, 0).applyQuaternion(this.transform.quaternion).normalize();
            camera.position.copy(this.transform.position)
                .addScaledVector(this._up, 2.74)
                .addScaledVector(this._fwd, 1.72);
            this._camTarget.copy(camera.position).addScaledVector(this._camFwd, 60.0);
            camera.up.copy(this._up);
        } else {
            // Плавная камера 3-го лица с опережением цели
            const pullBack = 18.5 + this.warpIntensity * 6.5;
            camera.position.copy(this.transform.position)
                .addScaledVector(this._camFwd, -pullBack)
                .addScaledVector(this._camUp, 5.8);
            this._camTarget.copy(this.transform.position)
                .addScaledVector(this._camFwd, 26.0)
                .addScaledVector(this._camUp, 2.2);
            camera.up.copy(this._camUp);
        }

        if (this.cameraShake > 0.005) {
            camera.position.addScaledVector(this._camRight, (Math.random() - 0.5) * this.cameraShake);
            camera.position.addScaledVector(this._camUp, (Math.random() - 0.5) * this.cameraShake);
        }

        camera.lookAt(this._camTarget);
    }

    _updateShipHUD(ctx, alt, inDeepSpace) {
        if (!this._hudEl) return;

        const spdStr = this.speedScalar >= 1000
            ? `${(this.speedScalar / 1000).toFixed(0)} км/с`
            : `${Math.round(this.speedScalar)} м/с`;

        let modeBadge = '<span style="color:#94a3b8;">НА ЗЕМЛЕ — [Space] ВЗЛЁТ | [E] ВЫЙТИ</span>';
        if (this.state === 'igniting') {
            const pct = Math.round((this.ignitionTimer / IGNITION_DURATION) * 100);
            modeBadge = `<span style="color:#fb923c;font-weight:700;">ПРОГРЕВ ДВИГАТЕЛЕЙ: ${pct}%</span>`;
        } else if (this.state === 'landing') {
            modeBadge = '<span style="color:#4ade80;font-weight:700;">АВТО-ПОСАДКА...</span>';
        } else if (this.state === 'flying') {
            if (this.lockedPlanet) {
                const distM = this.starSystem.getDistanceToPlanetSurface(this.lockedPlanet);
                const label = this.warpIntensity > 0.25 ? 'ГИПЕРСКОРОСТЬ NMS' : 'ЗАХВАТ ЦЕЛИ';
                const col = this.warpIntensity > 0.25 ? '#c084fc' : '#4ade80';
                modeBadge = `<span style="color:${col};font-weight:700;">${label} → ${this.lockedPlanet.name} (${formatDistance(distM)}) | [Shift] РАЗГОН</span>`;
            } else if (this.autopilotTarget) {
                const distM = this.starSystem.getDistanceToPlanetSurface(this.autopilotTarget);
                modeBadge = `<span style="color:#4ade80;font-weight:700;">АВТОПИЛОТ → ${this.autopilotTarget.name} (${formatDistance(distM)})</span>`;
            } else if (this.hoveredPlanet) {
                const distM = this.starSystem.getDistanceToPlanetSurface(this.hoveredPlanet);
                modeBadge = `<span style="color:#38bdf8;font-weight:700;">ЦЕЛЬ: ${this.hoveredPlanet.name} (${formatDistance(distM)}) — ЗАЖМИ [Space] + [Shift]</span>`;
            } else if (inDeepSpace) {
                modeBadge = '<span style="color:#38bdf8;font-weight:700;">ГЛУБОКИЙ КОСМОС — [Shift] до 300 км/с | Наведи на планету + [Space]</span>';
            } else if (alt < 75) {
                modeBadge = '<span style="color:#4ade80;font-weight:700;">НИЗКАЯ ВЫСОТА — [G] ПОСАДКА | до 600 м/с</span>';
            } else {
                modeBadge = '<span style="color:#facc15;">ГРАВИТАЦИЯ ПЛАНЕТЫ — до 600 м/с (вылет > 4.5 км)</span>';
            }
        }

        this._hudEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
                <strong style="color:#38bdf8;letter-spacing:0.5px;">🚀 ${this.shipName}</strong>
                <span>${modeBadge}</span>
            </div>
            <div style="display:flex;justify-content:space-between;color:#cbd5e1;">
                <span>Скорость: <strong style="color:#f8fafc;">${spdStr}</strong></span>
                <span>Высота: <strong>${formatDistance(alt)}</strong></span>
                <span>Камера: <strong>${this.isFirstPersonCam ? 'Кабина (1-е лицо)' : '3-е лицо'} [V]</strong></span>
            </div>
            <div style="font-size:11px;color:#64748b;">Мышь — поворот | Q/E — крен | WASD — тяга | G — посадка | Space — захват планеты / вверх | Shift — форсаж / Гиперскорость | V — кабина</div>
        `;
    }
}
