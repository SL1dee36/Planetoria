// src/factory/BuildingInstance.js
// Логическая сущность производственного здания (без привязки к GameObject и FPS).

import { BuildingRegistry } from '../data/BuildingRegistry.js';
import { RecipeRegistry } from '../data/RecipeRegistry.js';

export class BuildingInstance {
    /**
     * @param {Object} params
     */
    constructor({ id, typeId, cellId, faceId, u, v, rotationIndex, worldPos, quaternion }) {
        this.id = id;
        this.typeId = typeId;
        this.cellId = cellId;
        this.faceId = faceId;
        this.u = u;
        this.v = v;
        this.rotationIndex = rotationIndex;
        this.worldPos = worldPos;
        this.quaternion = quaternion;

        const def = BuildingRegistry.get(typeId);
        this.recipeId = def?.defaultRecipeId ?? null;
        this.progressTicks = 0;
        this.isWorking = false;
        this.powerSatisfaction = 1.0;
        this.isPowered = true;
        this.filterItemId = null; // Опциональный фильтр для сортировщика
        this.logisticsMode = 'supply'; // 'supply' | 'demand' | 'storage'
        this.logisticsFilterItemId = null; // Предмет для башни дронов
        this.activeDrones = 0;

        /** @type {Map<string, number>} */
        this.inputs = new Map();
        /** @type {Map<string, number>} */
        this.outputs = new Map();
    }

    /**
     * Один логический тик симуляции (30 TPS).
     * @param {{ resourceField: ResourceField, powerSatisfaction?: number }} context
     */
    tick(context) {
        const def = BuildingRegistry.get(this.typeId);
        if (!def) return;

        const sat = context.powerSatisfaction ?? 1.0;
        this.powerSatisfaction = sat;
        this.isPowered = sat > 0.001;

        if (this.typeId === 'miner') {
            this._tickMiner(def, context.resourceField, sat);
        } else if (this.typeId === 'smelter' || this.typeId === 'assembler') {
            this._tickCrafter(def, sat);
        }
    }

    _tickMiner(def, resourceField, sat) {
        const deposit = resourceField.getDepositAt(this.cellId);
        if (!deposit || deposit.amount <= 0) {
            this.isWorking = false;
            return;
        }

        const currentOut = this.outputs.get(deposit.itemId) ?? 0;
        if (currentOut >= def.outputCapacity) {
            this.isWorking = false;
            return;
        }

        if (sat <= 0.001) {
            this.isWorking = false;
            return;
        }

        this.isWorking = true;
        this.progressTicks += sat;

        if (this.progressTicks >= def.extractIntervalTicks) {
            this.progressTicks -= def.extractIntervalTicks;
            const extracted = resourceField.extractFrom(this.cellId, 1);
            if (extracted > 0) {
                this.outputs.set(deposit.itemId, currentOut + extracted);
            }
        }
    }

    _tickCrafter(def, sat) {
        const recipe = this.recipeId ? RecipeRegistry.get(this.recipeId) : null;
        if (!recipe) {
            this.isWorking = false;
            return;
        }

        // Проверяем наличие всех входных ингредиентов и свободного места на выходе
        for (let i = 0; i < recipe.inputs.length; i++) {
            const req = recipe.inputs[i];
            if ((this.inputs.get(req.itemId) ?? 0) < req.count) {
                this.isWorking = false;
                return;
            }
        }

        for (let i = 0; i < recipe.outputs.length; i++) {
            const out = recipe.outputs[i];
            if ((this.outputs.get(out.itemId) ?? 0) + out.count > def.outputCapacity) {
                this.isWorking = false;
                return;
            }
        }

        if (sat <= 0.001) {
            this.isWorking = false;
            return;
        }

        this.isWorking = true;
        this.progressTicks += sat;

        if (this.progressTicks >= recipe.durationTicks) {
            this.progressTicks -= recipe.durationTicks;

            for (let i = 0; i < recipe.inputs.length; i++) {
                const req = recipe.inputs[i];
                const cur = this.inputs.get(req.itemId) ?? 0;
                const next = cur - req.count;
                if (next <= 0) this.inputs.delete(req.itemId);
                else this.inputs.set(req.itemId, next);
            }

            for (let i = 0; i < recipe.outputs.length; i++) {
                const out = recipe.outputs[i];
                this.outputs.set(out.itemId, (this.outputs.get(out.itemId) ?? 0) + out.count);
            }
        }
    }

    /**
     * Переключает рецепт на следующий доступный для данного типа машины.
     */
    cycleRecipe() {
        const list = RecipeRegistry.getByMachineType(this.typeId);
        if (list.length === 0) return null;

        const idx = list.findIndex((r) => r.id === this.recipeId);
        const next = list[(idx + 1) % list.length];
        this.recipeId = next.id;
        this.progressTicks = 0;
        return next;
    }

    /**
     * Загружает предмет во входной буфер (или в склад). Возвращает фактически принятое количество.
     */
    insertItem(itemId, count = 1) {
        const def = BuildingRegistry.get(this.typeId);
        if (!def) return 0;

        if (this.typeId === 'storage' || this.typeId === 'logistics_station' || this.typeId === 'interplanetary_tower') {
            const total = this.getTotalOutputCount();
            const space = def.outputCapacity - total;
            const accepted = Math.min(space, count);
            if (accepted > 0) {
                this.outputs.set(itemId, (this.outputs.get(itemId) ?? 0) + accepted);
            }
            return accepted;
        }

        const cap = def.inputCapacity ?? 0;
        if (cap <= 0) return 0;

        const current = this.inputs.get(itemId) ?? 0;
        const accepted = Math.min(cap - current, count);
        if (accepted > 0) {
            this.inputs.set(itemId, current + accepted);
        }
        return accepted;
    }

    /**
     * Забирает предмет из выходного буфера. Возвращает фактически извлечённое количество.
     */
    extractItem(itemId, maxCount = 1) {
        const cur = this.outputs.get(itemId) ?? 0;
        if (cur <= 0) return 0;

        const taken = Math.min(cur, maxCount);
        const next = cur - taken;
        if (next <= 0) this.outputs.delete(itemId);
        else this.outputs.set(itemId, next);
        return taken;
    }

    getTotalOutputCount() {
        let sum = 0;
        for (const v of this.outputs.values()) sum += v;
        return sum;
    }

    getProgressPercent() {
        const def = BuildingRegistry.get(this.typeId);
        if (!def) return 0;
        if (this.typeId === 'miner') {
            return Math.round((this.progressTicks / def.extractIntervalTicks) * 100);
        }
        const recipe = this.recipeId ? RecipeRegistry.get(this.recipeId) : null;
        if (!recipe) return 0;
        return Math.round((this.progressTicks / recipe.durationTicks) * 100);
    }
}
