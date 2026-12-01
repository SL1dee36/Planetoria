// src/ui/InventoryUI.js
// Графический интерфейс инвентаря игрока и инспектора зданий в стиле Satisfactory.
// Tab — инвентарь игрока (24 слота); E при наведении на здание — инвентарь + инспектор здания.
// Поддерживает ЛКМ (взять/положить), ПКМ (взять половину / положить 1) и Shift+ЛКМ (быстрый перенос).

import { ItemRegistry } from '../data/ItemRegistry.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';
import { RecipeRegistry } from '../data/RecipeRegistry.js';

const PLAYER_SLOTS = 24;
const STORAGE_SLOTS = 16;

export class InventoryUI {
    /**
     * @param {Engine} engine
     * @param {PlayerInventory} inventory
     */
    constructor(engine, inventory, powerGrid = null) {
        this.engine = engine;
        this.inventory = inventory;
        this.powerGrid = powerGrid;

        this.isOpen = false;
        this.inspectedBuilding = null;

        /** @type {{ itemId: string, count: number } | null} */
        this.heldItem = null;

        this._root = null;
        this._playerGrid = null;
        this._buildingPanel = null;
        this._heldEl = null;
        this._refreshTimer = null;

        this._buildDOM();
        this._bindGlobalEvents();
    }

    _buildDOM() {
        const root = document.createElement('div');
        root.id = 'planetoria-inventory-ui';
        root.style.cssText = [
            'position: fixed',
            'inset: 0',
            'background: rgba(6, 10, 18, 0.72)',
            'backdrop-filter: blur(6px)',
            'display: none',
            'align-items: center',
            'justify-content: center',
            'z-index: 5000',
            'font-family: "Segoe UI", system-ui, sans-serif',
            'color: #e2e8f0'
        ].join(';');

        const modal = document.createElement('div');
        modal.style.cssText = [
            'display: flex',
            'gap: 20px',
            'background: #131922',
            'border: 1px solid #f59e0b',
            'border-top: 3px solid #f59e0b',
            'border-radius: 6px',
            'padding: 18px',
            'box-shadow: 0 24px 60px rgba(0,0,0,0.75)',
            'position: relative'
        ].join(';');

        // Кнопка закрытия
        const closeBtn = document.createElement('button');
        closeBtn.textContent = '×';
        closeBtn.title = 'Закрыть (Tab / E)';
        closeBtn.style.cssText = [
            'position: absolute',
            'top: 8px',
            'right: 10px',
            'background: transparent',
            'border: none',
            'color: #94a3b8',
            'font-size: 20px',
            'cursor: pointer',
            'line-height: 1'
        ].join(';');
        closeBtn.addEventListener('click', () => this.close());
        modal.appendChild(closeBtn);

        // Левая панель: Инвентарь игрока (6x4)
        const playerCol = document.createElement('div');
        playerCol.style.cssText = 'display: flex; flex-direction: column; gap: 10px;';

        const playerHeader = document.createElement('div');
        playerHeader.style.cssText = 'display: flex; flex-direction: column; gap: 2px; border-bottom: 1px solid #263142; padding-bottom: 8px;';
        playerHeader.innerHTML = '<strong style="color:#f59e0b;letter-spacing:0.6px;font-size:13px;">ИНВЕНТАРЬ ИНЖЕНЕРА</strong><span style="font-size:11px;color:#94a3b8;">ЛКМ — взять/положить | ПКМ — половина / 1 шт | Shift+ЛКМ — перенести</span>';

        const playerGrid = document.createElement('div');
        playerGrid.style.cssText = 'display: grid; grid-template-columns: repeat(6, 60px); gap: 6px; align-content: start;';
        playerGrid.addEventListener('contextmenu', (e) => e.preventDefault());

        playerCol.appendChild(playerHeader);
        playerCol.appendChild(playerGrid);

        // Правая панель: Инспектор здания
        const buildingCol = document.createElement('div');
        buildingCol.style.cssText = 'min-width: 310px; display: none; flex-direction: column; gap: 12px; border-left: 1px solid #263142; padding-left: 20px;';

        modal.appendChild(playerCol);
        modal.appendChild(buildingCol);

        const heldEl = document.createElement('div');
        heldEl.style.cssText = [
            'position: fixed',
            'pointer-events: none',
            'display: none',
            'z-index: 6000',
            'padding: 5px 10px',
            'border-radius: 4px',
            'background: #0f172a',
            'border: 1px solid #f59e0b',
            'font-size: 12px',
            'box-shadow: 0 6px 18px rgba(0,0,0,0.6)'
        ].join(';');

        root.appendChild(modal);
        document.body.appendChild(root);
        document.body.appendChild(heldEl);

        this._root = root;
        this._playerGrid = playerGrid;
        this._buildingPanel = buildingCol;
        this._heldEl = heldEl;
    }

