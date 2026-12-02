// src/factory/ProceduralTextures.js
// Генератор лёгких процедурных CanvasTexture для построек, конвейеров, руд, террейна и воды.

import * as THREE from 'three';

/**
 * Промышленная металлическая обшивка с панельными швами и заклёпками.
 */
export function createIndustrialMetalTexture() {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#d8dee9';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 900; i++) {
        const x = (i * 73) % size;
        const y = (i * 137) % size;
        const v = 200 + ((i * 29) % 36);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, 2, 2);
    }

    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, size - 4, size - 4);
    ctx.beginPath();
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.stroke();

    ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
    const rivets = [
        [8, 8], [56, 8], [72, 8], [120, 8],
        [8, 56], [56, 56], [72, 56], [120, 56],
        [8, 72], [56, 72], [72, 72], [120, 72],
        [8, 120], [56, 120], [72, 120], [120, 120]
    ];
    for (const [rx, ry] of rivets) {
        ctx.fillRect(rx - 1, ry - 1, 3, 3);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Полотно конвейера: ребристая резина с жёлтыми боковыми полосами (без стрелок).
 */
export function createConveyorBeltTexture() {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#2d3748';
    ctx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y += 16) {
        ctx.fillStyle = '#1a202c';
        ctx.fillRect(5, y, size - 10, 5);
        ctx.fillStyle = '#3f4d63';
        ctx.fillRect(5, y + 5, size - 10, 2);
    }

    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 0, 5, size);
    ctx.fillRect(size - 5, 0, 5, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 2);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Текстура фотоэлементов солнечной панели.
 */
export function createSolarCellTexture() {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#0f2942';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= size; i += 16) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, size);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(size, i);
        ctx.stroke();
    }

    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Текстура неровной скальной/рудной породы с трещинами и вкраплениями.
 */
