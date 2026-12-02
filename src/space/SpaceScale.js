// src/space/SpaceScale.js
// Единая гибридная шкала расстояний Planetoria:
// 1 а.е. = 2 500 км (2 500 000 м).
// На поверхности: метры (< 1 км) и километры (< 0.05 а.е.).
// В межпланетном пространстве: астрономические единицы (а.е.).

export const AU_METERS = 2_500_000; // 1 а.е. = 2 500 км
export const AU_THRESHOLD_METERS = AU_METERS * 0.05; // 125 км -> переход на а.е.

/**
 * Форматирует расстояние в метрах в гибридную шкалу (м / км / а.е.).
 * @param {number} meters
 * @returns {string}
 */
export function formatDistance(meters) {
    const absM = Math.max(0, meters);
    if (absM < 1000) {
        return `${Math.round(absM)} м`;
    }
    if (absM < AU_THRESHOLD_METERS) {
        const km = absM / 1000;
        return km >= 100 ? `${km.toFixed(0)} км` : `${km.toFixed(1)} км`;
    }
    const au = absM / AU_METERS;
    if (au >= 10) return `${au.toFixed(1)} а.е.`;
    return `${au.toFixed(2)} а.е.`;
}

/**
 * Переводит астрономические единицы в метры.
 */
export function auToMeters(au) {
    return au * AU_METERS;
}

