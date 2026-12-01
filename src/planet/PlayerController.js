// src/planet/PlayerController.js
// Контроллер игрока на сферической планете + орбитальная камера от 3-го лица.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { SphericalBody } from './SphericalBody.js';
import { directionToLatLon } from '../math/SphereMath.js';

export class PlayerController extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.moveSpeed = options.moveSpeed ?? 12.0;
        this.sprintMultiplier = options.sprintMultiplier ?? 1.8;
        this.jumpSpeed = options.jumpSpeed ?? 13.5;
        this.airControl = options.airControl ?? 0.25;
        this.mouseSensitivity = options.mouseSensitivity ?? 0.0025;

        this.cameraDistance = options.cameraDistance ?? 16.0;
        this.minCameraDistance = options.minCameraDistance ?? 5.0;
        this.maxCameraDistance = options.maxCameraDistance ?? 55.0;
        this.cameraPitch = 0.45; // радианы над горизонтом

        this.body = null;
        this.debugEl = null;

        this._forward = new THREE.Vector3(0, 0, -1);
        this._right = new THREE.Vector3(1, 0, 0);
        this._moveDir = new THREE.Vector3();
        this._yawQuat = new THREE.Quaternion();
        this._camOffset = new THREE.Vector3();
        this._camTarget = new THREE.Vector3();
    }

    start() {
        this.body = this.gameObject.getComponent(SphericalBody);
        this.debugEl = document.getElementById('debug-coords');
    }

    update(deltaTime) {
        if (!this.body) return;

        const input = this.engine.inputManager;
        const up = this.body.up;

        // 1. Вращение игрока вокруг его локальной оси Up (рыскание) и наклон камеры (тангаж)
        if (input.isPointerLocked()) {
            const delta = input.getMouseDelta();
            if (delta.x !== 0) {
                this._yawQuat.setFromAxisAngle(up, -delta.x * this.mouseSensitivity);
                this.transform.quaternion.premultiply(this._yawQuat).normalize();
            }
            if (delta.y !== 0) {
                this.cameraPitch = THREE.MathUtils.clamp(
                    this.cameraPitch + delta.y * this.mouseSensitivity,
                    -0.35,
                    1.35
                );
            }
        }

        // 2. Зум камеры колесом мыши
        const scroll = input.getScrollDelta();
        if (scroll !== 0) {
            this.cameraDistance = THREE.MathUtils.clamp(
                this.cameraDistance + scroll * 2.2,
                this.minCameraDistance,
                this.maxCameraDistance
            );
        }

        // 3. Вычисление локальных направлений движения на касательной плоскости
        this._forward.set(0, 0, -1).applyQuaternion(this.transform.quaternion);
        // Проецируем на касательную плоскость для идеальной ортогональности
        this._forward.addScaledVector(up, -this._forward.dot(up)).normalize();
        this._right.crossVectors(this._forward, up).normalize();

        let moveF = 0;
        let moveR = 0;
        if (input.isKeyDown('KeyW')) moveF += 1;
        if (input.isKeyDown('KeyS')) moveF -= 1;
        if (input.isKeyDown('KeyD')) moveR += 1;
        if (input.isKeyDown('KeyA')) moveR -= 1;

        if (moveF !== 0 || moveR !== 0) {
            this._moveDir
                .set(0, 0, 0)
                .addScaledVector(this._forward, moveF)
                .addScaledVector(this._right, moveR)
                .normalize();

            const speed = input.isKeyDown('ShiftLeft')
                ? this.moveSpeed * this.sprintMultiplier
                : this.moveSpeed;

            const vRad = this.body.velocity.dot(up);
            if (this.body.isGrounded) {
                // На земле — чёткий отклик управления
                this.body.velocity
                    .copy(this._moveDir)
                    .multiplyScalar(speed)
                    .addScaledVector(up, vRad);
            } else {
                // В воздухе — плавное подруливание без потери инерции прыжка
                const accel = this.airControl * speed * Math.min(deltaTime, 0.05) * 10;
                this.body.velocity.addScaledVector(this._moveDir, accel);
                // Ограничиваем максимальную касательную скорость в воздухе
                const tanVel = this.body.velocity.clone().addScaledVector(up, -vRad);
                if (tanVel.length() > speed) {
                    tanVel.setLength(speed);
                    this.body.velocity.copy(tanVel).addScaledVector(up, vRad);
                }
            }
        }

        // 4. Прыжок вдоль локальной нормали планеты
        if (input.isKeyDown('Space') && this.body.isGrounded) {
            this.body.velocity.addScaledVector(up, this.jumpSpeed);
            this.body.isGrounded = false;
        }

        // 5. Обновление камеры (привязанной к локальному Up игрока)
        this._updateCamera();
        this._updateDebugHUD();
    }

    _updateCamera() {
        const camera = this.engine.renderer.camera;
        const up = this.body.up;
        const playerPos = this.transform.position;

        const horizDist = Math.cos(this.cameraPitch) * this.cameraDistance;
        const vertDist = Math.sin(this.cameraPitch) * this.cameraDistance;

        this._camOffset
            .copy(this._forward)
            .multiplyScalar(-horizDist)
            .addScaledVector(up, vertDist + 1.5);

        camera.position.copy(playerPos).add(this._camOffset);
        camera.up.copy(up);

        this._camTarget.copy(playerPos).addScaledVector(up, 1.2);
        camera.lookAt(this._camTarget);
    }

    _updateDebugHUD() {
        if (!this.debugEl) return;
        const { lat, lon } = directionToLatLon(this.body.up);
        const alt = this.transform.position.length() - this.body.planet.radius;
        this.debugEl.textContent =
            `Широта: ${lat.toFixed(1)}° | Долгота: ${lon.toFixed(1)}° | Высота над базой: ${alt.toFixed(2)} м | Grounded: ${this.body.isGrounded}`;
    }
}
