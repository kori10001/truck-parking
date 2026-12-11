// Game flow: menus, the driving loop, scoring, free roam, camera, sound.
import { Rig, COMBOS, comboById, wrapAngle } from "./vehicles.js";
import { Drivetrain } from "./drivetrain.js";
import { buildLevel, levelSpecs, randomSpec, freeRoamChunk, CHUNK } from "./levels.js";
import { boxesOverlap, circleBoxOverlap, corners, pointInBox, toLocal } from "./geometry.js";
import { cameraTransform, drawScene, drawMirror, drawRigPreview, PATH_COLORS } from "./render.js";
import { Input } from "./input.js";
import { solveLevel, reversePath } from "./solver.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const DEG = 180 / Math.PI;

// ---------- persistence ----------
const SETTINGS_KEY = "truck-parking-settings-v1";
const PROGRESS_KEY = "truck-parking-progress-v1";
const DEFAULT_SETTINGS = { scheme: "wheel", turns: 3, wheelReturn: "moving", steerGuide: true, pathTruck: true, pathTrailer1: true, pathDolly: true, wheelsLast: true, wheelsTruck: true, wheelsTrailer1: true, wheelsDolly: true, camera: "top", mirrors: true, assist: true, sound: true, haptics: true };
const loadJSON = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || "{}") }; } catch { return { ...d }; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
let settings = loadJSON(SETTINGS_KEY, DEFAULT_SETTINGS);
let progress = loadJSON(PROGRESS_KEY, {});
const saveSettings = () => saveJSON(SETTINGS_KEY, settings);
const saveProgress = () => saveJSON(PROGRESS_KEY, progress);

// ---------- sound (Web Audio, generated, no files) ----------
class Sound {
  constructor() { this.ctx = null; }
  start() {
    if (this.ctx || !settings.sound) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.engine = c.createOscillator();
    this.engine.type = "sawtooth";
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 320;
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0;
    this.engine.connect(lp).connect(this.engineGain).connect(c.destination);
    this.engine.start();
    this.beep = c.createOscillator();
    this.beep.type = "square";
    this.beep.frequency.value = 1150;
    this.beepGain = c.createGain();
    this.beepGain.gain.value = 0;
    this.beep.connect(this.beepGain).connect(c.destination);
    this.beep.start();
  }
  update(on, rpm, throttle, reverse) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const vol = on && settings.sound ? 0.05 + 0.07 * throttle : 0;
    this.engineGain.gain.setTargetAtTime(vol, t, 0.05);
    this.engine.frequency.setTargetAtTime((rpm / 60) * 3, t, 0.05);
    const beepOn = on && settings.sound && reverse && Math.floor(performance.now() / 500) % 2 === 0;
    this.beepGain.gain.setTargetAtTime(beepOn ? 0.035 : 0, t, 0.01);
  }
  noise(dur, vol, freq) {
    if (!this.ctx || !settings.sound) return;
    const c = this.ctx;
    const buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(c.destination);
    src.start();
  }
  airBrake() { this.noise(0.6, 0.25, 3000); }
  shift() { this.noise(0.12, 0.12, 900); }
  click() {
    if (!this.ctx || !settings.sound) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.value = 1800; g.gain.value = 0.05;
    o.connect(g).connect(this.ctx.destination);
    o.start(); o.stop(this.ctx.currentTime + 0.03);
  }
  error() {
    if (!this.ctx || !settings.sound) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = "square"; o.frequency.value = 220; g.gain.value = 0.05;
    o.connect(g).connect(this.ctx.destination);
    o.start(); o.stop(this.ctx.currentTime + 0.18);
  }
  crash() { this.noise(0.4, 0.6, 180); }
}
const sound = new Sound();
window.addEventListener("pointerdown", () => sound.start(), { once: false });

// ---------- screens ----------
const SCREENS = ["menu", "vehicles", "levels", "settings"];
function show(id) {
  for (const s of SCREENS) $("#" + s).classList.toggle("hidden", s !== id);
  $("#hud").classList.toggle("hidden", id !== "game");
  $("#pause").classList.add("hidden");
  $("#result").classList.add("hidden");
  if (id === "vehicles") buildVehicleList();
  if (id === "levels") buildLevelList();
  if (id === "settings") syncSettingsUI();
  currentScreen = id;
  document.body.classList.toggle("in-game", id === "game");
}
let currentScreen = "menu";
$$("[data-go]").forEach((b) => b.addEventListener("click", () => {
  if (settingsOverGame && b.closest("#settings")) { closeGameSettings(); return; }
  if (b.dataset.go === "vehicles") goFullscreen();
  show(b.dataset.go);
}));

// In a phone browser: hide the browser/status bars and lock landscape (the app does this natively)
function goFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: "hide" })
    .then(() => window.screen.orientation?.lock?.("landscape").catch(() => {}))
    .catch(() => {});
}

// Back button (Android / browser): go up one level instead of closing the app
function handleBack() {
  if (settingsOverGame) { closeGameSettings(); return true; }
  if (currentScreen === "game" && game) {
    if (game.replay) { $("#replayDone").click(); }
    else if (!$("#result").classList.contains("hidden")) { game = null; show("levels"); }
    else if (paused) { game = null; show("levels"); }
    else setPaused(true);
    return true;
  }
  const parent = { levels: "vehicles", vehicles: "menu", settings: "menu" }[currentScreen];
  if (parent) { show(parent); return true; }
  return false; // on the main menu: let the app close
}
function armBack() { try { history.pushState({ trap: Date.now() }, ""); } catch { /* ignore */ } }
window.addEventListener("popstate", () => { if (handleBack()) armBack(); });
armBack();

let currentCombo = "semi";

// Daily challenge: a random level seeded by today's date
function dailySpec(comboId) {
  const d = new Date();
  const seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  const spec = randomSpec(comboId, seed);
  return { ...spec, id: "daily-" + seed, name: "Daily challenge" };
}

