import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const container = document.getElementById("office3d");
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
container.appendChild(renderer.domElement);

window.__threeReady = true;
const fb = document.getElementById("office3d-fallback");
if (fb) fb.style.display = "none";

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa6cbe8);
scene.fog = new THREE.Fog(0xa6cbe8, 26, 56);

const camera = new THREE.PerspectiveCamera(44, container.clientWidth / container.clientHeight, 0.1, 85);
camera.position.set(0.2, 10.6, 15.6);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(-0.2, 0.9, -0.6);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 3.2;
controls.maxDistance = 34;
controls.maxPolarAngle = Math.PI * 0.47;
controls.autoRotateSpeed = 0.65;

let camTween = null;
let activePresetName = "overview";
let chatReframeOpen = !document.querySelector(".app")?.classList.contains("chat-collapsed");
let userOrbited = false;

const PRESETS = {
  overview: { pos: new THREE.Vector3(0.4, 11.8, 17.8), target: new THREE.Vector3(0.0, 1.35, -0.8), btn: "btn-overview" },
  boss: { pos: new THREE.Vector3(-2.3, 4.4, 1.5), target: new THREE.Vector3(-7.2, 1.0, -4.4), btn: "btn-boss" },
  agents: { pos: new THREE.Vector3(2.8, 6.2, 6.0), target: new THREE.Vector3(2.8, 0.85, -3.2), btn: "btn-agents" },
  meeting: { pos: new THREE.Vector3(-2.2, 4.6, 9.0), target: new THREE.Vector3(-6.8, 0.8, 4.3), btn: "btn-meeting" },
  lounge: { pos: new THREE.Vector3(1.8, 4.4, 8.8), target: new THREE.Vector3(6.8, 0.8, 4.4), btn: "btn-lounge" },
};

function computeOverviewFrame(isChatOpen) {
  const w = container.clientWidth || 800;
  const h = container.clientHeight || 420;
  const aspect = Math.max(0.6, w / Math.max(1, h));
  const useWide = isChatOpen || aspect < 1.5;
  const fov = useWide ? 50 : 45;
  const vFovRad = THREE.MathUtils.degToRad(fov);
  const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
  // Keep right wall, bookshelf, plants, meeting table, and ceiling windows clear of toolbar & chat edge.
  const requiredDist = 12.2 / Math.max(0.32, Math.tan(hFovRad / 2));
  const dist = useWide ? THREE.MathUtils.clamp(requiredDist, 18.8, 30.0) : 17.8;
  const z = useWide ? dist * 0.90 : PRESETS.overview.pos.z;
  const y = useWide ? Math.max(12.2, dist * 0.60) : PRESETS.overview.pos.y;
  const tgt = useWide ? new THREE.Vector3(0.0, 1.25, -0.2) : PRESETS.overview.target.clone();
  return { pos: new THREE.Vector3(useWide ? 0.0 : PRESETS.overview.pos.x, y, z), target: tgt, fov };
}

function tweenTo(pos, tgt, fov) {
  camTween = {
    fromPos: camera.position.clone(),
    fromTgt: controls.target.clone(),
    fromFov: camera.fov,
    toPos: pos.clone(),
    toTgt: tgt.clone(),
    toFov: fov,
    t: 0,
  };
}

function updateAutoRotateBtn() {
  const btn = document.getElementById("btn-autorotate");
  if (!btn) return;
  btn.textContent = `Auto-rotate: ${controls.autoRotate ? "On" : "Off"}`;
  btn.classList.toggle("active", controls.autoRotate);
}

controls.addEventListener("start", () => {
  camTween = null;
  userOrbited = true;
  if (controls.autoRotate) {
    controls.autoRotate = false;
    updateAutoRotateBtn();
  }
});

window.setOfficeView = function(name) {
  const p = PRESETS[name];
  if (!p) return;
  activePresetName = name;
  userOrbited = false;
  if (name === "overview") {
    const f = computeOverviewFrame(chatReframeOpen);
    tweenTo(f.pos, f.target, f.fov);
  } else {
    tweenTo(p.pos, p.target, 44);
  }
  for (const k of Object.keys(PRESETS)) {
    document.getElementById(PRESETS[k].btn)?.classList.toggle("active", k === name);
  }
};

window.setChatReframe = function(isOpen) {
  chatReframeOpen = !!isOpen;
  if (activePresetName === "overview") {
    userOrbited = false;
    const f = computeOverviewFrame(chatReframeOpen);
    tweenTo(f.pos, f.target, f.fov);
  }
};

window.toggleAutoRotate = function() {
  controls.autoRotate = !controls.autoRotate;
  updateAutoRotateBtn();
};

// --- Lighting (Daylight & Night sync) ---
const hemi = new THREE.HemisphereLight(0xfff8eb, 0x3b4252, 0.9);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff1d6, 1.65);
sun.position.set(-12, 14, -10);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.near = 2;
sun.shadow.camera.far = 42;
sun.shadow.camera.left = -14;
sun.shadow.camera.right = 14;
sun.shadow.camera.top = 12;
sun.shadow.camera.bottom = -12;
sun.shadow.bias = -0.0005;
scene.add(sun);

const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.5);
fillLight.position.set(10, 9, 12);
scene.add(fillLight);

const warmInterior = new THREE.PointLight(0xffedd5, 0.4, 22);
warmInterior.position.set(1, 3.8, -1);
scene.add(warmInterior);

