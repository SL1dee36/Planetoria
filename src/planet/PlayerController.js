// src/planet/PlayerController.js
// Контроллер игрока от первого лица (First-Person) на сферической планете.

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
        this.moveSpeed = options.moveSpeed ?? 14.0;
        this.sprintMultiplier = options.sprintMultiplier ?? 2.0;
        this.jumpSpeed = options.jumpSpeed ?? 13.5;
        this.airControl = options.airControl ?? 0.25;
        this.mouseSensitivity = options.mouseSensitivity ?? 0.0022;
        this.eyeOffset = options.eyeOffset ?? 0.75; // Высота глаз над центром капсулы игрока

        this.cameraPitch = 0.0;
        this.body = null;
        this.debugEl = null;

        this._forward = new THREE.Vector3(0, 0, -1);
        this._right = new THREE.Vector3(1, 0, 0);
        this._moveDir = new THREE.Vector3();
        this._yawQuat = new THREE.Quaternion();
        this._lookDir = new THREE.Vector3();
        this._camTarget = new THREE.Vector3();
        this._tanVel = new THREE.Vector3();
    }

    start() {
        this.body = this.gameObject.getComponent(SphericalBody);
        this.debugEl = document.getElementById('debug-coords');
    }

    update(deltaTime) {
        if (!this.body) return;

        const input = this.engine.inputManager;
        const up = this.body.up;

        // 1. Вращение игрока (рыскание вокруг локального Up) и наклон взгляда (тангаж)
        if (input.isPointerLocked()) {
            const delta = input.getMouseDelta();
            if (delta.x !== 0) {
                this._yawQuat.setFromAxisAngle(up, -delta.x * this.mouseSensitivity);
                this.transform.quaternion.premultiply(this._yawQuat).normalize();
            }
            if (delta.y !== 0) {
                // В 1-м лице движение мыши вниз -> взгляд вниз (отрицательный pitch)
                this.cameraPitch = THREE.MathUtils.clamp(
                    this.cameraPitch - delta.y * this.mouseSensitivity,
                    -1.45,
                    1.45
                );
            }
        }

        // 2. Локальные направления движения на касательной плоскости сферы
        this._forward.set(0, 0, -1).applyQuaternion(this.transform.quaternion);
        this._forward.addScaledVector(up, -this._forward.dot(up)).normalize();
        this._right.crossVectors(this._forward, up).normalize();

        let moveF = 0;
        let moveR = 0;
        if (input.isKeyDown('KeyW')) moveF += 1;
        if (input.isKeyDown('KeyS')) moveF -= 1;
        if (input.isKeyDown('KeyD')) moveR += 1;
        if (input.isKeyDown('KeyA')) moveR -= 1;

        if (this.body.noclip) {
            // Свободный 3D-полёт по направлению взгляда (Space — вверх, C/Ctrl — вниз)
            const cosP = Math.cos(this.cameraPitch);
            const sinP = Math.sin(this.cameraPitch);
            this._lookDir
                .copy(this._forward)
                .multiplyScalar(cosP)
                .addScaledVector(up, sinP)
                .normalize();

            let moveU = 0;
            if (input.isKeyDown('Space')) moveU += 1;
            if (input.isKeyDown('KeyC') || input.isKeyDown('ControlLeft')) moveU -= 1;

            this._moveDir
                .set(0, 0, 0)
                .addScaledVector(this._lookDir, moveF)
                .addScaledVector(this._right, moveR)
                .addScaledVector(up, moveU);

            if (this._moveDir.lengthSq() > 0) {
                this._moveDir.normalize();
                const flySpeed = input.isKeyDown('ShiftLeft')
                    ? this.moveSpeed * this.sprintMultiplier * 3.0
                    : this.moveSpeed * 2.0;
                this.body.velocity.copy(this._moveDir).multiplyScalar(flySpeed);
            } else {
                this.body.velocity.set(0, 0, 0);
            }

            this._updateFirstPersonCamera();
            this._updateDebugHUD();
            return;
        }

        if (this.body.isInWater) {
            // Плавание и ныряние в воде: WASD по направлению взгляда, Space — всплытие, C/Ctrl — ныряние
            const cosP = Math.cos(this.cameraPitch);
            const sinP = Math.sin(this.cameraPitch);
            this._lookDir
                .copy(this._forward)
                .multiplyScalar(cosP)
                .addScaledVector(up, sinP)
                .normalize();

            let swimUp = 0;
            if (input.isKeyDown('Space')) swimUp += 1;
            if (input.isKeyDown('KeyC') || input.isKeyDown('ControlLeft')) swimUp -= 1;

            this._moveDir
                .set(0, 0, 0)
                .addScaledVector(this._lookDir, moveF)
                .addScaledVector(this._right, moveR)
                .addScaledVector(up, swimUp);

            if (this._moveDir.lengthSq() > 0) {
                this._moveDir.normalize();
                const swimSpeed = input.isKeyDown('ShiftLeft')
                    ? this.moveSpeed * 1.15
                    : this.moveSpeed * 0.72;
                const accel = Math.min(1.0, Math.min(deltaTime, 0.05) * 7.5);
                this.body.velocity.lerp(this._moveDir.multiplyScalar(swimSpeed), accel);
            }

            // Лёгкий выпрыг из воды у самой поверхности при нажатии Space
            if (input.isKeyDown('Space') && !this.body.isSubmerged) {
                this.body.velocity.addScaledVector(up, 18.0 * Math.min(deltaTime, 0.05));
            }

            this._updateFirstPersonCamera();
            this._updateDebugHUD();
            return;
        }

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
                this.body.velocity
                    .copy(this._moveDir)
                    .multiplyScalar(speed)
                    .addScaledVector(up, vRad);
            } else {
                const accel = this.airControl * speed * Math.min(deltaTime, 0.05) * 10;
                this.body.velocity.addScaledVector(this._moveDir, accel);
                this._tanVel.copy(this.body.velocity).addScaledVector(up, -vRad);
                if (this._tanVel.length() > speed) {
                    this._tanVel.setLength(speed);
                    this.body.velocity.copy(this._tanVel).addScaledVector(up, vRad);
                }
            }
        }

        // 3. Прыжок вдоль локальной нормали планеты
        if (input.isKeyDown('Space') && this.body.isGrounded) {
            this.body.velocity.addScaledVector(up, this.jumpSpeed);
            this.body.isGrounded = false;
        }

        // 4. Камера от первого лица
        this._updateFirstPersonCamera();
        this._updateDebugHUD();
    }

    _updateFirstPersonCamera() {
        const camera = this.engine.renderer.camera;
        const up = this.body.up;
        const playerPos = this.transform.position;

        camera.position.copy(playerPos).addScaledVector(up, this.eyeOffset);

        const cosP = Math.cos(this.cameraPitch);
        const sinP = Math.sin(this.cameraPitch);
        this._lookDir
            .copy(this._forward)
            .multiplyScalar(cosP)
            .addScaledVector(up, sinP)
            .normalize();

        camera.up.copy(up);
        this._camTarget.copy(camera.position).add(this._lookDir);
        camera.lookAt(this._camTarget);
    }

    _updateDebugHUD() {
        if (!this.debugEl) return;
        const { lat, lon } = directionToLatLon(this.body.up);
        const alt = this.transform.position.length() - this.body.planet.radius;
        const biome = this.body.planet.sampleBiomeAt ? this.body.planet.sampleBiomeAt(this.body.up) : null;
        const biomeStr = biome
            ? ` | Биом: ${biome.biomeId} (${biome.temperatureCelsius}°C)${biome.isWater ? ` [ВОДА: ${biome.waterType}]` : ''}`
            : '';
        this.debugEl.textContent =
            `Широта: ${lat.toFixed(1)}° | Долгота: ${lon.toFixed(1)}° | Высота: ${alt.toFixed(1)} м${biomeStr}`;
    }
}
