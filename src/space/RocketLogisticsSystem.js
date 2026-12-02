// src/space/RocketLogisticsSystem.js
// Система межпланетной ракетной логистики:
// диспетчеризация пар Космопорт (Supply) -> Космопорт (Demand) между планетами StarSystem,
// 3-фазный полёт (вертикальный старт -> межпланетная дуга Безье -> посадка и разгрузка),
// рендер всех ракет и плазменных факелов через THREE.InstancedMesh.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';
import { AU_METERS } from './SpaceScale.js';

const MAX_ROCKETS = 64;
const MIN_PAYLOAD = 10;
const MAX_PAYLOAD = 50;
const ORBIT_CLEARANCE = 220.0;
const CRUISE_SPEED = 650.0; // м/с межпланетный перелёт
const LAUNCH_DURATION = 4.2;
const LANDING_DURATION = 4.2;

function buildRocketGeometry() {
    const parts = [];
    const addPart = (geo, hex) => {
        const g = geo.index ? geo.toNonIndexed() : geo;
        const count = g.attributes.position.count;
        const col = new THREE.Color(hex);
        const arr = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            arr[i * 3] = col.r;
            arr[i * 3 + 1] = col.g;
            arr[i * 3 + 2] = col.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        parts.push(g);
    };

    // Основная ступень (y = 0..7.5)
    const body = new THREE.CylinderGeometry(0.62, 0.72, 6.2, 10);
    body.translate(0, 3.6, 0);
    addPart(body, 0xe2e8f0);

    // Акцентная полоса
    const band = new THREE.CylinderGeometry(0.66, 0.66, 0.75, 10);
    band.translate(0, 5.2, 0);
    addPart(band, 0x06b6d4);

    // Носовой обтекатель
    const nose = new THREE.ConeGeometry(0.62, 2.3, 10);
    nose.translate(0, 7.85, 0);
    addPart(nose, 0xf97316);

    // Сопло двигателя
    const nozzle = new THREE.CylinderGeometry(0.42, 0.62, 0.85, 8);
    nozzle.translate(0, 0.35, 0);
    addPart(nozzle, 0x334155);

    // 4 стабилизатора
    for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) * 0.5;
        const fin = new THREE.BoxGeometry(0.14, 1.9, 0.95);
        fin.translate(0, 1.3, 0.82);
        fin.rotateY(ang);
        addPart(fin, 0x475569);
    }

    let totalVerts = 0;
    for (const g of parts) totalVerts += g.attributes.position.count;

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);

    let off = 0;
    for (const g of parts) {
        const pos = g.attributes.position.array;
        const norm = g.attributes.normal.array;
        const col = g.attributes.color.array;
        positions.set(pos, off * 3);
        normals.set(norm, off * 3);
        colors.set(col, off * 3);
        off += g.attributes.position.count;
        g.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return merged;
}