// --- Procedural Canvas Textures ---
function makeWoodTexture() {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#b9895b";
  ctx.fillRect(0, 0, 256, 256);
  const tones = ["#b38254", "#be8e60", "#a9784c", "#c39467"];
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = tones[i % tones.length];
    ctx.fillRect(0, i * 32, 256, 31);
    ctx.fillStyle = "rgba(65, 38, 18, 0.25)";
    ctx.fillRect(0, i * 32 + 31, 256, 1);
    ctx.fillRect((i * 73) % 256, i * 32, 2, 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePlaqueTexture(text) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 112;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, 512, 112);
  ctx.strokeStyle = "#facc15";
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 500, 100);
  ctx.fillStyle = "#fef08a";
  ctx.font = "bold 40px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 58);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWhiteboardTexture() {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 320;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, 512, 320);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 24px system-ui, sans-serif";
  ctx.fillText("RakibHQ — AI Office Workflow", 24, 40);
  ctx.strokeStyle = "#3b82f6";
  ctx.lineWidth = 3;
  const boxes = ["1. Boss Order", "2. Chief Route", "3. Agent Prep", "4. Approve"];
  boxes.forEach((b, i) => {
    const x = 22 + i * 120;
    ctx.strokeRect(x, 76, 106, 52);
    ctx.fillStyle = "#1e293b";
    ctx.font = "bold 14px system-ui, sans-serif";
    ctx.fillText(b, x + 8, 107);
    if (i < 3) {
      ctx.beginPath(); ctx.moveTo(x + 106, 102); ctx.lineTo(x + 120, 102); ctx.stroke();
    }
  });
  ctx.fillStyle = "#16a34a";
  ctx.font = "18px system-ui, sans-serif";
  ctx.fillText("✓ Live job search (5 feeds)", 26, 180);
  ctx.fillText("✓ Multi-agent Chief delegation", 26, 214);
  ctx.fillStyle = "#dc2626";
  ctx.fillText("★ Rule: Nothing sent without Approve", 26, 260);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePosterTexture(title, sub, bg, accent) {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 320;
  const ctx = c.getContext("2d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 320);
  ctx.fillStyle = accent;
  ctx.beginPath(); ctx.arc(128, 128, 56, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 26px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(title, 128, 232);
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "16px system-ui, sans-serif";
  ctx.fillText(sub, 128, 266);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawClockFace(ctx, date) {
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 10;
  ctx.beginPath(); ctx.arc(128, 128, 118, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.lineWidth = i % 3 === 0 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(128 + Math.sin(a) * 94, 128 - Math.cos(a) * 94);
    ctx.lineTo(128 + Math.sin(a) * 108, 128 - Math.cos(a) * 108);
    ctx.stroke();
  }
  const s = date.getSeconds();
  const m = date.getMinutes() + s / 60;
  const h = (date.getHours() % 12) + m / 60;
  const drawHand = (ang, len, w, col) => {
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(128, 128);
    ctx.lineTo(128 + Math.sin(ang) * len, 128 - Math.cos(ang) * len);
    ctx.stroke();
  };
  drawHand((h / 12) * Math.PI * 2, 58, 7, "#0f172a");
  drawHand((m / 60) * Math.PI * 2, 84, 5, "#334155");
  drawHand((s / 60) * Math.PI * 2, 92, 2, "#ef4444");
  ctx.fillStyle = "#0f172a";
  ctx.beginPath(); ctx.arc(128, 128, 6, 0, Math.PI * 2); ctx.fill();
}

function makeSpeechTexture(speakerName, text) {
  const c = document.createElement("canvas");
  c.width = 480; c.height = 156;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, 480, 156);
  ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
  ctx.beginPath();
  ctx.roundRect(10, 8, 460, 122, 16);
  ctx.fill();
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
  ctx.beginPath();
  ctx.moveTo(226, 128); ctx.lineTo(240, 148); ctx.lineTo(254, 128);
  ctx.closePath(); ctx.fill();

  ctx.fillStyle = "#2563eb";
  ctx.font = "bold 20px system-ui, sans-serif";
  ctx.fillText(speakerName, 26, 36);

  ctx.fillStyle = "#0f172a";
  ctx.font = "19px system-ui, sans-serif";
  const words = (text || "Thinking...").replace(/\s+/g, " ").trim().split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const nxt = cur ? cur + " " + w : w;
    if (ctx.measureText(nxt).width > 426) {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= 2) break;
    } else {
      cur = nxt;
    }
  }
  if (cur && lines.length < 3) lines.push(cur);
  if (lines.length === 3 && words.join(" ").length > lines.join(" ").length) {
    lines[2] = lines[2].slice(0, Math.max(0, lines[2].length - 3)) + "...";
  }
  lines.forEach((ln, i) => ctx.fillText(ln, 26, 68 + i * 24));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabelTexture(emoji, name, status) {
  const c = document.createElement("canvas");
  c.width = 460; c.height = 112;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, 460, 112);
  ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
  ctx.beginPath();
  ctx.roundRect(10, 10, 440, 92, 24);
  ctx.fill();
  const dotCol = status === "working" ? "#22c55e" : status === "waiting-approval" ? "#facc15" : "#94a3b8";
  ctx.strokeStyle = dotCol;
  ctx.lineWidth = 5;
  ctx.stroke();

  // Status dot drawn right inside nameplate for crisp Overview readability
  ctx.fillStyle = dotCol;
  ctx.beginPath();
  ctx.arc(54, 56, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 36px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(`${emoji} ${name}`, 84, 57);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// --- Materials ---
const matWood = new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: 0.72 });
const matWall = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.88 });
const matTrim = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.3 });
const matGlass = new THREE.MeshStandardMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.24, roughness: 0.12, metalness: 0.1 });
const matDeskWood = new THREE.MeshStandardMaterial({ color: 0xd6b084, roughness: 0.56 });
const matBossWood = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.46 });
const matLeather = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });
const matWhite = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
const matSkin = new THREE.MeshStandardMaterial({ color: 0xe6b48a, roughness: 0.7 });
const matPants = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82 });
const matShoe = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });

function addBox(parent, w, h, d, mat, x, y, z, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

// --- Room Structure ---
const room = new THREE.Group();
scene.add(room);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(22, 16), matWood);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
room.add(floor);

function makeRugTexture() {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#263549";
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 32) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 256); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(256, i); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(96, 165, 250, 0.25)";
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, 232, 232);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, 208, 208);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

addBox(room, 5.8, 0.016, 5.2, new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.95 }), -7.2, 0.008, -4.5, false);
addBox(room, 9.6, 0.016, 6.6, new THREE.MeshStandardMaterial({ map: makeRugTexture(), roughness: 0.95 }), 2.8, 0.008, -3.2, false);
addBox(room, 6.0, 0.016, 5.2, new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.95 }), -6.8, 0.008, 4.3, false);
addBox(room, 6.0, 0.016, 5.0, new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.95 }), 6.6, 0.008, 4.4, false);

// Walls & Windows
addBox(room, 22.2, 0.95, 0.24, matWall, 0, 0.475, -8.0);
addBox(room, 22.2, 0.14, 0.27, matTrim, 0, 0.07, -8.0);
addBox(room, 22.2, 0.65, 0.24, matWall, 0, 3.875, -8.0);
[-11, -3.8, 2.6, 11].forEach(px => addBox(room, 0.55, 4.2, 0.28, matWall, px, 2.1, -8.0));
addBox(room, 21.4, 2.6, 0.05, matGlass, 0, 2.25, -8.0, false);
[-7.4, -0.6, 6.8].forEach(mx => addBox(room, 0.07, 2.6, 0.1, matTrim, mx, 2.25, -8.0));

addBox(room, 0.24, 0.95, 16.2, matWall, -11.0, 0.475, 0);
addBox(room, 0.27, 0.14, 16.2, matTrim, -11.0, 0.07, 0);
addBox(room, 0.24, 0.65, 16.2, matWall, -11.0, 3.875, 0);
[-8, -1.5, 8].forEach(pz => addBox(room, 0.28, 4.2, 0.55, matWall, -11.0, 2.1, pz));
addBox(room, 0.05, 2.6, 15.4, matGlass, -11.0, 2.25, 0, false);
[-4.7, 3.2].forEach(mz => addBox(room, 0.1, 2.6, 0.07, matTrim, -11.0, 2.25, mz));

addBox(room, 0.24, 4.2, 16.2, matWall, 11.0, 2.1, 0);
addBox(room, 0.27, 0.14, 16.2, matTrim, 11.0, 0.07, 0);

// City silhouettes (set far back so nothing clips or looms against glass walls)
const cityGroup = new THREE.Group();
scene.add(cityGroup);
const bldgMat = new THREE.MeshStandardMaterial({ color: 0x7c8ea3, roughness: 0.95 });
const winDotMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
const cityBuildings = [
  [-15, -28, 3.6, 13, 3.4], [-7, -26, 3.2, 9.5, 3.0], [-1, -29, 4.0, 16, 3.8],
  [5.5, -27, 3.4, 11, 3.2], [11.5, -29, 3.8, 14, 3.4],
  [-27, -15, 3.4, 12, 3.4], [-28, -6.5, 3.8, 15, 3.6], [-26, 2.0, 3.2, 9.5, 3.2], [-27, 9.0, 3.6, 13.5, 3.4],
];
cityBuildings.forEach(([bx, bz, w, h, d], idx) => {
  addBox(cityGroup, w, h, d, bldgMat, bx, h / 2 - 1, bz, false);
  for (let row = 0; row < 4; row++) {
    if ((idx + row) % 2 === 0) {
      const wg = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.3, 0.1), winDotMat);
      wg.position.set(bx + (bx < -22 ? w / 2 + 0.02 : 0), 2 + row * 1.8, bz + (bz < -22 ? d / 2 + 0.02 : 0));
      cityGroup.add(wg);
    }
  }
});

