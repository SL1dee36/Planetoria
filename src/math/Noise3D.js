// src/math/Noise3D.js
// Детерминированный 3D Value-Gradient Noise + FBM для процедурного рельефа планет.

export class Noise3D {
    /**
     * @param {number} seed - Целочисленный сид генерации.
     */
    constructor(seed = 1337) {
        this.seed = seed | 0;
        this.perm = new Uint8Array(512);
        this._initPermutation(this.seed);
    }

    _initPermutation(seed) {
        const p = new Uint8Array(256);
        for (let i = 0; i < 256; i++) p[i] = i;

        // Mulberry32 PRNG для детерминированной перестановки
        let s = seed >>> 0;
        for (let i = 255; i > 0; i--) {
            s += 0x6D2B79F5;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
            const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            const j = (r * (i + 1)) | 0;
            const tmp = p[i];
            p[i] = p[j];
            p[j] = tmp;
        }

        for (let i = 0; i < 512; i++) {
            this.perm[i] = p[i & 255];
        }
    }

    _fade(t) {
        return t * t * t * (t * (t * 6 - 15) + 10);
    }

    _lerp(a, b, t) {
        return a + t * (b - a);
    }

    _grad(hash, x, y, z) {
        const h = hash & 15;
        const u = h < 8 ? x : y;
        const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
        return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
    }

    /**
     * Базовый 3D Perlin-шум в диапазоне примерно [-1, 1].
     */
    noise(x, y, z) {
        const X = Math.floor(x) & 255;
        const Y = Math.floor(y) & 255;
        const Z = Math.floor(z) & 255;

        const xf = x - Math.floor(x);
        const yf = y - Math.floor(y);
        const zf = z - Math.floor(z);

        const u = this._fade(xf);
        const v = this._fade(yf);
        const w = this._fade(zf);

        const p = this.perm;
        const A = p[X] + Y;
        const AA = p[A] + Z;
        const AB = p[A + 1] + Z;
        const B = p[X + 1] + Y;
        const BA = p[B] + Z;
        const BB = p[B + 1] + Z;

        return this._lerp(
            this._lerp(
                this._lerp(this._grad(p[AA], xf, yf, zf), this._grad(p[BA], xf - 1, yf, zf), u),
                this._lerp(this._grad(p[AB], xf, yf - 1, zf), this._grad(p[BB], xf - 1, yf - 1, zf), u),
                v
            ),
            this._lerp(
                this._lerp(this._grad(p[AA + 1], xf, yf, zf - 1), this._grad(p[BA + 1], xf - 1, yf, zf - 1), u),
                this._lerp(this._grad(p[AB + 1], xf, yf - 1, zf - 1), this._grad(p[BB + 1], xf - 1, yf - 1, zf - 1), u),
                v
            ),
            w
        );
    }

    /**
     * Фрактальный броуновский шум (FBM) в нормализованном диапазоне [-1, 1].
     */
    fbm(x, y, z, octaves = 4, lacunarity = 2.0, gain = 0.5) {
        let sum = 0;
        let amp = 1.0;
        let freq = 1.0;
        let maxAmp = 0;

        for (let i = 0; i < octaves; i++) {
            sum += this.noise(x * freq, y * freq, z * freq) * amp;
            maxAmp += amp;
            amp *= gain;
            freq *= lacunarity;
        }

        return maxAmp > 0 ? sum / maxAmp : 0;
    }
}