const BEST_KEY = "truck-parking-best-v1";
let bestTimes = loadJSON(BEST_KEY, {});

function starsFor(comboId) {
  const p = progress[comboId] || {};
  return Object.values(p).reduce((a, b) => a + b, 0);
}

function buildVehicleList() {
  const list = $("#vehicleList");
  list.innerHTML = "";
  for (const c of COMBOS) {
    const rig = new Rig(c);
    const max = levelSpecs(c.id).length * 3;
    const card = document.createElement("button");
    card.className = "vcard";
    card.innerHTML = `<canvas></canvas><div class="vname">${c.name}</div>
      <div class="vmeta">${rig.length().toFixed(1)} m &middot; ${(c.mass / 1000).toFixed(0)} t &middot; ${c.engine.hp} hp</div>
      <div class="vblurb">${c.blurb}</div><div class="vstars">&#9733; ${starsFor(c.id)} / ${max}</div>`;
    card.addEventListener("click", () => { currentCombo = c.id; show("levels"); });
    list.appendChild(card);
    requestAnimationFrame(() => drawRigPreview(card.querySelector("canvas"), rig));
  }
}

function buildLevelList() {
  const c = comboById(currentCombo);
  $("#levelsTitle").textContent = c.name;
  const list = $("#levelList");
  list.innerHTML = "";
  const add = (cls, num, name, stars, fn) => {
    const b = document.createElement("button");
    b.className = "lcard " + cls;
    b.innerHTML = `<div class="lnum">${num}</div><div class="lname">${name}</div><div class="lstars">${stars}</div>`;
    b.addEventListener("click", fn);
    list.appendChild(b);
  };
  add("free", "PRACTICE", "Free roam", "endless lot", () => startGame(currentCombo, null));
  levelSpecs(currentCombo).forEach((spec, i) => {
    const got = (progress[currentCombo] || {})[spec.id] || 0;
    const best = bestTimes[currentCombo + ":" + spec.id];
    add(spec.night ? "night" : "", `LEVEL ${i + 1}${spec.night ? " · NIGHT" : ""}`, spec.name,
      "&#9733;".repeat(got) + "&#9734;".repeat(3 - got) + (best ? `<div class="lbest">best ${fmtTime(best)}</div>` : ""),
      () => startGame(currentCombo, spec));
  });
  const daily = dailySpec(currentCombo);
  const dBest = bestTimes[currentCombo + ":" + daily.id];
  add("daily", "DAILY CHALLENGE", new Date().toLocaleDateString(), dBest ? `best ${fmtTime(dBest)}` : "same level for everyone today",
    () => startGame(currentCombo, daily));
  add("random", "GENERATED", "Random level", "new every time", () => startGame(currentCombo, randomSpec(currentCombo, (Math.random() * 1e9) | 0)));
}

// ---------- settings UI ----------
function syncSettingsUI() {
  $$("#setScheme button").forEach((b) => b.classList.toggle("on", b.dataset.val === settings.scheme));
  $$("#setCamera button").forEach((b) => b.classList.toggle("on", b.dataset.val === settings.camera));
  $$("#setReturn button").forEach((b) => b.classList.toggle("on", b.dataset.val === settings.wheelReturn));
  $("#setTurns").value = settings.turns;
  $("#turnsVal").textContent = `(${settings.turns})`;
  $("#setMirrors").checked = settings.mirrors;
  $("#setAssist").checked = settings.assist;
  $("#setSound").checked = settings.sound;
  $("#setHaptics").checked = settings.haptics;
  $("#setGuide").checked = settings.steerGuide;
  $("#setPathTruck").checked = settings.pathTruck;
  $("#setPathTrailer1").checked = settings.pathTrailer1;
  $("#setPathDolly").checked = settings.pathDolly;
  for (const k of ["wheelsLast", "wheelsTruck", "wheelsTrailer1", "wheelsDolly"]) $("#set" + k[0].toUpperCase() + k.slice(1)).checked = settings[k];
  const notes = {
    controller: "Bluetooth or USB gamepad. Left stick steers, RT gas, LT brake, RB/LB gear selector, X parking brake, Y camera.",
    wheel: "Drag the steering wheel. Double tap it to centre.",
    arrows: "Hold left / right. Steering returns to the centre when you let go.",
    arrowsWheel: "Left / right turn the steering wheel.",
  };
  $("#schemeNote").textContent = notes[settings.scheme];
}
$$("#setScheme button").forEach((b) => b.addEventListener("click", () => { settings.scheme = b.dataset.val; saveSettings(); syncSettingsUI(); }));
$$("#setCamera button").forEach((b) => b.addEventListener("click", () => { settings.camera = b.dataset.val; saveSettings(); syncSettingsUI(); }));
$$("#setReturn button").forEach((b) => b.addEventListener("click", () => { settings.wheelReturn = b.dataset.val; saveSettings(); syncSettingsUI(); }));
$("#setTurns").addEventListener("input", (e) => { settings.turns = Number(e.target.value); saveSettings(); syncSettingsUI(); });
for (const [id, key] of [["#setMirrors", "mirrors"], ["#setAssist", "assist"], ["#setSound", "sound"], ["#setHaptics", "haptics"], ["#setGuide", "steerGuide"], ["#setPathTruck", "pathTruck"], ["#setPathTrailer1", "pathTrailer1"], ["#setPathDolly", "pathDolly"], ["#setWheelsLast", "wheelsLast"], ["#setWheelsTruck", "wheelsTruck"], ["#setWheelsTrailer1", "wheelsTrailer1"], ["#setWheelsDolly", "wheelsDolly"]]) {
  $(id).addEventListener("change", (e) => { settings[key] = e.target.checked; saveSettings(); });
}
$("#resetProgress").addEventListener("click", () => {
  if (confirm("Reset all stars?")) { progress = {}; saveProgress(); }
});

// ---------- game state ----------
let game = null;
let paused = false;
const cam = { x: 0, y: 0, scale: 10, rot: Math.PI / 2, anchorY: 0.5, mode: "top", zoom: 1, panX: 0, panY: 0, lastPan: 0 };