function buildChair(parent, x, z, rotY, colorHex = 0x1e293b, tall = false) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  const seatMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.65 });
  addBox(g, 0.52, 0.08, 0.5, seatMat, 0, 0.44, 0);
  addBox(g, 0.48, tall ? 0.68 : 0.46, 0.08, seatMat, 0, tall ? 0.8 : 0.69, -0.22);
  addBox(g, 0.05, 0.14, 0.34, matTrim, -0.26, 0.55, -0.02);
  addBox(g, 0.05, 0.14, 0.34, matTrim, 0.26, 0.55, -0.02);
  addBox(g, 0.06, 0.36, 0.06, matTrim, 0, 0.24, 0);
  addBox(g, 0.46, 0.05, 0.06, matTrim, 0, 0.04, 0);
  addBox(g, 0.06, 0.05, 0.46, matTrim, 0, 0.04, 0);
  parent.add(g);
  return g;
}

function buildSofa(parent, x, z, rotY, width = 2.2, col = 0x334155) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  const sm = new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 });
  addBox(g, width, 0.26, 0.84, sm, 0, 0.22, 0);
  addBox(g, width, 0.48, 0.18, sm, 0, 0.55, -0.33);
  addBox(g, 0.16, 0.38, 0.84, sm, -width / 2 + 0.08, 0.44, 0);
  addBox(g, 0.16, 0.38, 0.84, sm, width / 2 - 0.08, 0.44, 0);
  parent.add(g);
}

// --- Boss Cabin + Seated Boss Avatar ---
const bossGroup = new THREE.Group();
room.add(bossGroup);
// Clean recessed partitions stopping cleanly inside perimeter walls
addBox(bossGroup, 4.6, 2.35, 0.05, matGlass, -8.35, 1.175, -1.5, false);
addBox(bossGroup, 4.62, 0.04, 0.07, matTrim, -8.35, 2.37, -1.5);
addBox(bossGroup, 0.06, 2.38, 0.08, matTrim, -6.04, 1.19, -1.5);
addBox(bossGroup, 0.05, 2.35, 6.2, matGlass, -3.8, 1.175, -4.65, false);
addBox(bossGroup, 0.07, 0.04, 6.22, matTrim, -3.8, 2.37, -4.65);
const signMesh = new THREE.Mesh(
  new THREE.BoxGeometry(2.3, 0.5, 0.08),
  new THREE.MeshStandardMaterial({ map: makePlaqueTexture("👑 Rakib — Boss"), roughness: 0.4 })
);
signMesh.position.set(-8.1, 2.08, -1.43);
bossGroup.add(signMesh);

addBox(bossGroup, 2.3, 0.07, 0.95, matBossWood, -7.2, 0.74, -4.5);
[-8.2, -6.2].forEach(lx => addBox(bossGroup, 0.08, 0.72, 0.8, matTrim, lx, 0.36, -4.5));
addBox(bossGroup, 0.75, 0.42, 0.04, matLeather, -7.2, 0.99, -4.32);
addBox(bossGroup, 0.12, 0.12, 0.12, matTrim, -7.2, 0.78, -4.35);
addBox(bossGroup, 0.14, 0.03, 0.14, matTrim, -8.05, 0.79, -4.3);
addBox(bossGroup, 0.03, 0.32, 0.03, matTrim, -8.05, 0.95, -4.3);
addBox(bossGroup, 0.2, 0.08, 0.16, new THREE.MeshBasicMaterial({ color: 0xfef3c7 }), -8.0, 1.12, -4.3, false);

buildChair(bossGroup, -7.2, -5.25, 0, 0x0f172a, true);
buildSofa(bossGroup, -9.6, -3.2, Math.PI / 2, 1.9, 0x475569);

// Seated Boss Rakib avatar inside Boss Cabin
const bossAvatar = new THREE.Group();
bossAvatar.position.set(-7.2, 0, -5.22);
bossGroup.add(bossAvatar);
const blazerMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.68 });
[-0.10, 0.10].forEach(lx => {
  addBox(bossAvatar, 0.13, 0.12, 0.38, matPants, lx, 0.50, 0.14);
  addBox(bossAvatar, 0.11, 0.40, 0.12, matPants, lx, 0.25, 0.30);
  addBox(bossAvatar, 0.12, 0.07, 0.20, matShoe, lx, 0.035, 0.34);
});
const bossUpper = new THREE.Group();
bossUpper.position.set(0, 0.54, 0);
bossAvatar.add(bossUpper);
addBox(bossUpper, 0.36, 0.46, 0.22, blazerMat, 0, 0.23, 0);
addBox(bossUpper, 0.09, 0.26, 0.02, matWhite, 0, 0.28, 0.115);
const bossHeadPivot = new THREE.Group();
bossHeadPivot.position.set(0, 0.63, 0);
bossUpper.add(bossHeadPivot);
const bossHead = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), matSkin);
bossHead.castShadow = true;
bossHeadPivot.add(bossHead);
const bossHair = new THREE.Mesh(new THREE.SphereGeometry(0.152, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), new THREE.MeshStandardMaterial({ color: 0x171717 }));
bossHair.position.set(0, 0.02, -0.01);
bossHeadPivot.add(bossHair);
[-0.05, 0.05].forEach(ex => addBox(bossHeadPivot, 0.025, 0.02, 0.02, new THREE.MeshBasicMaterial({ color: 0x0f172a }), ex, 0.015, 0.138, false));

const bossLabelTex = makePlaqueTexture("👑 Boss Rakib");
const bossLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: bossLabelTex, transparent: true, depthTest: false }));
bossLabel.position.set(0, 1.82, 0);
bossLabel.scale.set(1.32, 0.30, 1);
bossLabel.renderOrder = 10;
bossAvatar.add(bossLabel);

// --- Meeting & Lounge ---
const meetGroup = new THREE.Group();
room.add(meetGroup);
const mTableTop = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 0.07, 18), matWhite);
mTableTop.scale.set(1.25, 1, 0.92);
mTableTop.position.set(-6.8, 0.74, 4.3);
mTableTop.castShadow = true; mTableTop.receiveShadow = true;
meetGroup.add(mTableTop);
const mPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 0.71, 12), matTrim);
mPedestal.position.set(-6.8, 0.355, 4.3);
mPedestal.castShadow = true;
meetGroup.add(mPedestal);
const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.04, 10), matTrim);
puck.position.set(-6.8, 0.79, 4.3);
meetGroup.add(puck);
const meetChairs = [];
for (let i = 0; i < 6; i++) {
  const ang = (i / 6) * Math.PI * 2;
  const cx = -6.8 + Math.cos(ang) * 2.15;
  const cz = 4.3 + Math.sin(ang) * 1.72;
  const rotY = Math.atan2(-6.8 - cx, 4.3 - cz);
  buildChair(meetGroup, cx, cz, rotY, 0x334155, false);
  meetChairs.push({ x: cx, z: cz, rotY });
}

const loungeGroup = new THREE.Group();
room.add(loungeGroup);
buildSofa(loungeGroup, 6.6, 5.9, Math.PI, 2.5, 0x1e3a5f);
addBox(loungeGroup, 0.28, 0.28, 0.12, new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.9 }), 5.8, 0.48, 5.75);
addBox(loungeGroup, 0.28, 0.28, 0.12, new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.9 }), 7.4, 0.48, 5.75);
addBox(loungeGroup, 1.35, 0.06, 0.75, matDeskWood, 6.6, 0.38, 3.8);
[[-0.55, -0.28], [0.55, -0.28], [-0.55, 0.28], [0.55, 0.28]].forEach(([dx, dz]) => {
  addBox(loungeGroup, 0.06, 0.35, 0.06, matTrim, 6.6 + dx, 0.175, 3.8 + dz);
});
addBox(loungeGroup, 0.32, 0.02, 0.24, matWhite, 6.45, 0.42, 3.82);

