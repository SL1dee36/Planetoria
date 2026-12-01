// kernel/bench/bench.js
// Автономный редактор 3D-моделей из примитивов и 2D-текстур для LuminaEngine.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const canvas = document.getElementById('bench-canvas');
const wrap = document.getElementById('viewport-wrap');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(wrap.clientWidth, wrap.clientHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1120);

const camera = new THREE.PerspectiveCamera(55, wrap.clientWidth / wrap.clientHeight, 0.1, 200);
camera.position.set(4.5, 3.8, 5.5);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;

scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
dirLight.position.set(6, 10, 7);
scene.add(dirLight);

scene.add(new THREE.GridHelper(12, 12, 0x334155, 0x1e293b));
scene.add(new THREE.AxesHelper(2));

window.addEventListener('resize', () => {
    renderer.setSize(wrap.clientWidth, wrap.clientHeight);
    camera.aspect = wrap.clientWidth / wrap.clientHeight;
    camera.updateProjectionMatrix();
});

// 2D Texture Canvas (32x32) -> THREE.CanvasTexture
const texCanvas = document.getElementById('tex-canvas');
const texCtx = texCanvas.getContext('2d');
texCtx.fillStyle = '#94a3b8';
texCtx.fillRect(0, 0, 32, 32);
texCtx.strokeStyle = '#475569';
texCtx.strokeRect(0.5, 0.5, 31, 31);

const sharedTexture = new THREE.CanvasTexture(texCanvas);
sharedTexture.magFilter = THREE.NearestFilter;
sharedTexture.minFilter = THREE.NearestFilter;
sharedTexture.colorSpace = THREE.SRGBColorSpace;

const modelGroup = new THREE.Group();
scene.add(modelGroup);

const parts = [];
let selectedId = null;
let nextPartId = 1;

function createGeometryByType(type) {
    switch (type) {
        case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
        case 'cone': return new THREE.ConeGeometry(0.5, 1, 10);
        case 'sphere': return new THREE.SphereGeometry(0.5, 14, 10);
        case 'box':
        default: return new THREE.BoxGeometry(1, 1, 1);
    }
}

function addPart(type, data = null) {
    const geo = createGeometryByType(type);
    const useTex = data?.useTexture ?? true;
    const mat = new THREE.MeshStandardMaterial({
        color: data?.color ?? '#ffffff',
        metalness: data?.metalness ?? 0.3,
        roughness: data?.roughness ?? 0.5,
        map: useTex ? sharedTexture : null
    });

    const mesh = new THREE.Mesh(geo, mat);
    if (data?.position) mesh.position.fromArray(data.position);
    else mesh.position.set(0, 0.5, 0);

    if (data?.rotation) mesh.rotation.fromArray(data.rotation);
    if (data?.scale) mesh.scale.fromArray(data.scale);

    modelGroup.add(mesh);

    const part = {
        id: nextPartId++,
        name: `${type}_${nextPartId - 1}`,
        type,
        useTexture: useTex,
        mesh
    };
    parts.push(part);
    selectPart(part.id);
    return part;
}

function selectPart(id) {
    selectedId = id;
    renderPartsList();
    syncInspector();
}

function getSelectedPart() {
    return parts.find((p) => p.id === selectedId) ?? null;
}

function renderPartsList() {
    const listEl = document.getElementById('parts-list');
    listEl.innerHTML = '';
    for (const p of parts) {
        const row = document.createElement('div');
        row.className = `part-item${p.id === selectedId ? ' active' : ''}`;
        row.innerHTML = `<span>${p.name}</span><span style="color:#94a3b8">${p.type}</span>`;
        row.addEventListener('click', () => selectPart(p.id));
        listEl.appendChild(row);
    }
}

const posInputs = [document.getElementById('pos-x'), document.getElementById('pos-y'), document.getElementById('pos-z')];
const rotInputs = [document.getElementById('rot-x'), document.getElementById('rot-y'), document.getElementById('rot-z')];
const sclInputs = [document.getElementById('scl-x'), document.getElementById('scl-y'), document.getElementById('scl-z')];
const colorInput = document.getElementById('mat-color');
const metalInput = document.getElementById('mat-metal');
const roughInput = document.getElementById('mat-rough');
const useTexInput = document.getElementById('mat-use-tex');

function syncInspector() {
    const p = getSelectedPart();
    const inspector = document.getElementById('inspector');
    if (!p) {
        inspector.style.display = 'none';
        return;
    }
    inspector.style.display = 'flex';
    const m = p.mesh;

    posInputs[0].value = m.position.x.toFixed(2);
    posInputs[1].value = m.position.y.toFixed(2);
    posInputs[2].value = m.position.z.toFixed(2);

    const radToDeg = 180 / Math.PI;
    rotInputs[0].value = Math.round(m.rotation.x * radToDeg);
    rotInputs[1].value = Math.round(m.rotation.y * radToDeg);
    rotInputs[2].value = Math.round(m.rotation.z * radToDeg);

    sclInputs[0].value = m.scale.x.toFixed(2);
    sclInputs[1].value = m.scale.y.toFixed(2);
    sclInputs[2].value = m.scale.z.toFixed(2);

    colorInput.value = `#${m.material.color.getHexString()}`;
    metalInput.value = m.material.metalness;
    roughInput.value = m.material.roughness;
    useTexInput.checked = p.useTexture;
}