const input = new Input({
  selector: (x) => {
    if (!game || paused || game.status !== "driving") return;
    const order = ["R", "N", "D"];
    const dt = game.drive;
    let pos = x;
    if (typeof x === "number") pos = order[Math.max(0, Math.min(2, order.indexOf(dt.selector) + x))];
    const before = dt.selector;
    if (dt.select(pos, input.brake > 0.2)) { if (dt.selector !== before) { sound.click(); buzz(15); } }
    else { sound.error(); buzz([30, 40, 30]); }
  },
  park: () => {
    if (!game || paused || game.status !== "driving") return;
    const was = game.drive.parkingBrake;
    game.drive.togglePark();
    if (!was && game.drive.parkingBrake) { sound.airBrake(); onParked(); }
    else if (was && !game.drive.parkingBrake) sound.noise(0.25, 0.12, 2200);
  },
  camera: () => { if (game) { cam.mode = cam.mode === "top" ? "chase" : "top"; updateHudButtons(); } },
  mirrors: () => { if (game) { game.mirrors = !game.mirrors; updateHudButtons(); } },
  pause: () => { if (game && game.status === "driving") setPaused(!paused); },
  confirm: () => {
    if (!$("#result").classList.contains("hidden")) ($("#resNext").classList.contains("hidden") ? $("#resRetry") : $("#resNext")).click();
    else if (paused) setPaused(false);
  },
});

function startGame(comboId, spec) {
  const combo = comboById(comboId);
  const rig = new Rig(combo);
  const level = spec ? buildLevel(spec, comboId) : null;
  if (level) rig.placeStraight(level.start.x, level.start.y, level.start.th);
  else rig.placeStraight(0, 0, Math.PI / 2);
  $("#ghostOff").classList.add("hidden");
  $("#replayDone").classList.add("hidden");
  $("#demoBtn").classList.toggle("hidden", !level);
  game = {
    combo, spec, level, rig,
    rigLength: rig.length(),
    drive: new Drivetrain({ mass: combo.mass, torque: combo.engine.torque }),
    time: 0, pullups: 0, reversed: 0, forwardAfterReverse: 0, lastDir: 0,
    status: "driving", mirrors: settings.mirrors, toastTimer: 0,
    chunks: new Map(), knocked: 0, distance: 0, activeBay: null,
    particles: [], shake: 0,
    frames: [], frameT: 0, replay: null, mirrorWide: false,
  };
  input.turns = settings.turns;
  input.wheelReturn = settings.wheelReturn;
  input.setScheme(settings.scheme);
  input.reset();
  cam.mode = settings.camera;
  cam.zoom = 1;
  snapCamera();
  paused = false;
  show("game");
  $("#hudName").textContent = level ? `${combo.name} · ${level.name}` : `${combo.name} · Free roam`;
  updateHudButtons();
  toast(level ? "Release the parking brake (P), select R or D and drive" : "Free roam. Park in any painted bay and set the parking brake.", 4);
  game.tips = TIPS.filter((t) => !seenTips[t.id]);
}

// One-time tips, shown when they become relevant
const TIPS_KEY = "truck-parking-tips-v1";
let seenTips = loadJSON(TIPS_KEY, {});
const TIPS = [
  { id: "pedal", when: (g) => g.time > 6 && g.drive.selector !== "N", text: "Tip: the pedals are analog. Press low on GAS for a slow crawl, high for full power." },
  { id: "mirror", when: (g) => g.drive.selector === "R" && g.time > 3, text: "Tip: when reversing, watch the trailer's rear in the mirrors. Steer the truck the opposite way to steer the trailer." },
  { id: "park", when: (g) => g.level && rigInside(g.level.bay) && !g.drive.parkingBrake, text: "You're in! Stop and set the parking brake (P) to finish." },
  { id: "pull", when: (g) => g.level && Math.max(...g.rig.articulation().map(Math.abs)) > 0.9, text: "Trailer angle is getting big. Pulling forward a bit to straighten out is fine (it's a pull-up)." },
  { id: "look", when: (g) => g.time > 40, text: "Tip: drag the map with one finger to look around, pinch to zoom." },
];
function updateTips() {
  if (!game.tips?.length || game.toastTimer > 0) return;
  const t = game.tips.find((x) => x.when(game));
  if (!t) return;
  toast(t.text, 5);
  seenTips[t.id] = true;
  saveJSON(TIPS_KEY, seenTips);
  game.tips = game.tips.filter((x) => x !== t);
}

function setPaused(p) {
  paused = p;
  $("#pause").classList.toggle("hidden", !p);
}
$("#pauseBtn").addEventListener("click", () => setPaused(true));