const shelf = new THREE.Group();
shelf.position.set(10.55, 0, 4.2);
loungeGroup.add(shelf);
addBox(shelf, 0.05, 2.1, 2.1, matBossWood, 0.20, 1.05, 0);
addBox(shelf, 0.44, 2.1, 0.06, matBossWood, 0, 1.05, -1.02);
addBox(shelf, 0.44, 2.1, 0.06, matBossWood, 0, 1.05, 1.02);
const bookCols = [0xef4444, 0x3b82f6, 0x22c55e, 0xfacc15, 0xa855f7, 0xf97316];
[0.12, 0.62, 1.12, 1.62, 2.08].forEach((sy, row) => {
  addBox(shelf, 0.44, 0.04, 2.04, matDeskWood, 0, sy, 0);
  if (row < 4) {
    for (let b = 0; b < 7; b++) {
      const bh = 0.26 + ((row + b) % 3) * 0.05;
      addBox(shelf, 0.26, bh, 0.09, new THREE.MeshStandardMaterial({ color: bookCols[(row * 3 + b) % bookCols.length] }),
        -0.06, sy + 0.02 + bh / 2, -0.78 + b * 0.24);
    }
  }
});

// Plants, Whiteboard, Posters, Clock
function buildPlant(parent, x, z, scale = 1) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.38, 10), new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.75 }));
  pot.position.y = 0.19; pot.castShadow = true; g.add(pot);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.75 });
  [[0, 0.62, 0, 0.26], [0.14, 0.52, 0.1, 0.18], [-0.14, 0.54, -0.08, 0.19], [0.05, 0.78, -0.05, 0.17]].forEach(([lx, ly, lz, r]) => {
    const lf = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), leafMat);
    lf.position.set(lx, ly, lz); lf.castShadow = true; g.add(lf);
  });
  parent.add(g);
}
buildPlant(room, -10.0, -7.0, 1.1);
buildPlant(room, -3.2, -1.2, 0.92);
buildPlant(room, -10.0, 6.8, 1.05);
buildPlant(room, 8.3, 6.4, 1.02);
buildPlant(room, 8.8, -6.6, 0.95);

// Center carpet props so space between desks feels intentional and alive
const hubTable = new THREE.Group();
hubTable.position.set(2.9, 0, -3.15);
room.add(hubTable);
addBox(hubTable, 1.35, 0.06, 0.72, matDeskWood, 0, 0.46, 0);
[[-0.58, -0.28], [0.58, -0.28], [-0.58, 0.28], [0.58, 0.28]].forEach(([dx, dz]) => {
  addBox(hubTable, 0.05, 0.44, 0.05, matTrim, dx, 0.22, dz);
});
// Small tabletop succulent & stacked notebooks
const miniPot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 0.16, 8), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 }));
miniPot.position.set(-0.36, 0.57, 0); miniPot.castShadow = true; hubTable.add(miniPot);
const miniLeaf = new THREE.Mesh(new THREE.DodecahedronGeometry(0.12, 0), new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.7 }));
miniLeaf.position.set(-0.36, 0.70, 0); hubTable.add(miniLeaf);
addBox(hubTable, 0.30, 0.04, 0.22, new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.6 }), 0.26, 0.51, 0.05);
addBox(hubTable, 0.26, 0.035, 0.19, new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.6 }), 0.26, 0.55, 0.03);

// Warm modern floor lamp flanking the agent workspace rug
const lampGroup = new THREE.Group();
lampGroup.position.set(-1.75, 0, -3.15);
room.add(lampGroup);
const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.06, 12), matTrim);
lampBase.position.y = 0.03; lampGroup.add(lampBase);
const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.85, 8), matTrim);
lampPole.position.y = 0.96; lampPole.castShadow = true; lampGroup.add(lampPole);
const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.34, 12, 1, true), new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xfde68a, emissiveIntensity: 0.35, side: THREE.DoubleSide }));
lampShade.position.y = 1.92; lampGroup.add(lampShade);

// Small side credenza/printer unit centered on back wall behind desks
const credenza = new THREE.Group();
credenza.position.set(2.4, 0, -7.25);
room.add(credenza);
addBox(credenza, 1.55, 0.68, 0.50, matBossWood, 0, 0.34, 0);
addBox(credenza, 0.48, 0.20, 0.36, matWhite, -0.35, 0.78, 0);
addBox(credenza, 0.22, 0.05, 0.18, matTrim, -0.35, 0.90, 0);
addBox(credenza, 0.28, 0.10, 0.22, new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.6 }), 0.35, 0.73, 0);

addBox(room, 0.08, 1.45, 2.35, matTrim, 10.85, 1.9, -2.8);
const wbMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.22, 1.32), new THREE.MeshStandardMaterial({ map: makeWhiteboardTexture(), roughness: 0.35 }));
wbMesh.position.set(10.80, 1.9, -2.8);
wbMesh.rotation.y = -Math.PI / 2;
room.add(wbMesh);

[
  [10.82, 2.1, -5.8, -Math.PI / 2, "LLM + RAG", "Banglish & Docs", "#1e1b4b", "#8b5cf6"],
  [10.82, 2.1, 0.4, -Math.PI / 2, "SHIP CODE", "Zero Bloat MVP", "#064e3b", "#10b981"],
  [5.4, 2.1, -7.83, 0, "AI / ML", "Research & Agents", "#451a03", "#f59e0b"],
].forEach(([px, py, pz, ry, t, sub, bg, ac]) => {
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.18, 0.05), matTrim);
  frame.position.set(px, py, pz); frame.rotation.y = ry;
  const art = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 1.06), new THREE.MeshStandardMaterial({ map: makePosterTexture(t, sub, bg, ac) }));
  art.position.z = 0.028;
  frame.add(art);
  room.add(frame);
});

const clockCanvas = document.createElement("canvas");
clockCanvas.width = 256; clockCanvas.height = 256;
const clockCtx = clockCanvas.getContext("2d");
drawClockFace(clockCtx, new Date());
const clockTex = new THREE.CanvasTexture(clockCanvas);
clockTex.colorSpace = THREE.SRGBColorSpace;
const clockHolder = new THREE.Group();
clockHolder.position.set(10.82, 3.12, -2.8);
clockHolder.rotation.y = -Math.PI / 2;
const clockMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.40, 0.06, 18), matTrim);
clockMesh.rotation.x = Math.PI / 2;
const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.36, 18), new THREE.MeshBasicMaterial({ map: clockTex }));
clockFace.rotation.x = -Math.PI / 2;
clockFace.position.y = 0.032;
clockMesh.add(clockFace);
clockHolder.add(clockMesh);
room.add(clockHolder);

// --- 4 Agent Workstations + Articulated Walkable Humans (staggered so all 4 heads/desks stay clear) ---
const AGENT_SPECS = [
  {
    id: "chief", name: "Chief of Staff", emoji: "🧭", x: -0.45, z: -4.9, shirt: 0x2563eb, hair: 0x1e293b, acc: "tie",
    chairIdx: 0,
    walkPath: [[-0.45, -5.75], [-2.3, -5.75], [-2.3, 1.4], [-3.8, 3.6]],
  },
  {
    id: "job_hunter", name: "Job Hunter", emoji: "🎯", x: 4.35, z: -4.9, shirt: 0x059669, hair: 0x292524, acc: "badge",
    chairIdx: 4,
    walkPath: [[4.35, -5.75], [7.2, -5.75], [7.2, 1.0], [-3.2, 1.0], [-7.8, 1.8]],
  },
  {
    id: "coder", name: "Coder", emoji: "💻", x: 1.35, z: -1.35, shirt: 0x7c3aed, hair: 0x09090b, acc: "headphones",
    chairIdx: 5,
    walkPath: [[1.35, -2.30], [-2.1, -2.30], [-2.1, 1.6], [-5.2, 1.9]],
  },
  {
    id: "writer", name: "Writer", emoji: "✍️", x: 6.15, z: -1.35, shirt: 0xd97706, hair: 0x451a03, acc: "glasses",
    chairIdx: 3,
    walkPath: [[6.15, -2.30], [7.8, -2.30], [7.8, 1.5], [-3.2, 1.5], [-9.4, 2.5]],
  },
];

