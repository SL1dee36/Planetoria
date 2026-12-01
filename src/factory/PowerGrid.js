// src/factory/PowerGrid.js
// Планетарная энергосеть: граф связности ЛЭП на сфере, солнечные панели с учётом
// освещённости стороны планеты, расчёт satisfaction и рендер проводов.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';

export class PowerGrid extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet;
        this.buildingManager = options.buildingManager;
        this.simClock = options.simClock;
        this.sunDir = (options.sunDir ?? new THREE.Vector3(0.65, 0.55, 0.52)).clone().normalize();
        this.isActivePlanet = options.isActivePlanet ?? true;

        this.poleLinkRadius = options.poleLinkRadius ?? 28.0;
        this.coverageRadius = options.coverageRadius ?? 20.0;

        /** @type {Map<number, number>} building.id -> subnetIndex */
        this._buildingToSubnet = new Map();
        /** @type {Array<{ poles: Array, generators: Array, consumers: Array, supply: number, demand: number, satisfaction: number }>} */
        this.subnets = [];

        this._topologyDirty = true;
        this._wireMesh = null;
        this._hudEl = null;

        this._tmpNormal = new THREE.Vector3();
        this._tmpUpA = new THREE.Vector3();
        this._tmpUpB = new THREE.Vector3();
        this._tmpPosA = new THREE.Vector3();
        this._tmpPosB = new THREE.Vector3();
    }

    start() {
        this._hudEl = document.getElementById('debug-power');

        const wireGeo = new THREE.BufferGeometry();
        const wireMat = new THREE.LineBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.75
        });
        this._wireMesh = new THREE.LineSegments(wireGeo, wireMat);
        this._wireMesh.frustumCulled = false;
        this.transform.add(this._wireMesh);

        if (this.simClock) {
            this.simClock.registerSystem(this);
        }
    }

    markDirty() {
        this._topologyDirty = true;
    }

    /**
     * Возвращает коэффициент запитки [0..1] для постройки. Если ЛЭП нет рядом — 0.
     */
    getSatisfactionForBuilding(building) {
        const subnetIdx = this._buildingToSubnet.get(building.id);
        if (subnetIdx === undefined) return 0;
        return this.subnets[subnetIdx]?.satisfaction ?? 0;
    }

    /**
     * Возвращает данные подсети для инспектора.
     */
    getSubnetInfo(building) {
        const subnetIdx = this._buildingToSubnet.get(building.id);
        if (subnetIdx === undefined) return null;
        return this.subnets[subnetIdx] ?? null;
    }

    tick() {
        if (this._topologyDirty) {
            this._rebuildTopology();
            this._topologyDirty = false;
        }

        let totalSupplyAll = 0;
        let totalDemandAll = 0;

        for (let i = 0; i < this.subnets.length; i++) {
            const net = this.subnets[i];
            let supply = 0;
            let demand = 0;

            for (let g = 0; g < net.generators.length; g++) {
                const gen = net.generators[g];
                const def = BuildingRegistry.get(gen.typeId);
                if (!def?.powerOutput) continue;

                // Освещённость солнечной панели по косинусу угла между нормалью сферы и направлением на Солнце
                this._tmpNormal.subVectors(gen.worldPos, this.planet.transform.position).normalize();
                const sunFactor = Math.max(0, this._tmpNormal.dot(this.sunDir));
                supply += def.powerOutput * sunFactor * (this.planet.solarMultiplier ?? 1.0);
            }

            for (let c = 0; c < net.consumers.length; c++) {
                const cons = net.consumers[c];
                const def = BuildingRegistry.get(cons.typeId);
                if (def?.powerDemand) {
                    demand += def.powerDemand;
                }
            }

            net.supply = supply;
            net.demand = demand;
            net.satisfaction = demand > 0 ? Math.min(1.0, supply / demand) : (supply > 0 ? 1.0 : 0.0);

            totalSupplyAll += supply;
            totalDemandAll += demand;
        }

        if (this._hudEl && this.isActivePlanet) {
            const pct = totalDemandAll > 0
                ? Math.round(Math.min(1, totalSupplyAll / totalDemandAll) * 100)
                : (totalSupplyAll > 0 ? 100 : 0);
            this._hudEl.textContent =
                `Энергия: ${Math.round(totalSupplyAll)} / ${Math.round(totalDemandAll)} кВт (Запитка: ${pct}%)`;
        }
    }

    _rebuildTopology() {
        const buildings = this.buildingManager.buildings;
        const poles = [];
        const generators = [];
        const consumers = [];

        for (const b of buildings.values()) {
            const def = BuildingRegistry.get(b.typeId);
            if (!def) continue;
            if (b.typeId === 'power_pole') poles.push(b);
            else if (def.powerOutput > 0) generators.push(b);
            else if (def.powerDemand > 0) consumers.push(b);
        }

        this._buildingToSubnet.clear();
        this.subnets = [];

        // 1. Кластеризация ЛЭП в подсети (BFS) и сбор вершин проводов
        const visited = new Set();
        const linkDistSq = this.poleLinkRadius * this.poleLinkRadius;
        const wirePositions = [];

        for (let i = 0; i < poles.length; i++) {
            const startPole = poles[i];
            if (visited.has(startPole.id)) continue;

            const subnetIdx = this.subnets.length;
            const net = {
                poles: [],
                generators: [],
                consumers: [],
                supply: 0,
                demand: 0,
                satisfaction: 0
            };

            const queue = [startPole];
            visited.add(startPole.id);

            while (queue.length > 0) {
                const curr = queue.shift();
                net.poles.push(curr);
                this._buildingToSubnet.set(curr.id, subnetIdx);

                for (let j = 0; j < poles.length; j++) {
                    const other = poles[j];
                    const dSq = curr.worldPos.distanceToSquared(other.worldPos);
                    if (dSq <= linkDistSq && curr.id !== other.id) {
                        // Добавляем провод только один раз (curr.id < other.id)
                        if (curr.id < other.id) {
                            this._tmpUpA.set(0, 1, 0).applyQuaternion(curr.quaternion);
                            this._tmpUpB.set(0, 1, 0).applyQuaternion(other.quaternion);
                            this._tmpPosA.copy(curr.worldPos).addScaledVector(this._tmpUpA, 8.1);
                            this._tmpPosB.copy(other.worldPos).addScaledVector(this._tmpUpB, 8.1);
                            wirePositions.push(
                                this._tmpPosA.x, this._tmpPosA.y, this._tmpPosA.z,
                                this._tmpPosB.x, this._tmpPosB.y, this._tmpPosB.z
                            );
                        }
                        if (!visited.has(other.id)) {
                            visited.add(other.id);
                            queue.push(other);
                        }
                    }
                }
            }

            this.subnets.push(net);
        }

        // 2. Подключение генераторов и потребителей к ближайшей ЛЭП в радиусе coverageRadius
        const covDistSq = this.coverageRadius * this.coverageRadius;
        const attachList = (list, targetField) => {
            for (let i = 0; i < list.length; i++) {
                const b = list[i];
                let bestSubnet = -1;
                let bestDistSq = covDistSq;

                for (let p = 0; p < poles.length; p++) {
                    const pole = poles[p];
                    const dSq = b.worldPos.distanceToSquared(pole.worldPos);
                    if (dSq <= bestDistSq) {
                        bestDistSq = dSq;
                        bestSubnet = this._buildingToSubnet.get(pole.id);
                    }
                }

                if (bestSubnet !== -1) {
                    this._buildingToSubnet.set(b.id, bestSubnet);
                    this.subnets[bestSubnet][targetField].push(b);
                }
            }
        };

        attachList(generators, 'generators');
        attachList(consumers, 'consumers');

        // 3. Обновляем геометрию проводов ЛЭП
        this._wireMesh.geometry.dispose();
        const nextGeo = new THREE.BufferGeometry();
        nextGeo.setAttribute('position', new THREE.Float32BufferAttribute(wirePositions, 3));
        this._wireMesh.geometry = nextGeo;
    }
}
