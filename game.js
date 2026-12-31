// Load the bundled renderer so the game does not depend on a network library.
import * as THREE from "./vendor/three.module.js";

// Keep references to the page elements updated by the game loop and menus.
const canvas = document.querySelector("#scene");
const gameRoot = document.querySelector("#game");
const speedLabel = document.querySelector("#speed");
const speedFill = document.querySelector("#speed-fill");
const driveStatus = document.querySelector("#drive-status");
const startScreen = document.querySelector("#start-screen");
const hint = document.querySelector("#hint");
const raceHud = document.querySelector("#race-hud");
const lapCounter = document.querySelector("#lap-counter");
const raceTimer = document.querySelector("#race-timer");
const raceAnnouncement = document.querySelector("#race-announcement");
const resultsScreen = document.querySelector("#results-screen");
const resultsSummary = document.querySelector("#results-summary");
const resultsList = document.querySelector("#results-list");
const settingsScreen = document.querySelector("#settings-screen");
const settingsStatus = document.querySelector("#settings-status");
const pauseScreen = document.querySelector("#pause-screen");
const pauseButton = document.querySelector("#pause-button");
const steeringControls = document.querySelector(".steering-controls");
const enableTiltButton = document.querySelector("#enable-tilt");
const installButton = document.querySelector("#install-button");
const menuBestTime = document.querySelector("#menu-best-time");
const carNameLabel = document.querySelector("#car-name");
const carClassLabel = document.querySelector("#car-class");
const mapNameLabel = document.querySelector("#map-name");
const mapDescriptionLabel = document.querySelector("#map-description");
const mapCountLabel = document.querySelector("#map-count");
const trackNameLabel = document.querySelector("#track-label-name");

// Store current inputs, saved preferences, and status messages shared by UI systems.
const input = { left: false, right: false, gas: false, brake: false, nitro: false };
// Use stable browser-storage keys and safe defaults for a fresh player profile.
const settingsStorageKey = "coastline-run-settings";
const bestTimesStorageKey = "coastline-run-best-times";
const defaultSettings = { musicVolume: 0.6, effectsVolume: 0.75, quality: "medium", steering: "buttons", selectedCar: 0, selectedMap: 0 };
let storageWarning = "";
let audioStatus = "";
let offlineStatus = "";
let deferredInstallPrompt = null;

// Read saved JSON safely and report storage failures instead of hiding them.
function readSavedData(key, fallback) {
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? fallback : JSON.parse(saved);
  } catch (error) {
    console.warn(`Unable to read ${key} from local storage.`, error);
    storageWarning = "Browser storage is unavailable; changes will not be saved.";
    return fallback;
  }
}

// Restore valid settings and use defaults for missing or out-of-range values.
function loadSettings() {
  const saved = readSavedData(settingsStorageKey, {});
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return { ...defaultSettings };
  return {
    musicVolume: Number.isFinite(saved.musicVolume) ? THREE.MathUtils.clamp(saved.musicVolume, 0, 1) : defaultSettings.musicVolume,
    effectsVolume: Number.isFinite(saved.effectsVolume) ? THREE.MathUtils.clamp(saved.effectsVolume, 0, 1) : defaultSettings.effectsVolume,
    quality: ["low", "medium", "high"].includes(saved.quality) ? saved.quality : defaultSettings.quality,
    steering: ["buttons", "tilt"].includes(saved.steering) ? saved.steering : defaultSettings.steering,
    selectedCar: Number.isInteger(saved.selectedCar) && saved.selectedCar >= 0 && saved.selectedCar < 5 ? saved.selectedCar : 0,
    selectedMap: Number.isInteger(saved.selectedMap) && saved.selectedMap >= 0 && saved.selectedMap < 3 ? saved.selectedMap : 0,
  };
}

// Restore only valid positive lap times from browser storage.
function loadBestTimes() {
  const saved = readSavedData(bestTimesStorageKey, {});
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([, time]) => typeof time === "number" && Number.isFinite(time) && time > 0));
}

// Load preferences and initialize sensor and pause state before building the scene.
const settings = loadSettings();
let bestTimes = loadBestTimes();
let tiltValue = null;
let tiltCenter = null;
let tiltReady = false;
let tiltListenerAttached = false;
let raceBeforePause = "running";
let steeringStatus = "";

// Synthesize all music and driving effects with Web Audio instead of asset files.
class SynthesizedSound {
  // Defer audio-node creation until the player interacts with the game.
  constructor() {
    this.context = null;
    this.musicGain = null;
    this.effectsGain = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.engineOscillators = [];
    this.musicTimer = null;
    this.musicStep = 0;
    this.lastEngineUpdate = 0;
    this.engineLevel = 0;
    this.wasBoosting = false;
  }

  // Create the shared audio graph and continuous engine oscillators on demand.
  createContext() {
    if (this.context) return true;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      audioStatus = "Web Audio is unavailable in this browser.";
      return false;
    }
    try {
      this.context = new AudioContextClass();
      this.musicGain = this.context.createGain();
      this.effectsGain = this.context.createGain();
      this.engineGain = this.context.createGain();
      this.engineFilter = this.context.createBiquadFilter();
      this.engineFilter.type = "lowpass";
      this.engineFilter.frequency.value = 700;
      this.engineGain.gain.value = 0;
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.effectsGain);
      this.musicGain.connect(this.context.destination);
      this.effectsGain.connect(this.context.destination);