// (Translucent mid-air glass dividers removed to keep agent rug view clean)

const agentActors = {};
const clickableMeshes = [];

// Floor selection halo
const haloMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.8 });
const selectionHalo = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.12, 28), haloMat);
selectionHalo.rotation.x = -Math.PI / 2;
selectionHalo.position.set(0, 0.025, 0);
selectionHalo.visible = false;
room.add(selectionHalo);

let selectedAgentId = null;

window.highlightAgent3D = function(agentId) {
  selectedAgentId = agentId || null;
  const actor = agentActors[agentId];
  if (!actor) { selectionHalo.visible = false; return; }
  selectionHalo.position.set(actor.actorRoot.position.x, 0.025, actor.actorRoot.position.z);
  selectionHalo.visible = true;
};

function tagClickable(root, agentId) {
  root.traverse(obj => {
    if (obj.isMesh || obj.isSprite) {
      obj.userData.agentId = agentId;
      clickableMeshes.push(obj);
    }
  });
}

function drawMonitorScreen(ctx, status, phase, accentHex) {
  ctx.fillStyle = "#020617";
  ctx.fillRect(0, 0, 256, 160);
  if (status === "working") {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, 256, 20);
    ctx.fillStyle = "#22c55e";
    ctx.fillRect(8, 6, 8, 8);
    ctx.fillStyle = "#facc15";
    ctx.fillRect(22, 6, 8, 8);
    const cols = ["#38bdf8", "#4ade80", "#facc15", "#c084fc"];
    for (let i = 0; i < 8; i++) {
      const y = 30 + ((i * 16 + Math.floor(phase * 18)) % 120);
      const w = 48 + ((i * 47) % 150);
      ctx.fillStyle = cols[i % cols.length];
      ctx.fillRect(14 + (i % 3) * 14, y, w, 7);
    }
  } else if (status === "waiting-approval") {
    ctx.fillStyle = "#422006";
    ctx.fillRect(16, 28, 224, 104);
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 28, 224, 104);
    ctx.fillStyle = "#fef08a";
    ctx.font = "bold 22px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("READY FOR BOSS", 128, 76);
    ctx.font = "15px system-ui, sans-serif";
    ctx.fillText("Approve / Reject", 128, 106);
  } else {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, 256, 160);
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.arc(128, 80, 26, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function buildAgentStation(spec) {
  const station = new THREE.Group();
  station.position.set(spec.x, 0, spec.z);
  room.add(station);

  addBox(station, 1.72, 0.05, 0.86, matDeskWood, 0, 0.74, 0);
  [[-0.78, -0.35], [0.78, -0.35], [-0.78, 0.35], [0.78, 0.35]].forEach(([lx, lz]) => {
    addBox(station, 0.05, 0.72, 0.05, matTrim, lx, 0.36, lz);
  });

  addBox(station, 0.44, 0.02, 0.16, matTrim, 0, 0.775, -0.16);
  addBox(station, 0.07, 0.02, 0.11, matTrim, 0.30, 0.775, -0.15);
  addBox(station, 0.24, 0.025, 0.30, matWhite, -0.52, 0.778, 0.12);

  const monGroup = new THREE.Group();
  monGroup.position.set(0.46, 0.76, 0.16);
  monGroup.rotation.y = -0.45;
  station.add(monGroup);
  addBox(monGroup, 0.05, 0.16, 0.05, matTrim, 0, 0.08, 0);
  addBox(monGroup, 0.22, 0.02, 0.16, matTrim, 0, 0.01, 0);
  addBox(monGroup, 0.64, 0.40, 0.035, matTrim, 0, 0.34, 0);

  const scrCanvas = document.createElement("canvas");
  scrCanvas.width = 256; scrCanvas.height = 160;
  const scrCtx = scrCanvas.getContext("2d");
  const accentHex = "#" + spec.shirt.toString(16).padStart(6, "0");
  drawMonitorScreen(scrCtx, "idle", 0, accentHex);
  const scrTex = new THREE.CanvasTexture(scrCanvas);
  scrTex.colorSpace = THREE.SRGBColorSpace;
  const scrMat = new THREE.MeshBasicMaterial({ map: scrTex });
  const scrPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.34), scrMat);
  scrPlane.position.set(0, 0.34, -0.02);
  scrPlane.rotation.y = Math.PI;
  monGroup.add(scrPlane);

  const mugHome = new THREE.Vector3(-0.34, 0.81, -0.17);
  const mugGroup = new THREE.Group();
  mugGroup.position.copy(mugHome);
  const mugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.09, 10), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
  mugBody.castShadow = true;
  mugGroup.add(mugBody);
  const coffeeTop = new THREE.Mesh(new THREE.CircleGeometry(0.036, 10), new THREE.MeshBasicMaterial({ color: 0x3e2723 }));
  coffeeTop.rotation.x = -Math.PI / 2; coffeeTop.position.y = 0.046;
  mugGroup.add(coffeeTop);
  station.add(mugGroup);

  buildChair(station, 0, -0.52, 0, 0x1e293b, false);

  const deskSeatPos = new THREE.Vector3(spec.x, 0, spec.z - 0.50);
  const mc = meetChairs[spec.chairIdx];
  const meetSeatPos = new THREE.Vector3(mc.x, 0, mc.z);

  const actorRoot = new THREE.Group();
  actorRoot.position.copy(deskSeatPos);
  room.add(actorRoot);

  const shirtMat = new THREE.MeshStandardMaterial({ color: spec.shirt, roughness: 0.72 });
  const hairMat = new THREE.MeshStandardMaterial({ color: spec.hair, roughness: 0.85 });

  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.48, 0);
  actorRoot.add(pelvis);

  function buildLeg(sideX) {
    const thigh = new THREE.Group();
    thigh.position.set(sideX, 0, 0);
    pelvis.add(thigh);
    addBox(thigh, 0.13, 0.36, 0.13, matPants, 0, -0.18, 0);
    const knee = new THREE.Group();
    knee.position.set(0, -0.36, 0);
    thigh.add(knee);
    addBox(knee, 0.11, 0.38, 0.12, matPants, 0, -0.19, 0);
    addBox(knee, 0.12, 0.07, 0.20, matShoe, 0, -0.385, 0.04);
    thigh.rotation.x = -Math.PI / 2;
    knee.rotation.x = Math.PI / 2;
    return { thigh, knee };
  }
  const leftLeg = buildLeg(-0.10);
  const rightLeg = buildLeg(0.10);

  const upper = new THREE.Group();
  upper.position.set(0, 0.06, 0);
  pelvis.add(upper);

  addBox(upper, 0.34, 0.44, 0.20, shirtMat, 0, 0.22, 0);
  if (spec.acc === "tie") {
    addBox(upper, 0.045, 0.24, 0.02, new THREE.MeshStandardMaterial({ color: 0xfacc15 }), 0, 0.27, 0.105);
  } else if (spec.acc === "badge") {
    addBox(upper, 0.06, 0.08, 0.02, matWhite, 0.09, 0.28, 0.105);
  }

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.08, 8), matSkin);
  neck.position.set(0, 0.47, 0);
  upper.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.62, 0);
  upper.add(headPivot);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), matSkin);
  head.castShadow = true;
  headPivot.add(head);

  const hairTop = new THREE.Mesh(new THREE.SphereGeometry(0.152, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
  hairTop.position.set(0, 0.02, -0.01);
  headPivot.add(hairTop);

  if (spec.acc === "headphones") {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.018, 6, 14, Math.PI), matTrim);
    headPivot.add(band);
    [-0.155, 0.155].forEach(hx => {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 10), matTrim);
      cup.rotation.z = Math.PI / 2; cup.position.set(hx, 0, 0);
      headPivot.add(cup);
    });
  } else if (spec.acc === "glasses") {
    [-0.052, 0.052].forEach(gx => addBox(headPivot, 0.052, 0.036, 0.012, matTrim, gx, 0.015, 0.148, false));
    addBox(headPivot, 0.03, 0.01, 0.012, matTrim, 0, 0.018, 0.148, false);
  }

  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  [-0.052, 0.052].forEach(ex => {
    const ew = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.024, 0.02), eyeWhiteMat);
    ew.position.set(ex, 0.015, 0.134);
    headPivot.add(ew);
    const ep = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.015), pupilMat);
    ep.position.set(ex, 0.015, 0.143);
    headPivot.add(ep);
  });
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.015, 0.015), new THREE.MeshBasicMaterial({ color: 0x9a3412 }));
  mouth.position.set(0, -0.055, 0.138);
  headPivot.add(mouth);

  function buildArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.21, 0.39, 0);
    upper.add(shoulder);
    addBox(shoulder, 0.09, 0.25, 0.09, shirtMat, 0, -0.11, 0);
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.23, 0);
    shoulder.add(elbow);
    addBox(elbow, 0.075, 0.22, 0.075, matSkin, 0, -0.10, 0);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.08), matSkin);
    hand.position.set(0, -0.23, 0.01);
    elbow.add(hand);
    return { shoulder, elbow, hand };
  }
  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  const labelTex = makeLabelTexture(spec.emoji, spec.name, "idle");
  const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false });
  const labelSprite = new THREE.Sprite(labelMat);
  labelSprite.position.set(0, 1.84, 0);
  labelSprite.scale.set(1.42, 0.34, 1);
  labelSprite.renderOrder = 10;
  actorRoot.add(labelSprite);

  const speechSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeSpeechTexture(spec.name, ""), transparent: true, depthTest: false }));
  speechSprite.position.set(0, 2.34, 0);
  speechSprite.scale.set(1.85, 0.60, 1);
  speechSprite.renderOrder = 12;
  speechSprite.visible = false;
  actorRoot.add(speechSprite);

  // Keep ring/dot hidden to avoid stray floating eye-like markers; status is shown cleanly inside the nameplate.
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8, side: THREE.DoubleSide, transparent: true, opacity: 0 });
  const statusRing = new THREE.Mesh(new THREE.RingGeometry(0.09, 0.14, 16), ringMat);
  statusRing.visible = false;

  const dotMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8 });
  const statusDot = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), dotMat);
  statusDot.visible = false;

  tagClickable(actorRoot, spec.id);

  agentActors[spec.id] = {
    spec, station, actorRoot, pelvis, upper, headPivot,
    leftLeg, rightLeg, leftArm, rightArm,
    mugGroup, mugHome, scrCtx, scrTex, accentHex,
    lastScrUpdate: 0, labelSprite, speechSprite, lastSpeechKey: "",
    ringMat, dotMat, statusRing, statusDot,
    deskSeatPos, meetSeatPos, meetRotY: mc.rotY,
    locomotion: "desk_seated", standTimer: 0, waypoints: [], wpIdx: 0, walkPhase: 0,
    status: "idle", chatTyping: false, waveTimer: 0, sipTimer: 2 + Math.random() * 4, sipPhase: 0,
  };
}