    _bindGlobalEvents() {
        document.addEventListener('mousemove', (e) => {
            if (!this.isOpen || !this.heldItem) return;
            this._heldEl.style.left = `${e.clientX + 14}px`;
            this._heldEl.style.top = `${e.clientY + 14}px`;
        });

        document.addEventListener('keydown', (e) => {
            if (this.engine.console?.isOpen) return;

            if (e.code === 'Tab' || e.code === 'KeyI') {
                e.preventDefault();
                if (this.isOpen) this.close(true);
                else this.open(null);
            } else if (this.isOpen && e.code === 'KeyE') {
                e.preventDefault();
                this.close(true);
            } else if (this.isOpen && e.code === 'Escape') {
                e.preventDefault();
                this.close(false);
            }
        });
    }

    open(building = null) {
        this.inspectedBuilding = building;
        this.isOpen = true;
        this._root.style.display = 'flex';
        this.engine.inputManager.isUIOpen = true;
        this.engine.inputManager.keys = {};
        this.engine.inputManager.mouseButtons = {};
        this.engine.inputManager.unlock();

        this.render();
        if (!this._refreshTimer) {
            this._refreshTimer = setInterval(() => {
                if (this.isOpen) this.render();
            }, 120);
        }
    }

    close(relockPointer = true) {
        if (!this.isOpen) return;

        if (this.heldItem) {
            this.inventory.add(this.heldItem.itemId, this.heldItem.count);
            this.heldItem = null;
        }

        this.isOpen = false;
        this.inspectedBuilding = null;
        this._root.style.display = 'none';
        this._heldEl.style.display = 'none';
        this.engine.inputManager.isUIOpen = false;
        this.engine.inputManager.isPaused = false;

        if (this._refreshTimer) {
            clearInterval(this._refreshTimer);
            this._refreshTimer = null;
        }

        if (relockPointer) {
            try {
                this.engine.inputManager.lock();
            } catch (_) {
                // Игнорируем отказ браузера
            }
        }
    }

