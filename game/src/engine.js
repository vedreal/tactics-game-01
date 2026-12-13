// Emberfall Tactics - pure tactics engine (no DOM). Shared by the browser game
// and the headless self-test, so every rule the player sees is the rule tested here.

// Deterministic seeded RNG (mulberry32). Shot mode and tests rely on exact streams.
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function rng() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const key = (x, y) => x + "," + y;

// Terrain: move cost to enter, defense (damage shaved), evade (hit% removed),
// height for elevation bonuses, passable flag, display data for the renderer.
export const TERRAIN = {
  ".": { name: "Meadow", cost: 1, def: 0, evade: 0, height: 0, pass: true, colors: ["#5d8a4a", "#527c40"] },
  f: { name: "Emberwood", cost: 2, def: 2, evade: 15, height: 0, pass: true, colors: ["#3c6b3a", "#335e33"] },
  h: { name: "High Hill", cost: 2, def: 1, evade: 10, height: 1, pass: true, colors: ["#9a8a5c", "#8a7a50"] },
  r: { name: "Ruins", cost: 2, def: 3, evade: 20, height: 0, pass: true, colors: ["#7d7a72", "#6d6a63"] },
  "~": { name: "River", cost: 99, def: 0, evade: 0, height: 0, pass: false, colors: ["#2e6f9e", "#2a6390"] },
  b: { name: "Stone Bridge", cost: 1, def: 0, evade: 0, height: 0, pass: true, colors: ["#8d8577", "#7d7567"] },
  s: { name: "Ward Shrine", cost: 1, def: 2, evade: 10, height: 1, pass: true, colors: ["#b8a06a", "#a8905c"] },
  "#": { name: "Basalt Wall", cost: 99, def: 0, evade: 0, height: 2, pass: false, colors: ["#4a4550", "#3e3a44"] },
  L: { name: "Lava Flow", cost: 99, def: 0, evade: 0, height: 0, pass: false, colors: ["#c7511f", "#a83f16"] },
  a: { name: "Ashfield", cost: 1, def: 0, evade: 5, height: 0, pass: true, colors: ["#6e6259", "#60554d"] },
};

// Five hero classes. ability: id resolved in ABILITIES. range [min,max].
export const CLASSES = {
  knight: { name: "Knight", title: "Oathbound Blade", hp: 40, atk: 12, def: 6, mov: 4, range: [1, 1], hit: 88, crit: 10, spd: 5, ability: "shieldwall", color: "#3f7fbf", accent: "#ffd166", weapon: "sword" },
  archer: { name: "Archer", title: "Thornwood Scout", hp: 28, atk: 11, def: 3, mov: 5, range: [2, 3], hit: 90, crit: 15, spd: 8, ability: "volley", color: "#4fae62", accent: "#e8f5c8", weapon: "bow" },
  mage: { name: "Pyromancer", title: "Ember Adept", hp: 26, atk: 14, def: 1, mov: 4, range: [1, 2], hit: 85, crit: 12, spd: 6, ability: "fireball", color: "#b04a8a", accent: "#ffb347", weapon: "staff" },
  cleric: { name: "Cleric", title: "Dawn Keeper", hp: 30, atk: 8, def: 4, mov: 4, range: [1, 2], hit: 86, crit: 5, spd: 6, ability: "mend", color: "#e8e3d3", accent: "#f2c94c", weapon: "mace" },
  rogue: { name: "Rogue", title: "Umbral Dancer", hp: 29, atk: 11, def: 3, mov: 6, range: [1, 1], hit: 92, crit: 25, spd: 10, ability: "dash", color: "#5a4a8a", accent: "#7fe7d2", weapon: "dagger" },
};