      for (const [type, gain] of [["sawtooth", 0.62], ["triangle", 0.38]]) {
        const oscillator = this.context.createOscillator();
        const oscillatorGain = this.context.createGain();
        oscillator.type = type;
        oscillatorGain.gain.value = gain;
        oscillator.connect(oscillatorGain);
        oscillatorGain.connect(this.engineFilter);
        oscillator.start();
        this.engineOscillators.push(oscillator);
      }
      this.setVolumes();
      return true;
    } catch (error) {
      console.error("Unable to initialize generated game audio.", error);
      this.context?.close();
      this.context = null;
      audioStatus = "Generated audio could not start on this device.";
      return false;
    }
  }

  // Apply the user's music and effects levels to their respective audio buses.
  setVolumes() {
    if (!this.context) return;
    const now = this.context.currentTime;
    this.musicGain.gain.setTargetAtTime(settings.musicVolume * 0.18, now, 0.04);
    this.effectsGain.gain.setTargetAtTime(settings.effectsVolume * 0.42, now, 0.04);
  }

  // Resume audio after a permitted user gesture and start the music sequence.
  async start() {
    if (!this.createContext()) {
      updateSettingsUI();
      return;
    }
    try {
      if (this.context.state !== "running") await this.context.resume();
      if (this.context.state !== "running") {
        audioStatus = "Audio is blocked; check this browser's sound permissions.";
        updateSettingsUI();
        return;
      }
      audioStatus = "";
      this.setVolumes();
      this.startMusic();
      updateSettingsUI();
    } catch (error) {
      console.error("Unable to resume generated game audio.", error);
      audioStatus = "Audio is blocked; check this browser's sound permissions.";
      updateSettingsUI();
    }
  }

  // Play a repeating code-generated melody while the game has audio enabled.
  startMusic() {
    if (this.musicTimer !== null) return;
    const melody = [392, 494, 587, 494, 440, 587, 659, 587, 392, 494, 587, 784, 659, 587, 494, 440];
    this.musicStep = 0;
    const playStep = () => {
      const step = this.musicStep % melody.length;
      this.playTone(melody[step], 0.27, 0.12, "triangle", this.musicGain);
      if (step % 4 === 0) this.playTone(melody[step] / 2, 0.42, 0.16, "sine", this.musicGain);
      this.musicStep += 1;
    };
    playStep();
    this.musicTimer = window.setInterval(playStep, 300);
  }

  // Shape a short synthesized note with an envelope and optional pitch sweep.
  playTone(frequency, duration, level, type, output, endFrequency = frequency) {
    if (!this.context || this.context.state !== "running") return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), now + duration);
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(level, now + 0.025);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.03);
  }

  // Change engine pitch with speed and trigger a one-shot tone when nitro begins.
  updateEngine(active, speedKmh, boosting) {
    if (!this.context) return;
    const now = this.context.currentTime;
    const boostIsActive = active && boosting;
    const targetLevel = active ? (boostIsActive ? 0.26 : 0.19) : 0;
    if (targetLevel !== this.engineLevel) {
      this.engineGain.gain.setTargetAtTime(targetLevel, now, 0.08);
      this.engineLevel = targetLevel;
    }
    if (active && now - this.lastEngineUpdate > 0.07) {
      const baseFrequency = 48 + speedKmh * 0.72;
      this.engineOscillators[0].frequency.setTargetAtTime(baseFrequency, now, 0.06);
      this.engineOscillators[1].frequency.setTargetAtTime(baseFrequency * 1.51, now, 0.06);
      this.engineFilter.frequency.setTargetAtTime(420 + speedKmh * 7.5, now, 0.08);
      this.lastEngineUpdate = now;
    }
    if (boostIsActive && !this.wasBoosting) this.playTone(170, 0.45, 0.42, "sawtooth", this.effectsGain, 720);
    this.wasBoosting = boostIsActive;
  }

  // Generate a brief noise-and-tone crash effect when cars collide.
  playCrash() {
    if (!this.context || this.context.state !== "running") return;
    const sampleCount = Math.floor(this.context.sampleRate * 0.2);
    const buffer = this.context.createBuffer(1, sampleCount, this.context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < sampleCount; index += 1) samples[index] = (Math.random() * 2 - 1) * (1 - index / sampleCount);

    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    const now = this.context.currentTime;
    noise.buffer = buffer;
    filter.type = "lowpass";
    filter.frequency.value = 850;
    envelope.gain.setValueAtTime(0.32, now);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    noise.connect(filter);
    filter.connect(envelope);
    envelope.connect(this.effectsGain);
    noise.start(now);
    noise.stop(now + 0.21);
    this.playTone(105, 0.18, 0.28, "triangle", this.effectsGain, 48);
  }
}

const sound = new SynthesizedSound();

// Build the scene, camera, renderer, and lighting used by every track.
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x91bfc7);
scene.fog = new THREE.Fog(0x91bfc7, 125, 330);

const camera = new THREE.PerspectiveCamera(56, 1, 0.1, 500);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, settings.quality === "low" ? 1 : settings.quality === "high" ? 1.7 : 1.35));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const hemisphere = new THREE.HemisphereLight(0xe6f6ff, 0x59664a, 2.1);
scene.add(hemisphere);
const sun = new THREE.DirectionalLight(0xffe0ab, 3.2);
sun.position.set(-65, 105, -30);
sun.castShadow = true;
sun.shadow.camera.left = -100;
sun.shadow.camera.right = 100;
sun.shadow.camera.top = 100;
sun.shadow.camera.bottom = -100;
scene.add(sun);

// Adapt pixel density and shadows to the selected graphics quality.
function applyGraphicsQuality() {
  const quality = settings.quality;
  const pixelRatioLimit = quality === "low" ? 1 : quality === "high" ? 1.7 : 1.35;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatioLimit));
  renderer.shadowMap.enabled = quality !== "low";
  sun.shadow.mapSize.set(quality === "high" ? 2048 : 1024, quality === "high" ? 2048 : 1024);
  sun.shadow.needsUpdate = true;
}
applyGraphicsQuality();

// Reuse common materials across the generated road and car geometry.
const materials = {
  grass: new THREE.MeshStandardMaterial({ color: 0x718c52, roughness: 1 }),
  road: new THREE.MeshStandardMaterial({ color: 0x353d40, roughness: 0.95 }),
  edge: new THREE.MeshStandardMaterial({ color: 0xe4e1cf, roughness: 1 }),
  line: new THREE.MeshStandardMaterial({ color: 0xf5ead1, roughness: 1 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x171a1b, roughness: 1 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x9ac9d0, roughness: 0.32, metalness: 0.1 }),
};

// Track metadata drives the selection UI and environment-specific rendering.
const mapDefinitions = [
  { name: "NIGHT CITY", description: "Neon-lit streets after dark.", environment: 0 },
  { name: "MOUNTAIN RUN", description: "A winding climb through the peaks.", environment: 1 },
  { name: "SEASIDE SPRINT", description: "Fast coastal curves above the water.", environment: 2 },
];
let selectedMapIndex = settings.selectedMap;
let trackCurve = createTrackCurve(selectedMapIndex);
let trackSamples = [];
let trackLengths = [];
let trackLength = 0;
const trackGroup = new THREE.Group();
scene.add(trackGroup);

// Create the closed centerline curve for the selected oval track.
function createTrackCurve(mapIndex) {
  let points;
  if (mapIndex === 0) {
    const ellipse = new THREE.EllipseCurve(0, 0, 52, 36, 0, Math.PI * 2, false, 0);
    points = ellipse.getPoints(128).slice(0, -1).map((point) => new THREE.Vector3(point.x, 0, point.y));
  } else if (mapIndex === 1) {
    points = Array.from({ length: 64 }, (_, index) => {
      const angle = (index / 64) * Math.PI * 2;
      const radius = 1 + 0.14 * Math.sin(3 * angle + 0.3) + 0.035 * Math.cos(5 * angle);
      return new THREE.Vector3(62 * radius * Math.cos(angle), 0, 48 * radius * Math.sin(angle));
    });
  } else {
    points = Array.from({ length: 64 }, (_, index) => {
      const angle = (index / 64) * Math.PI * 2;
      const radius = 1 + 0.055 * Math.sin(2 * angle + 0.5);
      return new THREE.Vector3(
        66 * radius * Math.cos(angle) + 5 * Math.cos(2 * angle),
        0,
        43 * radius * Math.sin(angle),
      );
    });
  }
  return new THREE.CatmullRomCurve3(points, true, "centripetal");
}

// Precompute sampled distances so vehicle positions can follow the track uniformly.
function updateTrackMeasurements() {
  trackSamples = trackCurve.getPoints(512);
  trackLengths = [0];
  for (let i = 1; i < trackSamples.length; i += 1) {
    trackLengths.push(trackLengths[i - 1] + trackSamples[i].distanceTo(trackSamples[i - 1]));
  }
  trackLength = trackLengths[trackLengths.length - 1];
}
updateTrackMeasurements();

// Convert a wrapped distance around the course into a curve parameter.
function trackAngleAtDistance(distance) {
  const wrappedDistance = ((distance % trackLength) + trackLength) % trackLength;
  let low = 1;
  let high = trackLengths.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (trackLengths[middle] < wrappedDistance) low = middle + 1;
    else high = middle;
  }
  const segmentLength = trackLengths[low] - trackLengths[low - 1];
  const segmentProgress = segmentLength === 0 ? 0 : (wrappedDistance - trackLengths[low - 1]) / segmentLength;
  return (low - 1 + segmentProgress) / (trackSamples.length - 1);
}

