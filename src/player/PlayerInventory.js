// src/player/PlayerInventory.js
// Инвентарь игрока для хранения добытых и скрафченных ресурсов.

import { ItemRegistry } from '../data/ItemRegistry.js';

export class PlayerInventory {
    constructor() {
        /** @type {Map<string, number>} */
        this.items = new Map();
    }

    add(itemId, count = 1) {
        if (count <= 0) return;
        this.items.set(itemId, (this.items.get(itemId) ?? 0) + count);
    }

    remove(itemId, count = 1) {
        const cur = this.items.get(itemId) ?? 0;
        if (cur <= 0) return 0;

        const taken = Math.min(cur, count);
        const next = cur - taken;
        if (next <= 0) this.items.delete(itemId);
        else this.items.set(itemId, next);
        return taken;
    }

    getCount(itemId) {
        return this.items.get(itemId) ?? 0;
    }

    formatSummary() {
        if (this.items.size === 0) return 'пусто';
        const parts = [];
        for (const [itemId, count] of this.items) {
            const def = ItemRegistry.get(itemId);
            parts.push(`${def ? def.name : itemId}: ${count}`);
        }
        return parts.join(' | ');
    }
}
