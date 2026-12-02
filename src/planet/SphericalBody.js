// src/planet/SphericalBody.js
// Компонент сферической физики: радиальная гравитация, трение по касательной плоскости,
// прилипание к склонам (slope adhesion), компенсация центробежного отрыва и выравнивание Up.

import * as THREE from 'three';
import { Component } from '../../kernel/lumina/index.js';
import { alignQuaternionToUp } from '../math/SphereMath.js';
import { BuildingRegistry } from '../data/BuildingRegistry.js';

export class SphericalBody extends Component {
    /**
     * @param {GameObject} gameObject
     * @param {Object} options
     */
    constructor(gameObject, options = {}) {
        super(gameObject);
        this.planet = options.planet ?? null;
        this.buildingManager = options.buildingManager ?? null;
        this.splineConveyorSystem = options.splineConveyorSystem ?? null;
        this.playerRadius = options.playerRadius ?? 0.5;
        this.groundOffset = options.groundOffset ?? 1.0;
        this.friction = options.friction ?? 0.22;
        this.groundSnapDistance = options.groundSnapDistance ?? 1.15;
        this.maxWalkableSlope = options.maxWalkableSlope ?? 1.28; // ~52° (блокирует забегание на отвесные скалы)
        this.useGravity = options.useGravity ?? true;
        this.noclip = options.noclip ?? false;
        this.spaceFlight = false;
        this._justJumped = false;
        this._onStructure = false;

        this.velocity = new THREE.Vector3();
        this.isGrounded = false;
        this.isInWater = false;
        this.isSubmerged = false;
        this.up = new THREE.Vector3(0, 1, 0);

        this._radialVel = new THREE.Vector3();
        this._tangentVel = new THREE.Vector3();
        this._prevPos = new THREE.Vector3();
        this._prevUp = new THREE.Vector3();
        this._tmpDelta = new THREE.Vector3();
        this._tmpLocalPos = new THREE.Vector3();
        this._tmpInvQuat = new THREE.Quaternion();
        this._tmpPushWorld = new THREE.Vector3();
        this._tmpBeltDir = new THREE.Vector3();
        this._tmpBeltYaw = new THREE.Quaternion();
    }

    setPlanet(planet) {
        this.planet = planet;
    }