// Build a mesh ribbon along a curve for road surfaces and their edge strips.
function makeRibbon(curve, width, material, y, segments = 512) {
  const points = curve.getPoints(segments);
  const uniquePointCount = points.length - 1;
  const positions = [];
  const indices = [];
  for (let i = 0; i <= uniquePointCount; i += 1) {
    const point = points[i % uniquePointCount];
    const previous = points[(i - 1 + uniquePointCount) % uniquePointCount];
    const next = points[(i + 1) % uniquePointCount];
    const tangentX = next.x - previous.x;
    const tangentZ = next.z - previous.z;
    const tangentLength = Math.hypot(tangentX, tangentZ) || 1;
    const normalX = tangentZ / tangentLength;
    const normalZ = -tangentX / tangentLength;
    positions.push(point.x + normalX * width, y, point.z + normalZ * width);
    positions.push(point.x - normalX * width, y, point.z - normalZ * width);
  }
  for (let i = 0; i < uniquePointCount; i += 1) {
    const start = i * 2;
    indices.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  trackGroup.add(mesh);
  return mesh;
}

// Add one reusable low-poly box mesh at a requested position.
function addBox(parent, size, position, material, castShadow = true) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// Render many low-poly trees with instancing to reduce draw calls on phones.
function addTreeCluster(placements, crownColor = 0x3b684a) {
  if (placements.length === 0) return;
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x74573b, roughness: 1 });
  const crownMaterial = new THREE.MeshStandardMaterial({ color: crownColor, roughness: 1, flatShading: true });
  trunkMaterial.userData.trackOwned = true;
  crownMaterial.userData.trackOwned = true;
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.32, 2.2, 5), trunkMaterial, placements.length);
  const crowns = [0, 1, 2].map((layer) => new THREE.InstancedMesh(
    new THREE.ConeGeometry(1.55 - layer * 0.22, 2.5, 5),
    crownMaterial,
    placements.length,
  ));
  const transform = new THREE.Object3D();
  trunks.castShadow = true;
  crowns.forEach((crown) => { crown.castShadow = true; });
  placements.forEach(([x, z, scale], index) => {
    transform.position.set(x, 1.05 * scale, z);
    transform.rotation.set(0, 0, 0);
    transform.scale.setScalar(scale);
    transform.updateMatrix();
    trunks.setMatrixAt(index, transform.matrix);
    crowns.forEach((crown, layer) => {
      transform.position.set(x, (2.6 + layer * 1.1) * scale, z);
      transform.rotation.y = layer * 0.7;
      transform.updateMatrix();
      crown.setMatrixAt(index, transform.matrix);
    });
  });
  trunks.instanceMatrix.needsUpdate = true;
  crowns.forEach((crown) => {
    crown.instanceMatrix.needsUpdate = true;
    crown.computeBoundingSphere();
  });
  trunks.computeBoundingSphere();
  trackGroup.add(trunks, ...crowns);
}

// Add a faceted mountain landmark to the current track environment.
function makeMountain(x, z, radius, height, color) {
  const material = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 1 });
  material.userData.trackOwned = true;
  const mountain = new THREE.Mesh(
    new THREE.ConeGeometry(radius, height, 6, 1),
    material,
  );
  mountain.position.set(x, height / 2 - 0.3, z);
  mountain.rotation.y = (x + z) * 0.01;
  mountain.receiveShadow = true;
  trackGroup.add(mountain);
}

// Return the center point and local directions at a point on the course.
function trackFrame(parameter) {
  const point = trackCurve.getPoint(parameter);
  const tangent = trackCurve.getTangent(parameter).normalize();
  return {
    point,
    tangent,
    normal: new THREE.Vector3(tangent.z, 0, -tangent.x),
  };
}

// Dispose track-owned geometry and materials before switching maps.
function clearTrackGroup() {
  trackGroup.traverse((object) => {
    if (object.geometry) object.geometry.dispose();
    const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
    objectMaterials.forEach((material) => {
      if (material?.userData.trackOwned) material.dispose();
    });
  });
  trackGroup.clear();
}

// Place repeating trackside barriers as instanced meshes on both sides of the road.
function addTrackBarriers() {
  const segmentCount = Math.max(48, Math.ceil(trackLength / 6));
  const accentPerSide = Math.ceil(segmentCount / 4);
  const barrierGeometry = new THREE.BoxGeometry(3.7, 0.8, 0.65);
  const normalMaterial = new THREE.MeshStandardMaterial({ color: 0xe6e0d0, roughness: 1 });
  const accentMaterial = new THREE.MeshStandardMaterial({ color: 0xd25e49, roughness: 1 });
  normalMaterial.userData.trackOwned = true;
  accentMaterial.userData.trackOwned = true;
  const regular = new THREE.InstancedMesh(barrierGeometry, normalMaterial, 2 * (segmentCount - accentPerSide));
  const accent = new THREE.InstancedMesh(barrierGeometry, accentMaterial, 2 * accentPerSide);
  const transform = new THREE.Object3D();
  let regularIndex = 0;
  let accentIndex = 0;
  for (let i = 0; i < segmentCount; i += 1) {
    const parameter = trackAngleAtDistance(trackLength * i / segmentCount);
    const { point, tangent, normal } = trackFrame(parameter);
    transform.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0);
    transform.scale.setScalar(1);
    for (const side of [-1, 1]) {
      transform.position.set(point.x + normal.x * side * 7.8, 0.42, point.z + normal.z * side * 7.8);
      transform.updateMatrix();
      if (i % 4 === 0) accent.setMatrixAt(accentIndex++, transform.matrix);
      else regular.setMatrixAt(regularIndex++, transform.matrix);
    }
  }
  regular.instanceMatrix.needsUpdate = true;
  accent.instanceMatrix.needsUpdate = true;
  regular.instanceCount = regularIndex;
  accent.instanceCount = accentIndex;
  regular.castShadow = true;
  accent.castShadow = true;
  trackGroup.add(regular, accent);
}

// Populate the night course with a draw-call-efficient skyline.
function addCityBuildings() {
  const buildingCount = 72;
  const palettes = [0x252d46, 0x36304f, 0x253a4b];
  const buildings = palettes.map((color) => {
    const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.18, roughness: 0.8 });
    material.userData.trackOwned = true;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, buildingCount);
    mesh.castShadow = true;
    return mesh;
  });
  const transforms = buildings.map(() => new THREE.Object3D());
  const counts = [0, 0, 0];
  for (let i = 0; i < buildingCount; i += 1) {
    const parameter = (i / buildingCount + 0.13) % 1;
    const { point, tangent, normal } = trackFrame(parameter);
    const side = i % 2 === 0 ? -1 : 1;
    const height = 12 + (i % 6) * 5;
    const transform = transforms[i % buildings.length];
    transform.position.set(
      point.x + normal.x * side * (16 + (i % 4) * 4),
      height / 2 - 0.1,
      point.z + normal.z * side * (16 + (i % 4) * 4),
    );
    transform.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0);
    transform.scale.set(4 + (i % 3) * 2, height, 6 + (i % 4) * 2);
    transform.updateMatrix();
    buildings[i % buildings.length].setMatrixAt(counts[i % buildings.length]++, transform.matrix);
  }
  buildings.forEach((building, index) => {
    building.instanceCount = counts[index];
    building.instanceMatrix.needsUpdate = true;
    building.computeBoundingSphere();
  });
  trackGroup.add(...buildings);
}

// Calculate tree locations alongside the course and add them as instances.
function addSceneryTrees(count, offset, crownColor, scaleFactor = 1) {
  const placements = [];
  for (let i = 0; i < count; i += 1) {
    const parameter = (i / count + 0.04) % 1;
    const { point, normal } = trackFrame(parameter);
    const side = i % 2 === 0 ? -1 : 1;
    placements.push([
      point.x + normal.x * side * (offset + (i % 4) * 3),
      point.z + normal.z * side * (offset + (i % 4) * 3),
      (0.72 + (i % 4) * 0.13) * scaleFactor,
    ]);
  }
  addTreeCluster(placements, crownColor);
}