export function createOreRockTexture() {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 420; i++) {
        const x = (i * 89) % size;
        const y = (i * 53) % size;
        const r = 2 + (i % 7);
        const shade = 140 + ((i * 37) % 95);
        ctx.fillStyle = `rgba(${shade},${shade},${shade},0.45)`;
        ctx.fillRect(x, y, r, r);
    }

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 18; i++) {
        const x0 = (i * 47) % size;
        const y0 = (i * 71) % size;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo((x0 + 22) % size, (y0 + 14) % size);
        ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Бесшовная текстура детализации грунта/травы/снега для трипланарного шейдера планеты.
 */
export function createTerrainDetailTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#e0e0e0';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1800; i++) {
        const x = (i * 97 + (i % 13) * 19) % size;
        const y = (i * 151 + (i % 17) * 23) % size;
        const r = 2 + (i % 6);
        const shade = 190 + ((i * 41) % 58);
        ctx.fillStyle = `rgba(${shade},${shade},${shade},0.38)`;
        ctx.fillRect(x, y, r, r);
    }

    for (let i = 0; i < 700; i++) {
        const x = (i * 131) % size;
        const y = (i * 193) % size;
        const shade = (i % 2 === 0) ? 150 : 242;
        ctx.fillStyle = `rgba(${shade},${shade},${shade},0.28)`;
        ctx.fillRect(x, y, 2, 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Бесшовная текстура слоистой скальной породы для крутых склонов (трипланар).
 */
export function createTerrainCliffTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#c8c8c8';
    ctx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y += 8) {
        const shade = 155 + ((y * 23) % 70);
        ctx.fillStyle = `rgba(${shade},${shade},${shade},0.42)`;
        ctx.fillRect(0, y, size, 5);
    }

    for (let i = 0; i < 520; i++) {
        const x = (i * 79) % size;
        const y = (i * 113) % size;
        const w = 4 + (i % 14);
        const shade = 115 + ((i * 29) % 78);
        ctx.fillStyle = `rgba(${shade},${shade},${shade},0.35)`;
        ctx.fillRect(x, y, w, 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Бесшовная текстура песка / барханов с мягкой ветровой рябью (256x256).
 */
export function createTerrainSandTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const twoPi = Math.PI * 2;

    for (let y = 0; y < size; y++) {
        const ny = y / size;
        for (let x = 0; x < size; x++) {
            const nx = x / size;
            const ripple = Math.sin(twoPi * (ny * 8.0 + Math.sin(twoPi * nx * 2.0) * 0.25)) * 12
                         + Math.cos(twoPi * (ny * 16.0 - nx * 2.0)) * 5;
            const grain = ((((x * 374761393 + y * 668265263) ^ (x * 1274126177)) >>> 0) % 19) - 9;
            const v = Math.max(150, Math.min(255, Math.round(218 + ripple + grain)));
            const idx = (y * size + x) * 4;
            data[idx] = v;
            data[idx + 1] = Math.round(v * 0.96);
            data[idx + 2] = Math.round(v * 0.88);
            data[idx + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Бесшовная текстура снега / ледяного наста с мягкими сугробами и искорками (256x256).
 */
export function createTerrainSnowTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const twoPi = Math.PI * 2;

    for (let y = 0; y < size; y++) {
        const ny = y / size;
        for (let x = 0; x < size; x++) {
            const nx = x / size;
            const drift = Math.sin(twoPi * (nx * 3.0 + ny * 2.0)) * 9
                        + Math.cos(twoPi * (nx * 5.0 - ny * 4.0)) * 6;
            const hash = (((x * 1597334677) ^ (y * 3812015801)) >>> 0) % 100;
            const sparkle = hash > 96 ? 18 : 0;
            const v = Math.max(185, Math.min(255, Math.round(234 + drift + sparkle)));
            const idx = (y * size + x) * 4;
            data[idx] = Math.round(v * 0.96);
            data[idx + 1] = Math.round(v * 0.98);
            data[idx + 2] = v;
            data[idx + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Бесшовная текстура тёмного вулканического базальта / трещиноватого камня (256x256).
 */
export function createTerrainBasaltTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#9a9694';
    ctx.fillRect(0, 0, size, size);

    // Трещины и угловатые базальтовые плиты
    for (let i = 0; i < 480; i++) {
        const x = (i * 97) % size;
        const y = (i * 53) % size;
        const w = 6 + (i % 18);
        const h = 4 + ((i * 7) % 14);
        const shade = 95 + ((i * 41) % 90);
        ctx.fillStyle = `rgba(${shade},${shade - 4},${shade - 6},0.48)`;
        ctx.fillRect(x, y, w, h);
    }

    ctx.strokeStyle = 'rgba(42, 38, 40, 0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 42; i++) {
        const x0 = (i * 61) % size;
        const y0 = (i * 89) % size;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + ((i % 2 === 0 ? 1 : -1) * (18 + (i % 24))), y0 + 12 + (i % 20));
        ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * Бесшовная тайловая карта нормалей (256x256) для реалистичной водной ряби (стиль Three.js Ocean).
 */
export function createWaterNormalMap() {
    const size = 256;
    const heights = new Float32Array(size * size);
    const twoPi = Math.PI * 2;

    const waves = [
        { fx: 2, fy: 3, amp: 0.35, ph: 0.4 },
        { fx: -4, fy: 2, amp: 0.25, ph: 1.7 },
        { fx: 5, fy: -5, amp: 0.18, ph: 2.9 },
        { fx: -7, fy: -4, amp: 0.14, ph: 0.9 },
        { fx: 9, fy: 7, amp: 0.09, ph: 4.1 },
        { fx: -12, fy: 8, amp: 0.06, ph: 5.3 },
        { fx: 15, fy: -11, amp: 0.045, ph: 2.2 }
    ];

    for (let y = 0; y < size; y++) {
        const ny = y / size;
        for (let x = 0; x < size; x++) {
            const nx = x / size;
            let h = 0;
            for (let w = 0; w < waves.length; w++) {
                const wv = waves[w];
                const arg = twoPi * (nx * wv.fx + ny * wv.fy) + wv.ph;
                h += Math.sin(arg) * wv.amp + Math.cos(arg + 0.5) * wv.amp * 0.35;
            }
            heights[y * size + x] = h;
        }
    }

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const strength = 2.6;

    for (let y = 0; y < size; y++) {
        const ym = (y - 1 + size) % size;
        const yp = (y + 1) % size;
        for (let x = 0; x < size; x++) {
            const xm = (x - 1 + size) % size;
            const xp = (x + 1) % size;

            const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
            const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
            const dz = 1.0;
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);

            const idx = (y * size + x) * 4;
            data[idx]     = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
            data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
            data[idx + 2] = Math.round((( dz / len) * 0.5 + 0.5) * 255);
            data[idx + 3] = 255;
        }
    }

    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
}
