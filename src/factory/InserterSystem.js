// src/factory/InserterSystem.js
// Логика сортировщиков (манипуляторов): перегрузка предметов между конвейерами
// и производственными зданиями (из +Z в -Z) с учётом энергосети и фильтра.

import { Component } from '../../kernel/lumina/index.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';

const DIR_OFFSETS = [
    [ 0,  1],
    [ 1,  0],
    [ 0, -1],
    [-1,  0]
];

export class InserterSystem extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.grid = options.grid;
        this.buildingManager = options.buildingManager;
        this.powerGrid = options.powerGrid;
        this.simClock = options.simClock;
    }

    start() {
        if (this.simClock) {
            this.simClock.registerSystem(this);
        }
    }

    tick() {
        const def = BuildingRegistry.get('inserter');
        const interval = def?.transferIntervalTicks ?? 20;
        const buildings = this.buildingManager.buildings;

        for (const ins of buildings.values()) {
            if (ins.typeId !== 'inserter') continue;

            const sat = this.powerGrid ? this.powerGrid.getSatisfactionForBuilding(ins) : 1.0;
            ins.powerSatisfaction = sat;
            ins.isPowered = sat > 0.001;

            if (!ins.isPowered) {
                ins.isWorking = false;
                continue;
            }

            const rot = ins.rotationIndex & 3;
            const [fDu, fDv] = DIR_OFFSETS[rot];
            const [bDu, bDv] = DIR_OFFSETS[(rot + 2) & 3];

            const backCell = this.grid.getNeighbor(ins.faceId, ins.u, ins.v, bDu, bDv);
            const frontCell = this.grid.getNeighbor(ins.faceId, ins.u, ins.v, fDu, fDv);

            const source = buildings.get(backCell.cellId);
            const target = buildings.get(frontCell.cellId);

            if (!source || !target) {
                ins.isWorking = false;
                continue;
            }

            ins.isWorking = true;
            ins.progressTicks += sat;

            if (ins.progressTicks >= interval) {
                if (this._tryTransfer(ins, source, target)) {
                    ins.progressTicks -= interval;
                } else {
                    ins.progressTicks = interval; // Готов к мгновенной передаче, когда освободится место
                }
            }
        }
    }

    _tryTransfer(inserter, source, target) {
        const filter = inserter.filterItemId;

        // 1. Источник — конвейер
        if (source.typeId === 'conveyor') {
            if (!source.beltItems || source.beltItems.length === 0) return false;

            let pickIdx = -1;
            for (let i = 0; i < source.beltItems.length; i++) {
                if (!filter || source.beltItems[i].itemId === filter) {
                    pickIdx = i;
                    break;
                }
            }
            if (pickIdx === -1) return false;

            const itemId = source.beltItems[pickIdx].itemId;
            if (!this._pushToTarget(target, itemId)) return false;

            source.beltItems.splice(pickIdx, 1);
            return true;
        }

        // 2. Источник — здание / склад (outputs)
        if (source.outputs && source.outputs.size > 0) {
            for (const [itemId, count] of source.outputs) {
                if (count <= 0) continue;
                if (filter && itemId !== filter) continue;

                if (this._pushToTarget(target, itemId)) {
                    source.extractItem(itemId, 1);
                    return true;
                }
            }
        }

        return false;
    }

    _pushToTarget(target, itemId) {
        if (target.typeId === 'conveyor') {
            if (!target.beltItems) target.beltItems = [];
            if (target.beltItems.length >= 3) return false;
            if (target.beltItems.length > 0 && target.beltItems[target.beltItems.length - 1].progress < 0.33) {
                return false;
            }
            target.beltItems.push({ itemId, progress: 0.2 });
            return true;
        }

        if (
            target.typeId === 'smelter' ||
            target.typeId === 'assembler' ||
            target.typeId === 'storage' ||
            target.typeId === 'logistics_station'
        ) {
            return target.insertItem(itemId, 1) > 0;
        }

        return false;
    }
}