    render() {
        // 1. Плавающий предмет под курсором
        if (this.heldItem) {
            const def = ItemRegistry.get(this.heldItem.itemId);
            const hex = `#${(def?.color ?? 0xffffff).toString(16).padStart(6, '0')}`;
            this._heldEl.innerHTML = `<span style="display:inline-block;width:10px;height:10px;background:${hex};border-radius:2px;margin-right:6px;"></span>${def?.name ?? this.heldItem.itemId} ×${this.heldItem.count}`;
            this._heldEl.style.display = 'block';
        } else {
            this._heldEl.style.display = 'none';
        }

        // 2. Инвентарь игрока (24 слота)
        this._playerGrid.innerHTML = '';
        const entries = [...this.inventory.items.entries()];
        for (let i = 0; i < PLAYER_SLOTS; i++) {
            const entry = entries[i];
            const itemId = entry ? entry[0] : null;
            const count = entry ? entry[1] : 0;
            const slot = this._createSlotEl(itemId, count, (e, button) => {
                this._onPlayerSlotClick(itemId, count, e, button);
            });
            this._playerGrid.appendChild(slot);
        }

        // 3. Инспектор здания
        if (!this.inspectedBuilding) {
            this._buildingPanel.style.display = 'none';
            return;
        }

        this._buildingPanel.style.display = 'flex';
        this._buildingPanel.innerHTML = '';

        const b = this.inspectedBuilding;
        const def = BuildingRegistry.get(b.typeId);

        const header = document.createElement('div');
        header.style.cssText = 'display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #263142; padding-bottom: 8px; padding-right: 22px;';
        const needsPower = (def.powerDemand ?? 0) > 0;
        const satPct = Math.round((b.powerSatisfaction ?? 0) * 100);
        const statusText = (needsPower && !b.isPowered)
            ? 'НЕТ ЭНЕРГИИ'
            : (b.isWorking ? `АКТИВНО (${satPct}%)` : 'ОЖИДАНИЕ');
        const statusColor = (needsPower && !b.isPowered) ? '#f87171' : (b.isWorking ? '#4ade80' : '#94a3b8');
        header.innerHTML = `<strong style="color:#38bdf8;letter-spacing:0.6px;font-size:13px;">${def.name.toUpperCase()} #${b.id}</strong><span style="font-size:11px;padding:2px 8px;border-radius:4px;background:rgba(15,23,42,0.7);color:${statusColor};">${statusText}</span>`;
        this._buildingPanel.appendChild(header);

        // Энергоузел (Солнечная панель / ЛЭП)
        if (b.typeId === 'solar_panel' || b.typeId === 'power_pole') {
            const info = this.powerGrid ? this.powerGrid.getSubnetInfo(b) : null;
            const infoBox = document.createElement('div');
            infoBox.style.cssText = 'background:#0d121a;padding:12px;border-radius:6px;border:1px solid #263142;font-size:12px;line-height:1.6;';
            if (!info) {
                infoBox.innerHTML = '<span style="color:#f87171;">Не подключено к сети ЛЭП (поставьте ЛЭП в радиусе 20 м)</span>';
            } else {
                infoBox.innerHTML = `
                    <div>Опор ЛЭП в подсети: <strong>${info.poles.length}</strong></div>
                    <div>Выработка: <strong style="color:#4ade80;">${Math.round(info.supply)} кВт</strong></div>
                    <div>Потребление: <strong style="color:#f59e0b;">${Math.round(info.demand)} кВт</strong></div>
                    <div>Запитка: <strong>${Math.round(info.satisfaction * 100)}%</strong></div>
                `;
            }
            this._buildingPanel.appendChild(infoBox);
            return;
        }

        // Сортировщик: выбор фильтра предмета
        if (b.typeId === 'inserter') {
            const filtLabel = document.createElement('div');
            filtLabel.textContent = 'Фильтр сортировщика:';
            filtLabel.style.cssText = 'font-size:12px;color:#94a3b8;';
            this._buildingPanel.appendChild(filtLabel);

            const filtGrid = document.createElement('div');
            filtGrid.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;';
            const options = [{ id: null, name: 'Без фильтра' }, ...ItemRegistry.getAll()];
            for (const opt of options) {
                const btn = document.createElement('button');
                btn.textContent = opt.name;
                const active = b.filterItemId === opt.id;
                btn.style.cssText = `padding:5px 8px;border-radius:4px;font-size:11px;cursor:pointer;border:1px solid ${active ? '#10b981' : '#334155'};background:${active ? 'rgba(16,185,129,0.22)' : '#1e293b'};color:#e2e8f0;`;
                btn.addEventListener('click', () => {
                    b.filterItemId = opt.id;
                    this.render();
                });
                filtGrid.appendChild(btn);
            }
            this._buildingPanel.appendChild(filtGrid);
            return;
        }

        // Логистическая станция дронов / Межпланетный космопорт (режим Supply/Demand + фильтр + буфер)
        if (b.typeId === 'logistics_station' || b.typeId === 'interplanetary_tower') {
            const isRocket = b.typeId === 'interplanetary_tower';
            const accent = isRocket ? '#06b6d4' : '#8b5cf6';
            const accentBg = isRocket ? 'rgba(6,182,212,0.28)' : 'rgba(139,92,246,0.28)';

            const modeRow = document.createElement('div');
            modeRow.style.cssText = 'display:flex;gap:6px;';
            for (const m of [
                { id: 'supply', label: isRocket ? 'Отправка ракет (Supply)' : 'Отдача (Supply)' },
                { id: 'demand', label: isRocket ? 'Приём ракет (Demand)' : 'Запрос (Demand)' },
                { id: 'storage', label: 'Буфер' }
            ]) {
                const btn = document.createElement('button');
                btn.textContent = m.label;
                const active = b.logisticsMode === m.id;
                btn.style.cssText = `padding:5px 8px;border-radius:4px;font-size:11px;cursor:pointer;border:1px solid ${active ? accent : '#334155'};background:${active ? accentBg : '#1e293b'};color:#e2e8f0;`;
                btn.addEventListener('click', () => {
                    b.logisticsMode = m.id;
                    this.render();
                });
                modeRow.appendChild(btn);
            }
            this._buildingPanel.appendChild(modeRow);

            const filtLabel = document.createElement('div');
            filtLabel.textContent = isRocket
                ? `Межпланетный ресурс (${b.activeDrones} ракет в полёте, старт от 10 шт.):`
                : `Ресурс станции (${b.activeDrones} дронов в полёте):`;
            filtLabel.style.cssText = 'font-size:11px;color:#94a3b8;';
            this._buildingPanel.appendChild(filtLabel);

            const filtGrid = document.createElement('div');
            filtGrid.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;';
            for (const opt of [{ id: null, name: 'Любой' }, ...ItemRegistry.getAll()]) {
                const btn = document.createElement('button');
                btn.textContent = opt.name;
                const active = b.logisticsFilterItemId === opt.id;
                btn.style.cssText = `padding:4px 7px;border-radius:4px;font-size:11px;cursor:pointer;border:1px solid ${active ? accent : '#334155'};background:${active ? accentBg : '#1e293b'};color:#e2e8f0;`;
                btn.addEventListener('click', () => {
                    b.logisticsFilterItemId = opt.id;
                    this.render();
                });
                filtGrid.appendChild(btn);
            }
            this._buildingPanel.appendChild(filtGrid);

            const storGrid = document.createElement('div');
            storGrid.style.cssText = 'display: grid; grid-template-columns: repeat(4, 60px); gap: 6px; margin-top: 4px;';
            const outEntries = [...b.outputs.entries()];
            for (let i = 0; i < 8; i++) {
                const entry = outEntries[i];
                storGrid.appendChild(this._createSlotEl(entry ? entry[0] : null, entry ? entry[1] : 0, (e, btn) => {
                    this._onBuildingOutputClick(b, entry ? entry[0] : null, entry ? entry[1] : 0, e, btn);
                }));
            }
            this._buildingPanel.appendChild(storGrid);
            return;
        }

        // Склад (16 слотов + кнопка "Забрать всё")
        if (b.typeId === 'storage') {
            const storHeader = document.createElement('div');
            storHeader.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#94a3b8;';
            storHeader.innerHTML = `<span>Вместимость: ${b.getTotalOutputCount()} / ${def.outputCapacity}</span>`;

            const takeAllBtn = document.createElement('button');
            takeAllBtn.textContent = 'Забрать всё';
            takeAllBtn.style.cssText = 'background:#1e293b;color:#38bdf8;border:1px solid #334155;border-radius:4px;padding:4px 10px;cursor:pointer;font-size:11px;';
            takeAllBtn.addEventListener('click', () => {
                for (const [itemId, cnt] of [...b.outputs.entries()]) {
                    const taken = b.extractItem(itemId, cnt);
                    if (taken > 0) this.inventory.add(itemId, taken);
                }
                this.render();
            });
            storHeader.appendChild(takeAllBtn);
            this._buildingPanel.appendChild(storHeader);

            const storGrid = document.createElement('div');
            storGrid.style.cssText = 'display: grid; grid-template-columns: repeat(4, 60px); gap: 6px;';
            const outEntries = [...b.outputs.entries()];
            for (let i = 0; i < STORAGE_SLOTS; i++) {
                const entry = outEntries[i];
                const slot = this._createSlotEl(entry ? entry[0] : null, entry ? entry[1] : 0, (e, btn) => {
                    this._onBuildingOutputClick(b, entry ? entry[0] : null, entry ? entry[1] : 0, e, btn);
                });
                storGrid.appendChild(slot);
            }
            this._buildingPanel.appendChild(storGrid);
            return;
        }

        // Производственные машины (Бур, Плавильня, Сборщик)
        const recipes = RecipeRegistry.getByMachineType(b.typeId);
        if (recipes.length > 0) {
            const recRow = document.createElement('div');
            recRow.style.cssText = 'display: flex; flex-wrap: wrap; gap: 6px;';
            for (const r of recipes) {
                const btn = document.createElement('button');
                btn.textContent = r.name;
                const active = b.recipeId === r.id;
                btn.style.cssText = [
                    'padding: 5px 10px',
                    'border-radius: 4px',
                    'font-size: 12px',
                    'cursor: pointer',
                    `border: 1px solid ${active ? '#f59e0b' : '#334155'}`,
                    `background: ${active ? 'rgba(245,158,11,0.22)' : '#1e293b'}`,
                    'color: #e2e8f0'
                ].join(';');
                btn.addEventListener('click', () => {
                    b.recipeId = r.id;
                    b.progressTicks = 0;
                    this.render();
                });
                recRow.appendChild(btn);
            }
            this._buildingPanel.appendChild(recRow);
        }

        // Схема: Вход -> Прогресс -> Выход
        const ioWrap = document.createElement('div');
        ioWrap.style.cssText = 'display: flex; align-items: center; gap: 14px; background: #0d121a; padding: 12px; border-radius: 6px; border: 1px solid #263142;';

        if (def.inputCapacity > 0) {
            const inBox = document.createElement('div');
            inBox.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
            inBox.innerHTML = '<span style="font-size:10px;color:#94a3b8;">ВХОД</span>';
            const inSlots = document.createElement('div');
            inSlots.style.cssText = 'display:flex;gap:6px;';
            const inEntries = [...b.inputs.entries()];
            const countSlots = Math.max(2, inEntries.length + 1);
            for (let i = 0; i < countSlots; i++) {
                const entry = inEntries[i];
                inSlots.appendChild(this._createSlotEl(entry ? entry[0] : null, entry ? entry[1] : 0, (e, btn) => {
                    this._onBuildingInputClick(b, entry ? entry[0] : null, entry ? entry[1] : 0, e, btn);
                }));
            }
            inBox.appendChild(inSlots);
            ioWrap.appendChild(inBox);
        }

        // Прогресс-бар посередине
        const progBox = document.createElement('div');
        progBox.style.cssText = 'flex: 1; display: flex; flex-direction: column; gap: 4px; align-items: center;';
        progBox.innerHTML = `
            <span style="font-size:11px;color:#f59e0b;font-weight:bold;">${b.getProgressPercent()}%</span>
            <div style="width:100%;height:8px;background:#1e293b;border-radius:4px;overflow:hidden;">
                <div style="height:100%;width:${b.getProgressPercent()}%;background:#f59e0b;"></div>
            </div>
        `;
        ioWrap.appendChild(progBox);

        // Выход
        const outBox = document.createElement('div');
        outBox.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
        outBox.innerHTML = '<span style="font-size:10px;color:#94a3b8;">ВЫХОД</span>';
        const outEntries = [...b.outputs.entries()];
        const outEntry = outEntries[0];
        outBox.appendChild(this._createSlotEl(outEntry ? outEntry[0] : null, outEntry ? outEntry[1] : 0, (e, btn) => {
            this._onBuildingOutputClick(b, outEntry ? outEntry[0] : null, outEntry ? outEntry[1] : 0, e, btn);
        }));
        ioWrap.appendChild(outBox);

        this._buildingPanel.appendChild(ioWrap);
    }

