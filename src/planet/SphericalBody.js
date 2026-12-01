// src/planet/SphericalBody.js
// Компонент сферической физики: радиальная гравитация, трение по касательной плоскости,
// прилипание к склонам (slope adhesion), компенсация центробежного отрыва и выравнивание Up.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { alignQuaternionToUp } from '../math/SphereMath.js';

export class SphericalBody extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet ?? null;
        this.groundOffset = options.groundOffset ?? 1.0;
        this.friction = options.friction ?? 0.22;
        this.groundSnapDistance = options.groundSnapDistance ?? 0.55;
        this.useGravity = options.useGravity ?? true;
        this.noclip = options.noclip ?? false;

        this.velocity = new THREE.Vector3();
        this.isGrounded = false;
        this.up = new THREE.Vector3(0, 1, 0);

        this._radialVel = new THREE.Vector3();
        this._tangentVel = new THREE.Vector3();
    }

    setPlanet(planet) {
        this.planet = planet;
    }

    update(deltaTime) {
        if (!this.planet) return;

        const dt = Math.min(deltaTime, 0.05);
        const pos = this.transform.position;
        const planetPos = this.planet.transform.position;
        const wasGrounded = this.isGrounded;

        // 1. Вектор "вверх" от центра планеты
        this.up.subVectors(pos, planetPos);
        const distBefore = this.up.length();
        if (distBefore < 0.0001) {
            this.up.set(0, 1, 0);
        } else {
            this.up.divideScalar(distBefore);
        }

        // Режим свободного полёта (noclip): без гравитации и коллизий с поверхностью
        if (this.noclip) {
            pos.addScaledVector(this.velocity, dt);
            this.up.subVectors(pos, planetPos).normalize();
            this.isGrounded = false;
            alignQuaternionToUp(this.transform.quaternion, this.up, 1.0);
            return;
        }

        // 2. Радиальная гравитация (усиленная на спуске/в воздухе, без лишнего отскока на земле)
        if (this.useGravity && !wasGrounded) {
            this.velocity.addScaledVector(this.up, -this.planet.gravity * dt);
        }

        // 3. Поверхностное трение только по касательной к сфере
        if (wasGrounded && this.friction > 0) {
            const vRadScalar = this.velocity.dot(this.up);
            this._radialVel.copy(this.up).multiplyScalar(vRadScalar);
            this._tangentVel.subVectors(this.velocity, this._radialVel);

            const damping = Math.pow(1 - this.friction, dt * 60);
            this._tangentVel.multiplyScalar(damping);
            if (this._tangentVel.lengthSq() < 0.0025) {
                this._tangentVel.set(0, 0, 0);
            }

            this.velocity.copy(this._tangentVel).add(this._radialVel);
        }

        // 4. Интеграция позиции
        pos.addScaledVector(this.velocity, dt);

        // 5. Разрешение коллизии с поверхностью планеты + прилипание к склонам/кривизне сферы
        this.up.subVectors(pos, planetPos);
        const currentDist = this.up.length();
        if (currentDist > 0.0001) {
            this.up.divideScalar(currentDist);
        } else {
            this.up.set(0, 1, 0);
        }

        const targetRadius = this.planet.getSurfaceRadiusAt(this.up) + this.groundOffset;
        const vRadAfter = this.velocity.dot(this.up);

        // Приземление или удержание на склоне (компенсирует центробежный отрыв при быстром беге по сфере)
        const isWithinSnap = wasGrounded && vRadAfter <= 0.1 && (currentDist - targetRadius) <= this.groundSnapDistance;

        if (currentDist <= targetRadius || isWithinSnap) {
            pos.copy(planetPos).addScaledVector(this.up, targetRadius);

            // Обнуляем радиальную составляющую, чтобы не копить вертикальный дрейф по касательной
            if (vRadAfter < 0 || isWithinSnap) {
                this.velocity.addScaledVector(this.up, -vRadAfter);
            }
            this.isGrounded = true;
        } else {
            // Если сошли со слишком крутого обрыва — применяем гравитацию сразу
            if (wasGrounded && this.useGravity) {
                this.velocity.addScaledVector(this.up, -this.planet.gravity * dt);
            }
            this.isGrounded = false;
        }

        // 6. Выравнивание локальной оси +Y объекта по нормали сферы (без gimbal lock)
        alignQuaternionToUp(this.transform.quaternion, this.up, 1.0);
    }
}
