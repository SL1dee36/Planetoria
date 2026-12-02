// src/ui/HudManager.js
// UI/UX-обвязка MVP: монитор энергосети и логистики, карточка наведения на постройку,
// счётчик FPS/TPS и интерактивная Карта звёздной системы (M).

import { Component } from '../../kernel/lumina/index.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';
import { ItemRegistry } from '../data/ItemRegistry.js';
import { RecipeRegistry } from '../data/RecipeRegistry.js';
import { formatDistance } from '../space/SpaceScale.js';

export class HudManager extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.starSystem = options.starSystem;
        this.rocketSystem = options.rocketSystem;
        this.simClock = options.simClock;
        this.gridCursor = options.gridCursor;
        this.playerObject = options.playerObject;
        this.playerBody = options.playerBody;
        this.spaceship = options.spaceship ?? null;
        this.inventoryUI = options.inventoryUI;

        this.isStarMapOpen = false;
        this._hudAccum = 0;
        this._fpsFrames = 0;
        this._fpsAccum = 0;
        this._fps = 60;

        this._powerFillEl = null;
        this._powerTextEl = null;
        this._logisticsTextEl = null;
        this._perfTextEl = null;
        this._tooltipEl = null;
        this._starMapModal = null;
        this._starMapList = null;
    }

    start() {
        this._powerFillEl = document.getElementById('hud-power-fill');
        this._powerTextEl = document.getElementById('hud-power-text');
        this._logisticsTextEl = document.getElementById('hud-logistics-text');
        this._perfTextEl = document.getElementById('hud-perf-text');
        this._tooltipEl = document.getElementById('hover-tooltip');
        this._createStarMapModal();
    }

    _createStarMapModal() {
        const modal = document.createElement('div');
        modal.id = 'starmap-modal';
        modal.style.cssText = [
            'position:fixed',
            'inset:0',
            'background:rgba(4,9,18,0.78)',
            'backdrop-filter:blur(8px)',
            'display:none',
            'align-items:center',
            'justify-content:center',
            'z-index:40',
            'font-family:"Segoe UI",system-ui,sans-serif',
            'color:#e2e8f0'
        ].join(';');

        const panel = document.createElement('div');
        panel.style.cssText = [
            'width:min(760px,92vw)',
            'background:rgba(10,18,32,0.95)',
            'border:1px solid rgba(56,189,248,0.38)',
            'border-radius:12px',
            'padding:18px 20px',
            'box-shadow:0 20px 60px rgba(0,0,0,0.65)',
            'display:flex',
            'flex-direction:column',
            'gap:14px'
        ].join(';');

        const header = document.createElement('div');
        header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:10px;';
        header.innerHTML = `
            <div>
                <div style="font-size:15px;font-weight:700;color:#38bdf8;letter-spacing:0.6px;">КАРТА ЗВЁЗДНОЙ СИСТЕМЫ — HELIOS-PRIME</div>
                <div style="font-size:11px;color:#94a3b8;margin-top:2px;">Обзор планет, энергосетей, космопортов и межпланетной логистики</div>
            </div>
            <button id="starmap-close-btn" style="background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:6px;padding:5px 12px;cursor:pointer;font-size:12px;">Закрыть [M / Esc]</button>
        `;
        panel.appendChild(header);

        const list = document.createElement('div');
        list.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:12px;';
        panel.appendChild(list);

        modal.appendChild(panel);
        document.body.appendChild(modal);

        this._starMapModal = modal;
        this._starMapList = list;

        const closeBtn = header.querySelector('#starmap-close-btn');
        closeBtn?.addEventListener('click', () => this.closeStarMap());
        modal.addEventListener('click', (e) => {
            if (e.target === modal) this.closeStarMap();
        });
    }

    openStarMap() {
        if (this.inventoryUI?.isOpen) this.inventoryUI.close();
        this.isStarMapOpen = true;
        if (this._starMapModal) {
            this._starMapModal.style.display = 'flex';
            this._renderStarMap();
        }
        this.engine?.inputManager?.unlock?.();
    }

    closeStarMap() {
        this.isStarMapOpen = false;
        if (this._starMapModal) {
            this._starMapModal.style.display = 'none';
        }
        this.engine?.inputManager?.lock?.();
    }

    _renderStarMap() {
        if (!this._starMapList || !this.starSystem) return;
        this._starMapList.innerHTML = '';

        const pPos = this.playerObject?.transform?.position;

        for (const ctx of this.starSystem.planets) {
            const isCurrent = this.starSystem.activePlanet === ctx;
            const bCount = ctx.buildingManager ? ctx.buildingManager.buildings.size : 0;
            let ports = 0;
            if (ctx.buildingManager) {
                for (const b of ctx.buildingManager.buildings.values()) {
                    if (b.typeId === 'interplanetary_tower') ports++;
                }
            }

            let supply = 0;
            let demand = 0;
            if (ctx.powerGrid?.subnets) {
                for (const net of ctx.powerGrid.subnets) {
                    supply += net.supply;
                    demand += net.demand;
                }
            }

            const distMeters = this.starSystem.getDistanceToPlanetSurface(ctx);
            const distStr = formatDistance(distMeters);

            const presetLabel = ctx.planet.preset === 'volcanic'
                ? 'Вулканическая пустыня'
                : (ctx.planet.preset === 'cryo' ? 'Криопланета / ледники' : 'Землеподобная / океаны');

            const card = document.createElement('div');
            card.style.cssText = [
                'background:#0d1526',
                `border:1px solid ${isCurrent ? ctx.markerColor : '#1e293b'}`,
                'border-radius:10px',
                'padding:12px',
                'display:flex',
                'flex-direction:column',
                'gap:7px'
            ].join(';');

            card.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong style="color:${ctx.markerColor};font-size:14px;">● ${ctx.name}</strong>
                    ${isCurrent ? '<span style="font-size:10px;padding:2px 6px;border-radius:4px;background:rgba(56,189,248,0.2);color:#7dd3fc;">ВЫ ЗДЕСЬ</span>' : ''}
                </div>
                <div style="font-size:11px;color:#94a3b8;">${presetLabel} • Орбита ${ctx.orbitRadiusAU} а.е.</div>
                <div style="font-size:12px;line-height:1.55;color:#cbd5e1;">
                    <div>Радиус: <strong>${(ctx.planet.radius / 1000).toFixed(1)} км</strong> | Солнце: <strong>×${ctx.planet.solarMultiplier}</strong></div>
                    <div>Постройки: <strong>${bCount}</strong> | Космопорты: <strong>${ports}</strong></div>
                    <div>Энергия: <strong style="color:#4ade80;">${Math.round(supply)}</strong> / <strong style="color:#f59e0b;">${Math.round(demand)} кВт</strong></div>
                    <div>Дистанция: <strong>${distStr}</strong></div>
                </div>
            `;

            const btn = document.createElement('button');
            const onShip = this.spaceship?.isPlayerOnBoard;
            btn.textContent = onShip
                ? (isCurrent ? 'Автопилот на орбиту' : 'Автопилот корабля (до 300 км/с)')
                : (isCurrent ? 'На поверхность' : 'Перелететь на планету');
            btn.style.cssText = `margin-top:4px;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600;border:1px solid ${ctx.markerColor};background:rgba(15,23,42,0.85);color:#f1f5f9;`;
            btn.addEventListener('click', () => {
                if (onShip) {
                    this.spaceship.setAutopilot(ctx);
                } else {
                    this.starSystem.teleportPlayerToPlanet(ctx);
                }
                this.closeStarMap();
            });
            card.appendChild(btn);

            this._starMapList.appendChild(card);
        }
    }

    _teleportToPlanet(ctx) {
        if (!this.playerObject || !this.starSystem) return;
        const dir = ctx.spawnDir;
        const r = ctx.planet.getSurfaceRadiusAt(dir) + 8.0;
        this.playerObject.transform.position
            .copy(ctx.planetObj.transform.position)
            .addScaledVector(dir, r);
        if (this.playerBody) {
            this.playerBody.velocity.set(0, 0, 0);
            this.playerBody.spaceFlight = false;
        }
        this.starSystem.setActivePlanet(ctx);
    }

    update(deltaTime) {
        const input = this.engine?.inputManager;
        if (input) {
            if (input.wasKeyJustPressed('KeyM') && !this.engine.console?.isOpen) {
                if (this.isStarMapOpen) this.closeStarMap();
                else this.openStarMap();
            } else if (this.isStarMapOpen && input.wasKeyJustPressed('Escape')) {
                this.closeStarMap();
            }
        }

        // Расчёт плавного FPS
        this._fpsFrames++;
        this._fpsAccum += deltaTime;
        if (this._fpsAccum >= 0.5) {
            this._fps = Math.round(this._fpsFrames / this._fpsAccum);
            this._fpsFrames = 0;
            this._fpsAccum = 0;
        }

        // Обновление HUD-телеметрии 5 раз в секунду (без лишней нагрузки на DOM)
        this._hudAccum += deltaTime;
        if (this._hudAccum < 0.2) return;
        this._hudAccum = 0;

        this._updateTelemetryPanel();
        this._updateHoverTooltip();
        if (this.isStarMapOpen) {
            this._renderStarMap();
        }
    }

    _updateTelemetryPanel() {
        const ctx = this.starSystem?.activePlanet;
        if (!ctx) return;

        let supply = 0;
        let demand = 0;
        if (ctx.powerGrid?.subnets) {
            for (const net of ctx.powerGrid.subnets) {
                supply += net.supply;
                demand += net.demand;
            }
        }
        const sat = demand > 0 ? Math.min(1, supply / demand) : (supply > 0 ? 1 : 0);
        const pct = Math.round(sat * 100);

        if (this._powerFillEl) {
            this._powerFillEl.style.width = `${pct}%`;
            this._powerFillEl.style.background = pct >= 90 ? '#22c55e' : (pct >= 45 ? '#eab308' : '#ef4444');
        }
        if (this._powerTextEl) {
            this._powerTextEl.textContent = `${Math.round(supply)} / ${Math.round(demand)} кВт (${pct}%) • ☀ ×${ctx.planet.solarMultiplier}`;
        }

        if (this._logisticsTextEl) {
            const bCount = ctx.buildingManager ? ctx.buildingManager.buildings.size : 0;
            const drones = ctx.droneSystem?.drones ? ctx.droneSystem.drones.length : 0;
            const rockets = this.rocketSystem?.rockets ? this.rocketSystem.rockets.length : 0;
            this._logisticsTextEl.textContent = `Постройки: ${bCount} | Дроны: ${drones} | Ракеты: ${rockets}`;
        }

        if (this._perfTextEl) {
            const tps = this.simClock?.actualTps ?? 30;
            this._perfTextEl.textContent = `FPS: ${this._fps} | Симуляция: ${tps} TPS | Карта: [M]`;
        }
    }

    _updateHoverTooltip() {
        if (!this._tooltipEl) return;
        const b = this.gridCursor?.hoveredBuilding;
        if (!b || this.inventoryUI?.isOpen || this.isStarMapOpen) {
            this._tooltipEl.style.display = 'none';
            return;
        }

        const def = BuildingRegistry.get(b.typeId);
        if (!def) {
            this._tooltipEl.style.display = 'none';
            return;
        }

        const needsPower = (def.powerDemand ?? 0) > 0;
        const satPct = Math.round((b.powerSatisfaction ?? 0) * 100);
        const statusStr = (needsPower && !b.isPowered)
            ? '<span style="color:#f87171;">Нет энергии</span>'
            : (b.isWorking ? `<span style="color:#4ade80;">Активно (${satPct}%)</span>` : '<span style="color:#94a3b8;">Ожидание</span>');

        let extra = '';
        if (b.typeId === 'smelter' || b.typeId === 'assembler') {
            const rec = RecipeRegistry.get(b.recipeId);
            extra = rec ? `<div>Рецепт: <strong>${rec.name}</strong></div>` : '';
        } else if (b.typeId === 'logistics_station' || b.typeId === 'interplanetary_tower') {
            const modeLabel = b.logisticsMode === 'supply' ? 'Supply (Отправка)' : (b.logisticsMode === 'demand' ? 'Demand (Приём)' : 'Буфер');
            const filterName = b.logisticsFilterItemId ? (ItemRegistry.get(b.logisticsFilterItemId)?.name ?? b.logisticsFilterItemId) : 'Любой';
            extra = `<div>Режим: <strong>${modeLabel}</strong> | Фильтр: ${filterName}</div>`;
        }

        const totalOut = b.getTotalOutputCount ? b.getTotalOutputCount() : 0;
        const cap = def.outputCapacity ?? 0;
        const capStr = cap > 0 ? `<div>Буфер: <strong>${totalOut} / ${cap}</strong></div>` : '';

        this._tooltipEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;gap:12px;margin-bottom:3px;">
                <strong style="color:#38bdf8;">${def.name} #${b.id}</strong>
                <span>${statusStr}</span>
            </div>
            ${extra}
            ${capStr}
            <div style="font-size:10px;color:#64748b;margin-top:3px;">[E] Инспектор${(b.typeId === 'smelter' || b.typeId === 'assembler') ? ' • [G] Сменить рецепт' : ''}</div>
        `;
        this._tooltipEl.style.display = 'block';
    }
}