    update(deltaTime) {
        if (!this.planet) return;
        if (this.playerController?.inSpaceship) return;

        const dt = Math.min(deltaTime, 0.05);
        const pos = this.transform.position;
        const planetPos = this.planet.transform.position;
        const wasGrounded = this.isGrounded;
        const wasOnStructure = this._onStructure;
        this._onStructure = false;

        // 1. Вектор "вверх" от центра планеты
        this.up.subVectors(pos, planetPos);
        const distBefore = this.up.length();
        if (distBefore < 0.0001) {
            this.up.set(0, 1, 0);
        } else {
            this.up.divideScalar(distBefore);
        }

        // Режим свободного полёта (noclip): без гравитации и коллизий с поверхностью
        if (this.noclip) {
            pos.addScaledVector(this.velocity, dt);
            this.up.subVectors(pos, planetPos).normalize();
            this.isGrounded = false;
            alignQuaternionToUp(this.transform.quaternion, this.up, 0.14);
            return;
        }

        // Режим космического ранца / межпланетного перелёта (F): без гравитации, но с коллизией поверхности
        if (this.spaceFlight) {
            pos.addScaledVector(this.velocity, dt);
            this.up.subVectors(pos, planetPos);
            const curDist = this.up.length();
            if (curDist > 0.0001) this.up.divideScalar(curDist);
            else this.up.set(0, 1, 0);

            const targetR = this.planet.getSurfaceRadiusAt(this.up) + this.groundOffset;
            if (curDist < targetR) {
                pos.copy(planetPos).addScaledVector(this.up, targetR);
                const vRad = this.velocity.dot(this.up);
                if (vRad < 0) this.velocity.addScaledVector(this.up, -vRad);
            }
            this.isGrounded = false;
            this.isInWater = false;
            this.isSubmerged = false;
            // Плавный разворот вертикали при смене планеты в космосе
            alignQuaternionToUp(this.transform.quaternion, this.up, 0.08);
            return;
        }

        // Проверка нахождения в воде (ТОЛЬКО в помеченных генератором водоёмах — не в сухих кратерах/разломах!)
        const seaRadius = this.planet.radius + (this.planet.generator?.seaLevel ?? 0);
        const biomeHere = this.planet.sampleBiomeAt ? this.planet.sampleBiomeAt(this.up) : null;
        const hasWaterHere = biomeHere ? biomeHere.isWater : false;
        this.isInWater = hasWaterHere && distBefore < seaRadius + 0.35;
        this.isSubmerged = hasWaterHere && distBefore + 0.65 < seaRadius;

        // 2. Радиальная гравитация (в воде действует плавучесть и гидродинамическое сопротивление)
        if (this.isInWater) {
            const waterDrag = Math.pow(0.88, dt * 60);
            this.velocity.multiplyScalar(waterDrag);
            // Мягкая плавучесть у поверхности, лёгкое замедленное погружение на глубине
            const depth = seaRadius - distBefore;
            const buoyancyAccel = depth > 0.2 ? 1.5 : -4.0;
            this.velocity.addScaledVector(this.up, buoyancyAccel * dt);
        } else if (this.useGravity && !wasGrounded) {
            this.velocity.addScaledVector(this.up, -this.planet.gravity * dt);
        }

        // 3. Поверхностное трение только по касательной к сфере (на суше)
        if (!this.isInWater && wasGrounded && this.friction > 0) {
            const vRadScalar = this.velocity.dot(this.up);
            this._radialVel.copy(this.up).multiplyScalar(vRadScalar);
            this._tangentVel.subVectors(this.velocity, this._radialVel);

            const damping = Math.pow(1 - this.friction, dt * 60);
            this._tangentVel.multiplyScalar(damping);
            if (this._tangentVel.lengthSq() < 0.0025) {
                this._tangentVel.set(0, 0, 0);
            }

            this.velocity.copy(this._tangentVel).add(this._radialVel);
        }

        // 4. Интеграция позиции с защитой от забегания на отвесные скалы и «трамплинов» на склонах
        this._prevPos.copy(pos);
        this._prevUp.copy(this.up);
        const prevSurfRadius = this.planet.getSurfaceRadiusAt(this._prevUp) + this.groundOffset;

        // Ограничиваем максимальную скорость на поверхности/в падении, чтобы физика не разгонялась бесконтрольно
        const maxSpeed = 65.0;
        if (this.velocity.lengthSq() > maxSpeed * maxSpeed) {
            this.velocity.setLength(maxSpeed);
        }

        pos.addScaledVector(this.velocity, dt);

        // 5. Разрешение коллизии с поверхностью планеты + прилипание к склонам/кривизне сферы
        this.up.subVectors(pos, planetPos);
        let currentDist = this.up.length();
        if (currentDist > 0.0001) {
            this.up.divideScalar(currentDist);
        } else {
            this.up.set(0, 1, 0);
        }

        let targetRadius = this.planet.getSurfaceRadiusAt(this.up) + this.groundOffset;

        // Если на земле упёрлись в отвесную скалу (подъём круче ~52°) — блокируем шаг в стену, не подкидывая игрока вверх
        const horizStep = this._tmpDelta.subVectors(pos, this._prevPos).length();
        const surfRise = targetRadius - prevSurfRadius;
        if (wasGrounded && !this._justJumped && horizStep > 0.005 && surfRise > 0.25 && (surfRise / horizStep) > this.maxWalkableSlope) {
            pos.copy(this._prevPos);
            this.up.copy(this._prevUp);
            currentDist = prevSurfRadius;
            targetRadius = prevSurfRadius;
            // Гасим горизонтальную скорость в стену скалы
            this.velocity.multiplyScalar(0.15);
        }

        const vRadAfter = this.velocity.dot(this.up);

        // Приземление или удержание на склоне (не сдёргиваем вниз, если игрок стоит на конвейере/крыше!)
        const isWithinSnap = wasGrounded && !wasOnStructure && !this._justJumped && vRadAfter <= 1.2 && (currentDist - targetRadius) <= this.groundSnapDistance;

        if (currentDist <= targetRadius || isWithinSnap) {
            pos.copy(planetPos).addScaledVector(this.up, targetRadius);

            // На земле/склоне всегда обнуляем паразитную радиальную скорость (кроме явного прыжка Space)
            if (!this._justJumped) {
                this.velocity.addScaledVector(this.up, -vRadAfter);
            }
            this.isGrounded = true;
        } else {
            // Если сошли со слишком крутого обрыва — применяем гравитацию сразу
            if (wasGrounded && this.useGravity) {
                this.velocity.addScaledVector(this.up, -this.planet.gravity * dt);
            }
            this.isGrounded = false;
        }
        this._justJumped = false;

        // 6. OBB-коллизии со всеми постройками + конвейерное движение и поворот камеры на поворотах
        if (this.buildingManager) {
            this._resolveBuildingCollisions(pos, dt);
        }
        if (this.splineConveyorSystem) {
            this._resolveSplineConveyorCollisions(pos, dt);
        }

        // 7. Выравнивание локальной оси +Y объекта по нормали сферы (плавно в воздухе, мгновенно на земле)
        alignQuaternionToUp(this.transform.quaternion, this.up, this.isGrounded ? 1.0 : 0.15);
    }