AGENT_SPECS.forEach(buildAgentStation);

// --- 3D Dispatch / Completion Beams & Boss Nod ---
const beams = [];
let bossNodTimer = 0;

function nodePosition(id) {
  if (id === "boss") return new THREE.Vector3(-7.2, 1.4, -4.5);
  const a = agentActors[id];
  return a ? new THREE.Vector3(a.actorRoot.position.x, 1.5, a.actorRoot.position.z) : new THREE.Vector3(0, 1.5, 0);
}

window.spawnOfficeBeam = function(fromId, toId, colorHex) {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 10, 8),
    new THREE.MeshBasicMaterial({ color: colorHex })
  );
  scene.add(mesh);
  beams.push({ mesh, from: nodePosition(fromId), to: nodePosition(toId), t: 0 });
};

window.triggerBossNod = function() { bossNodTimer = 1.2; };
window.triggerAgentWave = function(agentId) {
  const actor = agentActors[agentId];
  if (actor) actor.waveTimer = 1.6;
};
window.setAgentTyping3D = function(agentId, isTyping) {
  const actor = agentActors[agentId];
  if (!actor) return;
  actor.chatTyping = !!isTyping;
  const eff = actor.chatTyping ? "working" : actor.status;
  const col = eff === "working" ? 0x22c55e : eff === "waiting-approval" ? 0xfacc15 : 0x94a3b8;
  actor.ringMat.color.setHex(col);
  actor.dotMat.color.setHex(col);
  actor.labelSprite.material.map.dispose();
  actor.labelSprite.material.map = makeLabelTexture(actor.spec.emoji, actor.spec.name, eff);
  actor.labelSprite.material.needsUpdate = true;
  drawMonitorScreen(actor.scrCtx, eff, 0, actor.accentHex);
  actor.scrTex.needsUpdate = true;
};

// --- Day / Night Theme Sync ---
window.setOfficeTheme = function(isDark) {
  const sky = isDark ? 0x0f172a : 0xa6cbe8;
  scene.background.setHex(sky);
  scene.fog.color.setHex(sky);
  sun.intensity = isDark ? 0.35 : 1.65;
  hemi.intensity = isDark ? 0.45 : 0.90;
  warmInterior.intensity = isDark ? 1.25 : 0.40;
  bldgMat.color.setHex(isDark ? 0x1e293b : 0x7c8ea3);
};
window.setOfficeTheme(document.documentElement.getAttribute("data-theme") === "dark");

let activeMeetingState = null;

function buildWaypoints(a, toMeeting) {
  const pts = a.spec.walkPath.map(([x, z]) => new THREE.Vector3(x, 0, z));
  if (toMeeting) {
    pts.push(a.meetSeatPos.clone());
    return pts;
  }
  const rev = pts.slice(0, -1).reverse();
  rev.push(a.deskSeatPos.clone());
  return rev;
}