// Enemy kinds: behavior drives the AI (chase / skirmish / support / brute / boss).
export const ENEMIES = {
  marauder: { name: "Ash Marauder", hp: 24, atk: 9, def: 3, mov: 4, range: [1, 1], hit: 84, crit: 8, spd: 5, behavior: "chase", color: "#a83a32", accent: "#2b2b33", weapon: "axe" },
  crossbow: { name: "Cinder Crossbow", hp: 20, atk: 10, def: 1, mov: 4, range: [2, 3], hit: 87, crit: 10, spd: 6, behavior: "skirmish", color: "#8a5a2e", accent: "#e0d6c2", weapon: "bow" },
  cultist: { name: "Ember Cultist", hp: 19, atk: 10, def: 1, mov: 4, range: [1, 2], hit: 84, crit: 10, spd: 6, behavior: "skirmish", color: "#7a2e4f", accent: "#ff8c42", weapon: "staff", status: "burn" },
  shaman: { name: "War Shaman", hp: 22, atk: 8, def: 2, mov: 4, range: [1, 2], hit: 85, crit: 5, spd: 6, behavior: "support", color: "#3f7a6b", accent: "#d8f3dc", weapon: "staff" },
  brute: { name: "Basalt Brute", hp: 40, atk: 13, def: 5, mov: 3, range: [1, 1], hit: 80, crit: 10, spd: 3, behavior: "brute", color: "#6b4a8a", accent: "#ffd166", weapon: "club" },
  warg: { name: "Ember Warg", hp: 19, atk: 10, def: 1, mov: 6, range: [1, 1], hit: 90, crit: 15, spd: 11, behavior: "chase", color: "#7a4a3a", accent: "#ffb347", weapon: "fangs" },
  boss: { name: "Vulkhar, Ashen Tyrant", hp: 62, atk: 14, def: 5, mov: 4, range: [1, 2], hit: 88, crit: 15, spd: 7, behavior: "boss", color: "#8a1f1f", accent: "#ffcf5c", weapon: "greatsword" },
};

export const ABILITIES = {
  shieldwall: { name: "Shieldwall", icon: "SH", cooldown: 3, desc: "Gain Shield (halves next hits) and +3 DEF until next turn; adjacent allies gain Shield.", target: "self" },
  volley: { name: "Thorn Volley", icon: "VO", cooldown: 3, desc: "Rain arrows on a 3x3 area at range 2-4: 70% ATK to every enemy inside.", target: "area", range: [2, 4], radius: 1 },
  fireball: { name: "Emberfall", icon: "FB", cooldown: 3, desc: "Hurl a fireball at range 1-3: full ATK in a 3x3 blast and Burning.", target: "area", range: [1, 3], radius: 1 },
  mend: { name: "Dawn Mend", icon: "HE", cooldown: 2, desc: "Restore 14 HP to an ally at range 0-3 and cleanse status effects.", target: "ally", range: [0, 3] },
  dash: { name: "Umbral Dash", icon: "DA", cooldown: 2, desc: "Dash up to 3 extra tiles, then strike: next attack gains +6 ATK and guaranteed crit from behind.", target: "dash" },
};

export const STATUS = {
  burn: { name: "Burning", icon: "B", color: "#ff8c42", tick: 3 },
  poison: { name: "Poisoned", icon: "P", color: "#8ee06a", tick: 2 },
  stun: { name: "Stunned", icon: "S", color: "#ffe066", tick: 0 },
  shield: { name: "Shielded", icon: "+", color: "#7fd4ff", tick: 0 },
};

const HERO_NAMES = { knight: "Ser Aldric", archer: "Wren", mage: "Sable", cleric: "Mother Lian", rogue: "Kit" };

