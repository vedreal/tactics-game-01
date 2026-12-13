// Emberfall Tactics - browser game: rendering, input, animation, audio, campaign.
// All rules live in engine.js; this file only presents and drives them.
import {
  ABILITIES, CLASSES, MISSIONS, STATUS, TERRAIN, alive, applyPlan, areaTiles,
  attackTiles, bossPhaseCheck, checkEnd, createBattle, forecast, initiative,
  key, makeRng, manhattan, moveRange, pathTo, planFoe, resolveAbility,
  resolveAttack, terrainAt, threatTiles, tickStatuses, unitAt,
} from "./engine.js";

const W = 1280, H = 720, TILE = 60, BX = 16, BY = 64;
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const statusEl = document.getElementById("status");
const params = new URLSearchParams(location.search);
const SHOT = params.get("shot");
const seed = parseInt(params.get("seed") || "1", 10) || 1;
let rng = makeRng(seed * 7919 + 13);
const hash = (x, y, n = 0) => { let h = (x * 374761393 + y * 668265263 + n * 974634211) | 0; h = (h ^ (h >> 13)) | 0; return ((h * 1274126177) >>> 0) / 4294967296; };

function fitCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.width = "100vw"; canvas.style.height = "100vh";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
fitCanvas(); addEventListener("resize", fitCanvas);

// ---- campaign state (persisted) -------------------------------------------
const save = (() => { try { return JSON.parse(localStorage.getItem("emberfall-save") || "{}"); } catch { return {}; } })();
const G = {
  screen: "title", // title | battle | upgrade | victory | defeat
  difficulty: save.difficulty ?? 1,
  unlocked: save.unlocked ?? 0,
  gold: save.gold ?? 60,
  mods: save.mods || {},
  battle: null, missionIdx: 0,
  selected: null, mode: "idle", // idle | moved | ability | dash
  hover: null, cursor: { x: 3, y: 4 },
  range: null, undo: null, showThreat: false, showHelp: false,
  log: [], particles: [], floaters: [], shake: 0, time: 0, frozen: !!SHOT,
  enemyBusy: false, music: false, lastReward: 0, buttons: [],
};
function persist() {
  try { localStorage.setItem("emberfall-save", JSON.stringify({ difficulty: G.difficulty, unlocked: G.unlocked, gold: G.gold, mods: G.mods })); } catch { /* private mode */ }
}
function log(msg, color = "#d8e2f0") { G.log.unshift({ msg, color }); G.log = G.log.slice(0, 7); }

// ---- audio: tiny WebAudio synth, no assets --------------------------------
let AC = null, musicTimer = null;
function audio() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { AC = null; } } if (AC && AC.state === "suspended") AC.resume(); return AC; }
function tone(freq, dur = 0.12, type = "sine", vol = 0.12, slide = 0) {
  if (SHOT) return; const ac = audio(); if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, ac.currentTime);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), ac.currentTime + dur);
  g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}
const sfx = {
  select: () => tone(660, 0.07, "triangle", 0.08),
  move: () => tone(330, 0.09, "triangle", 0.07, 120),
  hit: () => { tone(180, 0.14, "sawtooth", 0.12, -110); tone(90, 0.18, "square", 0.07, -40); },
  crit: () => { tone(880, 0.2, "sawtooth", 0.12, -500); tone(140, 0.25, "square", 0.1, -70); },
  miss: () => tone(520, 0.1, "sine", 0.07, 260),
  heal: () => { tone(523, 0.16, "sine", 0.09); setTimeout(() => tone(784, 0.22, "sine", 0.09), 90); },
  blast: () => tone(120, 0.4, "sawtooth", 0.16, -80),
  death: () => tone(220, 0.35, "triangle", 0.12, -160),
  turn: () => tone(440, 0.12, "triangle", 0.09),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.3, "triangle", 0.11), i * 140)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => setTimeout(() => tone(f, 0.34, "triangle", 0.11), i * 170)),
};
function toggleMusic() {
  G.music = !G.music;
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  if (G.music) {
    const chords = [[220, 262, 330], [175, 220, 262], [196, 247, 294], [165, 208, 247]];
    let i = 0;
    const play = () => chords[i++ % chords.length].forEach((f) => tone(f, 2.4, "triangle", 0.035));
    play(); musicTimer = setInterval(play, 2600);
  }
}

// ---- battle flow ------------------------------------------------------------
function startMission(idx) {
  G.missionIdx = idx;
  rng = makeRng(seed * 7919 + idx * 131 + 7);
  G.battle = createBattle(idx, { difficulty: G.difficulty, mods: G.mods });
  for (const u of G.battle.units) { u.rx = u.x; u.ry = u.y; u.lunge = 0; }
  G.screen = "battle"; G.selected = null; G.mode = "idle"; G.range = null; G.undo = null;
  G.log = []; G.particles = []; G.floaters = [];
  log(G.battle.mission.objective, "#ffd166");
  log("Your move. Blue = movement, red = attack range.", "#9fd4ff");
  statusEl.textContent = G.battle.mission.name + ". " + G.battle.mission.objective;
  selectUnit(alive(G.battle, "hero")[0]);
}
function selectUnit(u) {
  G.selected = u; G.mode = "idle"; G.undo = null;
  G.range = u && !u.moved && !u.acted ? moveRange(G.battle, u) : null;
  if (u) { G.cursor = { x: u.x, y: u.y }; sfx.select(); }
}
function spendAction(u) { u.acted = true; u.moved = true; G.range = null; G.mode = "idle"; G.undo = null; }
function afterEvents(events) {
  presentEvents(events);
  const b = G.battle;
  if (b.over === "victory") {
    G.lastReward = b.mission.reward + Math.max(0, 90 - b.turn * 8);
    G.gold += G.lastReward;
    G.unlocked = Math.min(2, Math.max(G.unlocked, G.missionIdx + 1));
    persist(); sfx.win();
    setTimeout(() => { G.screen = G.missionIdx >= 2 ? "victory" : "upgrade"; }, SHOT ? 0 : 900);
  } else if (b.over === "defeat") {
    sfx.lose();
    setTimeout(() => { G.screen = "defeat"; }, SHOT ? 0 : 900);
  }
}
function presentEvents(events) {
  for (const e of events) {
    const px = e.x !== undefined ? BX + e.x * TILE + TILE / 2 : W / 2;
    const py = e.y !== undefined ? BY + e.y * TILE + TILE / 2 : H / 2;
    if (e.type === "damage") { floater(px, py - 26, "-" + e.amount, e.unit.side === "hero" ? "#ff7b6b" : "#ffe066", 22); burst(px, py, "#ffb347", 10); }
    else if (e.type === "heal") { floater(px, py - 26, "+" + e.amount, "#8ee06a", 22); burst(px, py, "#8ee06a", 12); sfx.heal(); }
    else if (e.type === "miss") { floater(px, py - 26, "MISS", "#cfd8e3", 17); sfx.miss(); }
    else if (e.type === "hit") { sfx.hit(); if (e.crit) { floater(px, py - 52, "CRIT!", "#ffcf5c", 24); sfx.crit(); G.shake = Math.max(G.shake, 6); } if (e.flank) floater(px, py - 70, "FLANK +4", "#7fe7d2", 15); }
    else if (e.type === "counter") floater(px, py - 48, "COUNTER", "#ffb3a7", 14);
    else if (e.type === "death") { floater(px, py - 30, e.unit.name + " falls", "#ff9d8a", 16); burst(px, py, "#e8e3d3", 22); sfx.death(); log(e.unit.name + " has fallen.", e.unit.side === "hero" ? "#ff9d8a" : "#ffe066"); }
    else if (e.type === "blast") { burst(px, py, e.kind === "fireball" ? "#ff8c42" : "#b8e986", 46); G.shake = Math.max(G.shake, 9); sfx.blast(); }
    else if (e.type === "buff") floater(px, py - 34, e.text, "#7fd4ff", 16);
    else if (e.type === "status") floater(px, py - 34, STATUS[e.status].name.toUpperCase(), STATUS[e.status].color, 15);
    else if (e.type === "bossphase") { floater(px, py - 60, e.text, "#ffcf5c", 26); G.shake = 12; log(e.text + " Wargs answer his call!", "#ffcf5c"); sfx.blast(); }
    else if (e.type === "summon") { burst(px, py, "#ff8c42", 18); log("An Ember Warg joins the fight!", "#ffb347"); }
    else if (e.type === "shrine") { log("The Ward Shrine cracks! HP " + G.battle.shrineHp + "/40", "#ff9d8a"); G.shake = Math.max(G.shake, 5); }
  }
}
function floater(x, y, text, color, size) { G.floaters.push({ x, y, text, color, size, life: 1 }); }
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, sp = 30 + rng() * 150;
    G.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 50, life: 0.5 + rng() * 0.7, color, r: 1.5 + rng() * 3 });
  }
}
const wait = (ms) => new Promise((r) => setTimeout(r, SHOT ? 0 : ms));

async function animateMove(unit, path) {
  // The render loop eases rx/ry toward the logical tile; walk the path in
  // stages so long moves around corners still read as travel, not teleport.
  for (const step of path.slice(1)) {
    unit.walkX = step.x; unit.walkY = step.y;
    if (!SHOT) await wait(120);
  }
  unit.walkX = undefined; unit.walkY = undefined;
}