// Draw the start/finish marker as an instanced checkerboard across the road.
function addFinishLine() {
  const darkMaterial = new THREE.MeshBasicMaterial({ color: 0x171a1b });
  const lightMaterial = new THREE.MeshBasicMaterial({ color: 0xf3f0df });
  darkMaterial.userData.trackOwned = true;
  lightMaterial.userData.trackOwned = true;
  const squareGeometry = new THREE.PlaneGeometry(0.75, 0.7);
  const darkSquares = new THREE.InstancedMesh(squareGeometry, darkMaterial, 16);
  const lightSquares = new THREE.InstancedMesh(squareGeometry, lightMaterial, 16);
  const transform = new THREE.Object3D();
  const { point, tangent, normal } = trackFrame(0);
  transform.rotation.set(-Math.PI / 2, Math.atan2(tangent.x, tangent.z), 0);
  transform.scale.setScalar(1);
  let darkIndex = 0;
  let lightIndex = 0;
  for (let i = 0; i < 16; i += 1) {
    for (let row = 0; row < 2; row += 1) {
      const across = -6 + i * 0.75 + 0.375;
      const along = (row - 0.5) * 0.7;
      transform.position.set(
        point.x + normal.x * across + tangent.x * along,
        0.045,
        point.z + normal.z * across + tangent.z * along,
      );
      transform.updateMatrix();
      if ((i + row) % 2 === 0) darkSquares.setMatrixAt(darkIndex++, transform.matrix);
      else lightSquares.setMatrixAt(lightIndex++, transform.matrix);
    }
  }
  darkSquares.instanceMatrix.needsUpdate = true;
  lightSquares.instanceMatrix.needsUpdate = true;
  trackGroup.add(darkSquares, lightSquares);
}

// Rebuild the selected track's spline, surface, lighting, and themed scenery.
function buildTrackEnvironment(mapIndex) {
  clearTrackGroup();
  selectedMapIndex = mapIndex;
  trackCurve = createTrackCurve(mapIndex);
  updateTrackMeasurements();
  const nightCity = mapIndex === 0;
  const seaside = mapIndex === 2;
  const definition = mapDefinitions[mapIndex];
  scene.background.set(nightCity ? 0x111a31 : seaside ? 0x9bc8d0 : 0x91bfc7);
  scene.fog.color.set(nightCity ? 0x111a31 : seaside ? 0x9bc8d0 : 0x91bfc7);
  scene.fog.near = nightCity ? 75 : 125;
  scene.fog.far = nightCity ? 240 : 330;
  hemisphere.intensity = nightCity ? 1.05 : seaside ? 1.9 : 2.1;
  hemisphere.color.set(nightCity ? 0x8494c4 : seaside ? 0xe4f6ff : 0xe6f6ff);
  hemisphere.groundColor.set(nightCity ? 0x262d49 : seaside ? 0x76694d : 0x59664a);
  sun.intensity = nightCity ? 0.55 : seaside ? 2.7 : 3.2;
  sun.color.set(nightCity ? 0x99aaff : seaside ? 0xffedc4 : 0xffe0ab);

  const groundMaterial = new THREE.MeshStandardMaterial({
    color: nightCity ? 0x202736 : seaside ? 0xb7a27c : 0x718c52,
    roughness: 1,
  });
  groundMaterial.userData.trackOwned = true;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), groundMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.15;
  ground.receiveShadow = true;
  trackGroup.add(ground);

  if (seaside) {
    const waterMaterial = new THREE.MeshStandardMaterial({ color: 0x348b9b, roughness: 0.3, metalness: 0.12 });
    waterMaterial.userData.trackOwned = true;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(460, 560), waterMaterial);
    water.rotation.x = -Math.PI / 2;
    water.position.set(292, -0.12, 0);
    trackGroup.add(water);
  }

  makeRibbon(trackCurve, 7.1, materials.edge, 0.002);
  makeRibbon(trackCurve, 6.25, materials.road, 0.018);
  const centerLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(trackCurve.getPoints(256).map((point) => new THREE.Vector3(point.x, 0.045, point.z))),
    new THREE.LineDashedMaterial({
      color: nightCity ? 0x89a9ff : seaside ? 0xeaf9ed : 0xc8c3ab,
      dashSize: 2.2,
      gapSize: 2,
      transparent: true,
      opacity: 0.42,
    }),
  );
  centerLine.computeLineDistances();
  trackGroup.add(centerLine);
  addFinishLine();
  addTrackBarriers();

  if (nightCity) {
    addCityBuildings();
  } else if (seaside) {
    addSceneryTrees(42, 20, 0x3b7753, 0.72);
    for (let i = 0; i < 10; i += 1) {
      makeMountain(74 + i * 14, -78 - (i % 3) * 22, 15 + (i % 4) * 5, 18 + (i % 5) * 6, i % 2 ? 0x71998f : 0x87aaa0);
    }
  } else {
    addSceneryTrees(68, 25, 0x3b684a);
    for (let i = 0; i < 22; i += 1) {
      const angle = (i / 22) * Math.PI * 2;
      const radius = 94 + (i % 4) * 12;
      makeMountain(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.78, 22 + (i % 4) * 8, 36 + (i % 5) * 10, i % 2 ? 0x768777 : 0x879384);
    }
  }
  materials.road.color.set(nightCity ? 0x292d3b : 0x353d40);
  materials.edge.color.set(nightCity ? 0x9299b1 : seaside ? 0xe5ddc8 : 0xe4e1cf);
  materials.grass.color.set(seaside ? 0xb7a27c : nightCity ? 0x202736 : 0x718c52);
  materials.line.color.set(nightCity ? 0x89a9ff : 0xf5ead1);
  return definition;
}

// Construct the initial course before creating vehicles that depend on its path.
buildTrackEnvironment(selectedMapIndex);

// Per-car performance tuning and body style used by the player car selector.
const carConfigurations = [
  { name: "PICO RS", className: "COMPACT COUPE", topSpeed: 158, acceleration: 16, handling: 6.4, color: 0xe45b43, style: "compact", length: 3.5, width: 1.82 },
  { name: "FORMA LX", className: "SPORT SEDAN", topSpeed: 178, acceleration: 18, handling: 5.7, color: 0x458acb, style: "sedan", length: 4.25, width: 2.02 },
  { name: "VECTOR S", className: "PERFORMANCE SPORT", topSpeed: 205, acceleration: 22, handling: 7.2, color: 0x9b61d5, style: "sport", length: 3.95, width: 1.98 },
  { name: "MERIDIAN GT", className: "GRAND TOURER", topSpeed: 224, acceleration: 24, handling: 6.7, color: 0xe3a642, style: "gt", length: 4.55, width: 2.08 },
  { name: "AETHER X", className: "SUPERCAR", topSpeed: 252, acceleration: 28, handling: 8.4, color: 0x41b99a, style: "supercar", length: 4.15, width: 2.12 },
];
let selectedCarIndex = settings.selectedCar;