    _createSlotEl(itemId, count, onAction) {
        const slot = document.createElement('div');
        slot.style.cssText = [
            'width: 60px',
            'height: 60px',
            'background: #1a2230',
            'border: 1px solid #2e3b4e',
            'border-radius: 4px',
            'display: flex',
            'flex-direction: column',
            'align-items: center',
            'justify-content: center',
            'padding: 3px',
            'cursor: pointer',
            'text-align: center',
            'user-select: none',
            'position: relative'
        ].join(';');

        slot.addEventListener('mouseenter', () => { slot.style.borderColor = '#f59e0b'; });
        slot.addEventListener('mouseleave', () => { slot.style.borderColor = '#2e3b4e'; });

        if (itemId && count > 0) {
            const def = ItemRegistry.get(itemId);
            const hex = `#${(def?.color ?? 0xffffff).toString(16).padStart(6, '0')}`;
            slot.innerHTML = `
                <div style="width:18px;height:18px;border-radius:3px;background:${hex};margin-bottom:3px;border:1px solid rgba(255,255,255,0.25);"></div>
                <div style="font-size:9px;line-height:1.1;color:#cbd5e1;overflow:hidden;max-width:54px;text-overflow:ellipsis;white-space:nowrap;">${def?.name ?? itemId}</div>
                <div style="position:absolute;bottom:2px;right:4px;font-size:11px;font-weight:bold;color:#f59e0b;">${count}</div>
            `;
        }

        slot.addEventListener('mousedown', (e) => {
            e.preventDefault();
            onAction(e, e.button);
        });
        slot.addEventListener('contextmenu', (e) => e.preventDefault());
        return slot;
    }