export class RocketLogisticsSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.starSystem = options.starSystem;
        this.simClock = options.simClock;

        /** @type {Array<Object>} Активные грузовые ракеты */
        this.rockets = [];
        this._dispatchCooldown = 0;

        this._rocketMesh = null;
        this._plumeMesh = null;

        this._upAxis = new THREE.Vector3(0, 1, 0);
        this._tmpStartUp = new THREE.Vector3();
        this._tmpEndUp = new THREE.Vector3();
        this._tmpP0 = new THREE.Vector3();
        this._tmpP1 = new THREE.Vector3();
        this._tmpP2 = new THREE.Vector3();
        this._tmpP3 = new THREE.Vector3();
        this._tmpPos = new THREE.Vector3();
        this._tmpPrevPos = new THREE.Vector3();
        this._tmpTangent = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
        this._tmpScale = new THREE.Vector3(1, 1, 1);
        this._tmpMatrix = new THREE.Matrix4();
        this._tmpPlumePos = new THREE.Vector3();
    }

    start() {
        const rocketGeo = buildRocketGeometry();
        const rocketMat = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.4,
            metalness: 0.5
        });
        this._rocketMesh = new THREE.InstancedMesh(rocketGeo, rocketMat, MAX_ROCKETS);
        this._rocketMesh.count = 0;
        this._rocketMesh.frustumCulled = false;
        this.transform.add(this._rocketMesh);

        // Плазменный факел двигателя (конус вниз от сопла)
        const plumeGeo = new THREE.ConeGeometry(0.68, 5.2, 8);
        plumeGeo.rotateX(Math.PI);
        plumeGeo.translate(0, -2.5, 0);
        const plumeMat = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false
        });
        this._plumeMesh = new THREE.InstancedMesh(plumeGeo, plumeMat, MAX_ROCKETS);
        this._plumeMesh.count = 0;
        this._plumeMesh.frustumCulled = false;
        this.transform.add(this._plumeMesh);

        if (this.simClock) {
            this.simClock.registerSystem(this);
        }
    }

    tick() {
        const dt = 1.0 / (this.simClock?.tickRate ?? 30);

        this._dispatchCooldown++;
        if (this._dispatchCooldown >= 20) {
            this._dispatchCooldown = 0;
            this._tryDispatchRockets();
        }

        for (let i = this.rockets.length - 1; i >= 0; i--) {
            const r = this.rockets[i];
            const finished = this._stepRocket(r, dt);
            if (finished) {
                if (r.srcBuilding && r.srcBuilding.activeDrones > 0) {
                    r.srcBuilding.activeDrones--;
                }
                this.rockets.splice(i, 1);
            }
        }
    }

    _tryDispatchRockets() {
        if (!this.starSystem || this.rockets.length >= MAX_ROCKETS) return;

        const supplyTowers = [];
        const demandTowers = [];

        for (let p = 0; p < this.starSystem.planets.length; p++) {
            const ctx = this.starSystem.planets[p];
            if (!ctx.buildingManager) continue;
            for (const b of ctx.buildingManager.buildings.values()) {
                if (b.typeId !== 'interplanetary_tower') continue;
                if (b.logisticsMode === 'supply') {
                    supplyTowers.push({ ctx, building: b });
                } else if (b.logisticsMode === 'demand') {
                    demandTowers.push({ ctx, building: b });
                }
            }
        }

        if (supplyTowers.length === 0 || demandTowers.length === 0) return;

        const towerDef = BuildingRegistry.get('interplanetary_tower');
        const maxRockets = towerDef?.maxRockets ?? 2;

        for (let s = 0; s < supplyTowers.length; s++) {
            if (this.rockets.length >= MAX_ROCKETS) break;
            const src = supplyTowers[s];
            const srcB = src.building;

            if (srcB.activeDrones >= maxRockets) continue;
            const sat = src.ctx.powerGrid ? src.ctx.powerGrid.getSatisfactionForBuilding(srcB) : 1.0;
            if (sat < 0.1) continue;

            // Ищем подходящую башню Demand (приоритет — другая планета)
            let chosenDst = null;
            let chosenItem = null;

            for (let pass = 0; pass < 2 && !chosenDst; pass++) {
                const requireOtherPlanet = pass === 0;
                for (let d = 0; d < demandTowers.length; d++) {
                    const dst = demandTowers[d];
                    if (dst.building.id === srcB.id && dst.ctx === src.ctx) continue;
                    if (requireOtherPlanet && dst.ctx === src.ctx) continue;

                    const dstFree = (towerDef?.outputCapacity ?? 800) - dst.building.getTotalOutputCount();
                    if (dstFree < MIN_PAYLOAD) continue;

                    const itemId = this._findMatchingItem(srcB, dst.building);
                    if (itemId) {
                        chosenDst = dst;
                        chosenItem = itemId;
                        break;
                    }
                }
            }

            if (!chosenDst || !chosenItem) continue;

            const available = srcB.outputs.get(chosenItem) ?? 0;
            const dstFree = (towerDef?.outputCapacity ?? 800) - chosenDst.building.getTotalOutputCount();
            const payload = Math.min(MAX_PAYLOAD, available, dstFree);
            if (payload < MIN_PAYLOAD) continue;

            const taken = srcB.extractItem(chosenItem, payload);
            if (taken <= 0) continue;

            srcB.activeDrones++;

            const dx = chosenDst.ctx.spacePos.x - src.ctx.spacePos.x;
            const dy = chosenDst.ctx.spacePos.y - src.ctx.spacePos.y;
            const dz = chosenDst.ctx.spacePos.z - src.ctx.spacePos.z;
            const spaceDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const cruiseDuration = Math.min(60.0, Math.max(10.0, (spaceDist / AU_METERS) * 4.5));

            this.rockets.push({
                srcCtx: src.ctx,
                dstCtx: chosenDst.ctx,
                srcBuilding: srcB,
                dstBuilding: chosenDst.building,
                itemId: chosenItem,
                amount: taken,
                phase: 'launch',
                phaseTime: 0,
                cruiseDuration,
                pos: srcB.worldPos.clone(),
                quat: srcB.quaternion.clone(),
                plumeScale: 1.0
            });
        }
    }

    _findMatchingItem(srcB, dstB) {
        const srcFilter = srcB.logisticsFilterItemId;
        const dstFilter = dstB.logisticsFilterItemId;

        if (srcFilter && dstFilter && srcFilter !== dstFilter) return null;
        const target = srcFilter ?? dstFilter;

        if (target) {
            return (srcB.outputs.get(target) ?? 0) >= MIN_PAYLOAD ? target : null;
        }

        for (const [itemId, count] of srcB.outputs) {
            if (count >= MIN_PAYLOAD) return itemId;
        }
        return null;
    }

    _evalCubicBezier(p0, p1, p2, p3, t, out) {
        const u = 1.0 - t;
        const tt = t * t;
        const uu = u * u;
        const uuu = uu * u;
        const ttt = tt * t;

        out.set(0, 0, 0)
            .addScaledVector(p0, uuu)
            .addScaledVector(p1, 3 * uu * t)
            .addScaledVector(p2, 3 * u * tt)
            .addScaledVector(p3, ttt);
        return out;
    }

    _stepRocket(r, dt) {
        r.phaseTime += dt;

        const srcCenter = r.srcCtx.planetObj.transform.position;
        const dstCenter = r.dstCtx.planetObj.transform.position;

        this._tmpStartUp.subVectors(r.srcBuilding.worldPos, srcCenter).normalize();
        this._tmpEndUp.subVectors(r.dstBuilding.worldPos, dstCenter).normalize();

        // Орбитальные точки над стартовым и целевым космопортами
        this._tmpP0.copy(r.srcBuilding.worldPos).addScaledVector(this._tmpStartUp, ORBIT_CLEARANCE);
        this._tmpP3.copy(r.dstBuilding.worldPos).addScaledVector(this._tmpEndUp, ORBIT_CLEARANCE);

        if (r.phase === 'launch') {
            const t = Math.min(1.0, r.phaseTime / LAUNCH_DURATION);
            const ease = t * t; // плавное ускорение при старте
            const alt = 2.0 + (ORBIT_CLEARANCE - 2.0) * ease;
            r.pos.copy(r.srcBuilding.worldPos).addScaledVector(this._tmpStartUp, alt);
            r.quat.setFromUnitVectors(this._upAxis, this._tmpStartUp);
            r.plumeScale = 1.15 + Math.sin(r.phaseTime * 28.0) * 0.18;

            if (t >= 1.0) {
                r.phase = 'cruise';
                r.phaseTime = 0;
            }
            return false;
        }

        if (r.phase === 'cruise') {
            const t = Math.min(1.0, r.phaseTime / r.cruiseDuration);
            const smoothT = t * t * (3.0 - 2.0 * t);

            const span = this._tmpP0.distanceTo(this._tmpP3);
            const arcLift = Math.min(2600, span * 0.35 + 450);

            this._tmpP1.copy(this._tmpP0).addScaledVector(this._tmpStartUp, arcLift);
            this._tmpP2.copy(this._tmpP3).addScaledVector(this._tmpEndUp, arcLift);

            this._tmpPrevPos.copy(r.pos);
            this._evalCubicBezier(this._tmpP0, this._tmpP1, this._tmpP2, this._tmpP3, smoothT, r.pos);

            this._tmpTangent.subVectors(r.pos, this._tmpPrevPos);
            if (this._tmpTangent.lengthSq() > 1e-6) {
                this._tmpTangent.normalize();
                r.quat.setFromUnitVectors(this._upAxis, this._tmpTangent);
            }
            r.plumeScale = 0.85 + Math.sin(r.phaseTime * 22.0) * 0.12;

            if (t >= 1.0) {
                r.phase = 'landing';
                r.phaseTime = 0;
            }
            return false;
        }

        if (r.phase === 'landing') {
            const t = Math.min(1.0, r.phaseTime / LANDING_DURATION);
            const ease = 1.0 - (1.0 - t) * (1.0 - t); // плавное торможение при посадке
            const alt = ORBIT_CLEARANCE * (1.0 - ease) + 2.0 * ease;
            r.pos.copy(r.dstBuilding.worldPos).addScaledVector(this._tmpEndUp, alt);
            r.quat.setFromUnitVectors(this._upAxis, this._tmpEndUp);
            r.plumeScale = (1.0 - t * 0.7) * (1.0 + Math.sin(r.phaseTime * 30.0) * 0.15);

            if (t >= 1.0) {
                // Разгрузка в целевой космопорт (автоматически уйдёт на конвейеры планеты назначения)
                if (r.dstBuilding) {
                    r.dstBuilding.insertItem(r.itemId, r.amount);
                }
                return true;
            }
            return false;
        }

        return true;
    }

    update() {
        if (!this._rocketMesh || !this._plumeMesh) return;

        const count = Math.min(this.rockets.length, MAX_ROCKETS);
        for (let i = 0; i < count; i++) {
            const r = this.rockets[i];
            this._tmpScale.set(1, 1, 1);
            this._tmpMatrix.compose(r.pos, r.quat, this._tmpScale);
            this._rocketMesh.setMatrixAt(i, this._tmpMatrix);

            this._tmpScale.set(1.0, Math.max(0.15, r.plumeScale), 1.0);
            this._tmpMatrix.compose(r.pos, r.quat, this._tmpScale);
            this._plumeMesh.setMatrixAt(i, this._tmpMatrix);
        }

        this._rocketMesh.count = count;
        this._plumeMesh.count = count;
        if (count > 0) {
            this._rocketMesh.instanceMatrix.needsUpdate = true;
            this._plumeMesh.instanceMatrix.needsUpdate = true;
        }
    }
}