async function endTurn() {
  const b = G.battle;
  if (!b || b.over || G.enemyBusy || b.phase !== "hero") return;
  G.enemyBusy = true; b.phase = "foe"; G.selected = null; G.range = null; G.mode = "idle";
  log("— Enemy phase, turn " + b.turn + " —", "#ff9d8a"); sfx.turn();
  afterEvents(tickStatuses(b, "foe"));
  await wait(420);
  for (const foe of alive(b, "foe").slice()) {
    if (b.over) break;
    if (!foe.alive) continue;
    const plan = planFoe(b, foe, rng);
    const from = { x: foe.x, y: foe.y };
    const events = applyPlan(b, plan, rng);
    const moveEv = events.find((e) => e.type === "move");
    if (moveEv) await animateMove(foe, moveEv.path);
    if (plan.target) { foe.lunge = 1; sfx.hit(); }
    afterEvents(events.filter((e) => e.type !== "move"));
    if (from.x !== foe.x) foe.facing = Math.sign(foe.x - from.x) || foe.facing;
    await wait(430);
  }
  if (!b.over) {
    b.turn++; b.stats.turns = b.turn; b.phase = "hero";
    afterEvents(tickStatuses(b, "hero"));
    for (const h of alive(b, "hero")) { h.moved = false; h.acted = false; h.ap = 2; }
    checkEnd(b);
    if (b.over) afterEvents([{ type: "end", result: b.over }]);
    log("— Turn " + b.turn + ": your move —", "#9fd4ff"); sfx.turn();
    const first = alive(b, "hero").find((h) => !h.acted);
    if (first) selectUnit(first);
  }
  G.enemyBusy = false;
}

// ---- drawing helpers ---------------------------------------------------------
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function panel(x, y, w, h, fill = "rgba(16,20,32,0.92)", stroke = "#3a4a6b") {
  rr(x, y, w, h, 10); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke();
}
function text(str, x, y, size = 15, color = "#e8eef7", align = "left", weight = 600) {
  ctx.font = weight + " " + size + "px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = align; ctx.textBaseline = "middle"; ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function wrap(str, x, y, maxW, size = 13, color = "#b9c6da", lh = 17) {
  ctx.font = "500 " + size + "px 'Segoe UI', system-ui, sans-serif";
  const words = str.split(" "); let line = "", yy = y;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxW && line) { text(line, x, yy, size, color, "left", 500); line = ""; yy += lh; }
    line += word + " ";
  }
  if (line) text(line.trim(), x, yy, size, color, "left", 500);
  return yy + lh;
}
function button(x, y, w, h, label, action, opts = {}) {
  const hovered = G.mouse && G.mouse.x >= x && G.mouse.x <= x + w && G.mouse.y >= y && G.mouse.y <= y + h;
  rr(x, y, w, h, 8);
  ctx.fillStyle = opts.disabled ? "#2a3142" : opts.primary ? (hovered ? "#d97706" : "#b45309") : hovered ? "#33456b" : "#24314d";
  ctx.fill(); ctx.strokeStyle = opts.primary ? "#fbbf24" : "#4a5f8a"; ctx.lineWidth = 1.4; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 14, opts.disabled ? "#7d8aa3" : "#f4f7fc", "center", 700);
  if (!opts.disabled) G.buttons.push({ x, y, w, h, action });
}
function bar(x, y, w, h, frac, color, bg = "#1c2436") {
  rr(x, y, w, h, h / 2); ctx.fillStyle = bg; ctx.fill();
  if (frac > 0) { rr(x, y, Math.max(h, w * Math.min(1, frac)), h, h / 2); ctx.fillStyle = color; ctx.fill(); }
}

// ---- terrain & units ---------------------------------------------------------
function drawTile(glyph, x, y, px, py, size) {
  const t = TERRAIN[glyph];
  ctx.fillStyle = t.colors[(x + y) % 2];
  ctx.fillRect(px, py, size, size);
  // deterministic speckle so the field never looks flat
  ctx.fillStyle = "rgba(255,255,255,0.07)";
  for (let i = 0; i < 4; i++) ctx.fillRect(px + hash(x, y, i) * (size - 4), py + hash(y, x, i + 9) * (size - 4), 3, 2);
  ctx.fillStyle = "rgba(0,0,0,0.10)";
  for (let i = 0; i < 3; i++) ctx.fillRect(px + hash(x, y, i + 20) * (size - 5), py + hash(y, x, i + 30) * (size - 3), 4, 2);
  const cx = px + size / 2, cy = py + size / 2, s = size / 60;
  if (glyph === "." || glyph === "a") {
    ctx.strokeStyle = glyph === "." ? "rgba(38,84,40,0.8)" : "rgba(40,34,30,0.8)"; ctx.lineWidth = 1.6 * s;
    for (let i = 0; i < 5; i++) {
      const gx = px + (8 + hash(x, y, i + 100) * 44) * s, gy = py + (16 + hash(y, x, i + 110) * 38) * s;
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx - 3 * s, gy - 7 * s);
      ctx.moveTo(gx + 3 * s, gy); ctx.lineTo(gx + 4 * s, gy - 8 * s); ctx.stroke();
    }
    if (glyph === "." && hash(x, y, 120) > 0.62) {
      ctx.fillStyle = hash(x, y, 121) > 0.5 ? "#ffd166" : "#f4f0e6";
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(px + (12 + hash(x, y, i + 122) * 36) * s, py + (12 + hash(y, x, i + 125) * 36) * s, 2 * s, 0, 7); ctx.fill(); }
    }
  }
  if (glyph === "f") { // emberwood pines
    for (const [ox, oy, sc] of [[-14, 6, 1], [12, 10, 0.8], [0, -12, 0.9]]) {
      ctx.fillStyle = "#5a3d24"; ctx.fillRect(cx + ox * s - 2 * s, cy + oy * s, 4 * s, 9 * s);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = ["#2c5a34", "#356b3d", "#407a47"][i];
        ctx.beginPath();
        const wdt = (15 - i * 4) * sc * s, top = cy + (oy - 24 + i * 8) * s;
        ctx.moveTo(cx + ox * s - wdt, top + 14 * s); ctx.lineTo(cx + ox * s, top); ctx.lineTo(cx + ox * s + wdt, top + 14 * s); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = "#ffb347"; ctx.beginPath(); ctx.arc(cx + ox * s + 6 * s, cy + (oy - 6) * s, 1.8 * s, 0, 7); ctx.fill();
    }
  } else if (glyph === "h") {
    ctx.strokeStyle = "rgba(70,58,32,0.55)"; ctx.lineWidth = 2 * s;
    for (const r of [9, 16, 23]) { ctx.beginPath(); ctx.ellipse(cx, cy + 4 * s, r * s, r * 0.55 * s, 0, Math.PI, 0); ctx.stroke(); }
    ctx.fillStyle = "#c9b98a"; ctx.beginPath(); ctx.moveTo(cx - 7 * s, cy + 2 * s); ctx.lineTo(cx, cy - 12 * s); ctx.lineTo(cx + 7 * s, cy + 2 * s); ctx.closePath(); ctx.fill();
    text("▲", cx, cy - 16 * s, 11 * s, "#ffe9a8", "center", 800);
  } else if (glyph === "r") {
    ctx.fillStyle = "#9b968b";
    for (const [ox, hh] of [[-16, 26], [2, 34], [17, 20]]) {
      ctx.fillRect(cx + ox * s - 4 * s, cy + 14 * s - hh * s, 8 * s, hh * s);
      ctx.fillStyle = "#b3aea2"; ctx.fillRect(cx + ox * s - 6 * s, cy + 12 * s - hh * s, 12 * s, 4 * s); ctx.fillStyle = "#9b968b";
    }
    ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(px + 6 * s, py + size - 10 * s, size - 12 * s, 4 * s);
  } else if (glyph === "~") {
    ctx.strokeStyle = "rgba(190,230,255,0.75)"; ctx.lineWidth = 2 * s;
    for (let i = 0; i < 3; i++) {
      const yy = py + (14 + i * 16) * s + Math.sin(G.time * 2 + x + i) * 1.5 * s;
      ctx.beginPath();
      for (let xx = 0; xx <= size; xx += 6) ctx.lineTo(px + xx, yy + Math.sin(xx / 9 + G.time * 3 + i) * 2 * s);
      ctx.stroke();
    }
  } else if (glyph === "b") {
    ctx.fillStyle = "#6d6455";
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 3 * s, py + (4 + i * 15) * s, size - 6 * s, 10 * s);
    ctx.fillStyle = "#a29885"; ctx.fillRect(px + 2 * s, py + 2 * s, 5 * s, size - 4 * s); ctx.fillRect(px + size - 7 * s, py + 2 * s, 5 * s, size - 4 * s);
  } else if (glyph === "s") {
    const glow = 0.6 + 0.4 * Math.sin(G.time * 3);
    ctx.fillStyle = "rgba(255,209,102," + (0.25 * glow) + ")"; ctx.beginPath(); ctx.arc(cx, cy, 24 * s, 0, 7); ctx.fill();
    ctx.fillStyle = "#8a7a50"; ctx.beginPath(); ctx.ellipse(cx, cy + 16 * s, 17 * s, 6 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#7fd4ff"; ctx.beginPath();
    ctx.moveTo(cx, cy - 24 * s); ctx.lineTo(cx + 9 * s, cy - 4 * s); ctx.lineTo(cx, cy + 14 * s); ctx.lineTo(cx - 9 * s, cy - 4 * s); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.8)"; ctx.beginPath(); ctx.moveTo(cx, cy - 24 * s); ctx.lineTo(cx + 4 * s, cy - 4 * s); ctx.lineTo(cx, cy + 6 * s); ctx.closePath(); ctx.fill();
  } else if (glyph === "#") {
    ctx.fillStyle = "#57505f"; ctx.fillRect(px + 3 * s, py + 10 * s, size - 6 * s, size - 12 * s);
    ctx.fillStyle = "#6a6274"; ctx.fillRect(px + 3 * s, py + 4 * s, size - 6 * s, 10 * s);
    ctx.strokeStyle = "rgba(0,0,0,0.4)"; ctx.lineWidth = 1.5 * s;
    ctx.beginPath(); ctx.moveTo(px + size / 2, py + 14 * s); ctx.lineTo(px + size / 2, py + size - 4 * s);
    ctx.moveTo(px + 4 * s, py + 32 * s); ctx.lineTo(px + size - 4 * s, py + 32 * s); ctx.stroke();
  } else if (glyph === "L") {
    ctx.fillStyle = "#e86a1f";
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(px + hash(x, y, i + 40) * size, py + hash(y, x, i + 50) * size, (3 + hash(x, y, i) * 6) * s, 0, 7); ctx.fill(); }
    ctx.fillStyle = "#ffd166";
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(px + hash(x, y, i + 60) * size, py + hash(y, x, i + 70) * size, 2.2 * s, 0, 7); ctx.fill(); }
  } else if (glyph === "a") {
    ctx.fillStyle = "rgba(255,140,66,0.5)";
    for (let i = 0; i < 3; i++) ctx.fillRect(px + hash(x, y, i + 80) * (size - 6), py + hash(y, x, i + 90) * (size - 3), 5 * s, 2 * s);
  }
  ctx.strokeStyle = "rgba(10,14,24,0.28)"; ctx.lineWidth = 1; ctx.strokeRect(px + 0.5, py + 0.5, size - 1, size - 1);
}

