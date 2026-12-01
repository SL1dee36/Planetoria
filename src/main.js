// src/main.js
// Точка входа игры Planetoria: инициализация LuminaEngine, сцены, планеты и игрока.

import * as THREE from 'three';
import { Engine, GameObject } from '../kernel/lumina/index.js';
import { Planet } from './planet/Planet.js';
import { SphericalBody } from './planet/SphericalBody.js';
import { PlayerController } from './planet/PlayerController.js';

// 1. Инициализация ядра движка
const engine = new Engine('gameCanvas');
engine.renderer.scene.background = new THREE.Color(0x04070d);
engine.renderer.camera.far = 5000;
engine.renderer.camera.updateProjectionMatrix();

// 2. Космическое освещение (Солнце + мягкий космический свет)
const ambientLight = new THREE.AmbientLight(0x88aadd, 0.45);
engine.renderer.scene.add(ambientLight);

const sunLight = new THREE.DirectionalLight(0xfff4e0, 1.8);
sunLight.position.set(120, 90, 100);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.14;
sunLight.shadow.radius = 4.0;
sunLight.shadow.camera.near = 20;
sunLight.shadow.camera.far = 300;
const d = 70;
sunLight.shadow.camera.left = -d;
sunLight.shadow.camera.right = d;
sunLight.shadow.camera.top = d;
sunLight.shadow.camera.bottom = -d;
engine.renderer.scene.add(sunLight);

// 3. Звездный фон (простое облако точек)
{
    const starCount = 1200;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const r = 800 + Math.random() * 400;
        starPositions[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
        starPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
        starPositions[i * 3 + 2] = r * Math.cos(phi);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xddeeff, size: 1.8, sizeAttenuation: true });
    engine.renderer.scene.add(new THREE.Points(starGeo, starMat));
}

// 4. Создание сферической планеты
const planetObj = new GameObject('Exoplanet_Alpha');
const planet = planetObj.addComponent(Planet, {
    radius: 45,
    chunkWorldSize: 24,
    maxChunksPerFrame: 5,
    noiseScale: 2.2,
    heightAmplitude: 3.2,
    gravity: 32.0,
    seed: 4201
});
engine.addGameObject(planetObj);

// 5. Создание игрока (инженер-робот / капсула) на северном полюсе планеты
const playerObj = new GameObject('Player');

const bodyMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.45, 1.0, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.4, metalness: 0.3 })
);
bodyMesh.castShadow = true;
playerObj.transform.add(bodyMesh);

// Небольшой визор спереди (-Z), чтобы видеть направление взгляда игрока
const visorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.25, 0.3),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.8 })
);
visorMesh.position.set(0, 0.45, -0.38);
playerObj.transform.add(visorMesh);

const spawnDir = new THREE.Vector3(0, 1, 0);
const spawnHeight = planet.getSurfaceRadiusAt(spawnDir) + 4.0;
playerObj.transform.position.copy(spawnDir).multiplyScalar(spawnHeight);

playerObj.addComponent(SphericalBody, {
    planet,
    groundOffset: 0.95,
    friction: 0.22
});
playerObj.addComponent(PlayerController, {
    moveSpeed: 12.0,
    sprintMultiplier: 1.8,
    jumpSpeed: 12.0,
    cameraDistance: 16.0
});

engine.setPlayer(playerObj);
engine.addGameObject(playerObj);

// 6. Запуск цикла симуляции и рендера
engine.start();
