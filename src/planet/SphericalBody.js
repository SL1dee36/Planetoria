// src/planet/SphericalBody.js
// Компонент сферической физики: радиальная гравитация, трение по касательной плоскости,
// прилипание к склонам (slope adhesion), компенсация центробежного отрыва и выравнивание Up.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { alignQuaternionToUp } from '../math/SphereMath.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';

export class SphericalBody extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet ?? null;
        this.buildingManager = options.buildingManager ?? null;
        this.playerRadius = options.playerRadius ?? 0.5;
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
        this._tmpDelta = new THREE.Vector3();
        this._tmpPush = new THREE.Vector3();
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

        // 6. Коллизии с постройками на поверхности (цилиндрические коллайдеры + опора сверху)
        if (this.buildingManager) {
            this._resolveBuildingCollisions(pos);
        }

        // 7. Выравнивание локальной оси +Y объекта по нормали сферы (без gimbal lock)
        alignQuaternionToUp(this.transform.quaternion, this.up, 1.0);
    }

    _resolveBuildingCollisions(pos) {
        const grid = this.buildingManager.grid;
        const centerCell = grid.worldPosToCell(pos);

        // Проверяем только 3x3 окрестность ячеек вокруг игрока (O(1))
        for (let dv = -1; dv <= 1; dv++) {
            for (let du = -1; du <= 1; du++) {
                const cell = grid.getNeighbor(centerCell.faceId, centerCell.u, centerCell.v, du, dv);
                const building = this.buildingManager.getBuildingAt(cell.cellId);
                if (!building) continue;

                const def = BuildingRegistry.get(building.typeId);
                if (!def || !def.colliderRadius) continue;

                this._tmpDelta.subVectors(pos, building.worldPos);
                const relHeight = this._tmpDelta.dot(this.up);
                const minRelHeight = -this.groundOffset;
                const topRelHeight = def.colliderHeight + this.groundOffset;

                if (relHeight < minRelHeight || relHeight > topRelHeight) continue;

                // Горизонтальное смещение в касательной плоскости
                this._tmpPush.copy(this._tmpDelta).addScaledVector(this.up, -relHeight);
                const horizDistSq = this._tmpPush.lengthSq();
                const minDist = def.colliderRadius + this.playerRadius;

                if (horizDistSq < minDist * minDist) {
                    const horizDist = Math.sqrt(horizDistSq);
                    // Если игрок выше 75% высоты здания и падает — ставим на крышу
                    if (relHeight >= def.colliderHeight * 0.75 && this.velocity.dot(this.up) <= 0) {
                        const pushUp = topRelHeight - relHeight;
                        pos.addScaledVector(this.up, pushUp);
                        const vRad = this.velocity.dot(this.up);
                        if (vRad < 0) this.velocity.addScaledVector(this.up, -vRad);
                        this.isGrounded = true;
                    } else if (horizDist > 1e-4) {
                        const overlap = minDist - horizDist;
                        this._tmpPush.divideScalar(horizDist);
                        pos.addScaledVector(this._tmpPush, overlap);
                        const vInto = this.velocity.dot(this._tmpPush);
                        if (vInto < 0) {
                            this.velocity.addScaledVector(this._tmpPush, -vInto);
                        }
                    }
                }
            }
        }
    }
}