// Settings opened from the pause menu: shown on top of the paused game.
let settingsOverGame = false;
$("#pauseSettingsBtn").addEventListener("click", () => {
  settingsOverGame = true;
  syncSettingsUI();
  $("#pause").classList.add("hidden");
  $("#settings").classList.remove("hidden");
  $("#settings").classList.add("over-game");
});
function closeGameSettings() {
  settingsOverGame = false;
  $("#settings").classList.add("hidden");
  $("#settings").classList.remove("over-game");
  if (game) {
    // apply the changed settings to the running game
    input.turns = settings.turns;
    input.wheelReturn = settings.wheelReturn;
    input.setScheme(settings.scheme);
    game.mirrors = settings.mirrors;
    cam.mode = settings.camera;
  }
  $("#pause").classList.remove("hidden");
}
$("#resumeBtn").addEventListener("click", () => setPaused(false));
$("#restartBtn").addEventListener("click", () => startGame(game.combo.id, game.spec));
$("#demoBtn").addEventListener("click", () => {
  if (!game || !game.level) return;
  if (!game.ghostPath) {
    const sol = solveLevel(game.level, game.combo);
    if (!sol.ok) { toast("Couldn't find a demo path"); return; }
    game.ghostPath = reversePath(game.level, game.combo, sol);
  }
  game.ghost = { rig: new Rig(game.combo), t: 0 };
  game.ghostUsed = true;
  $("#ghostOff").classList.remove("hidden");
  setPaused(false);
  toast("The blue ghost shows one way to do it. It loops; tap GHOST ✕ to hide it.", 4);
});
$("#ghostOff").addEventListener("click", () => { if (game) game.ghost = null; $("#ghostOff").classList.add("hidden"); });
$("#quitBtn").addEventListener("click", () => { game = null; show("levels"); });
$("#camBtn").addEventListener("click", () => input.actions.camera());
$("#mirBtn").addEventListener("click", () => input.actions.mirrors());
$("#resLevels").addEventListener("click", () => { game = null; show("levels"); });
$("#resReplay").addEventListener("click", () => {
  if (!game || game.frames.length < 2) return;
  game.replay = { t: 0, finalUnits: game.rig.units.map((u) => ({ ...u })) };
  $("#result").classList.add("hidden");
  $("#replayDone").classList.remove("hidden");
  toast("Replay at 3x speed", 2);
});
$("#replayDone").addEventListener("click", () => {
  if (!game?.replay) return;
  game.rig.units = game.replay.finalUnits;
  game.replay = null;
  $("#replayDone").classList.add("hidden");
  $("#result").classList.remove("hidden");
});
$("#resRetry").addEventListener("click", () => startGame(game.combo.id, game.spec));
$("#resNext").addEventListener("click", () => {
  const specs = levelSpecs(game.combo.id);
  if (game.spec && String(game.spec.id).startsWith("random")) return startGame(game.combo.id, randomSpec(game.combo.id, (Math.random() * 1e9) | 0));
  const i = specs.findIndex((s) => s.id === game.spec.id);
  if (i >= 0 && i < specs.length - 1) startGame(game.combo.id, specs[i + 1]);
});

function updateHudButtons() {
  $("#camBtn").textContent = cam.mode === "top" ? "TOP" : "CHASE";
  $("#mirBtn").classList.toggle("on", !!game?.mirrors);
}

function toast(msg, secs = 2.5) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  if (game) game.toastTimer = secs;
}

function buzz(ms) {
  if (settings.haptics) navigator.vibrate?.(ms);
}

// ---------- obstacles near the rig ----------
function freeRoamChunks() {
  const u = game.rig.units[0];
  const ix0 = Math.floor(u.x / CHUNK), iy0 = Math.floor(u.y / CHUNK);
  const list = [];
  for (let ix = ix0 - 2; ix <= ix0 + 2; ix++) {
    for (let iy = iy0 - 2; iy <= iy0 + 2; iy++) {
      const key = ix + "," + iy;
      if (!game.chunks.has(key)) game.chunks.set(key, freeRoamChunk(ix, iy));
      list.push(game.chunks.get(key));
    }
  }
  return list;
}

const OBSTACLE_NAMES = { trailer: "Hit a parked trailer", building: "Hit the building", fence: "Hit the fence" };

function rigInside(box, margin = 0.02) {
  return game.rig.bodies().every((b) => corners(b).every((p) => pointInBox(p, box, margin)));
}

// Accuracy of the parked rig relative to a bay
function accuracy(box) {
  const bodies = game.rig.bodies();
  const last = bodies[bodies.length - 1];
  const angle = Math.max(...game.rig.units.map((u) => Math.abs(wrapAngle(u.th - box.th)))) * DEG;
  const off = Math.abs(toLocal({ x: last.cx, y: last.cy }, box).across);
  return { angle, off };
}

function onParked() {
  if (game.level) {
    // finishing happens in physics() once the truck is stopped with the brake on
    if (!rigInside(game.level.bay)) toast("Not fully inside the bay");
  } else {
    const chunks = freeRoamChunks();
    for (const ch of chunks) {
      for (const b of ch.bays) {
        if (rigInside(b, 0.05)) {
          const a = accuracy(b);
          game.activeBay = b;
          toast(`Parked! Angle ${a.angle.toFixed(1)}°, offset ${(a.off * 100).toFixed(0)} cm`, 4);
          return;
        }
      }
    }
  }
}

function finishLevel() {
  const L = game.level;
  const a = accuracy(L.bay);
  let stars = 3;
  const notes = [];
  if (game.pullups > L.par.pullups) { stars--; notes.push(`pull-ups ${game.pullups} > ${L.par.pullups}`); }
  if (game.time > L.par.time) { stars--; notes.push(`time over ${fmtTime(L.par.time)}`); }
  if (a.angle > 3 || a.off > 0.35) { stars--; notes.push("not straight / centred"); }
  if (game.ghostUsed && stars === 3) { stars--; notes.push("ghost demo used"); }
  stars = Math.max(1, stars);
  game.status = "won";
  const key = game.combo.id + ":" + L.id;
  const newBest = !String(L.id).startsWith("random") && (!bestTimes[key] || game.time < bestTimes[key]);
  if (newBest) { bestTimes[key] = game.time; saveJSON(BEST_KEY, bestTimes); }
  if (!String(L.id).startsWith("random") && !String(L.id).startsWith("daily")) {
    progress[game.combo.id] = progress[game.combo.id] || {};
    progress[game.combo.id][L.id] = Math.max(stars, progress[game.combo.id][L.id] || 0);
    saveProgress();
  }
  const specs = levelSpecs(game.combo.id);
  const idx = specs.findIndex((s) => s.id === L.id);
  const hasNext = String(L.id).startsWith("random") || (idx >= 0 && idx < specs.length - 1);
  showResult("Parked!", stars, [
    `Time      ${fmtTime(game.time)}  (par ${fmtTime(L.par.time)})${newBest ? "  NEW BEST" : ""}`,
    `Pull-ups  ${game.pullups}  (par ${L.par.pullups})`,
    `Angle     ${a.angle.toFixed(1)}°   Offset ${(a.off * 100).toFixed(0)} cm`,
    notes.length ? "−1 star: " + notes.join(", ") : "Perfect!",
  ], hasNext);
}