// Three campaign missions. Rows are terrain glyphs; units placed by [kind,x,y].
export const MISSIONS = [
  {
    id: 0, name: "Mission I - The Burning Ford", objective: "Rout the raiders: defeat every enemy.", kind: "rout",
    reward: 120, intro: "Raiders torch the ford villages. Hold the bridge, use the Emberwood, strike from the hill.",
    rows: [
      "....ff....hh..",
      ".ff....~~..h..",
      "....r..~~.....",
      "..f....bb..ff.",
      ".....f.bb..r..",
      ".hh....~~.....",
      ".h...r.~~..ff.",
      "....ff.~~.....",
      "..f....~~..hh.",
      ".......~~.....",
    ],
    heroes: [["knight", 3, 4], ["archer", 2, 3], ["mage", 2, 5], ["cleric", 1, 4], ["rogue", 3, 6]],
    foes: [["marauder", 9, 3], ["marauder", 10, 5], ["crossbow", 11, 2], ["warg", 9, 6], ["cultist", 11, 6], ["marauder", 8, 4], ["crossbow", 12, 4]],
  },
  {
    id: 1, name: "Mission II - Shrine of the Ward", objective: "Defend the Ward Shrine for 6 turns (or rout the attackers).", kind: "defend", turns: 6,
    reward: 180, intro: "Cultists come to break the ward. The shrine must stand when the sixth dawn bell rings.",
    rows: [
      "ff....rr....ff",
      "f...h....h...f",
      "....##ss##....",
      "..r.#....#.r..",
      "....#.ss.#....",
      ".ff......ff...",
      "....r..r......",
      "..h......h....",
      ".f...ff....f..",
      "......rr......",
    ],
    heroes: [["knight", 6, 5], ["archer", 5, 4], ["mage", 8, 4], ["cleric", 7, 5], ["rogue", 6, 6]],
    foes: [["marauder", 1, 1], ["warg", 12, 1], ["cultist", 6, 0], ["crossbow", 1, 8], ["shaman", 12, 8], ["brute", 6, 8], ["marauder", 12, 5], ["cultist", 1, 5]],
    shrine: [[6, 2], [7, 2], [6, 4], [7, 4]],
  },
  {
    id: 2, name: "Mission III - Throne of Cinders", objective: "Defeat Vulkhar, the Ashen Tyrant.", kind: "boss",
    reward: 300, intro: "Vulkhar waits beyond the lava. At half strength he enrages and calls wargs; break him before the mountain breaks you.",
    rows: [
      "aa..LL....LL..",
      ".a..LL.aa.LL.a",
      "..r.....aa....",
      ".aa..##..##.aa",
      "....a....a....",
      "..f..LLLL..f..",
      ".....bbbb.....",
      ".aa...bb...aa.",
      "..r...aa...r..",
      "aa....aa....aa",
    ],
    heroes: [["knight", 6, 8], ["archer", 5, 9], ["mage", 8, 9], ["cleric", 7, 8], ["rogue", 4, 8]],
    foes: [["boss", 7, 2], ["cultist", 4, 2], ["cultist", 10, 2], ["brute", 6, 4], ["crossbow", 3, 4], ["crossbow", 11, 4], ["shaman", 7, 1]],
  },
];

let uid = 1;
export function makeUnit(kind, side, x, y, mods = {}) {
  const base = side === "hero" ? CLASSES[kind] : ENEMIES[kind];
  const hpBonus = mods.hp || 0;
  return {
    id: uid++, kind, side, x, y,
    name: side === "hero" ? HERO_NAMES[kind] : base.name,
    className: base.name, title: base.title || base.name,
    maxHp: base.hp + hpBonus, hp: base.hp + hpBonus,
    atk: base.atk + (mods.atk || 0), def: base.def + (mods.def || 0),
    mov: base.mov, range: base.range.slice(), hit: base.hit, crit: base.crit, spd: base.spd,
    ability: base.ability || null, behavior: base.behavior || null, statusOnHit: base.status || null,
    color: base.color, accent: base.accent, weapon: base.weapon,
    ap: 2, moved: false, acted: false, cooldown: 0, statuses: {}, facing: side === "hero" ? 1 : -1,
    level: mods.level || 1, xp: 0, phase2: false, dashBuff: false, alive: true,
  };
}