    _resolveSplineConveyorCollisions(pos, dt) {
        const splines = this.splineConveyorSystem.splines;
        if (!splines || splines.length === 0) return;

        const halfWidth = 0.72 + this.playerRadius * 0.65;
        const halfWidthSq = halfWidth * halfWidth;
        const beltCarrySpeed = 3.2;

        for (let i = 0; i < splines.length; i++) {
            const s = splines[i];
            const samples = s.samples;
            if (samples.length < 2) continue;

            // Быстрое отсечение по расстоянию до середины сплайна
            const mid = samples[samples.length >> 1].pos;
            const maxReach = s.length * 0.55 + 4.0;
            if (pos.distanceToSquared(mid) > maxReach * maxReach) continue;

            // Ищем ближайшую точку на сэмплах сплайна
            let bestSample = null;
            let bestDistSq = Infinity;
            for (let k = 0; k < samples.length; k++) {
                const d2 = pos.distanceToSquared(samples[k].pos);
                if (d2 < bestDistSq) {
                    bestDistSq = d2;
                    bestSample = samples[k];
                }
            }
            if (!bestSample || bestDistSq > 9.0) continue;

            this._tmpDelta.subVectors(pos, bestSample.pos);
            const relUp = this._tmpDelta.dot(bestSample.up);
            const relRight = this._tmpDelta.dot(bestSample.right);

            if (Math.abs(relRight) > halfWidth) continue;

            const feetY = relUp - this.groundOffset;
            const headY = relUp + this.groundOffset;
            const beltTopY = 0.14;
            const beltBotY = -0.22;

            if (feetY > beltTopY + 0.18 || headY < beltBotY) continue;

            const vRad = this.velocity.dot(this.up);
            // Игрок стоит / зашагивает на полотно сплайна (допускаем шаг вверх с земли на невысокую ленту)
            if (feetY >= -0.82 && vRad <= 2.2) {
                pos.addScaledVector(bestSample.up, (beltTopY - feetY));
                if (vRad < 0) {
                    this.velocity.addScaledVector(this.up, -vRad);
                }
                this.isGrounded = true;
                this._onStructure = true;

                // Плавный перенос игрока вдоль направления движения ленты
                pos.addScaledVector(bestSample.tangent, beltCarrySpeed * dt);
            } else {
                // Боковая коллизия с бортиком (если лента высоко на опорах)
                const sign = relRight >= 0 ? 1 : -1;
                const push = (halfWidth - Math.abs(relRight)) * sign;
                pos.addScaledVector(bestSample.right, push);
            }
        }
    }