function failLevel(reason) {
  game.status = "failed";
  game.shake = 0.5;
  document.body.classList.remove("flash");
  void document.body.offsetWidth;
  document.body.classList.add("flash");
  sound.crash();
  buzz([120, 60, 120]);
  showResult(reason, 0, [`Time ${fmtTime(game.time)}`, `Pull-ups ${game.pullups}`], false);
}

function showResult(title, stars, lines, hasNext) {
  $("#resTitle").textContent = title;
  $("#resStars").innerHTML = stars ? "<span>&#9733;</span>".repeat(stars) + '<span class="off">&#9733;</span>'.repeat(3 - stars) : "";
  $("#resDetails").innerHTML = lines.map((l) => l.replace(/ /g, "&nbsp;")).join("<br>");
  $("#resNext").classList.toggle("hidden", !hasNext);
  $("#resReplay").classList.toggle("hidden", !game || game.frames.length < 10);
  $("#result").classList.remove("hidden");
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// ---------- simulation ----------
const STEER_RATE = 32 / DEG; // road-wheel angle change, rad/s (power steering)

// For the path lines: runs the controls, gearbox and steering ahead exactly the way the game
// will (same functions, same order, same time step), assuming you keep your hands and feet as
// they are now. When standing still with no gas yet, it assumes a gentle pull-away; while
// braking or coasting, it assumes you keep the current speed (so the line keeps its length).
function steerSimulator(rev) {
  const real = game.drive;
  const drv = Object.assign(Object.create(Object.getPrototypeOf(real)), real);
  drv.parkingBrake = false;
  const ctl = { ...input.ctl };
  let pedalCtl = input.pedalCtl, throttle = input.throttle, brake = input.brake;
  let constV = null;
  const gasOn = pedalCtl.gas.target > 0.02 && pedalCtl.brake.target < 0.02;
  if (!gasOn) {
    if (Math.abs(real.v) > 0.3) constV = real.v;
    else { pedalCtl = { gas: { analog: true, target: 0.4 }, brake: { analog: true, target: 0 } }; brake = 0; }
  }
  let wheel = input.wheelDeg, t = 0, stopped = 0, sub = 0, wheelBefore = wheel, steady = false;
  const FRAME = 1 / 60, SUB = 4, dt = FRAME / SUB; // exactly like frame(): controls once, physics 4x
  return (r) => {
    // Once the wheel has stopped moving and the tyres have caught up, nothing changes any more
    // but the position: the path is then pure geometry, so jump ahead 5 cm at a time.
    if (steady) return { v: Math.sign(drv.v || (rev ? -1 : 1)), dt: 0.05 };
    if (sub === 0) {
      wheelBefore = wheel;
      wheel = input.advanceWheel(wheel, FRAME, drv.v, ctl);
      [throttle, brake] = input.advancePedals(throttle, brake, FRAME, pedalCtl);
    }
    sub = (sub + 1) % SUB;
    t += dt;
    const target = (wheel / input.maxWheelDeg) * r.maxSteer;
    r.steer += Math.max(-STEER_RATE * dt, Math.min(STEER_RATE * dt, target - r.steer));
    const v = constV !== null ? constV : drv.update(dt, throttle, brake);
    if (Math.abs(v) < 0.01) { if (++stopped > 240 * 3) return null; } else stopped = 0;
    if (t > 180) return null;
    if (wheel === wheelBefore && Math.abs(r.steer - target) < 1e-9 && Math.abs(v) > 0.05) steady = true;
    return { v, dt };
  };
}

function physics(dt) {
  const g = game, rig = g.rig, drv = g.drive;
  // steering actuator follows the wheel with a rate limit
  const target = input.steer * rig.maxSteer;
  const ds = Math.max(-STEER_RATE * dt, Math.min(STEER_RATE * dt, target - rig.steer));
  rig.steer += ds;

  const gearBefore = drv.gear;
  const v = drv.update(dt, input.throttle, input.brake);
  if (drv.gear !== gearBefore) sound.shift();
  const before = rig.units.map((u) => ({ ...u }));
  rig.step(v, dt);
  g.distance += Math.abs(v * dt);

  // pull-up counting: a forward move of more than 0.5 m after having reversed
  if (v < -0.05) { g.reversed += -v * dt; g.forwardAfterReverse = 0; g.lastDir = -1; }
  else if (v > 0.05) {
    if (g.lastDir === -1 && g.reversed > 0.5) g.forwardAfterReverse += v * dt;
    if (g.forwardAfterReverse > 0.5) { g.pullups++; g.forwardAfterReverse = 0; g.reversed = 0; }
    if (g.lastDir !== 1 && g.forwardAfterReverse === 0) g.lastDir = 1;
  }

  if (rig.jackknifed()) {
    // only block moves that make it worse, so you can always straighten out again
    const worst = (units) => {
      const saved = rig.units;
      rig.units = units;
      const m = Math.max(...rig.articulation().map(Math.abs));
      rig.units = saved;
      return m;
    };
    if (worst(rig.units) > worst(before) + 1e-6) {
      if (g.level) return failLevel("Jackknifed!");
      rig.units = before; // free roam: the cab hits the trailer and stops
      drv.v = 0;
      toast("Jackknife! Steer the other way or pull forward to straighten out");
      buzz(80);
    }
  }

  const bodies = rig.bodies();
  if (g.level) {
    for (const o of g.level.obstacles) {
      for (const b of bodies) {
        const hit = o.type === "cone" ? circleBoxOverlap(o.x, o.y, o.r, b) : boxesOverlap(b, o);
        if (hit) return failLevel(o.type === "cone" ? "Hit a cone" : OBSTACLE_NAMES[o.kind] || "Crashed");
      }
    }
  } else {
    for (const ch of freeRoamChunks()) {
      for (const c of ch.cones) {
        if (c.down) continue;
        for (const b of bodies) {
          if (circleBoxOverlap(c.x, c.y, c.r, b)) {
            const dx = c.x - b.cx, dy = c.y - b.cy, l = Math.hypot(dx, dy) || 1;
            c.x += (dx / l) * 0.8;
            c.y += (dy / l) * 0.8;
            c.down = Math.atan2(dy, dx);
            g.knocked++;
            buzz(40);
            break;
          }
        }
      }
    }
  }
  // exhaust smoke, more with more throttle
  const u0 = rig.units[0], s0 = rig.specs[0];
  if (input.throttle > 0.15 && Math.random() < input.throttle * dt * 25) {
    const d = { x: Math.cos(u0.th), y: Math.sin(u0.th) }, n = { x: -d.y, y: d.x };
    const back = s0.wheelbase + s0.frontOverhang - s0.cabLength - 0.25;
    g.particles.push({
      x: u0.x + d.x * back - n.x * (s0.width / 2 - 0.35), y: u0.y + d.y * back - n.y * (s0.width / 2 - 0.35),
      vx: (Math.random() - 0.5) * 0.6 - d.x * 0.4, vy: (Math.random() - 0.5) * 0.6 - d.y * 0.4,
      r: 0.25, life: 2.2, max: 2.2,
    });
  }
  for (const p of g.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.r += dt * 0.7; p.life -= dt; }
  if (g.particles.length && g.particles[0].life <= 0) g.particles = g.particles.filter((p) => p.life > 0);

  g.time += dt;
  // record for the replay (10 per second)
  g.frameT += dt;
  if (g.frameT >= 0.1) {
    g.frameT = 0;
    g.frames.push({ u: rig.units.map((x) => ({ ...x })), s: rig.steer, r: drv.selector === "R" });
  }

  // level complete: stopped, parking brake on, whole rig inside the bay
  if (g.level && drv.parkingBrake && Math.abs(drv.v) < 0.05 && rigInside(g.level.bay)) finishLevel();
}

// ---------- camera ----------
// The part of the screen not covered by the HUD: below the dashboard strip,
// between the steering controls (left) and the pedals (right)
function viewArea(w, h) {
  const rectOf = (sel) => {
    const els = [...document.querySelectorAll(sel)].filter((e) => e.offsetParent !== null);
    return els.map((e) => e.getBoundingClientRect());
  };
  const dash = rectOf(".dash")[0];
  const left = rectOf("#steerArea .wheel-wrap, #steerArea .arrow-btns, #steerArea .pad-hint");
  const right = rectOf("#driveArea");
  const top = dash ? dash.bottom + 18 : 50;
  const bottom = h - 6;
  let x0 = left.length ? Math.max(...left.map((r) => r.right)) + 6 : 0;
  let x1 = right.length ? Math.min(...right.map((r) => r.left)) - 6 : w;
  if (x1 - x0 < w * 0.35) { x0 = w * 0.2; x1 = w * 0.8; } // tiny screens: overlap the controls a bit
  return { top, bottom, height: bottom - top, width: x1 - x0, centerX: (x0 + x1) / 2, centerY: (top + bottom) / 2 };
}
window.__viewArea = viewArea;

function cameraTarget() {
  const w = innerWidth, h = innerHeight;
  const area = viewArea(w, h);
  const bodies = game.rig.bodies();
  const pts = bodies.flatMap(corners);
  if (cam.mode === "top") {
    if (game.level) {
      const b = game.level.bay, u = game.rig.units[0];
      if (Math.hypot(b.cx - u.x, b.cy - u.y) < game.rigLength + 45) pts.push(...corners(b));
    }
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const span = 8;
    const scale = Math.min(area.width / (maxX - minX + span * 2), area.height / (maxY - minY + span * 2));
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, scale: Math.max(2.5, Math.min(28, scale)) * cam.zoom, rot: Math.PI / 2, anchorX: area.centerX / w, anchorY: area.centerY / h };
  }
  // chase: truck points up the screen, whole rig in view
  const u = game.rig.units[0];
  const last = bodies[bodies.length - 1];
  const front = bodies[0];
  const fx = front.cx + Math.cos(front.th) * front.hl, fy = front.cy + Math.sin(front.th) * front.hl;
  const rx = last.cx - Math.cos(last.th) * last.hl, ry = last.cy - Math.sin(last.th) * last.hl;
  const scale = Math.max(2.5, Math.min(28, area.height / (game.rigLength + 14))) * cam.zoom;
  // look a bit more at the rear (that's where reversing happens)
  return { x: fx * 0.45 + rx * 0.55, y: fy * 0.45 + ry * 0.55, scale, rot: u.th, anchorX: area.centerX / w, anchorY: area.centerY / h };
}