// Detailed little vector soldier: cloak, headgear, weapon, team ring, HP, status.
function drawUnit(u, px, py, size, opts = {}) {
  const s = size / 60, cx = px + size / 2, ground = py + size - 8 * s;
  const bob = G.frozen ? 0 : Math.sin(G.time * 3 + u.id * 1.7) * 1.4 * s;
  const big = u.kind === "boss" ? 1.28 : u.kind === "brute" ? 1.16 : 1;
  ctx.save();
  if (u.acted && u.side === "hero" && G.screen === "battle") ctx.globalAlpha = 0.55;
  // shadow + team ring
  ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.beginPath(); ctx.ellipse(cx, ground, 17 * s * big, 6 * s, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = u.side === "hero" ? "#57b7ff" : "#ff6b5e"; ctx.lineWidth = 2.4 * s;
  ctx.beginPath(); ctx.ellipse(cx, ground, 18 * s * big, 6.5 * s, 0, 0, 7); ctx.stroke();
  const top = ground - 40 * s * big + bob;
  // cloak / body
  ctx.fillStyle = u.color;
  ctx.beginPath();
  ctx.moveTo(cx - 13 * s * big, ground - 2 * s);
  ctx.quadraticCurveTo(cx - 12 * s * big, top + 12 * s, cx - 7 * s * big, top + 8 * s);
  ctx.lineTo(cx + 7 * s * big, top + 8 * s);
  ctx.quadraticCurveTo(cx + 12 * s * big, top + 12 * s, cx + 13 * s * big, ground - 2 * s);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  ctx.beginPath(); ctx.moveTo(cx, top + 8 * s); ctx.lineTo(cx + 7 * s * big, top + 8 * s);
  ctx.quadraticCurveTo(cx + 12 * s * big, top + 12 * s, cx + 13 * s * big, ground - 2 * s); ctx.lineTo(cx, ground - 2 * s); ctx.closePath(); ctx.fill();
  // belt + accent sash
  ctx.fillStyle = u.accent; ctx.fillRect(cx - 9 * s * big, ground - 16 * s * big, 18 * s * big, 3.4 * s);
  // head
  ctx.fillStyle = u.kind === "warg" ? "#8a5f4a" : "#f0c8a0";
  ctx.beginPath(); ctx.arc(cx, top + 2 * s, 7.5 * s * big, 0, 7); ctx.fill();
  // headgear / features per kind
  const f = u.facing || 1;
  ctx.fillStyle = "#2b2118";
  ctx.beginPath(); ctx.arc(cx + 2.6 * s * f, top + 2 * s, 1.1 * s, 0, 7); ctx.fill();
  if (u.kind === "knight" || u.kind === "marauder" || u.kind === "boss") {
    ctx.fillStyle = u.kind === "boss" ? "#3a3a44" : "#aeb9c6";
    ctx.beginPath(); ctx.arc(cx, top + 1 * s, 8.4 * s * big, Math.PI, 0); ctx.fill();
    ctx.fillRect(cx - 8.4 * s * big, top, 16.8 * s * big, 2.6 * s);
    ctx.fillStyle = u.accent; // plume / horns
    if (u.kind === "boss") {
      for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + d * 7 * s, top - 4 * s); ctx.quadraticCurveTo(cx + d * 16 * s, top - 14 * s, cx + d * 12 * s, top - 22 * s); ctx.quadraticCurveTo(cx + d * 8 * s, top - 12 * s, cx + d * 4 * s, top - 7 * s); ctx.closePath(); ctx.fill(); }
    } else { ctx.beginPath(); ctx.ellipse(cx - 2 * s, top - 9 * s, 3 * s, 7 * s, 0.5, 0, 7); ctx.fill(); }
  } else if (u.kind === "mage" || u.kind === "cultist" || u.kind === "shaman") {
    ctx.fillStyle = u.color;
    ctx.beginPath(); ctx.moveTo(cx - 10 * s, top + 1 * s); ctx.lineTo(cx + 2 * s, top - 20 * s * big); ctx.lineTo(cx + 10 * s, top + 1 * s); ctx.closePath(); ctx.fill();
    ctx.fillStyle = u.accent; ctx.beginPath(); ctx.arc(cx + 2 * s, top - 20 * s * big, 2.6 * s, 0, 7); ctx.fill();
  } else if (u.kind === "archer" || u.kind === "rogue" || u.kind === "crossbow") {
    ctx.fillStyle = u.color; ctx.beginPath(); ctx.arc(cx, top, 8.6 * s, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
    ctx.fillRect(cx - 8.6 * s, top - 2 * s, 4 * s, 12 * s); ctx.fillRect(cx + 4.6 * s, top - 2 * s, 4 * s, 12 * s);
  } else if (u.kind === "cleric") {
    ctx.fillStyle = "#f2c94c"; ctx.beginPath(); ctx.arc(cx, top - 4 * s, 9 * s, Math.PI, 0); ctx.fill();
    ctx.fillStyle = "rgba(255,220,120,0.5)"; ctx.beginPath(); ctx.ellipse(cx, top - 12 * s, 8 * s, 2.6 * s, 0, 0, 7); ctx.fill();
  } else if (u.kind === "warg") {
    ctx.fillStyle = "#6e4634";
    for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + d * 6 * s, top - 3 * s); ctx.lineTo(cx + d * 9 * s, top - 13 * s); ctx.lineTo(cx + d * 2 * s, top - 7 * s); ctx.closePath(); ctx.fill(); }
    ctx.fillStyle = "#ffb347"; ctx.beginPath(); ctx.arc(cx + 4 * s * f, top + 1 * s, 1.6 * s, 0, 7); ctx.fill();
  } else if (u.kind === "brute") {
    ctx.fillStyle = "#4a3a5f"; ctx.fillRect(cx - 9 * s, top - 8 * s, 18 * s, 6 * s);
    ctx.fillStyle = "#e8e3d3"; for (const d of [-5, 5]) { ctx.beginPath(); ctx.moveTo(cx + d * s, top + 7 * s); ctx.lineTo(cx + (d + 2) * s, top + 2 * s); ctx.lineTo(cx + (d + 4) * s, top + 7 * s); ctx.closePath(); ctx.fill(); }
  }
  // weapon in facing hand
  const hx = cx + 13 * s * big * f, hy = top + 20 * s * big;
  ctx.strokeStyle = "#d9e2ee"; ctx.lineWidth = 2.6 * s; ctx.lineCap = "round";
  if (u.weapon === "sword" || u.weapon === "greatsword" || u.weapon === "dagger") {
    const len = u.weapon === "greatsword" ? 26 : u.weapon === "dagger" ? 13 : 20;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + 8 * s * f, hy - len * s); ctx.stroke();
    ctx.strokeStyle = u.accent; ctx.beginPath(); ctx.moveTo(hx - 4 * s, hy - 3 * s); ctx.lineTo(hx + 4 * s, hy - 3 * s); ctx.stroke();
  } else if (u.weapon === "bow") {
    ctx.strokeStyle = "#8a5a2e"; ctx.lineWidth = 2.4 * s;
    ctx.beginPath(); ctx.arc(hx, hy - 6 * s, 13 * s, -1.2, 1.2, f < 0); ctx.stroke();
    ctx.strokeStyle = "rgba(240,240,240,0.85)"; ctx.lineWidth = 1 * s;
    ctx.beginPath(); ctx.moveTo(hx + Math.cos(-1.2) * 13 * s * f, hy - 6 * s + Math.sin(-1.2) * 13 * s);
    ctx.lineTo(hx + Math.cos(1.2) * 13 * s * f, hy - 6 * s + Math.sin(1.2) * 13 * s); ctx.stroke();
  } else if (u.weapon === "staff" || u.weapon === "mace") {
    ctx.strokeStyle = "#7a5230"; ctx.lineWidth = 2.6 * s;
    ctx.beginPath(); ctx.moveTo(hx, hy + 12 * s); ctx.lineTo(hx + 3 * s * f, hy - 18 * s); ctx.stroke();
    ctx.fillStyle = u.accent; ctx.beginPath(); ctx.arc(hx + 3 * s * f, hy - 20 * s, 4.4 * s, 0, 7); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.beginPath(); ctx.arc(hx + 2 * s * f, hy - 21.5 * s, 1.5 * s, 0, 7); ctx.fill();
  } else if (u.weapon === "axe" || u.weapon === "club") {
    ctx.strokeStyle = "#7a5230"; ctx.beginPath(); ctx.moveTo(hx, hy + 8 * s); ctx.lineTo(hx + 6 * s * f, hy - 14 * s); ctx.stroke();
    ctx.fillStyle = u.weapon === "axe" ? "#c7d2df" : "#5f4a3a";
    ctx.beginPath(); ctx.ellipse(hx + 9 * s * f, hy - 14 * s, 6 * s, 8 * s, 0.5 * f, 0, 7); ctx.fill();
  }
  // shield for knight
  if (u.kind === "knight") {
    ctx.fillStyle = "#7fa8d0"; ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 1.6 * s;
    ctx.beginPath(); ctx.moveTo(cx - 16 * s, top + 14 * s); ctx.lineTo(cx - 6 * s, top + 14 * s); ctx.lineTo(cx - 6 * s, top + 28 * s);
    ctx.quadraticCurveTo(cx - 11 * s, top + 34 * s, cx - 16 * s, top + 28 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  if ((u.statuses.shield || 0) > 0) {
    ctx.strokeStyle = "rgba(127,212,255,0.85)"; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.ellipse(cx, top + 18 * s, 19 * s * big, 24 * s * big, 0, 0, 7); ctx.stroke();
  }
  ctx.restore();
  if (opts.noHud) return;
  // HP bar + status pips + name for heroes/boss
  const bw = 44 * s, bx = cx - bw / 2, byy = py + size - 5 * s;
  bar(bx, byy, bw, 5.5 * s, u.hp / u.maxHp, u.hp / u.maxHp > 0.5 ? "#57d977" : u.hp / u.maxHp > 0.25 ? "#f2c94c" : "#ff6b5e", "rgba(10,14,24,0.8)");
  text(u.hp + "", cx, byy + 2.8 * s, 8.5 * s, "#fff", "center", 800);
  let px2 = bx;
  for (const name of Object.keys(u.statuses)) {
    if (u.statuses[name] <= 0) continue;
    ctx.fillStyle = STATUS[name].color; rr(px2, py + 2 * s, 13 * s, 13 * s, 3 * s); ctx.fill();
    text(STATUS[name].icon, px2 + 6.5 * s, py + 8.8 * s, 9.5 * s, "#141a28", "center", 900);
    px2 += 15 * s;
  }
  if (u.side === "hero" || u.kind === "boss")
    text(u.name.split(",")[0], cx, py + 8 * s, 10.5 * s, u.kind === "boss" ? "#ffcf5c" : "#eaf3ff", "center", 800);
}

// ---- battle screen ------------------------------------------------------------
function drawBackground() {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#141b2e"); grad.addColorStop(0.6, "#101625"); grad.addColorStop(1, "#1a1220");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // drifting embers
  for (let i = 0; i < 46; i++) {
    const x = (hash(i, 3) * W + (G.frozen ? 0 : G.time * (6 + hash(i, 4) * 14))) % W;
    const y = (hash(i, 5) * H - (G.frozen ? 0 : G.time * 9)) % H;
    ctx.fillStyle = "rgba(255," + (140 + Math.floor(hash(i, 6) * 80)) + ",66," + (0.25 + hash(i, 7) * 0.5) + ")";
    ctx.beginPath(); ctx.arc(x, (y + H) % H, 1 + hash(i, 8) * 2, 0, 7); ctx.fill();
  }
}
function drawTopBar() {
  const b = G.battle;
  panel(8, 6, W - 16, 50, "rgba(13,17,29,0.95)", "#46587e");
  text("EMBERFALL", 22, 24, 19, "#ffd166", "left", 900);
  text("TACTICS", 22, 44, 11, "#9fd4ff", "left", 800);
  if (b) {
    text(b.mission.name, 150, 20, 14, "#e8eef7", "left", 800);
    text("Turn " + b.turn + (b.mission.kind === "defend" ? " / " + b.mission.turns + "  ·  Shrine " + b.shrineHp + "/40" : "") +
      "  ·  " + (b.phase === "hero" ? "YOUR PHASE" : "ENEMY PHASE") + "  ·  Gold " + G.gold, 150, 41, 12.5, b.phase === "hero" ? "#8ee06a" : "#ff9d8a", "left", 700);
    // initiative bar: speed order portraits
    const order = initiative(b).slice(0, 13);
    let x = 560;
    text("TURN ORDER", x, 15, 9.5, "#8fa3c4", "left", 800);
    for (const u of order) {
      const sel = G.selected === u;
      ctx.fillStyle = u.color; rr(x, 22, 30, 30, 7); ctx.fill();
      ctx.strokeStyle = sel ? "#ffd166" : u.side === "hero" ? "#57b7ff" : "#ff6b5e"; ctx.lineWidth = sel ? 3 : 1.6; rr(x, 22, 30, 30, 7); ctx.stroke();
      text(u.kind[0].toUpperCase(), x + 15, 35, 15, "#fff", "center", 900);
      bar(x + 3, 46, 24, 4, u.hp / u.maxHp, "#57d977", "rgba(0,0,0,0.55)");
      if (u.acted && u.side === "hero") { ctx.fillStyle = "rgba(10,14,24,0.55)"; rr(x, 22, 30, 30, 7); ctx.fill(); }
      x += 35;
    }
  }
  button(W - 150, 13, 62, 36, G.music ? "♪ ON" : "♪ OFF", toggleMusic, { size: 12 });
  button(W - 80, 13, 62, 36, "? HELP", () => { G.showHelp = !G.showHelp; }, { size: 12 });
}

function drawBoard() {
  const b = G.battle;
  ctx.save();
  if (G.shake > 0 && !G.frozen) ctx.translate((rng() - 0.5) * G.shake, (rng() - 0.5) * G.shake);
  panel(BX - 6, BY - 6, b.w * TILE + 12, b.h * TILE + 12, "rgba(10,13,22,0.9)", "#46587e");
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++)
    drawTile(b.grid[y][x], x, y, BX + x * TILE, BY + y * TILE, TILE);
  // threat overlay (toggle T)
  if (G.showThreat) {
    ctx.fillStyle = "rgba(255,60,60,0.20)";
    for (const k of threatTiles(b, "foe")) { const [x, y] = k.split(",").map(Number); ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4); }
  }
  const sel = G.selected;
  // movement range (blue) + attack reach from current tile (red outline)
  if (sel && sel.alive && G.range && (G.mode === "idle" || G.mode === "dash")) {
    for (const node of G.range.values()) {
      if (node.x === sel.x && node.y === sel.y) continue;
      ctx.fillStyle = G.mode === "dash" ? "rgba(127,231,210,0.34)" : "rgba(66,150,255,0.34)";
      ctx.fillRect(BX + node.x * TILE + 2, BY + node.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = "rgba(160,210,255,0.65)"; ctx.lineWidth = 1;
      ctx.strokeRect(BX + node.x * TILE + 2.5, BY + node.y * TILE + 2.5, TILE - 5, TILE - 5);
      text(node.cost + "", BX + node.x * TILE + 11, BY + node.y * TILE + 11, 10, "rgba(230,244,255,0.9)", "center", 800);
    }
  }
  if (sel && sel.alive && !sel.acted && G.mode !== "ability") {
    ctx.strokeStyle = "rgba(255,84,70,0.9)"; ctx.lineWidth = 2;
    for (const t of attackTiles(b, sel)) {
      const foe = unitAt(b, t.x, t.y);
      ctx.fillStyle = foe && foe.side === "foe" ? "rgba(255,60,50,0.30)" : "rgba(255,60,50,0.10)";
      ctx.fillRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
      if (foe && foe.side === "foe") ctx.strokeRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
    }
  }
  // ability targeting preview
  if (sel && G.mode === "ability" && G.hover) {
    const ab = ABILITIES[sel.ability];
    const tiles = ab.target === "area" ? areaTiles(b, G.hover.x, G.hover.y, ab.radius) : [G.hover];
    for (const t of tiles) {
      ctx.fillStyle = "rgba(255,140,40,0.42)"; ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = "#ffb347"; ctx.lineWidth = 2; ctx.strokeRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
    }
    ctx.strokeStyle = "rgba(255,179,71,0.9)"; ctx.setLineDash([6, 5]); ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(BX + sel.x * TILE + 30, BY + sel.y * TILE + 26);
    ctx.quadraticCurveTo((BX + sel.x * TILE + BX + G.hover.x * TILE) / 2 + 30, Math.min(BY + sel.y * TILE, BY + G.hover.y * TILE) - 40,
      BX + G.hover.x * TILE + 30, BY + G.hover.y * TILE + 30); ctx.stroke(); ctx.setLineDash([]);
  }
  // path preview to hovered move tile
  if (sel && G.range && G.hover && G.range.has(key(G.hover.x, G.hover.y)) && (G.mode === "idle" || G.mode === "dash")) {
    const path = pathTo(G.range, G.hover.x, G.hover.y);
    ctx.strokeStyle = "#ffe9a8"; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.setLineDash([1, 9]);
    ctx.beginPath();
    path.forEach((p, i) => { const px = BX + p.x * TILE + 30, py = BY + p.y * TILE + 34; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = "#ffe9a8"; ctx.beginPath(); ctx.arc(BX + G.hover.x * TILE + 30, BY + G.hover.y * TILE + 34, 6, 0, 7); ctx.fill();
  }
  // cursor + hover
  ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 2.5;
  ctx.strokeRect(BX + G.cursor.x * TILE + 2, BY + G.cursor.y * TILE + 2, TILE - 4, TILE - 4);
  if (sel && sel.alive) {
    const pulse = G.frozen ? 0 : Math.sin(G.time * 5) * 2;
    ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(BX + sel.x * TILE + 30, BY + sel.y * TILE + TILE - 8, 24 + pulse, 8.5, 0, 0, 7); ctx.stroke();
    text("▼", BX + sel.x * TILE + 30, BY + sel.y * TILE - 6 + (G.frozen ? 0 : Math.sin(G.time * 5) * 3), 15, "#ffd166", "center", 900);
  }
  // units sorted by row for overlap
  const units = b.units.filter((u) => u.alive).slice().sort((p, q) => (p.ry ?? p.y) - (q.ry ?? q.y));
  for (const u of units) {
    const rx = u.rx ?? u.x, ry = u.ry ?? u.y;
    const lungeX = u.lunge > 0 ? u.facing * 9 * Math.sin(u.lunge * Math.PI) : 0;
    drawUnit(u, BX + rx * TILE + lungeX, BY + ry * TILE - 6, TILE);
  }
  // particles + floaters
  for (const p of G.particles) { ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  for (const f of G.floaters) {
    ctx.globalAlpha = Math.min(1, f.life * 1.6);
    ctx.font = "900 " + f.size + "px 'Segoe UI', system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.lineWidth = 4; ctx.strokeStyle = "rgba(10,12,20,0.9)"; ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function statRow(label, value, max, x, y, w, color) {
  text(label, x, y, 11.5, "#8fa3c4", "left", 800);
  bar(x + 44, y - 5, w - 84, 10, value / max, color);
  text(value + "", x + w, y, 12.5, "#e8eef7", "right", 800);
}
function drawSidePanel() {
  const b = G.battle, X = 872, Wp = 392;
  panel(X, BY - 6, Wp, 612);
  let y = BY + 14;
  text("OBJECTIVE", X + 16, y, 11, "#ffd166", "left", 900); y += 17;
  y = wrap(b.mission.objective, X + 16, y, Wp - 32, 13.5, "#e8eef7", 17) + 2;
  const heroesLeft = alive(b, "hero").length, foesLeft = alive(b, "foe").length;
  text("Heroes " + heroesLeft + "/5    Enemies " + foesLeft + (b.mission.kind === "defend" ? "    Shrine " + b.shrineHp + "/40" : ""), X + 16, y, 12.5, "#9fd4ff", "left", 700);
  y += 22;
  ctx.strokeStyle = "#33456b"; ctx.beginPath(); ctx.moveTo(X + 14, y); ctx.lineTo(X + Wp - 14, y); ctx.stroke(); y += 14;
  // inspected unit: hovered, else selected
  const inspect = (G.hover && unitAt(b, G.hover.x, G.hover.y)) || G.selected;
  if (inspect) {
    const u = inspect;
    ctx.fillStyle = u.color; rr(X + 16, y, 64, 64, 10); ctx.fill();
    ctx.strokeStyle = u.side === "hero" ? "#57b7ff" : "#ff6b5e"; ctx.lineWidth = 2; rr(X + 16, y, 64, 64, 10); ctx.stroke();
    drawUnit({ ...u, acted: false, statuses: {} }, X + 18, y + 6, 60, { noHud: true });
    text(u.name, X + 92, y + 12, 17, "#fff", "left", 900);
    text(u.className + " · " + u.title + (u.side === "hero" ? " · Lv " + u.level : ""), X + 92, y + 32, 12, "#9fd4ff", "left", 600);
    const st = Object.keys(u.statuses).filter((k) => u.statuses[k] > 0).map((k) => STATUS[k].name + " " + u.statuses[k]).join("  ");
    text(st || (u.side === "hero" ? (u.acted ? "Spent this turn" : "Ready to act") : "Enemy"), X + 92, y + 50, 12, st ? "#ffb347" : "#8fa3c4", "left", 700);
    y += 74;
    text("HP", X + 16, y, 11.5, "#8fa3c4", "left", 800);
    bar(X + 44, y - 6, Wp - 130, 13, u.hp / u.maxHp, u.hp / u.maxHp > 0.5 ? "#57d977" : "#f2c94c");
    text(u.hp + "/" + u.maxHp, X + Wp - 16, y, 13, "#fff", "right", 900); y += 22;
    statRow("ATK", u.atk, 20, X + 16, y, 172, "#ff8c66"); statRow("DEF", u.def, 12, X + 204, y, 172, "#57b7ff"); y += 20;
    statRow("MOV", u.mov, 8, X + 16, y, 172, "#8ee06a"); statRow("RNG", u.range[1], 4, X + 204, y, 172, "#c792ff"); y += 20;
    statRow("HIT", u.hit, 100, X + 16, y, 172, "#ffd166"); statRow("CRIT", u.crit, 40, X + 204, y, 172, "#ff6b9d"); y += 24;
    if (u.ability) {
      const ab = ABILITIES[u.ability];
      panel(X + 14, y - 8, Wp - 28, 44, "rgba(36,28,54,0.9)", "#6b4a8a");
      text("✦ " + ab.name + (u.cooldown > 0 ? "  (cooldown " + u.cooldown + ")" : "  READY"), X + 24, y + 4, 13.5, "#e6ccff", "left", 900);
      wrap(ab.desc, X + 24, y + 21, Wp - 48, 11, "#b9a8d8", 13);
      y += 48;
    }
  }
  // forecast / terrain box
  const sel = G.selected;
  const hoverUnit = G.hover && unitAt(b, G.hover.x, G.hover.y);
  panel(X + 14, y, Wp - 28, 76, "rgba(20,26,42,0.95)", "#46587e");
  if (sel && G.mode === "ability" && G.hover) {
    const ab = ABILITIES[sel.ability];
    const victims = ab.target === "area" ? areaTiles(b, G.hover.x, G.hover.y, ab.radius).map((t) => unitAt(b, t.x, t.y)).filter((u) => u && u.side === "foe") : [];
    text("✦ " + ab.name.toUpperCase() + "  targeting (" + G.hover.x + "," + G.hover.y + ")", X + 26, y + 16, 13, "#e6ccff", "left", 900);
    text(ab.target === "area" ? victims.length + " enemies in blast: " + (victims.map((u) => u.name).join(", ") || "none yet")
      : ab.desc, X + 26, y + 38, 12.5, "#fff", "left", 700);
    text("Click to unleash · Esc cancels · cooldown " + ab.cooldown + " turns", X + 26, y + 58, 12, "#ffb347", "left", 600);
  } else if (sel && hoverUnit && hoverUnit.side === "foe" && manhattan(sel, hoverUnit) >= sel.range[0] && manhattan(sel, hoverUnit) <= sel.range[1] && !sel.acted) {
    const f = forecast(b, sel, hoverUnit);
    text("⚔ FORECAST  " + sel.name + " → " + hoverUnit.name, X + 26, y + 16, 13, "#ffd166", "left", 900);
    text("Damage " + f.dmg + (f.kills ? "  LETHAL!" : "") + "    Hit " + f.hit + "%    Crit " + f.crit + "%" +
      (f.flank ? "    FLANK +4" : "") + (f.elev > 0 ? "    HIGH GROUND" : "") + (f.shielded ? "    SHIELDED" : ""), X + 26, y + 38, 13.5, "#fff", "left", 800);
    text(f.counter ? "Counter: " + f.counter.dmg + " dmg at " + f.counter.hit + "% if they survive" : "No counterattack possible", X + 26, y + 58, 12, "#ff9d8a", "left", 600);
  } else if (G.hover) {
    const t = terrainAt(b, G.hover.x, G.hover.y);
    text(t.name + "  (" + G.hover.x + "," + G.hover.y + ")", X + 26, y + 16, 13.5, "#ffd166", "left", 900);
    text(t.pass ? "Move cost " + t.cost + "   ·   DEF +" + t.def + "   ·   Evade " + t.evade + "%" + (t.height ? "   ·   High ground" : "")
      : "Impassable", X + 26, y + 38, 12.5, "#d8e2f0", "left", 600);
    text(sel && !sel.acted ? "Click a blue tile to move, a red enemy to strike." : "Select a hero to command.", X + 26, y + 58, 12, "#8fa3c4", "left", 600);
  } else {
    text("Select a hero. Blue = move, red = strike range.", X + 26, y + 24, 13, "#d8e2f0", "left", 700);
    text("Flank for +4 ATK, fight from hills and ruins.", X + 26, y + 46, 12, "#8fa3c4", "left", 600);
  }
  y += 88;
  // action buttons
  const canAct = sel && sel.side === "hero" && !sel.acted && b.phase === "hero" && !G.enemyBusy && !b.over;
  const ab = sel && sel.ability ? ABILITIES[sel.ability] : null;
  button(X + 14, y, 178, 38, ab ? "✦ " + ab.name + (sel.cooldown ? " (" + sel.cooldown + ")" : "") : "✦ Ability",
    () => startAbility(), { disabled: !canAct || !ab || sel.cooldown > 0, size: 13 });
  button(X + 200, y, 84, 38, "↩ Undo", () => undoMove(), { disabled: !G.undo || !canAct, size: 13 });
  button(X + 292, y, 86, 38, "Wait", () => { if (sel) { spendAction(sel); log(sel.name + " waits.", "#8fa3c4"); nextHero(); } }, { disabled: !canAct, size: 13 });
  y += 46;
  button(X + 14, y, 178, 42, G.showThreat ? "Threat: ON (T)" : "Threat: OFF (T)", () => { G.showThreat = !G.showThreat; }, { size: 13 });
  button(X + 200, y, 178, 42, "END TURN ▸ (Space)", () => endTurn(), { primary: true, disabled: b.phase !== "hero" || G.enemyBusy || !!b.over, size: 14 });
  y += 54;
  // combat log
  text("COMBAT LOG", X + 16, y, 11, "#ffd166", "left", 900); y += 16;
  for (const entry of G.log.slice(0, 5)) { text(entry.msg, X + 16, y, 12, entry.color, "left", 600); y += 17; }
  text("Arrows/WASD cursor · Enter select · Tab next hero · Esc cancel", X + 16, BY + 596, 11, "#6f81a3", "left", 600);
}

// ---- other screens --------------------------------------------------------------
function miniMap(missionIdx, px, py, size) {
  const m = MISSIONS[missionIdx], ts = size / 14;
  const tmp = createBattle(missionIdx, { difficulty: 1 });
  for (let y = 0; y < 10; y++) for (let x = 0; x < 14; x++) drawTile(m.rows[y][x], x, y, px + x * ts, py + y * ts, ts);
  for (const u of tmp.units) drawUnit({ ...u, acted: false, statuses: {} }, px + u.x * ts, py + u.y * ts - 2, ts, { noHud: true });
  ctx.strokeStyle = "#46587e"; ctx.lineWidth = 2; ctx.strokeRect(px, py, size, ts * 10);
}
function drawTitle() {
  drawBackground();
  // hero banner silhouettes along the bottom
  const grad = ctx.createLinearGradient(0, 430, 0, H);
  grad.addColorStop(0, "rgba(20,16,34,0)"); grad.addColorStop(1, "rgba(24,14,28,0.95)");
  ctx.fillStyle = grad; ctx.fillRect(0, 430, W, H - 430);
  text("EMBERFALL TACTICS", 56, 84, 62, "#ffd166", "left", 900);
  text("Five heroes. Three burning maps. Every tile a decision.", 58, 128, 19, "#d8e2f0", "left", 600);
  wrap("Command a knight, archer, pyromancer, cleric and rogue across a river ford, a besieged ward shrine and the Ashen Tyrant's throne. Flank, take the high ground, burn the treeline, and spend your gold between missions.", 58, 162, 600, 15, "#a9bcd8", 22);
  // difficulty
  text("DIFFICULTY", 58, 238, 12, "#ffd166", "left", 900);
  ["Story", "Normal", "Hard"].forEach((label, i) => {
    button(58 + i * 128, 252, 118, 38, (G.difficulty === i ? "● " : "") + label, () => { G.difficulty = i; persist(); }, { primary: G.difficulty === i });
  });
  text("Gold " + G.gold + "   ·   Campaign progress: mission " + (G.unlocked + 1) + " of 3 unlocked", 58, 312, 13.5, "#9fd4ff", "left", 700);
  // mission cards
  MISSIONS.forEach((m, i) => {
    const x = 56 + i * 218, y = 336, locked = i > G.unlocked;
    panel(x, y, 204, 196, locked ? "rgba(18,20,30,0.9)" : "rgba(20,27,46,0.95)", locked ? "#333d55" : "#b45309");
    text(locked ? "🔒 LOCKED" : m.name.split(" - ")[0].toUpperCase(), x + 14, y + 20, 11.5, locked ? "#7d8aa3" : "#ffd166", "left", 900);
    wrap(m.name.split(" - ")[1], x + 14, y + 42, 176, 16, locked ? "#8fa3c4" : "#fff", 19);
    wrap(m.objective, x + 14, y + 84, 176, 12, "#a9bcd8", 15);
    text("Reward " + m.reward + " gold", x + 14, y + 140, 12.5, "#8ee06a", "left", 700);
    button(x + 14, y + 152, 176, 34, locked ? "Win earlier missions" : "▶ DEPLOY", () => startMission(i), { primary: !locked, disabled: locked, size: 13 });
  });
  // map preview + roster on the right
  panel(716, 56, 508, 476, "rgba(13,17,29,0.92)", "#46587e");
  text("MISSION I - THE BURNING FORD", 736, 80, 13, "#ffd166", "left", 900);
  miniMap(0, 736, 96, 468);
  text("Your warband: blue rings. Raiders: red rings. Bridge, hills, Emberwood.", 736, 448, 12.5, "#9fd4ff", "left", 600);
  const kinds = Object.keys(CLASSES);
  kinds.forEach((kind, i) => {
    const x = 736 + i * 94;
    const fake = { kind, side: "hero", color: CLASSES[kind].color, accent: CLASSES[kind].accent, weapon: CLASSES[kind].weapon, facing: 1, statuses: {}, id: i + 3, acted: false, hp: 1, maxHp: 1, name: "" };
    drawUnit(fake, x, 462, 62, { noHud: true });
    text(CLASSES[kind].name, x + 31, 538, 11, "#e8eef7", "center", 800);
  });
  // feature strip
  const feats = ["5 hero classes", "7 enemy kinds + boss", "Terrain & flanking", "Abilities & status", "Counterattacks", "Upgrades & gold"];
  feats.forEach((f, i) => {
    const x = 56 + i * 200;
    panel(x, 556, 188, 40, "rgba(20,27,46,0.9)", "#33456b");
    text("✦ " + f, x + 94, 577, 13, "#d8e2f0", "center", 700);
  });
  text("Mouse + keyboard · Space ends turn · T shows enemy threat · H help · M music", 56, 630, 13.5, "#8fa3c4", "left", 600);
  button(56, 652, 220, 46, "▶ START CAMPAIGN", () => startMission(Math.min(G.unlocked, 2)), { primary: true, size: 16 });
  button(292, 652, 180, 46, "? HOW TO PLAY", () => { G.showHelp = true; });
  button(488, 652, 180, 46, G.music ? "♪ MUSIC ON" : "♪ MUSIC OFF", toggleMusic);
  text("Progress saves in your browser.", 700, 676, 12.5, "#6f81a3", "left", 600);
}
function drawUpgrade() {
  drawBackground();
  const b = G.battle;
  text("VICTORY - " + b.mission.name, W / 2, 66, 38, "#ffd166", "center", 900);
  text("Spoils: +" + G.lastReward + " gold   ·   Treasury: " + G.gold + " gold   ·   Turns: " + b.turn +
    "   ·   Kills: " + b.stats.kills + "   ·   Crits: " + b.stats.crits + "   ·   Healing: " + b.stats.heals, W / 2, 104, 16, "#d8e2f0", "center", 700);
  text("Spend gold to harden your warband before the next mission. Upgrades are permanent.", W / 2, 132, 14, "#9fd4ff", "center", 600);
  Object.keys(CLASSES).forEach((kind, i) => {
    const x = 56 + i * 238, y = 168, c = CLASSES[kind], mod = G.mods[kind] || {};
    panel(x, y, 222, 330, "rgba(18,24,42,0.96)", "#46587e");
    const fake = { kind, side: "hero", color: c.color, accent: c.accent, weapon: c.weapon, facing: 1, statuses: {}, id: i + 3, acted: false, hp: 1, maxHp: 1, name: "" };
    drawUnit(fake, x + 66, y + 14, 92, { noHud: true });
    text(c.name, x + 111, y + 128, 18, "#fff", "center", 900);
    text(c.title, x + 111, y + 150, 12, "#9fd4ff", "center", 600);
    text("HP " + (c.hp + (mod.hp || 0)) + "  ATK " + (c.atk + (mod.atk || 0)) + "  DEF " + (c.def + (mod.def || 0)), x + 111, y + 174, 13.5, "#e8eef7", "center", 800);
    const rows = [["+6 Max HP", "hp", 6, 50], ["+1 Attack", "atk", 1, 70], ["+1 Defense", "def", 1, 60]];
    rows.forEach(([label, stat, amt, cost], r) => {
      button(x + 16, y + 194 + r * 44, 190, 36, label + "  ·  " + cost + "g", () => {
        if (G.gold < cost) return;
        G.gold -= cost; G.mods[kind] = G.mods[kind] || {}; G.mods[kind][stat] = (G.mods[kind][stat] || 0) + amt; persist(); sfx.heal();
      }, { disabled: G.gold < cost, size: 13 });
    });
  });
  button(W / 2 - 260, 540, 240, 52, "▶ NEXT MISSION", () => startMission(Math.min(2, G.missionIdx + 1)), { primary: true, size: 16 });
  button(W / 2 + 20, 540, 240, 52, "MISSION SELECT", () => { G.screen = "title"; }, { size: 15 });
  text("Next: " + MISSIONS[Math.min(2, G.missionIdx + 1)].name + " - " + MISSIONS[Math.min(2, G.missionIdx + 1)].objective, W / 2, 626, 14, "#a9bcd8", "center", 600);
}
function drawEndScreen(victory) {
  drawBackground();
  const b = G.battle;
  text(victory ? "THE EMBERFALL IS YOURS" : "THE WARband FALLS".replace("band", "BAND"), W / 2, 120, 48, victory ? "#ffd166" : "#ff9d8a", "center", 900);
  wrap(victory ? "Vulkhar's throne is cold ash. The ford villages rebuild, the ward bell rings clear, and five names are carved above the shrine door."
    : "Smoke takes the field. But embers remember, and so does your treasury: regroup, upgrade, and try the mission again.",
    W / 2 - 340, 168, 680, 16, "#d8e2f0", 23);
  panel(W / 2 - 320, 238, 640, 190, "rgba(16,20,34,0.95)", "#46587e");
  const rows = [
    ["Mission", b.mission.name], ["Turns taken", b.turn], ["Enemies defeated", b.stats.kills],
    ["Damage dealt / taken", b.stats.dealt + " / " + b.stats.taken], ["Critical hits", b.stats.crits],
    ["Healing done", b.stats.heals], ["Gold treasury", G.gold],
  ];
  rows.forEach(([k, v], i) => {
    text(k, W / 2 - 280, 266 + i * 24, 14.5, "#8fa3c4", "left", 700);
    text(v + "", W / 2 + 280, 266 + i * 24, 14.5, "#fff", "right", 900);
  });
  Object.keys(CLASSES).forEach((kind, i) => {
    const c = CLASSES[kind];
    const fake = { kind, side: "hero", color: c.color, accent: c.accent, weapon: c.weapon, facing: 1, statuses: {}, id: i + 3, acted: false, hp: 1, maxHp: 1, name: "" };
    drawUnit(fake, W / 2 - 260 + i * 108, 448, 84, { noHud: true });
    text(c.name, W / 2 - 218 + i * 108, 548, 12.5, "#e8eef7", "center", 800);
  });
  button(W / 2 - 260, 586, 240, 52, victory ? "▶ PLAY AGAIN" : "↻ RETRY MISSION",
    () => startMission(victory ? 0 : G.missionIdx), { primary: true, size: 16 });
  button(W / 2 + 20, 586, 240, 52, "MISSION SELECT", () => { G.screen = "title"; }, { size: 15 });
}
function drawHelp() {
  ctx.fillStyle = "rgba(6,8,16,0.78)"; ctx.fillRect(0, 0, W, H);
  panel(240, 70, 800, 580, "rgba(15,19,32,0.98)", "#b45309");
  text("HOW TO PLAY EMBERFALL TACTICS", W / 2, 108, 26, "#ffd166", "center", 900);
  const lines = [
    ["Goal", "Win each mission's objective: rout raiders, defend the Ward Shrine 6 turns, then slay Vulkhar."],
    ["Your phase", "Each hero may move once (blue tiles, number = terrain cost) and take one action: attack, ability, or Wait."],
    ["Attacking", "Red tiles are strike range. Hover an enemy for the forecast: damage, hit%, crit%, counterattack. Click to strike."],
    ["Terrain", "Forest +2 DEF/+15 evade, Ruins +3/+20, Hills give high-ground bonuses, rivers and lava block movement."],
    ["Flanking", "Strike with an ally on the far side of your target: +4 ATK, +15 hit, +20 crit. Rogues poison on a flank."],
    ["Abilities", "Shieldwall, Thorn Volley, Emberfall fireball, Dawn Mend, Umbral Dash. Each has a cooldown shown on the card."],
    ["Status", "Burning/Poison tick each phase, Stunned skips an activation, Shielded halves incoming damage."],
    ["Enemy AI", "Marauders and wargs chase, crossbows and cultists keep distance, shamans heal, brutes soak, Vulkhar enrages at half HP."],
    ["Keys", "Arrows/WASD cursor · Enter select/confirm · Tab next hero · Space end turn · T threat overlay · U undo move · Esc cancel · H help · M music."],
    ["Campaign", "Earn gold, buy permanent HP/ATK/DEF upgrades between missions. Progress and difficulty save automatically."],
  ];
  let y = 148;
  for (const [k, v] of lines) {
    text(k, 280, y, 14.5, "#ffd166", "left", 900);
    y = wrap(v, 400, y, 590, 13.5, "#d8e2f0", 18) + 9;
  }
  button(W / 2 - 110, 592, 220, 42, "CLOSE (H / Esc)", () => { G.showHelp = false; }, { primary: true });
}

// ---- interaction ---------------------------------------------------------------
function nextHero() {
  const b = G.battle;
  const next = alive(b, "hero").find((h) => !h.acted);
  if (next) selectUnit(next);
  else { G.selected = null; G.range = null; log("All heroes spent. End the turn (Space).", "#ffd166"); }
}
function undoMove() {
  const sel = G.selected;
  if (!sel || !G.undo || sel.acted) return;
  sel.x = G.undo.x; sel.y = G.undo.y; sel.rx = sel.x; sel.ry = sel.y; sel.moved = false;
  G.undo = null; G.range = moveRange(G.battle, sel); sfx.select();
  log(sel.name + " steps back.", "#8fa3c4");
}
function startAbility() {
  const sel = G.selected, b = G.battle;
  if (!sel || sel.acted || sel.cooldown > 0 || b.phase !== "hero" || G.enemyBusy) return;
  const ab = ABILITIES[sel.ability];
  if (ab.target === "self") {
    afterEvents(resolveAbility(b, sel, sel, rng));
    log(sel.name + " uses " + ab.name + ".", "#e6ccff"); spendAction(sel); nextHero();
  } else if (ab.target === "dash") {
    G.mode = "dash"; G.range = moveRange(b, sel, 3);
    log("Umbral Dash: choose a tile within 3, then strike with +6 ATK.", "#7fe7d2");
  } else {
    G.mode = "ability"; G.range = null;
    log(ab.name + ": choose a target tile (Esc cancels).", "#e6ccff");
  }
  sfx.select();
}
async function clickTile(x, y) {
  const b = G.battle;
  if (!b || b.over || b.phase !== "hero" || G.enemyBusy) return;
  G.cursor = { x, y };
  const clicked = unitAt(b, x, y);
  const sel = G.selected;
  // ability targeting
  if (sel && G.mode === "ability") {
    const ab = ABILITIES[sel.ability];
    const d = manhattan(sel, { x, y });
    const inRange = d >= ab.range[0] && d <= ab.range[1];
    const validAlly = ab.target !== "ally" || (clicked && clicked.side === "hero");
    if (inRange && validAlly) {
      afterEvents(resolveAbility(b, sel, { x, y }, rng));
      log(sel.name + " uses " + ab.name + ".", "#e6ccff");
      spendAction(sel); afterEvents(bossPhaseCheck(b)); nextHero();
    } else log("Out of " + ab.name + " range (" + ab.range[0] + "-" + ab.range[1] + ").", "#ff9d8a");
    return;
  }
  // dash movement
  if (sel && G.mode === "dash" && G.range && G.range.has(key(x, y)) && !(x === sel.x && y === sel.y)) {
    const path = pathTo(G.range, x, y);
    sel.x = x; sel.y = y; sel.moved = true;
    await animateMove(sel, path);
    afterEvents(resolveAbility(b, sel, sel, rng));
    G.mode = "moved"; G.range = null; sfx.move();
    log(sel.name + " dashes into position. Strike now!", "#7fe7d2");
    return;
  }
  // select own hero
  if (clicked && clicked.side === "hero") { selectUnit(clicked); return; }
  if (!sel || sel.acted) return;
  // attack enemy in range
  if (clicked && clicked.side === "foe") {
    const d = manhattan(sel, clicked);
    if (d >= sel.range[0] && d <= sel.range[1]) {
      sel.facing = Math.sign(clicked.x - sel.x) || sel.facing; sel.lunge = 1;
      const before = clicked.hp;
      afterEvents(resolveAttack(b, sel, clicked, rng));
      log(sel.name + " strikes " + clicked.name + (clicked.alive ? " (" + before + "→" + clicked.hp + " HP)." : " down!"), "#ffe9a8");
      spendAction(sel); afterEvents(bossPhaseCheck(b)); nextHero();
    } else log(clicked.name + " is out of range (" + sel.range[0] + "-" + sel.range[1] + "). Move closer first.", "#ff9d8a");
    return;
  }
  // move
  if (G.range && G.range.has(key(x, y)) && !(x === sel.x && y === sel.y)) {
    G.undo = { x: sel.x, y: sel.y };
    const path = pathTo(G.range, x, y);
    sel.facing = Math.sign(x - sel.x) || sel.facing;
    sel.x = x; sel.y = y; sel.moved = true;
    await animateMove(sel, path);
    G.range = null; G.mode = "moved"; sfx.move();
    log(sel.name + " moves to " + terrainAt(b, x, y).name + ". Attack, use an ability, Wait, or Undo (U).", "#9fd4ff");
  }
}
function tileFromMouse(mx, my) {
  const x = Math.floor((mx - BX) / TILE), y = Math.floor((my - BY) / TILE);
  if (G.battle && x >= 0 && y >= 0 && x < G.battle.w && y < G.battle.h) return { x, y };
  return null;
}
function mousePos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
canvas.addEventListener("mousemove", (e) => {
  G.mouse = mousePos(e);
  if (G.screen === "battle") { G.hover = tileFromMouse(G.mouse.x, G.mouse.y); if (G.hover) G.cursor = { ...G.hover }; }
});
canvas.addEventListener("click", (e) => {
  audio();
  const m = mousePos(e); G.mouse = m;
  for (let i = G.buttons.length - 1; i >= 0; i--) {
    const btn = G.buttons[i];
    if (m.x >= btn.x && m.x <= btn.x + btn.w && m.y >= btn.y && m.y <= btn.y + btn.h) { btn.action(); return; }
  }
  if (G.screen === "battle" && !G.showHelp) {
    const t = tileFromMouse(m.x, m.y);
    if (t) clickTile(t.x, t.y);
  }
});
addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (k === "h") { G.showHelp = !G.showHelp; return; }
  if (k === "m") { toggleMusic(); return; }
  if (k === "escape") {
    if (G.showHelp) G.showHelp = false;
    else if (G.mode === "ability" || G.mode === "dash") { G.mode = G.selected && G.selected.moved ? "moved" : "idle"; if (G.selected && !G.selected.moved) G.range = moveRange(G.battle, G.selected); }
    return;
  }
  if (G.screen !== "battle" || G.showHelp) {
    if (k === "enter" && G.screen === "title") startMission(Math.min(G.unlocked, 2));
    return;
  }
  const dirs = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
  if (dirs[k]) {
    e.preventDefault();
    G.cursor.x = Math.max(0, Math.min(G.battle.w - 1, G.cursor.x + dirs[k][0]));
    G.cursor.y = Math.max(0, Math.min(G.battle.h - 1, G.cursor.y + dirs[k][1]));
    G.hover = { ...G.cursor };
  } else if (k === "enter") clickTile(G.cursor.x, G.cursor.y);
  else if (k === "tab") {
    e.preventDefault();
    const ready = alive(G.battle, "hero").filter((h) => !h.acted);
    if (ready.length) selectUnit(ready[(ready.indexOf(G.selected) + 1) % ready.length]);
  } else if (k === " ") { e.preventDefault(); endTurn(); }
  else if (k === "t") G.showThreat = !G.showThreat;
  else if (k === "u") undoMove();
  else if (k === "f" || k === "q") startAbility();
});

// ---- deterministic screenshot scenes --------------------------------------------
function place(u, x, y, hp) { u.x = x; u.y = y; u.rx = x; u.ry = y; if (hp !== undefined) u.hp = hp; }
function shotSetup() {
  G.frozen = true; G.time = 2.4; G.gold = 240; G.unlocked = 2; G.difficulty = 1;
  if (SHOT === "start") { G.screen = "title"; return; }
  if (SHOT === "play") {
    startMission(0);
    const b = G.battle, by = (kind) => b.units.find((u) => u.kind === kind);
    b.turn = 3; b.stats = { dealt: 96, taken: 41, kills: 2, heals: 14, crits: 1, turns: 3 };
    place(by("knight"), 6, 4, 31); place(by("archer"), 4, 3, 24); place(by("mage"), 5, 6, 22);
    place(by("cleric"), 4, 5, 30); place(by("rogue"), 7, 6, 25);
    const foes = alive(b, "foe");
    place(foes[0], 7, 4, 17); place(foes[1], 9, 5, 24); place(foes[2], 10, 2, 20);
    place(foes[3], 8, 6, 13); place(foes[4], 10, 6, 20); place(foes[5], 8, 3, 9); place(foes[6], 11, 4, 20);
    foes[3].statuses.burn = 2; foes[5].statuses.poison = 2;
    by("knight").statuses.shield = 2;
    selectUnit(by("knight"));
    G.hover = { x: 7, y: 4 }; G.cursor = { x: 7, y: 4 };
    G.log = [
      { msg: "Wren's Thorn Volley scorches the bridge guard.", color: "#e6ccff" },
      { msg: "Kit flanks the Ember Warg: poisoned!", color: "#7fe7d2" },
      { msg: "Ser Aldric holds the bridge under Shieldwall.", color: "#9fd4ff" },
      { msg: "— Turn 3: your move —", color: "#ffd166" },
    ];
    burst(BX + 8 * TILE + 30, BY + 6 * TILE + 30, "#ff8c42", 16);
    floater(BX + 8 * TILE + 30, BY + 6 * TILE - 6, "-9 BURN", "#ffb347", 19);
    floater(BX + 4 * TILE + 30, BY + 5 * TILE - 4, "+14", "#8ee06a", 19);
    for (const p of G.particles) p.life = 0.9;
    for (const f of G.floaters) f.life = 1;
    return;
  }
  if (SHOT === "boss") {
    startMission(2);
    const b = G.battle, by = (kind) => b.units.find((u) => u.kind === kind);
    b.turn = 5;
    place(by("knight"), 6, 5, 28); place(by("archer"), 4, 6, 21); place(by("mage"), 6, 4, 19);
    place(by("cleric"), 7, 6, 26); place(by("rogue"), 8, 4, 23);
    const boss = by("boss"); place(boss, 7, 2, 29); boss.phase2 = true; boss.atk += 4;
    const foes = alive(b, "foe").filter((u) => u.kind !== "boss");
    place(foes[0], 4, 2, 12); place(foes[1], 10, 2, 20); place(foes[2], 6, 3, 26);
    place(foes[3], 3, 4, 20); place(foes[4], 11, 4, 15); place(foes[5], 7, 1, 18);
    by("knight").statuses.shield = 1; boss.statuses.burn = 2;
    selectUnit(by("mage"));
    G.mode = "ability"; G.range = null;
    G.hover = { x: 7, y: 2 }; G.cursor = { x: 7, y: 2 };
    G.log = [
      { msg: "VULKHAR ENRAGES! Wargs answer his call!", color: "#ffcf5c" },
      { msg: "Sable channels Emberfall over the throne.", color: "#e6ccff" },
      { msg: "Mother Lian mends Ser Aldric (+14).", color: "#8ee06a" },
      { msg: "— Turn 5: your move —", color: "#ffd166" },
    ];
    burst(BX + 7 * TILE + 30, BY + 2 * TILE + 24, "#ff8c42", 22);
    floater(BX + 7 * TILE + 30, BY + 2 * TILE - 18, "VULKHAR ENRAGES!", "#ffcf5c", 24);
    for (const p of G.particles) p.life = 0.9;
    return;
  }
  if (SHOT === "end") {
    startMission(2);
    const b = G.battle;
    b.turn = 7; b.over = "victory";
    b.stats = { dealt: 342, taken: 118, kills: 11, heals: 42, crits: 5, turns: 7 };
    G.lastReward = 300; G.screen = "victory";
  }
}

// ---- main loop -------------------------------------------------------------------
let lastTs = 0;
function frame(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0.016);
  lastTs = ts;
  if (!G.frozen) {
    G.time += dt;
    G.shake = Math.max(0, G.shake - dt * 26);
    for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 190 * dt; p.life -= dt; }
    G.particles = G.particles.filter((p) => p.life > 0);
    for (const f of G.floaters) { f.y -= 34 * dt; f.life -= dt * 0.75; }
    G.floaters = G.floaters.filter((f) => f.life > 0);
    if (G.battle) for (const u of G.battle.units) {
      if (u.rx === undefined) { u.rx = u.x; u.ry = u.y; }
      const tx = u.walkX ?? u.x, ty = u.walkY ?? u.y;
      u.rx += (tx - u.rx) * Math.min(1, dt * 13);
      u.ry += (ty - u.ry) * Math.min(1, dt * 13);
      if (u.lunge > 0) u.lunge = Math.max(0, u.lunge - dt * 3.2);
    }
  }
  G.buttons = [];
  if (G.screen === "title") drawTitle();
  else if (G.screen === "upgrade") drawUpgrade();
  else if (G.screen === "victory") drawEndScreen(true);
  else if (G.screen === "defeat") drawEndScreen(false);
  else { drawBackground(); drawBoard(); drawSidePanel(); drawTopBar(); }
  if (G.showHelp) drawHelp();
  requestAnimationFrame(frame);
}
if (SHOT) shotSetup();
window.__EMBERFALL__ = { G, startMission, endTurn, clickTile };
requestAnimationFrame(frame);