    _onPlayerSlotClick(itemId, count, event, button) {
        if (event.shiftKey && itemId && count > 0 && this.inspectedBuilding) {
            const accepted = this.inspectedBuilding.insertItem(itemId, count);
            if (accepted > 0) {
                this.inventory.remove(itemId, accepted);
                this.render();
            }
            return;
        }

        if (this.heldItem) {
            const dropCount = button === 2 ? 1 : this.heldItem.count;
            this.inventory.add(this.heldItem.itemId, dropCount);
            this.heldItem.count -= dropCount;
            if (this.heldItem.count <= 0) this.heldItem = null;
        } else if (itemId && count > 0) {
            const pickCount = button === 2 ? Math.max(1, Math.ceil(count / 2)) : count;
            const taken = this.inventory.remove(itemId, pickCount);
            if (taken > 0) this.heldItem = { itemId, count: taken };
        }
        this.render();
    }

    _onBuildingInputClick(building, itemId, count, event, button) {
        if (event.shiftKey && itemId && count > 0) {
            const cur = building.inputs.get(itemId) ?? 0;
            building.inputs.delete(itemId);
            this.inventory.add(itemId, cur);
            this.render();
            return;
        }

        if (this.heldItem) {
            const tryCount = button === 2 ? 1 : this.heldItem.count;
            const accepted = building.insertItem(this.heldItem.itemId, tryCount);
            this.heldItem.count -= accepted;
            if (this.heldItem.count <= 0) this.heldItem = null;
        } else if (itemId && count > 0) {
            const pickCount = button === 2 ? Math.max(1, Math.ceil(count / 2)) : count;
            const rem = count - pickCount;
            if (rem <= 0) building.inputs.delete(itemId);
            else building.inputs.set(itemId, rem);
            this.heldItem = { itemId, count: pickCount };
        }
        this.render();
    }

    _onBuildingOutputClick(building, itemId, count, event, button) {
        if (event.shiftKey && itemId && count > 0) {
            const taken = building.extractItem(itemId, count);
            if (taken > 0) this.inventory.add(itemId, taken);
            this.render();
            return;
        }

        if (this.heldItem) {
            if (building.typeId === 'storage' || building.typeId === 'logistics_station') {
                const tryCount = button === 2 ? 1 : this.heldItem.count;
                const accepted = building.insertItem(this.heldItem.itemId, tryCount);
                this.heldItem.count -= accepted;
                if (this.heldItem.count <= 0) this.heldItem = null;
            }
        } else if (itemId && count > 0) {
            const pickCount = button === 2 ? Math.max(1, Math.ceil(count / 2)) : count;
            const taken = building.extractItem(itemId, pickCount);
            if (taken > 0) this.heldItem = { itemId, count: taken };
        }
        this.render();
    }
}
