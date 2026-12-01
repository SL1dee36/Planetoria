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
        powerDemand: 180,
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
        color: 0x3b82f6,
        size: [2.5, 2.3, 2.5],
        colliderRadius: 1.35,
        colliderHeight: 2.3,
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
        size: [2.3, 2.0, 2.3],
        colliderRadius: 1.25,
        colliderHeight: 2.1,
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
        size: [1.5, 0.45, 3.0],
        colliderRadius: 0,
        colliderHeight: 0.45,
        powerDemand: 0
    },
    inserter: {
        id: 'inserter',
        name: 'Сортировщик',
        hotkey: 'Digit6',
        slotIndex: 6,
        requiresDeposit: false,
        color: 0x10b981,
        size: [1.1, 1.4, 2.0],
        colliderRadius: 0.55,
        colliderHeight: 1.4,
        powerDemand: 30,
        transferIntervalTicks: 20 // 1.5 предмета/сек при 100% энергии
    },
    solar_panel: {
        id: 'solar_panel',
        name: 'Солн. панель',
        hotkey: 'Digit7',
        slotIndex: 7,
        requiresDeposit: false,
        color: 0x0ea5e9,
        size: [2.4, 1.8, 2.4],
        colliderRadius: 1.2,
        colliderHeight: 1.6,
        powerOutput: 360, // кВт на пике освещённости
        powerDemand: 0
    },
    power_pole: {
        id: 'power_pole',
        name: 'ЛЭП',
        hotkey: 'Digit8',
        slotIndex: 8,
        requiresDeposit: false,
        color: 0xeab308,
        size: [0.8, 5.2, 0.8],
        colliderRadius: 0.45,
        colliderHeight: 5.0,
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
        size: [3.1, 4.6, 3.1],
        colliderRadius: 1.6,
        colliderHeight: 4.5,
        powerDemand: 400,
        outputCapacity: 400,
        maxDrones: 4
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
    'logistics_station'
];

export class BuildingRegistry {
    static get(typeId) {
        return BUILDINGS[typeId] ?? null;
    }

    static getAll() {
        return Object.values(BUILDINGS);
    }
}
