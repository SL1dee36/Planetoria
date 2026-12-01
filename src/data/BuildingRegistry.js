// src/data/BuildingRegistry.js
// Реестр типов построек фабрики (Data-Driven).

export const BUILDINGS = {
    miner: {
        id: 'miner',
        name: 'Бур',
        hotkey: 'Digit1',
        slotIndex: 1,
        requiresDeposit: true,
        color: 0xf59e0b,
        size: [2.3, 2.5, 2.3],
        colliderRadius: 1.25,
        colliderHeight: 2.5,
        extractIntervalTicks: 30, // 1 единица в секунду при 30 TPS
        outputCapacity: 50
    },
    smelter: {
        id: 'smelter',
        name: 'Плавильня',
        hotkey: 'Digit2',
        slotIndex: 2,
        requiresDeposit: false,
        color: 0xef4444,
        size: [2.4, 3.2, 2.4],
        colliderRadius: 1.3,
        colliderHeight: 3.0,
        defaultRecipeId: 'smelt_iron',
        inputCapacity: 20,
        outputCapacity: 50
    },
    assembler: {
        id: 'assembler',
        name: 'Сборщик',
        hotkey: 'Digit3',
        slotIndex: 3,
        requiresDeposit: false,
        color: 0x3b82f6,
        size: [2.5, 2.3, 2.5],
        colliderRadius: 1.35,
        colliderHeight: 2.3,
        defaultRecipeId: 'craft_gear',
        inputCapacity: 20,
        outputCapacity: 50
    },
    storage: {
        id: 'storage',
        name: 'Склад',
        hotkey: 'Digit4',
        slotIndex: 4,
        requiresDeposit: false,
        color: 0x64748b,
        size: [2.3, 2.0, 2.3],
        colliderRadius: 1.25,
        colliderHeight: 2.1,
        outputCapacity: 200
    },
    conveyor: {
        id: 'conveyor',
        name: 'Конвейер',
        hotkey: 'Digit5',
        slotIndex: 5,
        requiresDeposit: false,
        color: 0x1e293b,
        size: [1.5, 0.45, 3.0],
        colliderRadius: 0, // По конвейеру можно ходить
        colliderHeight: 0.45
    }
};

export const HOTBAR_BUILDINGS = ['miner', 'smelter', 'assembler', 'storage', 'conveyor'];

export class BuildingRegistry {
    static get(typeId) {
        return BUILDINGS[typeId] ?? null;
    }

    static getAll() {
        return Object.values(BUILDINGS);
    }
}