    _resolveBuildingCollisions(pos, dt) {
        const grid = this.buildingManager.grid;
        const centerCell = grid.worldPosToCell(pos);
        const beltCarrySpeed = 3.2; // м/с перемещение игрока на конвейере

        // Проверяем 3x3 окрестность ячеек вокруг игрока (O(1))
        for (let dv = -1; dv <= 1; dv++) {
            for (let du = -1; du <= 1; du++) {
                const cell = grid.getNeighbor(centerCell.faceId, centerCell.u, centerCell.v, du, dv);
                const building = this.buildingManager.getBuildingAt(cell.cellId);
                if (!building) continue;

                const def = BuildingRegistry.get(building.typeId);
                if (!def || !def.size) continue;

                const isBelt = building.typeId === 'conveyor';
                const [sx, sy, sz] = def.size;
                const halfX = (isBelt && building.conveyorShape !== 'conveyor' ? 1.55 : sx * 0.5) + this.playerRadius;
                const halfZ = (isBelt ? (sz * (building.slopeScaleZ ?? 1.0)) * 0.5 : sz * 0.5) + this.playerRadius;

                // Переводим позицию игрока в локальное пространство здания (OBB)
                this._tmpInvQuat.copy(building.quaternion).invert();
                this._tmpLocalPos.subVectors(pos, building.worldPos).applyQuaternion(this._tmpInvQuat);

                const feetY = this._tmpLocalPos.y - this.groundOffset;
                const headY = this._tmpLocalPos.y + this.groundOffset;

                if (
                    Math.abs(this._tmpLocalPos.x) >= halfX ||
                    Math.abs(this._tmpLocalPos.z) >= halfZ ||
                    feetY >= sy + 0.08 ||
                    headY <= 0
                ) {
                    continue;
                }

                // Определяем: встал ли игрок сверху на крышу/ленту или упёрся в стену
                const stepAllowance = isBelt ? 0.8 : 0.45;
                const vRad = this.velocity.dot(this.up);
                const landingOnTop = (feetY >= sy - stepAllowance) && vRad <= 1.2;

                if (landingOnTop) {
                    // Ставим игрока ровно на верхнюю поверхность сооружения
                    this._tmpLocalPos.y = sy + this.groundOffset;
                    pos.copy(this._tmpLocalPos).applyQuaternion(building.quaternion).add(building.worldPos);

                    if (vRad < 0) {
                        this.velocity.addScaledVector(this.up, -vRad);
                    }
                    this.isGrounded = true;

                    // Если стоим на конвейере — двигаем игрока по ленте (и поворачиваем камеру на дуге!)
                    if (isBelt && dt > 0) {
                        this._applyConveyorMotion(pos, building, this._tmpLocalPos, beltCarrySpeed, dt);
                    }
                } else if (!isBelt) {
                    // Выталкивание по минимальной оси проникновения (X или Z) в локальном пространстве здания
                    const penX = halfX - Math.abs(this._tmpLocalPos.x);
                    const penZ = halfZ - Math.abs(this._tmpLocalPos.z);

                    if (penX < penZ) {
                        const signX = this._tmpLocalPos.x >= 0 ? 1 : -1;
                        this._tmpPushWorld.set(signX, 0, 0).applyQuaternion(building.quaternion);
                        pos.addScaledVector(this._tmpPushWorld, penX);
                    } else {
                        const signZ = this._tmpLocalPos.z >= 0 ? 1 : -1;
                        this._tmpPushWorld.set(0, 0, signZ).applyQuaternion(building.quaternion);
                        pos.addScaledVector(this._tmpPushWorld, penZ);
                    }

                    const vInto = this.velocity.dot(this._tmpPushWorld);
                    if (vInto < 0) {
                        this.velocity.addScaledVector(this._tmpPushWorld, -vInto);
                    }
                }
            }
        }
    }

    /**
     * Перемещает игрока по прямой или поворотной ленте конвейера,
     * плавно доворачивая рыскание игрока/камеры на 90°-поворотах.
     */
    _applyConveyorMotion(pos, belt, localPos, speed, dt) {
        const shape = belt.conveyorShape ?? 'conveyor';

        if (shape === 'conveyor_left' || shape === 'conveyor_right') {
            const dirSign = shape === 'conveyor_left' ? 1 : -1;
            const pivotX = -1.58 * dirSign;
            const pivotZ = -1.58;

            const rx = localPos.x - pivotX;
            const rz = localPos.z - pivotZ;
            const r = Math.max(0.6, Math.sqrt(rx * rx + rz * rz));

            // Касательная к дуге в локальной плоскости XZ:
            // Для left (dirSign = +1): вход (-1.58, 0) -> rx=0, rz=+1.58 -> касательная (+1, 0) = (+rz/r, -rx/r)
            // Для right (dirSign = -1): вход (+1.58, 0) -> rx=0, rz=+1.58 -> касательная (-1, 0) = (-rz/r, +rx/r)
            const tx = (dirSign * rz) / r;
            const tz = (-dirSign * rx) / r;

            this._tmpBeltDir.set(tx, 0, tz).applyQuaternion(belt.quaternion).normalize();
            pos.addScaledVector(this._tmpBeltDir, speed * dt);

            // Угловая скорость поворота игрока/камеры вдоль дуги конвейера
            const angularVel = (speed / r) * dt * dirSign;
            this._tmpBeltYaw.setFromAxisAngle(this.up, angularVel);
            this.transform.quaternion.premultiply(this._tmpBeltYaw).normalize();
        } else {
            this._tmpBeltDir.set(0, 0, -1).applyQuaternion(belt.quaternion).normalize();
            pos.addScaledVector(this._tmpBeltDir, speed * dt);
        }
    }
}