window.onRakibStateUpdate = function(state) {
  if (!state || !state.agents) return;
  const m = state.meeting || null;
  const prevMStatus = activeMeetingState ? activeMeetingState.status : null;
  activeMeetingState = m;
  const inMeeting = !!(m && (m.status === "gathering" || m.status === "discussing" || m.status === "concluded"));

  if (inMeeting && (!prevMStatus || prevMStatus === "ended")) {
    if (window.setOfficeView) window.setOfficeView("meeting");
  } else if (!inMeeting && prevMStatus && prevMStatus !== "ended") {
    if (window.setOfficeView) window.setOfficeView("overview");
  }

  for (const a of state.agents) {
    const actor = agentActors[a.id];
    if (!actor) continue;

    if (inMeeting && (actor.locomotion === "desk_seated" || actor.locomotion === "standing_for_desk" || actor.locomotion === "walking_to_desk")) {
      actor.locomotion = "standing_for_meeting";
      actor.standTimer = 0.42;
      actor.waypoints = buildWaypoints(actor, true);
      actor.wpIdx = 0;
    } else if (!inMeeting && (actor.locomotion === "meeting_seated" || actor.locomotion === "standing_for_meeting" || actor.locomotion === "walking_to_meeting")) {
      actor.locomotion = "standing_for_desk";
      actor.standTimer = 0.42;
      actor.waypoints = buildWaypoints(actor, false);
      actor.wpIdx = 0;
    }

    if (inMeeting && actor.locomotion === "meeting_seated" && m.status === "discussing") {
      const latestTurn = [...(m.transcript || [])].reverse().find(t => t.agent === a.id);
      const isSpeaking = m.active_speaker === a.id;
      const showTurn = isSpeaking ? (latestTurn ? latestTurn.text : "Speaking...") : (latestTurn && m.transcript[m.transcript.length - 1]?.agent === a.id ? latestTurn.text : "");
      if (showTurn) {
        const key = `${m.id}:${a.id}:${showTurn}`;
        if (actor.lastSpeechKey !== key) {
          actor.lastSpeechKey = key;
          actor.speechSprite.material.map.dispose();
          actor.speechSprite.material.map = makeSpeechTexture(actor.spec.name, showTurn);
          actor.speechSprite.material.needsUpdate = true;
        }
        actor.speechSprite.visible = true;
      } else {
        actor.speechSprite.visible = false;
      }
    } else {
      actor.speechSprite.visible = false;
    }

    if (actor.status !== a.status) {
      actor.status = a.status;
      const col = a.status === "working" ? 0x22c55e : a.status === "waiting-approval" ? 0xfacc15 : 0x94a3b8;
      actor.ringMat.color.setHex(col);
      actor.dotMat.color.setHex(col);
      actor.labelSprite.material.map.dispose();
      actor.labelSprite.material.map = makeLabelTexture(actor.spec.emoji, actor.spec.name, a.status);
      actor.labelSprite.material.needsUpdate = true;
      drawMonitorScreen(actor.scrCtx, a.status, 0, actor.accentHex);
      actor.scrTex.needsUpdate = true;
    }
  }
};
if (window.__rakibState) window.onRakibStateUpdate(window.__rakibState);

// --- Raycaster ---
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downPos = null;