// Assemble a car from simple meshes, choosing body details by its configured style.
function buildCarModel(configuration, paintColor = configuration.color) {
  const model = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: paintColor, roughness: 0.34, metalness: 0.24 });
  const darkPaint = new THREE.MeshStandardMaterial({ color: 0x25323a, roughness: 0.48, metalness: 0.18 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff0c4, emissive: 0xffcb6b, emissiveIntensity: 1.6 });
  const lowBody = configuration.style === "supercar" || configuration.style === "sport";
  const bodyHeight = lowBody ? 0.52 : configuration.style === "sedan" ? 0.72 : 0.62;
  const cabinHeight = lowBody ? 0.48 : configuration.style === "sedan" ? 0.72 : 0.61;
  const cabinLength = configuration.style === "sedan" ? 2.05 : configuration.style === "gt" ? 1.58 : configuration.style === "supercar" ? 1.25 : 1.72;
  const cabinZ = configuration.style === "gt" ? -0.52 : configuration.style === "compact" ? -0.14 : -0.22;
  const wheelbase = configuration.length * 0.33;
  const wheelX = configuration.width * 0.49;
  addBox(model, [configuration.width, bodyHeight, configuration.length], [0, 0.78, 0], paint);
  addBox(model, [configuration.width * 0.74, cabinHeight, cabinLength], [0, 1.28, cabinZ], darkPaint);
  addBox(model, [configuration.width * 0.66, cabinHeight * 0.7, cabinLength * 0.68], [0, 1.31, cabinZ + 0.04], materials.glass, false);
  addBox(model, [configuration.width * 0.82, 0.13, 0.5], [0, 1.02, configuration.length * 0.38], paint);

  for (const side of [-1, 1]) {
    for (const z of [-wheelbase, wheelbase]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.34, 10), materials.tire);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(side * wheelX, 0.5, z);
      wheel.castShadow = true;
      model.add(wheel);
    }
    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.08), lamp);
    headlight.position.set(side * configuration.width * 0.32, 0.87, configuration.length * 0.5);
    model.add(headlight);
  }

  if (configuration.style === "sedan") {
    addBox(model, [0.045, 0.34, 1.05], [-configuration.width * 0.49, 1.04, 0], darkPaint);
    addBox(model, [0.045, 0.34, 1.05], [configuration.width * 0.49, 1.04, 0], darkPaint);
  } else if (configuration.style === "sport") {
    addBox(model, [configuration.width * 0.58, 0.12, 0.7], [0, 1.08, configuration.length * 0.12], darkPaint);
    addBox(model, [configuration.width * 1.12, 0.09, 0.18], [0, 1.36, -configuration.length * 0.47], paint);
    addBox(model, [0.12, 0.34, 0.14], [-configuration.width * 0.35, 1.18, -configuration.length * 0.46], darkPaint);
    addBox(model, [0.12, 0.34, 0.14], [configuration.width * 0.35, 1.18, -configuration.length * 0.46], darkPaint);
  } else if (configuration.style === "gt") {
    addBox(model, [configuration.width * 1.08, 0.1, 0.16], [0, 1.26, -configuration.length * 0.47], darkPaint);
    addBox(model, [0.14, 0.23, 0.14], [-configuration.width * 0.4, 1.15, -configuration.length * 0.46], paint);
    addBox(model, [0.14, 0.23, 0.14], [configuration.width * 0.4, 1.15, -configuration.length * 0.46], paint);
  } else if (configuration.style === "supercar") {
    addBox(model, [configuration.width * 1.15, 0.1, 0.68], [0, 0.56, configuration.length * 0.46], darkPaint);
    addBox(model, [0.2, 0.18, 0.7], [-configuration.width * 0.36, 0.97, configuration.length * 0.08], darkPaint);
    addBox(model, [0.2, 0.18, 0.7], [configuration.width * 0.36, 0.97, configuration.length * 0.08], darkPaint);
  } else {
    addBox(model, [configuration.width * 0.92, 0.1, 0.24], [0, 1.05, -configuration.length * 0.47], darkPaint);
  }
  return model;
}

// Create each player model once, then show only the selected car.
let car = new THREE.Group();
carConfigurations.forEach((configuration, index) => {
  const model = buildCarModel(configuration);
  model.visible = index === selectedCarIndex;
  car.add(model);
});
scene.add(car);

// Place a racer at a distance and lane offset while aligning it to the road.
function placeVehicleOnTrack(vehicle, distance, laneOffset = 0) {
  const parameter = trackAngleAtDistance(distance);
  const { point, tangent, normal } = trackFrame(parameter);
  vehicle.position.set(
    point.x + normal.x * laneOffset,
    0,
    point.z + normal.z * laneOffset,
  );
  vehicle.rotation.y = Math.atan2(tangent.x, tangent.z);
}
placeVehicleOnTrack(car, 0);

// Configure the three computer-controlled racers and their starting grid positions.
const aiRacers = [
  { name: "NOVA", color: 0x34b9aa, speed: 31, gap: 13, lane: -2.2, carIndex: 2 },
  { name: "DAX", color: 0x5988e8, speed: 34, gap: 26, lane: 2.2, carIndex: 3 },
  { name: "SKYE", color: 0xe4b847, speed: 37, gap: 39, lane: -0.8, carIndex: 4 },
].map((racer) => {
  const aiCar = buildCarModel(carConfigurations[racer.carIndex], racer.color);
  aiCar.traverse((object) => {
    if (object instanceof THREE.Mesh) object.castShadow = false;
  });
  scene.add(aiCar);
  return { ...racer, targetSpeed: racer.speed, distance: 0, finishTime: null, car: aiCar };
});

// Track keyboard state and the mutable state for the current race.
const keys = new Set();
let raceMode = "menu";
let speed = 0;
let heading = 0;
let lastTime = performance.now();
let countdownEndsAt = 0;
let raceElapsed = 0;
let playerDistance = 0;
let laneOffset = 0;
let lastLapElapsed = 0;
let lapTimes = [];
let lastCollisionElapsed = -1;

// Keep the camera projection and renderer dimensions matched to the device viewport.
function onResize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / height;
  camera.fov = width < height ? 68 : 56;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}
window.addEventListener("resize", onResize);
onResize();

// Update a touch control's pressed state and visual feedback.
function setControl(control, pressed) {
  input[control] = pressed;
  document.querySelector(`[data-control="${control}"]`)?.classList.toggle("pressed", pressed);
}

// Reflect the current car, track, performance bars, and best time in the menu.
function updateSelectionUI() {
  const carConfiguration = carConfigurations[selectedCarIndex];
  const map = mapDefinitions[selectedMapIndex];
  carNameLabel.textContent = carConfiguration.name;
  carClassLabel.textContent = carConfiguration.className;
  document.querySelector("#speed-stat").style.width = `${(carConfiguration.topSpeed / 252) * 100}%`;
  document.querySelector("#acceleration-stat").style.width = `${(carConfiguration.acceleration / 28) * 100}%`;
  document.querySelector("#handling-stat").style.width = `${(carConfiguration.handling / 8.4) * 100}%`;
  mapNameLabel.textContent = map.name;
  mapDescriptionLabel.textContent = map.description;
  mapCountLabel.textContent = `${selectedMapIndex + 1} / ${mapDefinitions.length}`;
  trackNameLabel.textContent = map.name;
  const best = bestTimes[map.name];
  menuBestTime.textContent = typeof best === "number" && Number.isFinite(best) ? formatTime(best) : "--:--.--";
}

// Select a car model, save the choice, and reset the starting grid.
function selectCar(index) {
  selectedCarIndex = (index + carConfigurations.length) % carConfigurations.length;
  settings.selectedCar = selectedCarIndex;
  car.children.forEach((model, modelIndex) => { model.visible = modelIndex === selectedCarIndex; });
  persistSettings();
  updateSelectionUI();
  resetRace();
}

// Switch the course and rebuild its scenery while preserving the current settings.
function selectMap(index) {
  selectedMapIndex = (index + mapDefinitions.length) % mapDefinitions.length;
  settings.selectedMap = selectedMapIndex;
  buildTrackEnvironment(selectedMapIndex);
  persistSettings();
  updateSelectionUI();
  resetRace();
}

