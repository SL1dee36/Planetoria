// src/data/ItemRegistry.js
// Реестр всех предметов и ресурсов игры (Data-Driven).

export const ITEMS = {
    iron_ore: {
        id: 'iron_ore',
        name: 'Железная руда',
        color: 0x6b8cae,
        stackSize: 100,
        isRawResource: true
    },
    copper_ore: {
        id: 'copper_ore',
        name: 'Медная руда',
        color: 0xd97736,
        stackSize: 100,
        isRawResource: true
    },
    coal: {
        id: 'coal',
        name: 'Уголь',
        color: 0x2a2f38,
        stackSize: 100,
        isRawResource: true,
        fuelValue: 2.7
    },
    stone: {
        id: 'stone',
        name: 'Камень',
        color: 0x8b8d8f,
        stackSize: 100,
        isRawResource: true
    },
    iron_ingot: {
        id: 'iron_ingot',
        name: 'Железный слиток',
        color: 0xcbd5e1,
        stackSize: 100,
        isRawResource: false
    },
    copper_ingot: {
        id: 'copper_ingot',
        name: 'Медный слиток',
        color: 0xf59e0b,
        stackSize: 100,
        isRawResource: false
    },
    iron_gear: {
        id: 'iron_gear',
        name: 'Шестерня',
        color: 0x94a3b8,
        stackSize: 100,
        isRawResource: false
    },
    circuit_board: {
        id: 'circuit_board',
        name: 'Микросхема',
        color: 0x10b981,
        stackSize: 200,
        isRawResource: false
    }
};

export class ItemRegistry {
    static get(itemId) {
        return ITEMS[itemId] ?? null;
    }

    static getAll() {
        return Object.values(ITEMS);
    }

    static exists(itemId) {
        return Object.prototype.hasOwnProperty.call(ITEMS, itemId);
    }
}