renderer.domElement.addEventListener("pointerdown", e => { downPos = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener("pointerup", e => {
  if (!downPos) return;
  const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  downPos = null;
  if (dist > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(clickableMeshes, false);
  if (hits.length > 0 && hits[0].object.userData.agentId) {
    const aid = hits[0].object.userData.agentId;
    if (window.openAgentDM) window.openAgentDM(aid);
    else if (window.showAgentInfo) window.showAgentInfo(aid);
  }
});

let rafId = null;
let lastTime = performance.now();
let clockSecond = -1;
const tmpVec = new THREE.Vector3();

function damp(cur, target, speed, dt) {
  return THREE.MathUtils.lerp(cur, target, 1 - Math.exp(-speed * dt));
}

function animate(nowMs) {
  rafId = requestAnimationFrame(animate);
  const dt = Math.min((nowMs - lastTime) / 1000, 0.1);
  lastTime = nowMs;
  const t = nowMs * 0.001;

  const d = new Date();
  if (d.getSeconds() !== clockSecond) {
    clockSecond = d.getSeconds();
    drawClockFace(clockCtx, d);
    clockTex.needsUpdate = true;
  }

  if (camTween) {
    camTween.t = Math.min(camTween.t + dt / 0.75, 1);
    const k = 1 - Math.pow(1 - camTween.t, 3);
    camera.position.lerpVectors(camTween.fromPos, camTween.toPos, k);
    controls.target.lerpVectors(camTween.fromTgt, camTween.toTgt, k);
    if (typeof camTween.toFov === "number" && Math.abs(camera.fov - camTween.toFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camTween.fromFov ?? camera.fov, camTween.toFov, k);
      camera.updateProjectionMatrix();
    }
    if (camTween.t >= 1) camTween = null;
  }
  controls.update();

  // Boss subtle idle + approval nod
  if (bossNodTimer > 0) {
    bossNodTimer = Math.max(0, bossNodTimer - dt);
    bossHeadPivot.rotation.x = Math.sin(bossNodTimer * 12) * 0.18;
  } else {
    bossHeadPivot.rotation.x = damp(bossHeadPivot.rotation.x, Math.sin(t * 1.1) * 0.03, 6, dt);
    bossHeadPivot.rotation.y = damp(bossHeadPivot.rotation.y, Math.sin(t * 0.4) * 0.12, 4, dt);
  }

  if (selectionHalo.visible) {
    if (selectedAgentId && agentActors[selectedAgentId]) {
      const sa = agentActors[selectedAgentId];
      selectionHalo.position.set(sa.actorRoot.position.x, 0.025, sa.actorRoot.position.z);
    }
    haloMat.opacity = 0.55 + Math.sin(t * 4) * 0.25;
  }

  // Update 3D dispatch/completion orbs
  for (let i = beams.length - 1; i >= 0; i--) {
    const b = beams[i];
    b.t += dt * 1.35;
    if (b.t >= 1) {
      scene.remove(b.mesh);
      b.mesh.geometry.dispose();
      b.mesh.material.dispose();
      beams.splice(i, 1);
    } else {
      b.mesh.position.lerpVectors(b.from, b.to, b.t);
      b.mesh.position.y += Math.sin(b.t * Math.PI) * 1.6;
    }
  }

  for (const id of Object.keys(agentActors)) {
    const a = agentActors[id];
    let pelvisY = 0.48;
    let lThighX = -Math.PI / 2, lKneeX = Math.PI / 2;
    let rThighX = -Math.PI / 2, rKneeX = Math.PI / 2;
    let targetRotY = 0;
    let upperRx = 0, headRx = 0, headRy = 0;
    let lShX = -0.35, lShZ = 0.08, lElX = -0.95;
    let rShX = -0.35, rShZ = -0.08, rElX = -0.95;
    let ringScale = 1.0, ringOpacity = 0.9;
    let targetMug = a.mugHome;

    if (a.locomotion === "standing_for_meeting" || a.locomotion === "standing_for_desk") {
      pelvisY = 0.78;
      lThighX = 0; lKneeX = 0; rThighX = 0; rKneeX = 0;
      lShX = -0.08; lElX = -0.25; rShX = -0.08; rElX = -0.25;
      targetRotY = a.locomotion === "standing_for_meeting" ? 0 : a.meetRotY;
      a.standTimer -= dt;
      if (a.standTimer <= 0) {
        a.locomotion = a.locomotion === "standing_for_meeting" ? "walking_to_meeting" : "walking_to_desk";
      }
    } else if (a.locomotion === "walking_to_meeting" || a.locomotion === "walking_to_desk") {
      pelvisY = 0.78;
      const wp = a.waypoints[a.wpIdx];
      if (wp) {
        const dx = wp.x - a.actorRoot.position.x;
        const dz = wp.z - a.actorRoot.position.z;
        const dist = Math.hypot(dx, dz);
        const speed = 2.4;
        if (dist <= speed * dt + 0.04) {
          a.actorRoot.position.copy(wp);
          a.wpIdx++;
          if (a.wpIdx >= a.waypoints.length) {
            a.locomotion = a.locomotion === "walking_to_meeting" ? "meeting_seated" : "desk_seated";
          }
        } else {
          a.actorRoot.position.x += (dx / dist) * speed * dt;
          a.actorRoot.position.z += (dz / dist) * speed * dt;
          targetRotY = Math.atan2(dx, dz);
        }
      } else {
        a.locomotion = a.locomotion === "walking_to_meeting" ? "meeting_seated" : "desk_seated";
      }
      a.walkPhase += dt * 9.5;
      const sw = Math.sin(a.walkPhase);
      lThighX = sw * 0.48;
      lKneeX = Math.max(0, -sw) * 0.50;
      rThighX = -sw * 0.48;
      rKneeX = Math.max(0, sw) * 0.50;
      lShX = -sw * 0.40; lElX = -0.35;
      rShX = sw * 0.40; rElX = -0.35;
    } else if (a.locomotion === "meeting_seated") {
      targetRotY = a.meetRotY;
      pelvisY = 0.48;
      const isSpeaker = activeMeetingState && activeMeetingState.active_speaker === id && activeMeetingState.status === "discussing";
      if (isSpeaker) {
        upperRx = 0.05 + Math.sin(t * 3.5) * 0.025;
        headRx = Math.sin(t * 4.5) * 0.06;
        headRy = Math.sin(t * 1.8) * 0.20;
        lShX = -0.65 + Math.sin(t * 4.2) * 0.14; lElX = -0.85 + Math.cos(t * 5.0) * 0.18;
        rShX = -0.72 + Math.cos(t * 4.2) * 0.16; rElX = -0.82 + Math.sin(t * 5.0) * 0.20;
        ringScale = 1.15 + Math.sin(t * 5) * 0.12;
      } else {
        upperRx = Math.sin(t * 1.2 + a.spec.x) * 0.02;
        headRy = Math.sin(t * 0.9 + a.spec.z) * 0.22;
        lShX = -0.25; lElX = -0.85; rShX = -0.25; rElX = -0.85;
      }
    } else {
      targetRotY = 0;
      pelvisY = 0.48;
      if (a.waveTimer > 0) {
        a.waveTimer = Math.max(0, a.waveTimer - dt);
        upperRx = -0.02; headRx = -0.04;
        lShX = -0.22; lElX = -0.65;
        rShX = -0.25; rShZ = -2.15 + Math.sin(t * 9.0) * 0.30; rElX = -0.45 + Math.cos(t * 9.0) * 0.25;
      } else if (a.status === "working" || a.chatTyping) {
        upperRx = 0.08 + Math.sin(t * 2.2) * 0.015;
        headRx = 0.12 + Math.sin(t * 5.2) * 0.035;
        headRy = Math.sin(t * 1.4) * 0.12;
        lShX = -0.62 + Math.sin(t * 13) * 0.09;
        lElX = -0.82 + Math.cos(t * 15) * 0.18;
        rShX = -0.62 + Math.cos(t * 13) * 0.09;
        rElX = -0.82 + Math.sin(t * 15) * 0.18;
        ringScale = 1.08 + Math.sin(t * 4) * 0.08;
        if (nowMs - a.lastScrUpdate > 140) {
          a.lastScrUpdate = nowMs;
          drawMonitorScreen(a.scrCtx, "working", t, a.accentHex);
          a.scrTex.needsUpdate = true;
        }
      } else if (a.status === "waiting-approval") {
        upperRx = -0.04; headRx = -0.05; headRy = Math.sin(t * 2.0) * 0.10;
        lShX = -0.22; lElX = -0.65;
        rShX = -0.25; rShZ = -2.15 + Math.sin(t * 5.5) * 0.25; rElX = -0.45 + Math.cos(t * 5.5) * 0.28;
        ringScale = 1.15 + Math.sin(t * 5.5) * 0.28;
        ringOpacity = 0.55 + (Math.sin(t * 5.5) * 0.5 + 0.5) * 0.45;
      } else {
        upperRx = Math.sin(t * 1.4) * 0.025;
        headRy = Math.sin(t * 0.55 + a.spec.x) * 0.22;
        lShX = -0.18; lElX = -0.75;
        rShX = -0.18; rElX = -0.75;
        a.sipTimer -= dt;
        if (a.sipTimer <= 0) {
          a.sipPhase += dt;
          const p = Math.min(a.sipPhase / 2.6, 1);
          const lift = Math.sin(p * Math.PI);
          lShX = THREE.MathUtils.lerp(-0.18, -1.05, lift);
          lShZ = THREE.MathUtils.lerp(0.08, -0.22, lift);
          lElX = THREE.MathUtils.lerp(-0.75, -1.35, lift);
          headRx = THREE.MathUtils.lerp(0, -0.14, lift);
          tmpVec.set(THREE.MathUtils.lerp(a.mugHome.x, -0.04, lift), THREE.MathUtils.lerp(a.mugHome.y, 1.12, lift), THREE.MathUtils.lerp(a.mugHome.z, -0.32, lift));
          targetMug = tmpVec;
          if (p >= 1) { a.sipPhase = 0; a.sipTimer = 6 + Math.random() * 6; }
        }
      }
    }

    let dYaw = targetRotY - a.actorRoot.rotation.y;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    a.actorRoot.rotation.y += dYaw * (1 - Math.exp(-8 * dt));

    a.pelvis.position.y = damp(a.pelvis.position.y, pelvisY, 10, dt);
    a.leftLeg.thigh.rotation.x = damp(a.leftLeg.thigh.rotation.x, lThighX, 10, dt);
    a.leftLeg.knee.rotation.x = damp(a.leftLeg.knee.rotation.x, lKneeX, 10, dt);
    a.rightLeg.thigh.rotation.x = damp(a.rightLeg.thigh.rotation.x, rThighX, 10, dt);
    a.rightLeg.knee.rotation.x = damp(a.rightLeg.knee.rotation.x, rKneeX, 10, dt);

    a.labelSprite.position.y = a.pelvis.position.y + 1.38;
    a.speechSprite.position.y = a.pelvis.position.y + 1.88;

    a.upper.rotation.x = damp(a.upper.rotation.x, upperRx, 8, dt);
    a.headPivot.rotation.x = damp(a.headPivot.rotation.x, headRx, 8, dt);
    a.headPivot.rotation.y = damp(a.headPivot.rotation.y, headRy, 6, dt);
    a.leftArm.shoulder.rotation.x = damp(a.leftArm.shoulder.rotation.x, lShX, 10, dt);
    a.leftArm.shoulder.rotation.z = damp(a.leftArm.shoulder.rotation.z, lShZ, 10, dt);
    a.leftArm.elbow.rotation.x = damp(a.leftArm.elbow.rotation.x, lElX, 10, dt);
    a.rightArm.shoulder.rotation.x = damp(a.rightArm.shoulder.rotation.x, rShX, 10, dt);
    a.rightArm.shoulder.rotation.z = damp(a.rightArm.shoulder.rotation.z, rShZ, 10, dt);
    a.rightArm.elbow.rotation.x = damp(a.rightArm.elbow.rotation.x, rElX, 10, dt);
    a.mugGroup.position.lerp(targetMug, 1 - Math.exp(-10 * dt));
    a.statusRing.scale.setScalar(damp(a.statusRing.scale.x, ringScale, 8, dt));
    a.ringMat.opacity = damp(a.ringMat.opacity, ringOpacity, 8, dt);
  }

  renderer.render(scene, camera);
}

function startRender() { if (rafId === null) { lastTime = performance.now(); rafId = requestAnimationFrame(animate); } }
function stopRender() { if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; } }

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") stopRender();
  else startRender();
});

function handleResize() {
  if (!container.clientWidth || !container.clientHeight) return;
  camera.aspect = container.clientWidth / container.clientHeight;
  if (activePresetName === "overview" && !camTween && !userOrbited) {
    const f = computeOverviewFrame(chatReframeOpen);
    camera.fov = f.fov;
    if (chatReframeOpen || camera.aspect < 1.5) {
      camera.position.copy(f.pos);
      controls.target.copy(f.target);
    }
  }
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
}
window.addEventListener("resize", handleResize);
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(handleResize).observe(container);
}
handleResize();

startRender();
