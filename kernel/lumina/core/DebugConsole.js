// core/DebugConsole.js
// Встроенная консоль разработчика и панель быстрого дебаг-меню LuminaEngine (открытие на клавишу `~` / Backquote).

export class DebugConsole {
    /**
     * @param {Engine} engine
     */
    constructor(engine) {
        this.engine = engine;
        this.isOpen = false;
        this.commands = new Map();
        this.history = [];
        this.historyIndex = -1;

        this._controlsRow = null;
        this._logEl = null;
        this._inputEl = null;
        this._rootEl = null;

        this._buildDOM();
        this._registerBuiltInCommands();
        this._bindEvents();
    }

    _buildDOM() {
        const root = document.createElement('div');
        root.id = 'lumina-debug-console';
        root.style.cssText = [
            'position: fixed',
            'top: 0',
            'left: 0',
            'right: 0',
            'max-height: 48vh',
            'background: rgba(8, 13, 24, 0.92)',
            'border-bottom: 1px solid rgba(100, 170, 255, 0.35)',
            'backdrop-filter: blur(8px)',
            'color: #dbeafe',
            'font-family: Consolas, "Courier New", monospace',
            'font-size: 13px',
            'z-index: 9999',
            'display: none',
            'flex-direction: column',
            'box-shadow: 0 8px 32px rgba(0,0,0,0.6)'
        ].join(';');

        // Верхняя панель быстрого дебаг-меню (тумблеры и слайдеры)
        const controlsRow = document.createElement('div');
        controlsRow.style.cssText = [
            'display: flex',
            'flex-wrap: wrap',
            'align-items: center',
            'gap: 14px',
            'padding: 8px 14px',
            'background: rgba(15, 23, 42, 0.85)',
            'border-bottom: 1px solid rgba(100, 170, 255, 0.2)'
        ].join(';');

        const title = document.createElement('span');
        title.textContent = 'LUMINA DEBUG';
        title.style.cssText = 'font-weight: bold; color: #38bdf8; margin-right: 6px; letter-spacing: 0.5px;';
        controlsRow.appendChild(title);

        // Область вывода логов
        const logEl = document.createElement('div');
        logEl.style.cssText = [
            'flex: 1',
            'overflow-y: auto',
            'padding: 8px 14px',
            'min-height: 110px',
            'max-height: 28vh',
            'line-height: 1.45'
        ].join(';');

        // Строка ввода команд
        const inputWrap = document.createElement('div');
        inputWrap.style.cssText = [
            'display: flex',
            'align-items: center',
            'padding: 6px 14px',
            'border-top: 1px solid rgba(100, 170, 255, 0.2)',
            'background: rgba(5, 9, 18, 0.9)'
        ].join(';');

        const prompt = document.createElement('span');
        prompt.textContent = '>';
        prompt.style.cssText = 'color: #38bdf8; margin-right: 8px; font-weight: bold;';

        const inputEl = document.createElement('input');
        inputEl.type = 'text';
        inputEl.placeholder = 'Введите команду (help — список команд, ~ — закрыть)...';
        inputEl.style.cssText = [
            'flex: 1',
            'background: transparent',
            'border: none',
            'outline: none',
            'color: #f8fafc',
            'font-family: inherit',
            'font-size: 13px'
        ].join(';');

        inputWrap.appendChild(prompt);
        inputWrap.appendChild(inputEl);

        root.appendChild(controlsRow);
        root.appendChild(logEl);
        root.appendChild(inputWrap);
        document.body.appendChild(root);

        this._rootEl = root;
        this._controlsRow = controlsRow;
        this._logEl = logEl;
        this._inputEl = inputEl;

        this.log('Консоль LuminaEngine готова. Введите "help" для списка команд.', 'info');
    }

    _bindEvents() {
        document.addEventListener('keydown', (e) => {
            if (e.code === 'Backquote') {
                e.preventDefault();
                this.toggle();
                return;
            }
            if (this.isOpen && e.code === 'Escape') {
                e.preventDefault();
                this.close();
            }
        });

        this._inputEl.addEventListener('keydown', (e) => {
            if (e.code === 'Enter') {
                const raw = this._inputEl.value.trim();
                this._inputEl.value = '';
                if (raw) {
                    this.history.unshift(raw);
                    this.historyIndex = -1;
                    this.execute(raw);
                }
            } else if (e.code === 'ArrowUp') {
                e.preventDefault();
                if (this.historyIndex + 1 < this.history.length) {
                    this.historyIndex++;
                    this._inputEl.value = this.history[this.historyIndex];
                }
            } else if (e.code === 'ArrowDown') {
                e.preventDefault();
                if (this.historyIndex > 0) {
                    this.historyIndex--;
                    this._inputEl.value = this.history[this.historyIndex];
                } else {
                    this.historyIndex = -1;
                    this._inputEl.value = '';
                }
            }
        });
    }