export function createBattle(missionIdx, opts = {}) {
  const m = MISSIONS[missionIdx];
  const difficulty = opts.difficulty ?? 1; // 0 story, 1 normal, 2 hard
  const foeScale = [0.8, 1, 1.2][difficulty];
  const grid = m.rows.map((r) => r.split(""));
  const units = [];
  for (const [kind, x, y] of m.heroes) units.push(makeUnit(kind, "hero", x, y, (opts.mods || {})[kind] || {}));
  for (const [kind, x, y] of m.foes) {
    const u = makeUnit(kind, "foe", x, y);
    u.maxHp = Math.round(u.maxHp * foeScale); u.hp = u.maxHp;
    if (difficulty === 2) u.atk += 2;
    if (difficulty === 0) u.atk = Math.max(4, u.atk - 2);
    units.push(u);
  }
  return {
    mission: m, missionIdx, grid, w: grid[0].length, h: grid.length, units,
    turn: 1, phase: "hero", difficulty, shrineHp: 40, over: null,
    stats: { dealt: 0, taken: 0, kills: 0, heals: 0, crits: 0, turns: 1 },
    log: [],
  };
}

export const terrainAt = (b, x, y) => TERRAIN[b.grid[y][x]];
export const unitAt = (b, x, y) => b.units.find((u) => u.alive && u.x === x && u.y === y) || null;
export const alive = (b, side) => b.units.filter((u) => u.alive && u.side === side);

// Dijkstra movement: returns Map key-> {x,y,cost,prev}. Foes block, allies pass-through.
export function moveRange(b, unit, budget = unit.mov) {
  const seen = new Map([[key(unit.x, unit.y), { x: unit.x, y: unit.y, cost: 0, prev: null }]]);
  const open = [{ x: unit.x, y: unit.y, cost: 0 }];
  while (open.length) {
    open.sort((p, q) => p.cost - q.cost);
    const cur = open.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = cur.x + dx, y = cur.y + dy;
      if (x < 0 || y < 0 || x >= b.w || y >= b.h) continue;
      const t = terrainAt(b, x, y);
      if (!t.pass) continue;
      const occ = unitAt(b, x, y);
      if (occ && occ.side !== unit.side) continue;
      const cost = cur.cost + t.cost;
      if (cost > budget) continue;
      const k = key(x, y);
      if (!seen.has(k) || seen.get(k).cost > cost) {
        seen.set(k, { x, y, cost, prev: key(cur.x, cur.y) });
        open.push({ x, y, cost });
      }
    }
  }
  // Cannot end on an occupied tile (other than own start).
  for (const [k, v] of [...seen]) {
    const occ = unitAt(b, v.x, v.y);
    if (occ && occ !== unit) seen.delete(k);
  }
  return seen;
}

export function pathTo(range, x, y) {
  const path = [];
  let k = key(x, y);
  while (k && range.has(k)) { const n = range.get(k); path.unshift({ x: n.x, y: n.y }); k = n.prev; }
  return path;
}

// Tiles attackable from a position (range ring, ignoring line of sight by design).
export function attackTiles(b, unit, from = unit) {
  const tiles = [];
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
    const d = Math.abs(x - from.x) + Math.abs(y - from.y);
    if (d >= unit.range[0] && d <= unit.range[1]) tiles.push({ x, y });
  }
  return tiles;
}

// Threat union: every tile any foe could strike next phase (move + range).
export function threatTiles(b, side) {
  const set = new Set();
  for (const u of alive(b, side)) {
    for (const node of moveRange(b, u).values())
      for (const t of attackTiles(b, u, node)) set.add(key(t.x, t.y));
  }
  return set;
}

// Flanking: an ally of the attacker stands on the opposite side of the defender.
export function isFlanked(b, attacker, defender) {
  const dx = Math.sign(defender.x - attacker.x), dy = Math.sign(defender.y - attacker.y);
  if (dx === 0 && dy === 0) return false;
  const behind = unitAt(b, defender.x + dx, defender.y + dy);
  return !!(behind && behind.side === attacker.side && behind !== attacker);
}