document.querySelector("#previous-car").addEventListener("click", () => selectCar(selectedCarIndex - 1));
document.querySelector("#next-car").addEventListener("click", () => selectCar(selectedCarIndex + 1));
document.querySelector("#previous-map").addEventListener("click", () => selectMap(selectedMapIndex - 1));
document.querySelector("#next-map").addEventListener("click", () => selectMap(selectedMapIndex + 1));

// Persist player preferences, reporting storage errors through the settings UI.
function persistSettings() {
  try {
    localStorage.setItem(settingsStorageKey, JSON.stringify(settings));
    storageWarning = "";
  } catch (error) {
    console.error("Unable to save game settings.", error);
    storageWarning = "Browser storage is unavailable; changes will not be saved.";
  }
}

// Persist the best lap for each track in browser storage.
function persistBestTimes() {
  try {
    localStorage.setItem(bestTimesStorageKey, JSON.stringify(bestTimes));
    storageWarning = "";
  } catch (error) {
    console.error("Unable to save best lap times.", error);
    storageWarning = "Browser storage is unavailable; best times will not be saved.";
  }
}

// Synchronize settings controls, steering visibility, best time, and status text.
function updateSettingsUI() {
  sound.setVolumes();
  for (const [id, value] of [["music-volume", settings.musicVolume], ["effects-volume", settings.effectsVolume]]) {
    document.querySelector(`#${id}`).value = String(value);
    document.querySelector(`#${id}-value`).value = `${Math.round(value * 100)}%`;
  }
  document.querySelectorAll("[data-quality]").forEach((button) => {
    const selected = button.dataset.quality === settings.quality;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelectorAll("[data-steering-mode]").forEach((button) => {
    const selected = button.dataset.steeringMode === settings.steering;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  steeringControls.hidden = settings.steering === "tilt" && tiltReady;
  enableTiltButton.hidden = settings.steering !== "tilt" || tiltReady;
  const best = bestTimes[mapDefinitions[selectedMapIndex].name];
  menuBestTime.textContent = typeof best === "number" && Number.isFinite(best) ? formatTime(best) : "--:--.--";
  settingsStatus.textContent = [storageWarning, steeringStatus, audioStatus, offlineStatus].filter(Boolean).join(" ");
}

// Save a lap only when it beats the existing record for the selected map.
function saveBestLap(seconds) {
  const mapKey = mapDefinitions[selectedMapIndex].name;
  const previousBest = bestTimes[mapKey];
  if (typeof previousBest === "number" && seconds >= previousBest) return false;
  bestTimes[mapKey] = seconds;
  persistBestTimes();
  updateSettingsUI();
  return true;
}

// Read motion sensor values and establish the initial tilt reference.
function onDeviceOrientation(event) {
  const reading = Number.isFinite(event.gamma) ? event.gamma : event.beta;
  if (!Number.isFinite(reading)) return;
  tiltValue = reading;
  if (tiltCenter === null) tiltCenter = reading;
  if (!tiltReady) {
    tiltReady = true;
    updateSettingsUI();
    steeringStatus = "Tilt steering is active. Use Enable / Calibrate to recenter.";
    settingsStatus.textContent = storageWarning || steeringStatus;
  }
}

// Request motion permission where required and enable the tilt sensor listener.
async function activateTilt() {
  if (!("DeviceOrientationEvent" in window)) {
    steeringStatus = "Motion sensing is unavailable. Buttons remain enabled.";
    updateSettingsUI();
    return;
  }
  const orientationEvent = window.DeviceOrientationEvent;
  if (typeof orientationEvent.requestPermission === "function") {
    let permission;
    try {
      permission = await orientationEvent.requestPermission();
    } catch (error) {
      console.error("Unable to request motion sensor access.", error);
      steeringStatus = "Motion access was denied. Buttons remain enabled.";
      updateSettingsUI();
      return;
    }
    if (permission !== "granted") {
      steeringStatus = "Motion access was denied. Buttons remain enabled.";
      updateSettingsUI();
      return;
    }
  }
  if (!tiltListenerAttached) {
    window.addEventListener("deviceorientation", onDeviceOrientation);
    tiltListenerAttached = true;
  }
  steeringStatus = "Waiting for motion sensor…";
  updateSettingsUI();
  window.setTimeout(() => {
    if (settings.steering === "tilt" && !tiltReady) {
      steeringStatus = "No motion reading. Use HTTPS or choose buttons.";
      updateSettingsUI();
    }
  }, 2000);
}

// Switch between touch-button steering and permission-gated tilt steering.
function setSteeringMode(mode) {
  settings.steering = mode;
  tiltCenter = null;
  steeringStatus = "";
  if (mode === "buttons") {
    if (tiltListenerAttached) window.removeEventListener("deviceorientation", onDeviceOrientation);
    tiltListenerAttached = false;
    tiltReady = false;
    steeringControls.hidden = false;
    enableTiltButton.hidden = true;
    persistSettings();
    updateSettingsUI();
    return;
  }
  persistSettings();
  updateSettingsUI();
  void activateTilt();
}

// Keep touch controls active from pointer-down until the finger is released.
document.querySelectorAll("[data-control]").forEach((button) => {
  const control = button.dataset.control;
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    setControl(control, true);
  });
  const release = () => setControl(control, false);
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("lostpointercapture", release);
});

// Map keyboard keys to the same control state used by touch and tilt inputs.
window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (key === "escape") {
    event.preventDefault();
    if (raceMode === "running") pauseRace();
    else if (raceMode === "paused") resumeRace();
    else if (!settingsScreen.hidden) document.querySelector("#close-settings").click();
    return;
  }
  if (["arrowleft", "arrowright", "arrowup", "arrowdown", " "].includes(key)) event.preventDefault();
  keys.add(key);
});
window.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
// Release held controls if the browser tab loses focus.
window.addEventListener("blur", () => {
  keys.clear();
  Object.keys(input).forEach((control) => setControl(control, false));
});