    _registerBuiltInCommands() {
        this.registerCommand('help', 'Показать список доступных команд', () => {
            this.log('Доступные команды:', 'info');
            for (const [name, cmd] of this.commands) {
                this.log(`  ${name.padEnd(14, ' ')} — ${cmd.description}`, 'info');
            }
        });

        this.registerCommand('clear', 'Очистить вывод консоли', () => {
            this._logEl.innerHTML = '';
        });

        this.registerCommand('wireframe', 'Каркасный режим рендера: wireframe [on|off]', (args) => {
            const mode = args[0]?.toLowerCase();
            const enabled = mode === 'on' || mode === '1' || mode === 'true';
            this.engine.setRenderMode(enabled);
            this.log(`Wireframe: ${enabled ? 'ON' : 'OFF'}`, 'success');
        });

        this.registerCommand('stats', 'Статистика рендера (draw calls, треугольники)', () => {
            const info = this.engine.renderer.renderer.info.render;
            this.log(
                `Objects: ${this.engine.gameObjects.length} | DrawCalls: ${info.calls} | Triangles: ${info.triangles}`,
                'info'
            );
        });
    }

    open() {
        if (this.isOpen) return;
        this.isOpen = true;
        this._rootEl.style.display = 'flex';
        this.engine.inputManager.isUIOpen = true;
        this.engine.inputManager.keys = {};
        this.engine.inputManager.mouseButtons = {};
        this.engine.inputManager.unlock();
        setTimeout(() => this._inputEl.focus(), 0);
    }

    close(relockPointer = true) {
        if (!this.isOpen) return;
        this.isOpen = false;
        this._rootEl.style.display = 'none';
        this._inputEl.blur();
        this.engine.inputManager.isUIOpen = false;
        this.engine.inputManager.isPaused = false;
        if (relockPointer) {
            try {
                this.engine.inputManager.lock();
            } catch (_) {
                // Игнорируем отказ браузера (например, если закрыто по Escape)
            }
        }
    }

    toggle() {
        if (this.isOpen) this.close();
        else this.open();
    }

    /**
     * Регистрирует консольную команду.
     * @param {string} name
     * @param {string} description
     * @param {function(string[], DebugConsole): void} handler
     */
    registerCommand(name, description, handler) {
        this.commands.set(name.toLowerCase(), { description, handler });
    }

    /**
     * Добавляет переключатель (checkbox) в верхнюю панель дебаг-меню.
     * @returns {function(boolean): void} Функция программного обновления UI.
     */
    addToggle(label, initialValue, onChange) {
        const wrap = document.createElement('label');
        wrap.style.cssText = 'display: inline-flex; align-items: center; gap: 5px; cursor: pointer; user-select: none;';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(initialValue);
        cb.style.cursor = 'pointer';

        const text = document.createElement('span');
        text.textContent = label;

        cb.addEventListener('change', () => onChange(cb.checked));

        wrap.appendChild(cb);
        wrap.appendChild(text);
        this._controlsRow.appendChild(wrap);

        return (val) => { cb.checked = Boolean(val); };
    }

    /**
     * Добавляет слайдер в верхнюю панель дебаг-меню.
     * @returns {function(number): void} Функция программного обновления UI.
     */
    addSlider(label, min, max, step, initialValue, onChange) {
        const wrap = document.createElement('label');
        wrap.style.cssText = 'display: inline-flex; align-items: center; gap: 6px; user-select: none;';

        const text = document.createElement('span');
        text.textContent = `${label}:`;

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = String(min);
        slider.max = String(max);
        slider.step = String(step);
        slider.value = String(initialValue);
        slider.style.cssText = 'width: 90px; cursor: pointer;';

        const valEl = document.createElement('span');
        valEl.textContent = String(initialValue);
        valEl.style.cssText = 'min-width: 32px; color: #7dd3fc;';

        slider.addEventListener('input', () => {
            const num = parseFloat(slider.value);
            valEl.textContent = String(num);
            onChange(num);
        });

        wrap.appendChild(text);
        wrap.appendChild(slider);
        wrap.appendChild(valEl);
        this._controlsRow.appendChild(wrap);

        return (val) => {
            slider.value = String(val);
            valEl.textContent = String(val);
        };
    }

    execute(rawCommand) {
        this.log(`> ${rawCommand}`, 'cmd');
        const parts = rawCommand.split(/\s+/);
        const name = parts[0].toLowerCase();
        const args = parts.slice(1);

        const cmd = this.commands.get(name);
        if (!cmd) {
            this.log(`Неизвестная команда: "${name}". Введите "help".`, 'error');
            return;
        }

        try {
            cmd.handler(args, this);
        } catch (err) {
            this.log(`Ошибка: ${err.message}`, 'error');
        }
    }

    log(message, type = 'info') {
        const line = document.createElement('div');
        const colors = {
            info: '#cbd5e1',
            cmd: '#94a3b8',
            success: '#4ade80',
            warn: '#facc15',
            error: '#f87171'
        };
        line.style.color = colors[type] ?? colors.info;
        line.style.whiteSpace = 'pre-wrap';
        line.textContent = message;
        this._logEl.appendChild(line);
        this._logEl.scrollTop = this._logEl.scrollHeight;
    }
}

export default DebugConsole;