function snapCamera() {
  cam.panX = cam.panY = 0;
  Object.assign(cam, cameraTarget());
}

function updateCamera(dt) {
  const t = cameraTarget();
  // looking around: the view springs back a couple of seconds after you let go
  if (performance.now() - cam.lastPan > 2500) {
    const back = Math.min(1, dt * 2);
    cam.panX -= cam.panX * back;
    cam.panY -= cam.panY * back;
  }
  t.x += cam.panX;
  t.y += cam.panY;
  const k = Math.min(1, dt * 4);
  cam.x += (t.x - cam.x) * k;
  cam.y += (t.y - cam.y) * k;
  cam.scale += (t.scale - cam.scale) * k;
  cam.rot += wrapAngle(t.rot - cam.rot) * Math.min(1, dt * 3);
  cam.anchorY += (t.anchorY - cam.anchorY) * k;
  cam.anchorX = (cam.anchorX ?? 0.5) + (t.anchorX - (cam.anchorX ?? 0.5)) * k;
}

// pinch to zoom on the map
{
  const pts = new Map();
  let startDist = 0, startZoom = 1;
  const canvas = $("#view");
  canvas.addEventListener("pointerdown", (e) => {
    // tap a mirror: switch between the main mirror and the wide-angle mirror
    if (game?.mirrors) {
      for (const m of mirrorRects(innerWidth, innerHeight)) {
        if (e.clientX >= m.x && e.clientX <= m.x + m.w && e.clientY >= m.y && e.clientY <= m.y + m.h) {
          game.mirrorWide = !game.mirrorWide;
          toast(game.mirrorWide ? "Wide-angle mirrors" : "Main mirrors", 1.2);
          return;
        }
      }
    }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      startDist = Math.hypot(a.x - b.x, a.y - b.y);
      startZoom = cam.zoom;
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1 && game) {
      // one finger: look around (screen drag -> world offset, respecting camera rotation)
      const dx = (e.clientX - prev.x) / cam.scale, dy = (e.clientY - prev.y) / cam.scale;
      // inverse of the camera rotation (see cameraTransform)
      const a = Math.PI / 2 - cam.rot;
      const ca = Math.cos(a), sa = Math.sin(a);
      cam.panX -= ca * dx + sa * -dy;
      cam.panY -= -sa * dx + ca * -dy;
      cam.lastPan = performance.now();
    }
    if (pts.size === 2 && startDist > 0) {
      const [a, b] = [...pts.values()];
      cam.zoom = Math.max(0.4, Math.min(3, startZoom * Math.hypot(a.x - b.x, a.y - b.y) / startDist));
    }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) startDist = 0; };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", (e) => { cam.zoom = Math.max(0.4, Math.min(3, cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1))); });
}

