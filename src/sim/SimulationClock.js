// src/sim/SimulationClock.js
// Независимый от FPS цикл логической симуляции с фиксированным шагом (Fixed Tick Loop).
// Гарантирует детерминированную работу заводов, конвейеров и энергосети.

import { Component } from '../../kernel/lumina/index.js';

export class SimulationClock extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.tickRate = options.tickRate ?? 30; // Тиков в секунду (TPS)
        this.tickInterval = 1.0 / this.tickRate;
        this.maxTicksPerFrame = options.maxTicksPerFrame ?? 5;
        this.timeScale = options.timeScale ?? 1.0;
        this.isPaused = false;

        this.tickCount = 0;
        this.actualTps = 0;

        this._accumulator = 0;
        this._systems = [];
        this._tpsTimer = 0;
        this._tpsCounter = 0;
        this._tickHudEl = null;
    }

    start() {
        this._tickHudEl = document.getElementById('debug-sim');
    }

    /**
     * Регистрирует систему симуляции, реализующую метод tick(tickCount, tickDelta).
     * @param {Object} system
     */
    registerSystem(system) {
        if (!this._systems.includes(system)) {
            this._systems.push(system);
        }
    }

    unregisterSystem(system) {
        const idx = this._systems.indexOf(system);
        if (idx !== -1) {
            this._systems.splice(idx, 1);
        }
    }

    update(deltaTime) {
        if (!this.isPaused) {
            const clampedDt = Math.min(deltaTime, 0.1) * this.timeScale;
            this._accumulator += clampedDt;

            let ticksThisFrame = 0;
            while (this._accumulator >= this.tickInterval && ticksThisFrame < this.maxTicksPerFrame) {
                this._stepTick();
                this._accumulator -= this.tickInterval;
                ticksThisFrame++;
            }

            // Защита от spiral of death при сильных просадках FPS
            if (ticksThisFrame >= this.maxTicksPerFrame && this._accumulator > this.tickInterval) {
                this._accumulator = 0;
            }
        }

        // Подсчёт фактического TPS за 1 секунду реального времени
        this._tpsTimer += deltaTime;
        if (this._tpsTimer >= 1.0) {
            this.actualTps = Math.round(this._tpsCounter / this._tpsTimer);
            this._tpsCounter = 0;
            this._tpsTimer = 0;
            this._updateHUD();
        }
    }

    _stepTick() {
        this.tickCount++;
        this._tpsCounter++;

        for (let i = 0; i < this._systems.length; i++) {
            this._systems[i].tick(this.tickCount, this.tickInterval);
        }
    }

    _updateHUD() {
        if (!this._tickHudEl) return;
        const state = this.isPaused ? 'PAUSED' : `${this.actualTps} TPS (x${this.timeScale})`;
        this._tickHudEl.textContent = `Симуляция: Tick #${this.tickCount} | ${state}`;
    }
}
