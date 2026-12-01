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
        size: [2.8, 4.6, 2.8],
        colliderRadius: 1.4,
        colliderHeight: 4.6,
        powerDemand: 180,
        extractIntervalTicks: 30,
        outputCapacity: 50
    },
    smelter: {
        id: 'smelter',
        name: 'Плавильня',
        hotkey: 'Digit2',
        slotIndex: 2,
        requiresDeposit: false,
        color: 0xea580c,
        size: [2.75, 5.4, 2.85],
        colliderRadius: 1.4,
        colliderHeight: 5.2,
        powerDemand: 240,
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
        color: 0x2563eb,
        size: [2.9, 3.8, 2.9],
        colliderRadius: 1.45,
        colliderHeight: 3.8,
        powerDemand: 320,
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
        size: [2.8, 3.2, 2.8],
        colliderRadius: 1.4,
        colliderHeight: 3.2,
        powerDemand: 0,
        outputCapacity: 200
    },
    conveyor: {
        id: 'conveyor',
        name: 'Конвейер',
        hotkey: 'Digit5',
        slotIndex: 5,
        requiresDeposit: false,
        color: 0x1e293b,
        size: [1.45, 0.7, 3.16],
        colliderRadius: 0,
        colliderHeight: 0.7,
        powerDemand: 0
    },
    inserter: {
        id: 'inserter',
        name: 'Сортировщик',
        hotkey: 'Digit6',
        slotIndex: 6,
        requiresDeposit: false,
        color: 0x10b981,
        size: [1.1, 1.5, 2.2],
        colliderRadius: 0.55,
        colliderHeight: 1.5,
        powerDemand: 30,
        transferIntervalTicks: 20
    },
    solar_panel: {
        id: 'solar_panel',
        name: 'Солн. панель',
        hotkey: 'Digit7',
        slotIndex: 7,
        requiresDeposit: false,
        color: 0x0ea5e9,
        size: [2.8, 2.6, 2.8],
        colliderRadius: 1.3,
        colliderHeight: 2.4,
        powerOutput: 360,
        powerDemand: 0
    },
    power_pole: {
        id: 'power_pole',
        name: 'ЛЭП',
        hotkey: 'Digit8',
        slotIndex: 8,
        requiresDeposit: false,
        color: 0xeab308,
        size: [1.15, 8.5, 1.15],
        colliderRadius: 0.55,
        colliderHeight: 8.5,
        powerDemand: 0,
        coverageRadius: 20.0,
        linkRadius: 28.0
    },
    logistics_station: {
        id: 'logistics_station',
        name: 'Дрон-башня',
        hotkey: 'Digit9',
        slotIndex: 9,
        requiresDeposit: false,
        color: 0x8b5cf6,
        size: [3.0, 10.5, 3.0],
        colliderRadius: 1.65,
        colliderHeight: 10.5,
        powerDemand: 400,
        outputCapacity: 400,
        maxDrones: 4
    },
    interplanetary_tower: {
        id: 'interplanetary_tower',
        name: 'Космопорт',
        hotkey: 'Digit0',
        slotIndex: 10,
        requiresDeposit: false,
        color: 0x06b6d4,
        size: [3.2, 13.5, 3.2],
        colliderRadius: 1.8,
        colliderHeight: 13.5,
        powerDemand: 600,
        outputCapacity: 800,
        maxRockets: 2
    }
};

export const HOTBAR_BUILDINGS = [
    'miner',
    'smelter',
    'assembler',
    'storage',
    'conveyor',
    'inserter',
    'solar_panel',
    'power_pole',
    'logistics_station',
    'interplanetary_tower'
];

export class BuildingRegistry {
    static get(typeId) {
        return BUILDINGS[typeId] ?? null;
    }

    static getAll() {
        return Object.values(BUILDINGS);
    }
}