// Full combat forecast, shown in the UI and used verbatim by resolution.
export function forecast(b, attacker, defender) {
  const dt = terrainAt(b, defender.x, defender.y);
  const at = terrainAt(b, attacker.x, attacker.y);
  const flank = isFlanked(b, attacker, defender);
  const elev = at.height - dt.height;
  const shielded = (defender.statuses.shield || 0) > 0;
  let atk = attacker.atk + (attacker.dashBuff ? 6 : 0) + (flank ? 4 : 0) + Math.max(0, elev) * 2;
  let dmg = Math.max(1, atk - defender.def - dt.def);
  if (shielded) dmg = Math.max(1, Math.floor(dmg / 2));
  const hit = clamp(attacker.hit - dt.evade + (flank ? 15 : 0) + elev * 8, 35, 100);
  const crit = clamp(attacker.crit + (flank ? 20 : 0) + (attacker.dashBuff && flank ? 60 : 0), 0, 100);
  const dist = manhattan(attacker, defender);
  const canCounter = defender.alive && dist >= defender.range[0] && dist <= defender.range[1] && !(defender.statuses.stun > 0);
  let counter = null;
  if (canCounter) {
    let cd = Math.max(1, defender.atk - attacker.def - at.def);
    if ((attacker.statuses.shield || 0) > 0) cd = Math.max(1, Math.floor(cd / 2));
    counter = { dmg: cd, hit: clamp(defender.hit - at.evade - elev * 8, 35, 100) };
  }
  return { dmg, hit, crit, flank, elev, shielded, counter, kills: dmg >= defender.hp };
}

function applyDamage(b, target, amount, events, source) {
  target.hp = Math.max(0, target.hp - amount);
  if (source && source.side === "hero") b.stats.dealt += amount;
  if (target.side === "hero") b.stats.taken += amount;
  events.push({ type: "damage", unit: target, amount, x: target.x, y: target.y });
  if (target.hp <= 0 && target.alive) {
    target.alive = false;
    events.push({ type: "death", unit: target, x: target.x, y: target.y });
    if (target.side === "foe") b.stats.kills++;
    if (source) { source.xp += target.kind === "boss" ? 60 : 18; }
  }
}

// Resolve one attack (+ possible counter). rng injected for determinism.
export function resolveAttack(b, attacker, defender, rng) {
  const events = [];
  const f = forecast(b, attacker, defender);
  const roll = rng() * 100;
  if (roll > f.hit) {
    events.push({ type: "miss", unit: defender, x: defender.x, y: defender.y, text: "MISS" });
  } else {
    const crit = rng() * 100 < f.crit;
    const dmg = crit ? Math.round(f.dmg * 1.6) : f.dmg;
    if (crit && attacker.side === "hero") b.stats.crits++;
    events.push({ type: "hit", unit: defender, crit, flank: f.flank, x: defender.x, y: defender.y });
    applyDamage(b, defender, dmg, events, attacker);
    if (defender.alive && attacker.statusOnHit && rng() < 0.55) {
      defender.statuses[attacker.statusOnHit] = 2;
      events.push({ type: "status", unit: defender, status: attacker.statusOnHit, x: defender.x, y: defender.y });
    }
    if (attacker.kind === "rogue" && f.flank && defender.alive) defender.statuses.poison = 2;
  }
  attacker.dashBuff = false;
  if (defender.alive && f.counter && attacker.alive) {
    if (rng() * 100 <= f.counter.hit) {
      events.push({ type: "counter", unit: attacker, x: attacker.x, y: attacker.y });
      applyDamage(b, attacker, f.counter.dmg, events, defender);
    } else events.push({ type: "miss", unit: attacker, x: attacker.x, y: attacker.y, text: "MISS" });
  }
  checkEnd(b, events);
  return events;
}

export function areaTiles(b, cx, cy, radius) {
  const tiles = [];
  for (let y = cy - radius; y <= cy + radius; y++)
    for (let x = cx - radius; x <= cx + radius; x++)
      if (x >= 0 && y >= 0 && x < b.w && y < b.h) tiles.push({ x, y });
  return tiles;
}

