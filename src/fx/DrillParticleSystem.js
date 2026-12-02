// src/fx/DrillParticleSystem.js
// Пул частиц (пыль и вылетающие осколки руды) для работающих буров.
// Полностью на THREE.InstancedMesh без аллокаций в update(deltaTime).

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { ItemRegistry } from '../data/ItemRegistry.js';

export class DrillParticleSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.buildingManager = options.buildingManager;
        this.resourceField = options.resourceField;
        this.simClock = options.simClock;
        this.maxChips = options.maxChips ?? 320;
        this.maxDust = options.maxDust ?? 220;
        this.renderDistance = options.renderDistance ?? 140;

        this._chips = [];
        this._dust = [];
        this._chipCursor = 0;
        this._dustCursor = 0;
        this._emitAccum = 0;

        this._chipMesh = null;
        this._dustMesh = null;

        this._tmpMatrix = new THREE.Matrix4();
        this._tmpPos = new THREE.Vector3();
        this._tmpUp = new THREE.Vector3();
        this._tmpRight = new THREE.Vector3();
        this._tmpFwd = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
        this._tmpScale = new THREE.Vector3();
        this._tmpColor = new THREE.Color();
    }

    start() {
        // Предвыделяем пулы частиц (0 аллокаций в горячем цикле)
        for (let i = 0; i < this.maxChips; i++) {
            this._chips.push({
                active: false,
                age: 0,
                life: 0.7,
                pos: new THREE.Vector3(),
                vel: new THREE.Vector3(),
                up: new THREE.Vector3(0, 1, 0),
                rot: new THREE.Euler(),
                rotSpeed: 5,
                baseScale: 1,
                colorHex: 0x94a3b8
            });
        }

        for (let i = 0; i < this.maxDust; i++) {
            this._dust.push({
                active: false,
                age: 0,
                life: 1.1,
                pos: new THREE.Vector3(),
                vel: new THREE.Vector3(),
                baseScale: 1,
                colorHex: 0x9ca3af
            });
        }

        // Меш осколков руды/породы
        const chipGeo = new THREE.DodecahedronGeometry(0.11, 0);
        const chipMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.55,
            metalness: 0.45,
            flatShading: true
        });
        this._chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, this.maxChips);
        this._chipMesh.frustumCulled = false;
        this._chipMesh.count = 0;
        this.transform.add(this._chipMesh);

        // Меш клубов пыли
        const dustGeo = new THREE.IcosahedronGeometry(0.26, 0);
        const dustMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.42,
            roughness: 0.95,
            metalness: 0.0,
            depthWrite: false,
            flatShading: true
        });
        this._dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, this.maxDust);
        this._dustMesh.frustumCulled = false;
        this._dustMesh.count = 0;
        this.transform.add(this._dustMesh);
    }

    update(deltaTime) {
        const camera = this.engine?.renderer?.camera;
        if (!camera || !this._chipMesh || !this._dustMesh) return;

        // Ранний выход, если камера далеко от этой планеты (экономит CPU на других планетах)
        const planet = this.buildingManager?.grid?.planet;
        if (planet) {
            const camDist = camera.position.distanceTo(planet.transform.position);
            if (camDist > planet.radius + this.renderDistance + 120.0) {
                if (this._chipMesh.count !== 0) this._chipMesh.count = 0;
                if (this._dustMesh.count !== 0) this._dustMesh.count = 0;
                return;
            }
        }

        const simActive = !this.simClock || !this.simClock.isPaused;
        const dt = simActive ? Math.min(deltaTime, 0.05) * (this.simClock ? this.simClock.timeScale : 1.0) : 0;

        if (dt > 0) {
            this._emitFromWorkingMiners(camera.position, dt);
            this._updateChips(dt);
            this._updateDust(dt);
        }

        this._renderPools();
    }

    _emitFromWorkingMiners(camPos, dt) {
        this._emitAccum += dt;
        const emitInterval = 0.055; // ~18 всплесков в секунду на каждый работающий бур
        if (this._emitAccum < emitInterval) return;
        this._emitAccum -= emitInterval;

        const maxDistSq = this.renderDistance * this.renderDistance;

        for (const b of this.buildingManager.buildings.values()) {
            if (!b.isWorking) continue;
            if (b.worldPos.distanceToSquared(camPos) > maxDistSq) continue;

            if (b.typeId === 'miner') {
                const deposit = this.resourceField?.getDepositAt(b.cellId);
                const itemDef = deposit ? ItemRegistry.get(deposit.itemId) : null;
                const oreColor = itemDef ? itemDef.color : 0x94a3b8;

                this._tmpUp.set(0, 1, 0).applyQuaternion(b.quaternion);
                this._tmpRight.set(1, 0, 0).applyQuaternion(b.quaternion);
                this._tmpFwd.set(0, 0, -1).applyQuaternion(b.quaternion);

                this._spawnChip(b.worldPos, this._tmpUp, this._tmpRight, this._tmpFwd, Math.random() < 0.65 ? oreColor : 0x475569);
                if (Math.random() < 0.7) {
                    this._spawnDust(b.worldPos, this._tmpUp, this._tmpRight, this._tmpFwd, oreColor);
                }
            } else if (b.typeId === 'smelter') {
                this._tmpUp.set(0, 1, 0).applyQuaternion(b.quaternion);
                this._tmpRight.set(1, 0, 0).applyQuaternion(b.quaternion);
                this._tmpFwd.set(0, 0, -1).applyQuaternion(b.quaternion);

                // Координаты устья дымохода (y = 5.55, z = +0.32)
                this._tmpPos.copy(b.worldPos)
                    .addScaledVector(this._tmpUp, 5.55)
                    .addScaledVector(this._tmpFwd, -0.32);

                // Клубы дыма из трубы
                if (Math.random() < 0.75) {
                    this._spawnSmoke(this._tmpPos, this._tmpUp, this._tmpRight, this._tmpFwd);
                }
                // Искры из дымохода
                if (Math.random() < 0.35) {
                    this._spawnSpark(this._tmpPos, this._tmpUp, this._tmpRight, this._tmpFwd);
                }
            }
        }
    }

    _spawnSmoke(origin, up, right, fwd) {
        const p = this._dust[this._dustCursor];
        this._dustCursor = (this._dustCursor + 1) % this.maxDust;

        const angle = Math.random() * Math.PI * 2;
        const spread = 0.25 + Math.random() * 0.6;

        p.active = true;
        p.age = 0;
        p.life = 1.2 + Math.random() * 0.9;
        p.pos.copy(origin);
        p.vel.set(0, 0, 0)
            .addScaledVector(right, Math.cos(angle) * spread)
            .addScaledVector(fwd, Math.sin(angle) * spread)
            .addScaledVector(up, 1.8 + Math.random() * 1.4);

        p.baseScale = 1.1 + Math.random() * 1.2;
        p.colorHex = Math.random() < 0.3 ? 0x475569 : 0x64748b;
    }

    _spawnSpark(origin, up, right, fwd) {
        const p = this._chips[this._chipCursor];
        this._chipCursor = (this._chipCursor + 1) % this.maxChips;

        const angle = Math.random() * Math.PI * 2;
        const spread = 0.6 + Math.random() * 1.2;

        p.active = true;
        p.age = 0;
        p.life = 0.4 + Math.random() * 0.35;
        p.up.copy(up);
        p.pos.copy(origin);
        p.vel.set(0, 0, 0)
            .addScaledVector(right, Math.cos(angle) * spread)
            .addScaledVector(fwd, Math.sin(angle) * spread)
            .addScaledVector(up, 2.8 + Math.random() * 2.2);

        p.rot.set(0, 0, 0);
        p.rotSpeed = 10;
        p.baseScale = 0.45 + Math.random() * 0.35;
        p.colorHex = Math.random() < 0.5 ? 0xff7b00 : 0xfbbf24;
    }

    _spawnChip(origin, up, right, fwd, colorHex) {
        const p = this._chips[this._chipCursor];
        this._chipCursor = (this._chipCursor + 1) % this.maxChips;

        const angle = Math.random() * Math.PI * 2;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const outSpeed = 2.0 + Math.random() * 2.8;
        const upSpeed = 3.2 + Math.random() * 3.0;

        p.active = true;
        p.age = 0;
        p.life = 0.45 + Math.random() * 0.45;
        p.up.copy(up);

        p.pos.copy(origin)
            .addScaledVector(up, 0.35 + Math.random() * 0.25)
            .addScaledVector(right, cosA * 0.55)
            .addScaledVector(fwd, sinA * 0.55);

        p.vel.set(0, 0, 0)
            .addScaledVector(right, cosA * outSpeed)
            .addScaledVector(fwd, sinA * outSpeed)
            .addScaledVector(up, upSpeed);

        p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        p.rotSpeed = 5 + Math.random() * 8;
        p.baseScale = 0.65 + Math.random() * 0.75;
        p.colorHex = colorHex;
    }

    _spawnDust(origin, up, right, fwd, oreColor) {
        const p = this._dust[this._dustCursor];
        this._dustCursor = (this._dustCursor + 1) % this.maxDust;

        const angle = Math.random() * Math.PI * 2;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const spread = 0.7 + Math.random() * 1.1;

        p.active = true;
        p.age = 0;
        p.life = 0.75 + Math.random() * 0.65;

        p.pos.copy(origin)
            .addScaledVector(up, 0.28)
            .addScaledVector(right, cosA * 0.65)
            .addScaledVector(fwd, sinA * 0.65);

        p.vel.set(0, 0, 0)
            .addScaledVector(right, cosA * spread)
            .addScaledVector(fwd, sinA * spread)
            .addScaledVector(up, 1.1 + Math.random() * 1.2);

        p.baseScale = 0.8 + Math.random() * 0.9;
        // Смешиваем серую пыль с лёгким оттенком руды
        this._tmpColor.setHex(0x8c8a84).lerp(new THREE.Color(oreColor), 0.28);
        p.colorHex = this._tmpColor.getHex();
    }

    _updateChips(dt) {
        const grav = 16.0;
        for (let i = 0; i < this.maxChips; i++) {
            const p = this._chips[i];
            if (!p.active) continue;

            p.age += dt;
            if (p.age >= p.life) {
                p.active = false;
                continue;
            }

            p.vel.addScaledVector(p.up, -grav * dt);
            p.pos.addScaledVector(p.vel, dt);
            p.rot.x += p.rotSpeed * dt;
            p.rot.y += p.rotSpeed * 0.7 * dt;
        }
    }

    _updateDust(dt) {
        const drag = Math.pow(0.92, dt * 60);
        for (let i = 0; i < this.maxDust; i++) {
            const p = this._dust[i];
            if (!p.active) continue;

            p.age += dt;
            if (p.age >= p.life) {
                p.active = false;
                continue;
            }

            p.vel.multiplyScalar(drag);
            p.pos.addScaledVector(p.vel, dt);
        }
    }

    _renderPools() {
        let chipCount = 0;
        for (let i = 0; i < this.maxChips; i++) {
            const p = this._chips[i];
            if (!p.active) continue;

            const t = p.age / p.life;
            const s = p.baseScale * (1.0 - t * t);
            this._tmpQuat.setFromEuler(p.rot);
            this._tmpScale.setScalar(Math.max(0.01, s));
            this._tmpMatrix.compose(p.pos, this._tmpQuat, this._tmpScale);
            this._chipMesh.setMatrixAt(chipCount, this._tmpMatrix);

            this._tmpColor.setHex(p.colorHex);
            this._chipMesh.setColorAt(chipCount, this._tmpColor);
            chipCount++;
        }
        this._chipMesh.count = chipCount;
        this._chipMesh.instanceMatrix.needsUpdate = true;
        if (this._chipMesh.instanceColor) this._chipMesh.instanceColor.needsUpdate = true;

        let dustCount = 0;
        for (let i = 0; i < this.maxDust; i++) {
            const p = this._dust[i];
            if (!p.active) continue;

            const t = p.age / p.life;
            // Быстро раздувается и плавно тает до нуля
            const s = p.baseScale * Math.sin(t * Math.PI) * (0.7 + t * 0.9);
            this._tmpQuat.identity();
            this._tmpScale.setScalar(Math.max(0.01, s));
            this._tmpMatrix.compose(p.pos, this._tmpQuat, this._tmpScale);
            this._dustMesh.setMatrixAt(dustCount, this._tmpMatrix);

            this._tmpColor.setHex(p.colorHex);
            this._dustMesh.setColorAt(dustCount, this._tmpColor);
            dustCount++;
        }
        this._dustMesh.count = dustCount;
        this._dustMesh.instanceMatrix.needsUpdate = true;
        if (this._dustMesh.instanceColor) this._dustMesh.instanceColor.needsUpdate = true;
    }
}
