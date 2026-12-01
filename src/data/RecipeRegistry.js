// src/data/RecipeRegistry.js
// Реестр производственных рецептов для плавилен и сборщиков.

export const RECIPES = {
    smelt_iron: {
        id: 'smelt_iron',
        name: 'Выплавка железа',
        machineType: 'smelter',
        durationTicks: 30, // 1.0 сек при 30 TPS
        inputs: [{ itemId: 'iron_ore', count: 1 }],
        outputs: [{ itemId: 'iron_ingot', count: 1 }]
    },
    smelt_copper: {
        id: 'smelt_copper',
        name: 'Выплавка меди',
        machineType: 'smelter',
        durationTicks: 30,
        inputs: [{ itemId: 'copper_ore', count: 1 }],
        outputs: [{ itemId: 'copper_ingot', count: 1 }]
    },
    craft_gear: {
        id: 'craft_gear',
        name: 'Железная шестерня',
        machineType: 'assembler',
        durationTicks: 20, // ~0.67 сек
        inputs: [{ itemId: 'iron_ingot', count: 2 }],
        outputs: [{ itemId: 'iron_gear', count: 1 }]
    },
    craft_circuit: {
        id: 'craft_circuit',
        name: 'Микросхема',
        machineType: 'assembler',
        durationTicks: 45, // 1.5 сек
        inputs: [
            { itemId: 'iron_ingot', count: 2 },
            { itemId: 'copper_ingot', count: 2 }
        ],
        outputs: [{ itemId: 'circuit_board', count: 1 }]
    }
};

export class RecipeRegistry {
    static get(recipeId) {
        return RECIPES[recipeId] ?? null;
    }

    static getByMachineType(machineType) {
        return Object.values(RECIPES).filter((r) => r.machineType === machineType);
    }

    static getAll() {
        return Object.values(RECIPES);
    }
}