// Ability resolution. target = {x,y}. Returns events; caller spends the action.
export function resolveAbility(b, unit, target, rng) {
  const events = [];
  const ab = ABILITIES[unit.ability];
  unit.cooldown = ab.cooldown;
  if (unit.ability === "shieldwall") {
    unit.statuses.shield = 2; unit.def += 0; // shield halves damage; visual + log carry the rest
    for (const u of alive(b, unit.side)) if (manhattan(u, unit) === 1) u.statuses.shield = 2;
    events.push({ type: "buff", unit, text: "SHIELDWALL", x: unit.x, y: unit.y });
  } else if (unit.ability === "mend") {
    const ally = unitAt(b, target.x, target.y);
    if (ally) {
      const healed = Math.min(14, ally.maxHp - ally.hp);
      ally.hp += healed; ally.statuses = {};
      b.stats.heals += healed;
      events.push({ type: "heal", unit: ally, amount: healed, x: ally.x, y: ally.y });
    }
  } else if (unit.ability === "fireball" || unit.ability === "volley") {
    const mult = unit.ability === "fireball" ? 1 : 0.7;
    events.push({ type: "blast", x: target.x, y: target.y, kind: unit.ability });
    for (const t of areaTiles(b, target.x, target.y, ab.radius)) {
      const victim = unitAt(b, t.x, t.y);
      if (victim && victim.side !== unit.side) {
        const dmg = Math.max(1, Math.round(unit.atk * mult) - Math.floor(victim.def / 2));
        applyDamage(b, victim, dmg, events, unit);
        if (victim.alive && unit.ability === "fireball") victim.statuses.burn = 2;
        if (victim.alive && unit.ability === "volley" && rng() < 0.3) victim.statuses.stun = 1;
      }
    }
  } else if (unit.ability === "dash") {
    unit.dashBuff = true;
    events.push({ type: "buff", unit, text: "DASH +6 ATK", x: unit.x, y: unit.y });
  }
  checkEnd(b, events);
  return events;
}

export function tickStatuses(b, side) {
  const events = [];
  for (const u of alive(b, side)) {
    for (const [name, turns] of Object.entries(u.statuses)) {
      if (turns <= 0) continue;
      const tick = STATUS[name].tick;
      if (tick > 0) applyDamage(b, u, tick, events, null);
      u.statuses[name] = turns - 1;
      if (u.statuses[name] <= 0) delete u.statuses[name];
    }
    if (u.cooldown > 0) u.cooldown--;
  }
  checkEnd(b, events);
  return events;
}

export function checkEnd(b, events = []) {
  if (b.over) return b.over;
  const heroes = alive(b, "hero").length, foes = alive(b, "foe").length;
  const boss = b.units.find((u) => u.kind === "boss");
  if (heroes === 0) b.over = "defeat";
  else if (b.mission.kind === "boss" && boss && !boss.alive) b.over = "victory";
  else if (foes === 0) b.over = "victory";
  else if (b.mission.kind === "defend" && b.shrineHp <= 0) b.over = "defeat";
  else if (b.mission.kind === "defend" && b.turn > b.mission.turns) b.over = "victory";
  if (b.over) events.push({ type: "end", result: b.over });
  return b.over;
}

// Boss phase change at half HP: enrage + summon. Returns events.
export function bossPhaseCheck(b) {
  const events = [];
  const boss = b.units.find((u) => u.kind === "boss" && u.alive);
  if (boss && !boss.phase2 && boss.hp <= boss.maxHp / 2) {
    boss.phase2 = true; boss.atk += 4; boss.mov += 1; boss.crit += 10;
    events.push({ type: "bossphase", unit: boss, text: "VULKHAR ENRAGES!", x: boss.x, y: boss.y });
    let summoned = 0;
    for (let r = 1; r <= 3 && summoned < 2; r++) {
      for (let y = boss.y - r; y <= boss.y + r && summoned < 2; y++) {
        for (let x = boss.x - r; x <= boss.x + r && summoned < 2; x++) {
          if (Math.max(Math.abs(x - boss.x), Math.abs(y - boss.y)) !== r) continue;
          if (x >= 0 && y >= 0 && x < b.w && y < b.h && terrainAt(b, x, y).pass && !unitAt(b, x, y)) {
            const w = makeUnit("warg", "foe", x, y);
            b.units.push(w);
            events.push({ type: "summon", unit: w, x, y });
            summoned++;
          }
        }
      }
    }
  }
  return events;
}