function applyInspectorToPart() {
    const p = getSelectedPart();
    if (!p) return;
    const m = p.mesh;

    m.position.set(parseFloat(posInputs[0].value) || 0, parseFloat(posInputs[1].value) || 0, parseFloat(posInputs[2].value) || 0);

    const degToRad = Math.PI / 180;
    m.rotation.set(
        (parseFloat(rotInputs[0].value) || 0) * degToRad,
        (parseFloat(rotInputs[1].value) || 0) * degToRad,
        (parseFloat(rotInputs[2].value) || 0) * degToRad
    );

    m.scale.set(
        Math.max(0.05, parseFloat(sclInputs[0].value) || 1),
        Math.max(0.05, parseFloat(sclInputs[1].value) || 1),
        Math.max(0.05, parseFloat(sclInputs[2].value) || 1)
    );

    m.material.color.set(colorInput.value);
    m.material.metalness = parseFloat(metalInput.value);
    m.material.roughness = parseFloat(roughInput.value);
    p.useTexture = useTexInput.checked;
    m.material.map = p.useTexture ? sharedTexture : null;
    m.material.needsUpdate = true;
}

[...posInputs, ...rotInputs, ...sclInputs, colorInput, metalInput, roughInput, useTexInput].forEach((el) => {
    el.addEventListener('input', applyInspectorToPart);
});

document.querySelectorAll('[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => addPart(btn.dataset.add));
});

document.getElementById('btn-delete-part').addEventListener('click', () => {
    const idx = parts.findIndex((p) => p.id === selectedId);
    if (idx === -1) return;
    const [removed] = parts.splice(idx, 1);
    modelGroup.remove(removed.mesh);
    removed.mesh.geometry.dispose();
    removed.mesh.material.dispose();
    selectPart(parts[0]?.id ?? null);
});

// Рисование на 2D-канвасе текстуры
let isDrawing = false;
const texColorInput = document.getElementById('tex-color');

function paintAtEvent(e) {
    const rect = texCanvas.getBoundingClientRect();
    const px = Math.floor(((e.clientX - rect.left) / rect.width) * texCanvas.width);
    const py = Math.floor(((e.clientY - rect.top) / rect.height) * texCanvas.height);
    if (px < 0 || px >= texCanvas.width || py < 0 || py >= texCanvas.height) return;

    texCtx.fillStyle = texColorInput.value;
    texCtx.fillRect(px, py, 1, 1);
    sharedTexture.needsUpdate = true;
}

texCanvas.addEventListener('mousedown', (e) => { isDrawing = true; paintAtEvent(e); });
window.addEventListener('mouseup', () => { isDrawing = false; });
texCanvas.addEventListener('mousemove', (e) => { if (isDrawing) paintAtEvent(e); });

document.getElementById('btn-tex-fill').addEventListener('click', () => {
    texCtx.fillStyle = texColorInput.value;
    texCtx.fillRect(0, 0, texCanvas.width, texCanvas.height);
    sharedTexture.needsUpdate = true;
});

document.getElementById('btn-tex-clear').addEventListener('click', () => {
    texCtx.fillStyle = '#94a3b8';
    texCtx.fillRect(0, 0, texCanvas.width, texCanvas.height);
    sharedTexture.needsUpdate = true;
});

// Экспорт / Импорт JSON модели и PNG текстуры
document.getElementById('btn-export-json').addEventListener('click', () => {
    const payload = {
        format: 'lumina-model-v1',
        textureDataUrl: texCanvas.toDataURL('image/png'),
        parts: parts.map((p) => ({
            type: p.type,
            position: p.mesh.position.toArray(),
            rotation: [p.mesh.rotation.x, p.mesh.rotation.y, p.mesh.rotation.z],
            scale: p.mesh.scale.toArray(),
            color: `#${p.mesh.material.color.getHexString()}`,
            metalness: p.mesh.material.metalness,
            roughness: p.mesh.material.roughness,
            useTexture: p.useTexture
        }))
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'model.lumina-model.json';
    a.click();
    URL.revokeObjectURL(a.href);
});

const fileInput = document.getElementById('file-import');
document.getElementById('btn-import-json').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
        const data = JSON.parse(reader.result);
        while (parts.length > 0) {
            const p = parts.pop();
            modelGroup.remove(p.mesh);
            p.mesh.geometry.dispose();
            p.mesh.material.dispose();
        }
        nextPartId = 1;

        if (data.textureDataUrl) {
            const img = new Image();
            img.onload = () => {
                texCtx.clearRect(0, 0, texCanvas.width, texCanvas.height);
                texCtx.drawImage(img, 0, 0, texCanvas.width, texCanvas.height);
                sharedTexture.needsUpdate = true;
            };
            img.src = data.textureDataUrl;
        }

        for (const partData of data.parts ?? []) {
            addPart(partData.type, partData);
        }
    };
    reader.readAsText(file);
    fileInput.value = '';
});

document.getElementById('btn-export-png').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = texCanvas.toDataURL('image/png');
    a.download = 'texture.png';
    a.click();
});

// Стартовый примитив
addPart('box');

function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
}
animate();