// Convert elapsed seconds into the minute/second/hundredth display format.
function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const wholeSeconds = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds % 1) * 100);
  return `${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

// Restore the player, AI, HUD, timers, and overlays to the start of a race.
function resetRace() {
  raceMode = "menu";
  gameRoot.classList.add("menu-mode");
  gameRoot.classList.remove("paused-mode");
  keys.clear();
  Object.keys(input).forEach((control) => setControl(control, false));
  speed = 0;
  const startTangent = trackCurve.getTangent(0);
  heading = Math.atan2(startTangent.x, startTangent.z);
  placeVehicleOnTrack(car, 0, 0);
  raceElapsed = 0;
  playerDistance = 0;
  laneOffset = 0;
  lastLapElapsed = 0;
  lapTimes = [];
  lastCollisionElapsed = -1;
  lapCounter.textContent = "1 / 3";
  raceTimer.textContent = formatTime(0);
  speedLabel.textContent = "000";
  speedFill.style.width = "0%";
  driveStatus.textContent = "READY";
  raceAnnouncement.hidden = true;
  resultsScreen.hidden = true;
  raceHud.hidden = true;
  pauseScreen.hidden = true;
  settingsScreen.hidden = true;
  pauseButton.hidden = true;
  for (const racer of aiRacers) {
    racer.distance = 0;
    racer.speed = racer.targetSpeed;
    racer.finishTime = null;
    placeVehicleOnTrack(racer.car, -racer.gap, racer.lane);
  }
}

// Begin the audio session and show the three-second race countdown.
function startRace() {
  resetRace();
  void sound.start();
  gameRoot.classList.remove("menu-mode");
  gameRoot.classList.remove("paused-mode");
  startScreen.classList.add("hidden");
  raceHud.hidden = false;
  raceMode = "countdown";
  countdownEndsAt = performance.now() + 3000;
  raceAnnouncement.textContent = "3";
  raceAnnouncement.hidden = false;
  hint.textContent = "LEFT / RIGHT TO PICK YOUR LINE · GAS TO RACE · N TO BOOST";
}

// Advance the countdown and switch the race into its driving state.
function updateCountdown(now) {
  if (raceMode !== "countdown") {
    if (raceMode === "running" && now >= countdownEndsAt) raceAnnouncement.hidden = true;
    return;
  }
  const remaining = countdownEndsAt - now;
  if (remaining <= 0) {
    raceMode = "running";
    countdownEndsAt = now + 650;
    pauseButton.hidden = false;
    raceAnnouncement.textContent = "GO!";
    return;
  }
  raceAnnouncement.textContent = String(Math.ceil(remaining / 1000));
}

// Rank racers, record the best lap, and populate the results screen.
function finishRace() {
  raceMode = "results";
  sound.updateEngine(false, 0, false);
  gameRoot.classList.add("menu-mode");
  gameRoot.classList.remove("paused-mode");
  speed = 0;
  pauseButton.hidden = true;
  const racers = [
    { name: "YOU", progress: playerDistance / trackLength, finishTime: raceElapsed, isPlayer: true },
    ...aiRacers.map((racer) => ({
      name: racer.name,
      progress: Math.max(0, (racer.distance - racer.gap) / trackLength),
      finishTime: racer.finishTime,
      isPlayer: false,
    })),
  ];
  racers.sort((a, b) => {
    if (a.progress >= 3 && b.progress >= 3) return a.finishTime - b.finishTime;
    return b.progress - a.progress;
  });
  const playerPosition = racers.findIndex((racer) => racer.isPlayer) + 1;
  const bestLap = Math.min(...lapTimes);
  const newBest = saveBestLap(bestLap);
  document.querySelector("#results-track").textContent = `${mapDefinitions[selectedMapIndex].name} · 3 LAPS`;
  resultsSummary.textContent = `P${playerPosition} FINISH · TOTAL ${formatTime(raceElapsed)} · BEST LAP ${formatTime(bestLap)}${newBest ? " · NEW BEST" : ""}`;
  resultsList.replaceChildren();
  racers.forEach((racer, index) => {
    const row = document.createElement("li");
    const position = document.createElement("span");
    position.className = "result-position";
    position.textContent = String(index + 1).padStart(2, "0");
    const name = document.createElement("span");
    name.className = "result-name";
    name.textContent = racer.name === "YOU" ? "YOUR CAR" : racer.name;
    const result = document.createElement("span");
    result.className = "result-time";
    if (racer.finishTime !== null) result.textContent = formatTime(racer.finishTime);
    else result.textContent = `LAP ${Math.min(Math.floor(racer.progress) + 1, 3)} / 3`;
    row.append(position, name, result);
    resultsList.append(row);
  });
  resultsScreen.hidden = false;
  raceAnnouncement.hidden = true;
}

// Advance AI and player lap timing, detect collisions, and finish the race.
function updateRace(dt) {
  if (raceMode !== "running") return;
  raceElapsed += dt;

  for (const racer of aiRacers) {
    if (racer.finishTime === null) {
      racer.distance = Math.min(racer.distance + racer.speed * dt, racer.gap + 3 * trackLength);
      if (racer.distance >= racer.gap + 3 * trackLength) {
        racer.distance = racer.gap + 3 * trackLength;
        racer.finishTime = raceElapsed;
        racer.speed = 0;
      } else {
        racer.speed = THREE.MathUtils.damp(racer.speed, racer.targetSpeed, 0.6, dt);
      }
    }
    placeVehicleOnTrack(racer.car, racer.distance - racer.gap, racer.lane);
  }

  const completedLaps = Math.min(Math.floor(playerDistance / trackLength), 3);
  while (lapTimes.length < completedLaps) {
    lapTimes.push(raceElapsed - lastLapElapsed);
    lastLapElapsed = raceElapsed;
  }
  lapCounter.textContent = `${Math.min(completedLaps + 1, 3)} / 3`;
  raceTimer.textContent = formatTime(raceElapsed - lastLapElapsed);

  if (raceElapsed - lastCollisionElapsed > 0.7) {
    for (const racer of aiRacers) {
      if (car.position.distanceToSquared(racer.car.position) < 12.25) {
        speed *= 0.55;
        racer.speed = Math.max(racer.targetSpeed * 0.58, racer.speed * 0.72);
        lastCollisionElapsed = raceElapsed;
        sound.playCrash();
        break;
      }
    }
  }

  if (completedLaps >= 3) finishRace();
}

// Wire the menu, restart, and results controls to the race lifecycle.
document.querySelector("#start-button").addEventListener("click", startRace);
document.querySelector("#restart-button").addEventListener("click", startRace);
document.querySelector("#menu-button").addEventListener("click", () => {
  resetRace();
  startScreen.classList.remove("hidden");
});

// Pause simulation and audio while releasing any held driving controls.
function pauseRace() {
  if (raceMode !== "running") return;
  sound.updateEngine(false, 0, false);
  raceBeforePause = raceMode;
  raceMode = "paused";
  gameRoot.classList.add("paused-mode");
  pauseScreen.hidden = false;
  pauseButton.hidden = true;
  keys.clear();
  Object.keys(input).forEach((control) => setControl(control, false));
  driveStatus.textContent = "PAUSED";
}

// Resume the running race and re-enable its engine audio.
function resumeRace() {
  if (raceMode !== "paused") return;
  raceMode = raceBeforePause;
  void sound.start();
  gameRoot.classList.remove("paused-mode");
  pauseScreen.hidden = true;
  pauseButton.hidden = false;
  driveStatus.textContent = "DRIVE";
}

// Reset the current race and return to car/track selection.
function returnToMenu() {
  resetRace();
  startScreen.classList.remove("hidden");
}

// Connect pause, menu, settings, and steering actions to their UI controls.
pauseButton.addEventListener("click", pauseRace);
document.querySelector("#resume-button").addEventListener("click", resumeRace);
document.querySelector("#pause-menu-button").addEventListener("click", returnToMenu);
document.querySelector("#open-settings").addEventListener("click", () => {
  startScreen.classList.add("hidden");
  settingsScreen.hidden = false;
  updateSettingsUI();
});
document.querySelector("#close-settings").addEventListener("click", () => {
  settingsScreen.hidden = true;
  startScreen.classList.remove("hidden");
});

// Apply a graphics preset and persist the player's selection.
document.querySelectorAll("[data-quality]").forEach((button) => {
  button.addEventListener("click", () => {
    settings.quality = button.dataset.quality;
    applyGraphicsQuality();
    persistSettings();
    updateSettingsUI();
  });
});
// Make each steering-mode option use the shared mode-switching routine.
document.querySelectorAll("[data-steering-mode]").forEach((button) => {
  button.addEventListener("click", () => setSteeringMode(button.dataset.steeringMode));
});
// Recenter an active tilt sensor or request sensor access again.
document.querySelector("#enable-tilt").addEventListener("click", () => {
  if (tiltReady && tiltValue !== null) {
    tiltCenter = tiltValue;
    steeringStatus = "Tilt steering recentered.";
    settingsStatus.textContent = storageWarning || steeringStatus;
  } else {
    void activateTilt();
  }
});

// Update audio gain live while sliders move, then persist on release.
for (const [id, setting, outputId] of [
  ["music-volume", "musicVolume", "music-volume-value"],
  ["effects-volume", "effectsVolume", "effects-volume-value"],
]) {
  const slider = document.querySelector(`#${id}`);
  slider.addEventListener("input", () => {
    settings[setting] = Number(slider.value);
    document.querySelector(`#${outputId}`).value = `${Math.round(settings[setting] * 100)}%`;
    sound.setVolumes();
  });
  slider.addEventListener("change", () => {
    persistSettings();
    updateSettingsUI();
  });
}