// ---- Enemy AI ------------------------------------------------------------
// Score a destination tile for a foe: prefer striking, cover, high ground,
// and (for skirmishers/support) keeping preferred distance from heroes.
function tileScore(b, foe, node, heroes) {
  const t = terrainAt(b, node.x, node.y);
  let score = t.def * 2 + t.evade * 0.12 + t.height * 3 - node.cost * 0.4;
  const nearest = Math.min(...heroes.map((h) => Math.abs(h.x - node.x) + Math.abs(h.y - node.y)));
  if (foe.behavior === "skirmish" || foe.behavior === "support") {
    score -= Math.abs(nearest - 3) * 2.2; // hold at bow/staff distance
    if (nearest <= 1) score -= 8;
  } else {
    score -= nearest * 1.6; // close the distance
  }
  return score;
}

// Plan one foe's activation: optional move, then attack/heal/shrine strike.
// Pure planning; the caller animates and applies via applyPlan.
export function planFoe(b, foe, rng) {
  if (foe.statuses.stun > 0) return { foe, stunned: true };
  const heroes = alive(b, "hero");
  if (!heroes.length) return { foe };
  // Support: heal the most wounded ally in reach instead of attacking.
  if (foe.behavior === "support") {
    const wounded = alive(b, "foe").filter((u) => u.hp < u.maxHp * 0.65).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp)[0];
    if (wounded && wounded !== foe) {
      const range = moveRange(b, foe);
      let best = null;
      for (const node of range.values()) {
        const d = Math.abs(node.x - wounded.x) + Math.abs(node.y - wounded.y);
        if (d <= 3 && (!best || node.cost < best.cost)) best = node;
      }
      if (best) return { foe, moveTo: { x: best.x, y: best.y }, heal: wounded };
    }
  }
  const range = moveRange(b, foe);
  let best = null;
  for (const node of range.values()) {
    // Best target reachable from this node.
    let target = null, targetScore = -Infinity;
    for (const h of heroes) {
      const d = Math.abs(node.x - h.x) + Math.abs(node.y - h.y);
      if (d >= foe.range[0] && d <= foe.range[1]) {
        const ghost = { ...foe, x: node.x, y: node.y };
        const f = forecast(b, ghost, h);
        // Value expected damage, kills, and hitting the fragile back line.
        let s = (f.dmg * f.hit) / 10 + (f.kills ? 40 : 0) + (h.maxHp - h.hp) * 0.25 - h.def;
        if (h.kind === "cleric" || h.kind === "mage") s += 4;
        if (s > targetScore) { targetScore = s; target = h; }
      }
    }
    // Defend mission: foes adjacent to shrine tiles may smash the ward.
    let shrineStrike = false;
    if (b.mission.kind === "defend" && !target) {
      shrineStrike = (b.mission.shrine || []).some(([sx, sy]) => Math.abs(node.x - sx) + Math.abs(node.y - sy) <= foe.range[1]);
    }
    const score = tileScore(b, foe, node, heroes) + (target ? 30 + targetScore : 0) + (shrineStrike ? 26 : 0) + rng() * 0.6;
    if (!best || score > best.score) best = { score, node, target, shrineStrike };
  }
  return { foe, moveTo: { x: best.node.x, y: best.node.y }, target: best.target, shrineStrike: best.shrineStrike && !best.target };
}