// ---------- HUD ----------
function updateHud() {
  const g = game, d = g.drive;
  $("#spd").textContent = d.kmh.toFixed(d.kmh < 10 ? 1 : 0);
  $("#gear").textContent = d.gearLabel;
  $("#rpmTxt").textContent = `${Math.round(d.rpm)}`;
  $("#rpmBar").style.width = `${Math.min(100, (d.rpm / 2200) * 100)}%`;
  $("#rpmBar").style.background = d.rpm > 1900 ? "var(--red)" : "var(--green)";
  $("#pLight").classList.toggle("on", d.parkingBrake);
  $("#parkBtn").classList.toggle("on", d.parkingBrake);
  $$("[data-sel]").forEach((b) => b.classList.toggle("on", b.dataset.sel === d.selector));
  const art = g.rig.articulation().map((a) => `${(a * DEG).toFixed(0)}°`);
  $("#artic").textContent = art.length ? "Articulation " + art.join(" · ") : "";
  $("#hudStats").textContent = g.level
    ? `${fmtTime(g.time)}  ·  pull-ups ${g.pullups}  ·  par ${fmtTime(g.level.par.time)} / ${g.level.par.pullups}`
    : `${(g.distance / 1000).toFixed(2)} km  ·  cones knocked ${g.knocked}`;
  const wheel = $("#wheel");
  wheel.style.transform = `rotate(${-input.wheelDeg}deg)`;
  $("#wheelDeg").textContent = `${Math.round(input.wheelDeg)}°`;
  $("#padHint").textContent = input.padSeen || settings.scheme !== "controller"
    ? "Controller: left stick steers · RT gas · LT brake · RB/LB gear · X parking brake · Y camera"
    : "Connect a controller (Bluetooth or USB) and press any button";
  if (d.messageTimer > 0 && d.message) { toast(d.message, 0.1); d.messageTimer = 0; game.toastTimer = 2.5; }
}

// Mirrors fill the space between the top bar and the controls on each side
function mirrorRects(w, h) {
  const top = 54;
  const dash = document.querySelector(".dash")?.getBoundingClientRect();
  const topOf = (sel) => {
    const els = [...document.querySelectorAll(sel)].filter((e) => e.offsetParent !== null);
    return els.length ? Math.min(...els.map((e) => e.getBoundingClientRect().top)) : h;
  };
  const leftBottom = topOf("#steerArea .wheel-wrap, #steerArea .arrow-btns, #steerArea .pad-hint") - 8;
  const rightBottom = topOf("#driveArea") - 8;
  const out = [];
  for (const [side, bottom] of [["left", leftBottom], ["right", rightBottom]]) {
    const mh = Math.min(190, bottom - top);
    if (mh < 70) continue; // no room on this side
    let mw = Math.min(mh * 0.62, w * 0.16);
    if (dash) mw = Math.min(mw, (side === "left" ? dash.left : w - dash.right) - 18); // keep clear of the dash strip
    out.push({ side, x: side === "left" ? 10 : w - mw - 10, y: top, w: mw, h: mh });
  }
  return out;
}

window.__mirrorRects = mirrorRects; // used by the layout tests
window.__test = { get game() { return game; }, input, Rig, physics: (dt) => physics(dt), steerSimulator: (rev) => steerSimulator(rev) }; // used by the browser tests

// ---------- main loop ----------
const canvas = $("#view");
const ctx = canvas.getContext("2d");
let last = performance.now();

function frame(now) {
  // keep the loop alive even if one frame throws, so the game can't freeze
  requestAnimationFrame(frame);
  try {
    frameBody(now);
  } catch (err) {
    console.error(err);
  }
}