// Restore default settings and clear best times when requested by the player.
document.querySelector("#reset-save-data").addEventListener("click", () => {
  try {
    localStorage.removeItem(settingsStorageKey);
    localStorage.removeItem(bestTimesStorageKey);
    storageWarning = "";
  } catch (error) {
    console.error("Unable to reset saved game data.", error);
    storageWarning = "Unable to clear browser storage.";
  }
  settings.musicVolume = defaultSettings.musicVolume;
  settings.effectsVolume = defaultSettings.effectsVolume;
  settings.quality = defaultSettings.quality;
  settings.selectedCar = 0;
  settings.selectedMap = 0;
  bestTimes = {};
  selectedCarIndex = 0;
  selectedMapIndex = 0;
  car.children.forEach((model, modelIndex) => { model.visible = modelIndex === 0; });
  buildTrackEnvironment(0);
  resetRace();
  settingsScreen.hidden = false;
  setSteeringMode("buttons");
  applyGraphicsQuality();
  steeringStatus = "Saved settings and best times reset.";
  updateSelectionUI();
  updateSettingsUI();
});

// Keep the browser's install prompt so the player can invoke it from Settings.
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installButton.hidden = false;
});

// Report successful installation and hide the now-obsolete install button.
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installButton.hidden = true;
  offlineStatus = "Coastline Run is installed on this device.";
  updateSettingsUI();
});

// Display the saved browser install prompt and report its outcome.
installButton.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  const installPrompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  installButton.hidden = true;
  try {
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    offlineStatus = choice.outcome === "accepted" ? "Install started." : "Install dismissed.";
  } catch (error) {
    console.error("Unable to show the app install prompt.", error);
    offlineStatus = "The browser could not open the install prompt.";
  }
  updateSettingsUI();
});

// Register offline caching only on secure origins where service workers are allowed.
if ("serviceWorker" in navigator && window.isSecureContext) {
  offlineStatus = "Preparing offline cache…";
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "offline-cache-error") {
      offlineStatus = `Offline cache failed: ${event.data.message}`;
    } else {
      return;
    }
    updateSettingsUI();
  });
  navigator.serviceWorker.register("./service-worker.js")
    .then((registration) => {
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "redundant") {
            offlineStatus = "Offline cache worker failed to install; reload and check app files.";
            updateSettingsUI();
          }
        });
      });
      return navigator.serviceWorker.ready;
    })
    .then(() => {
      offlineStatus = "Offline cache is ready. Open the app once before playing offline.";
      updateSettingsUI();
    })
    .catch((error) => {
      console.error("Unable to register the offline app cache.", error);
      offlineStatus = "Offline caching failed; reload the app or check browser permissions.";
      updateSettingsUI();
    });
} else {
  offlineStatus = "Install and offline caching require HTTPS or localhost.";
}

// Combine touch, keyboard, and optional tilt values into one control interface.
function getInput(control) {
  if (input[control]) return true;
  if (control === "left") return keys.has("arrowleft") || keys.has("a");
  if (control === "right") return keys.has("arrowright") || keys.has("d");
  if (control === "gas") return keys.has("arrowup") || keys.has("w");
  if (control === "brake") return keys.has("arrowdown") || keys.has("s") || keys.has("shift");
  if (control === "nitro") return keys.has("n") || keys.has(" ");
  return false;
}

// Reuse vectors each frame to avoid allocations in the camera-follow loop.
const cameraLook = new THREE.Vector3();
const cameraTarget = new THREE.Vector3();

// Apply acceleration, braking, steering, nitro, HUD, and generated engine audio.
function updateDrive(dt) {
  if (raceMode === "paused") {
    sound.updateEngine(false, 0, false);
    return;
  }
  if (raceMode !== "running") {
    sound.updateEngine(false, 0, false);
    speed = raceMode === "results" ? 0 : Math.max(0, speed - dt * 9);
    const displayedSpeed = Math.round(speed * 3.6);
    speedLabel.textContent = String(displayedSpeed).padStart(3, "0");
    speedFill.style.width = `${Math.min(displayedSpeed / 230, 1) * 100}%`;
    if (raceMode !== "countdown") driveStatus.textContent = "READY";
    return;
  }

  const accelerating = getInput("gas");
  const braking = getInput("brake");
  const boosting = getInput("nitro") && accelerating;
  const keyboardSteering = (getInput("right") ? 1 : 0) - (getInput("left") ? 1 : 0);
  const tiltSteering = settings.steering === "tilt" && tiltReady && tiltValue !== null
    ? THREE.MathUtils.clamp((tiltValue - tiltCenter) / 22, -1, 1)
    : 0;
  const steering = THREE.MathUtils.clamp(keyboardSteering + tiltSteering, -1, 1);
  const selectedCar = carConfigurations[selectedCarIndex];
  const maxSpeed = (selectedCar.topSpeed + (boosting ? 30 : 0)) / 3.6;

  if (accelerating) speed += (selectedCar.acceleration + (boosting ? 10 : 0)) * dt;
  else speed = Math.max(0, speed - (braking ? 38 : 7.5) * dt);
  speed = THREE.MathUtils.clamp(speed, 0, maxSpeed);

  playerDistance += speed * dt;
  const requestedLane = laneOffset + steering * selectedCar.handling * dt;
  laneOffset = THREE.MathUtils.clamp(requestedLane, -5, 5);
  if (laneOffset !== requestedLane) speed *= 0.82;

  const trackAngle = trackAngleAtDistance(playerDistance);
  const { point, tangent, normal } = trackFrame(trackAngle);
  car.position.set(
    point.x + normal.x * laneOffset,
    0,
    point.z + normal.z * laneOffset,
  );
  heading = Math.atan2(tangent.x, tangent.z);
  car.rotation.y = heading;

  const displayedSpeed = Math.round(Math.abs(speed) * 3.6);
  sound.updateEngine(true, displayedSpeed, boosting);
  speedLabel.textContent = String(displayedSpeed).padStart(3, "0");
  speedFill.style.width = `${Math.min(displayedSpeed / 230, 1) * 100}%`;
  driveStatus.textContent = boosting ? "BOOST" : braking && speed > 0.5 ? "BRAKING" : "DRIVE";
  driveStatus.style.color = boosting ? "#9de7ff" : "";
}

// Run the animation loop, update game state, follow the car, and draw the scene.
function render() {
  requestAnimationFrame(render);
  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.04);
  lastTime = now;
  updateCountdown(now);
  updateDrive(dt);
  updateRace(dt);

  const behindDistance = 10.5 + Math.min(Math.abs(speed) * 0.035, 2.5);
  cameraTarget.set(
    car.position.x - Math.sin(heading) * behindDistance,
    5.2 + Math.min(Math.abs(speed) * 0.015, 1.2),
    car.position.z - Math.cos(heading) * behindDistance,
  );
  camera.position.lerp(cameraTarget, 1 - Math.exp(-4.5 * dt));
  cameraLook.set(car.position.x + Math.sin(heading) * 7, 1.1, car.position.z + Math.cos(heading) * 7);
  camera.lookAt(cameraLook);
  renderer.render(scene, camera);
}

if (settings.steering === "tilt") steeringStatus = "Tap Enable Tilt to allow motion controls.";
updateSettingsUI();
resetRace();
updateSelectionUI();
render();