export function applyPlan(b, plan, rng) {
  const events = [];
  const foe = plan.foe;
  if (!foe.alive) return events;
  if (plan.stunned) { events.push({ type: "buff", unit: foe, text: "STUNNED", x: foe.x, y: foe.y }); return events; }
  if (plan.moveTo && (plan.moveTo.x !== foe.x || plan.moveTo.y !== foe.y)) {
    const range = moveRange(b, foe);
    events.push({ type: "move", unit: foe, path: pathTo(range, plan.moveTo.x, plan.moveTo.y), from: { x: foe.x, y: foe.y }, to: plan.moveTo });
    foe.x = plan.moveTo.x; foe.y = plan.moveTo.y;
  }
  if (plan.heal && plan.heal.alive) {
    const healed = Math.min(12, plan.heal.maxHp - plan.heal.hp);
    plan.heal.hp += healed;
    events.push({ type: "heal", unit: plan.heal, amount: healed, x: plan.heal.x, y: plan.heal.y });
  } else if (plan.target && plan.target.alive) {
    events.push(...resolveAttack(b, foe, plan.target, rng));
  } else if (plan.shrineStrike) {
    b.shrineHp = Math.max(0, b.shrineHp - foe.atk);
    events.push({ type: "shrine", amount: foe.atk, text: "SHRINE -" + foe.atk });
    checkEnd(b, events);
  }
  events.push(...bossPhaseCheck(b));
  return events;
}

// Initiative order for the turn bar: speed-sorted living units.
export function initiative(b) {
  return b.units.filter((u) => u.alive).slice().sort((p, q) => q.spd - p.spd || p.id - q.id);
}

// Headless full-battle simulation used by the self-test (heroes use foe AI logic
// mirrored: nearest target, best tile). Proves battles terminate with a winner.
export function simulateBattle(missionIdx, seed, difficulty = 1) {
  const rng = makeRng(seed);
  const b = createBattle(missionIdx, { difficulty });
  let guard = 0;
  while (!b.over && guard++ < 60) {
    for (const hero of alive(b, "hero")) {
      if (b.over) break;
      if (hero.statuses.stun > 0) continue;
      if (hero.kind === "cleric") {
        const wounded = alive(b, "hero").filter((u) => u.hp < u.maxHp * 0.6)[0];
        if (wounded && hero.cooldown === 0) { resolveAbility(b, hero, wounded, rng); continue; }
      }
      if (hero.ability === "fireball" && hero.cooldown === 0) {
        const cluster = alive(b, "foe").find((f) => manhattan(hero, f) <= 3 && alive(b, "foe").filter((g) => Math.abs(g.x - f.x) <= 1 && Math.abs(g.y - f.y) <= 1).length >= 2);
        if (cluster) { resolveAbility(b, hero, cluster, rng); continue; }
      }
      const foes = alive(b, "foe");
      if (!foes.length) break;
      const range = moveRange(b, hero);
      let best = null;
      for (const node of range.values()) {
        for (const f of foes) {
          const d = Math.abs(node.x - f.x) + Math.abs(node.y - f.y);
          if (d >= hero.range[0] && d <= hero.range[1]) {
            const fc = forecast(b, { ...hero, x: node.x, y: node.y }, f);
            const s = fc.dmg * fc.hit + (fc.kills ? 4000 : 0);
            if (!best || s > best.s) best = { s, node, target: f };
          }
        }
      }
      if (best) {
        hero.x = best.node.x; hero.y = best.node.y;
        resolveAttack(b, hero, best.target, rng);
      } else {
        // Advance toward nearest foe.
        let nodeBest = null, nd = Infinity;
        for (const node of range.values()) {
          const d = Math.min(...foes.map((f) => Math.abs(node.x - f.x) + Math.abs(node.y - f.y)));
          if (d < nd) { nd = d; nodeBest = node; }
        }
        if (nodeBest) { hero.x = nodeBest.x; hero.y = nodeBest.y; }
      }
      bossPhaseCheck(b);
    }
    if (b.over) break;
    tickStatuses(b, "foe");
    for (const foe of alive(b, "foe")) {
      if (b.over) break;
      applyPlan(b, planFoe(b, foe, rng), rng);
    }
    tickStatuses(b, "hero");
    b.turn++; b.stats.turns = b.turn;
    checkEnd(b);
  }
  return { result: b.over || "unfinished", turns: b.turn, heroesLeft: alive(b, "hero").length, foesLeft: alive(b, "foe").length, stats: b.stats };
}