function frameBody(now) {
  // the first frame's timestamp can be slightly before the script started: never go negative
  const dtReal = Math.max(0, Math.min((now - last) / 1000, 0.05));
  last = now;
  const dpr = Math.min(window.devicePixelRatio || 1, 2); // 3x phones: 2x is plenty and much cheaper
  const w = innerWidth, h = innerHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  if (game) {
    input.update(dtReal, game.drive.v);
    if (!paused && game.status === "driving") {
      const n = 4;
      for (let i = 0; i < n && game.status === "driving"; i++) physics(dtReal / n);
    } else if (game.status !== "driving") {
      game.drive.v = 0;
    }
    if (game.replay) {
      // 3x speed, 1.5 s pause at the end, then loop
      game.replay.t += dtReal * 30;
      const n = game.frames.length;
      const i = Math.floor(game.replay.t) % (n + 45);
      const f = game.frames[Math.min(i, n - 1)];
      if (f) { game.rig.units = f.u.map((x) => ({ ...x })); game.rig.steer = f.s; }
    }
    // ghost demo: replays the solver's parking path at 3 m/s, holds 2 s at the end, loops
    if (game.ghost && game.ghostPath) {
      const n = game.ghostPath.poses.length;
      game.ghost.t += dtReal * 6; // poses are 0.5 m apart
      const i = Math.floor(game.ghost.t) % (n + 12);
      game.ghost.rig.units = game.ghostPath.poses[Math.min(i, n - 1)].map((u) => ({ ...u }));
    }
    updateCamera(dtReal);
    if (game.toastTimer > 0) {
      game.toastTimer -= dtReal;
      if (game.toastTimer <= 0) $("#toast").classList.add("hidden");
    }
    updateHud();
    if (game.status === "driving" && !paused) updateTips();
    sound.update(true, game.drive.rpm, input.throttle, game.drive.selector === "R");

    const scene = {
      rig: game.rig,
      level: game.level,
      bayState: game.level && rigInside(game.level.bay) ? "inside" : "",
      activeBay: game.activeBay,
      prediction: null,
      particles: game.particles,
      ghost: game.ghost ? game.ghost.rig : null,
      steerGuide: settings.steerGuide,
      dir: game.drive.selector === "R" ? -1 : game.drive.selector === "D" ? 1 : 0,
      lights: { braking: input.brake > 0.05, reversing: game.drive.selector === "R" },
    };
    if (!game.level) {
      const chunks = freeRoamChunks();
      scene.freeRoam = { chunks, cones: chunks.flatMap((c) => c.cones) };
    }
    {
      const wOn = { last: settings.wheelsLast, truck: settings.wheelsTruck, trailer1: settings.wheelsTrailer1, dolly: settings.wheelsDolly };
      scene.wheelColors = game.rig.roles().map((r) => (wOn[r] ? PATH_COLORS[r] : null));
    }
    if (game.drive.selector !== "N") {
      const on = { last: settings.assist, truck: settings.pathTruck, trailer1: settings.pathTrailer1, dolly: settings.pathDolly };
      const roles = game.rig.roles();
      const which = roles.map((r, i) => (on[r] ? i : -1)).filter((i) => i >= 0);
      if (which.length) {
        // Recompute right away when any control changes; when only the truck moves on (same
        // controls), the old line is still the same curve, so refreshing every 4th frame is plenty.
        // Standing still with nothing changing costs nothing.
        const rev = game.drive.selector === "R";
        const ctlKey = JSON.stringify([input.wheelDeg, game.rig.steer, input.ctl, input.pedalCtl, input.scheme,
          input.wheelReturn, game.drive.selector, which]);
        const u0 = game.rig.units[0], moveKey = `${u0.x},${u0.y},${u0.th}`;
        const c = game.predCache;
        if (!c || c.ctlKey !== ctlKey || (c.moveKey !== moveKey && ++c.age >= 4)) {
          game.predCache = {
            ctlKey, moveKey, age: 0,
            pred: game.rig.predictUnits(rev ? -1 : 1, rev ? 22 : 12, 0.25, which, steerSimulator(rev))
              .map((p) => ({ ...p, role: roles[p.unit] })),
          };
        }
        scene.prediction = game.predCache.pred;
      }
    }
    const T = cameraTransform(cam, w, h).map((v) => v * dpr);
    if (game.shake > 0) {
      game.shake -= dtReal;
      const a = game.shake * 14 * dpr;
      T[4] += (Math.random() - 0.5) * a;
      T[5] += (Math.random() - 0.5) * a;
    }
    drawScene(ctx, T, canvas.width, canvas.height, scene);
    if (game.mirrors) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // wide-angle: see about twice as much, smaller
      const mirrorSpan = game.mirrorWide ? game.rigLength * 2 + 20 : game.rigLength;
      for (const m of mirrorRects(w, h)) drawMirror(ctx, game.rig, m.side, m, scene, dpr, mirrorSpan);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  } else {
    sound.update(false, 600, 0, false);
    drawMenuBackground(dtReal, w, h, dpr);
  }
}

// Attract mode behind the menus: a semi reversing into an alley dock along the solver's path
let menuScene = null;
function setupMenuScene() {
  const combo = comboById("semi");
  const level = buildLevel(levelSpecs("semi")[3], "semi");
  const sol = solveLevel(level, combo);
  menuScene = { level, combo, rig: new Rig(combo), path: sol.ok ? reversePath(level, combo, sol) : null, t: 0 };
  if (!menuScene.path) menuScene.rig.placeStraight(level.start.x, level.start.y, level.start.th);
}
function drawMenuBackground(dt, w, h, dpr) {
  if (!menuScene) setupMenuScene();
  const m = menuScene;
  m.t += dt * 4;
  if (m.path) {
    const n = m.path.poses.length;
    const i = Math.floor(m.t) % (n + 16);
    m.rig.units = m.path.poses[Math.min(i, n - 1)].map((u) => ({ ...u }));
    m.rig.steer = m.path.steers[Math.min(i, n - 1)];
  }
  const b = m.level.bay;
  const wide = w > h;
  const T = cameraTransform({ x: b.cx, y: b.cy + (b.th > 0 ? 8 : -8), scale: Math.min(w * 0.55, h * 1.5) / 48, rot: Math.PI / 2, anchorX: wide ? 0.7 : 0.5, anchorY: 0.5 }, w, h).map((v) => v * dpr);
  const inside = m.rig.bodies().every((q) => corners(q).every((p) => pointInBox(p, b, 0.02)));
  drawScene(ctx, T, canvas.width, canvas.height, { rig: m.rig, level: m.level, bayState: inside ? "inside" : "", lights: { reversing: true } });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden && game && game.status === "driving") setPaused(true);
  if (sound.ctx) (document.hidden ? sound.ctx.suspend() : sound.ctx.resume()).catch?.(() => {});
});

show("menu");
requestAnimationFrame(frame);
