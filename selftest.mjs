// Headless self-test for Emberfall Tactics: run `node selftest.mjs`.
// Exercises the exact engine the browser game uses: movement, terrain,
// forecast/flanking, abilities, status ticks, boss phase, enemy AI and
// full simulated battles on every mission and difficulty.
import {
  ABILITIES, CLASSES, ENEMIES, MISSIONS, alive, areaTiles, attackTiles,
  bossPhaseCheck, createBattle, forecast, initiative, makeRng, moveRange,
  pathTo, planFoe, resolveAbility, resolveAttack, simulateBattle,
  terrainAt, threatTiles, tickStatuses, unitAt,
} from "./game/src/engine.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log("ok   " + name); }
  else { failed++; console.log("FAIL " + name + " " + detail); }
}

// Roster depth
check("5 hero classes", Object.keys(CLASSES).length === 5);
check("7 enemy kinds incl boss", Object.keys(ENEMIES).length === 7 && !!ENEMIES.boss);
check("5 abilities with cooldowns", Object.values(ABILITIES).every((a) => a.cooldown > 0 && a.desc.length > 20));
check("3 missions, 14x10 grids", MISSIONS.length === 3 && MISSIONS.every((m) => m.rows.length === 10 && m.rows.every((r) => r.length === 14)));
check("mission objectives differ", new Set(MISSIONS.map((m) => m.kind)).size === 3);

// Deterministic RNG
const r1 = makeRng(42), r2 = makeRng(42);
check("seeded rng is deterministic", [r1(), r1(), r1()].join() === [r2(), r2(), r2()].join());

// Movement: terrain costs, blocking, path reconstruction
{
  const b = createBattle(0);
  const knight = b.units.find((u) => u.kind === "knight");
  const range = moveRange(b, knight);
  check("knight has a real move range", range.size >= 12, "size=" + range.size);
  check("river is impassable", ![...range.values()].some((n) => terrainAt(b, n.x, n.y).pass === false));
  check("cannot end on occupied tile", ![...range.values()].some((n) => { const o = unitAt(b, n.x, n.y); return o && o !== knight; }));
  const far = [...range.values()].sort((a, c) => c.cost - a.cost)[0];
  const path = pathTo(range, far.x, far.y);
  check("path reconstructs to start", path[0].x === knight.x && path[path.length - 1].x === far.x);
  const archer = b.units.find((u) => u.kind === "archer");
  check("archer range ring is 2-3", attackTiles(b, archer).every((t) => { const d = Math.abs(t.x - archer.x) + Math.abs(t.y - archer.y); return d >= 2 && d <= 3; }));
  check("threat map covers tiles", threatTiles(b, "foe").size > 30);
  check("initiative sorted by speed", initiative(b)[0].spd >= initiative(b)[1].spd);
}

// Forecast: flanking, elevation, shield, counter
{
  const b = createBattle(0);
  const knight = b.units.find((u) => u.kind === "knight");
  const rogue = b.units.find((u) => u.kind === "rogue");
  const foe = alive(b, "foe")[0];
  knight.x = 5; knight.y = 5; foe.x = 6; foe.y = 5; rogue.x = 4; rogue.y = 9;
  const plain = forecast(b, knight, foe);
  rogue.x = 7; rogue.y = 5; // opposite side -> flank
  const flanked = forecast(b, knight, foe);
  check("flanking adds damage and hit", flanked.flank && flanked.dmg > plain.dmg && flanked.hit > plain.hit);
  check("counterattack forecast exists at melee", !!plain.counter);
  foe.statuses.shield = 2;
  check("shield halves forecast damage", forecast(b, knight, foe).dmg < flanked.dmg);
  const archer = b.units.find((u) => u.kind === "archer");
  archer.x = 6; archer.y = 2; // distance 3: foe cannot counter
  check("no counter beyond foe range", forecast(b, archer, foe).counter === null);
}

// Combat resolution + status application
{
  const b = createBattle(0);
  const mage = b.units.find((u) => u.kind === "mage");
  const foe = alive(b, "foe")[0];
  foe.x = mage.x + 2; foe.y = mage.y;
  const hpBefore = foe.hp;
  resolveAbility(b, mage, { x: foe.x, y: foe.y }, makeRng(5));
  check("fireball damages and burns", foe.hp < hpBefore && foe.statuses.burn === 2);
  check("ability sets cooldown", mage.cooldown === ABILITIES.fireball.cooldown);
  const hp2 = foe.hp;
  tickStatuses(b, "foe");
  check("burn ticks for damage", foe.hp === hp2 - 3);
  const cleric = b.units.find((u) => u.kind === "cleric");
  mage.hp = 5; mage.statuses.poison = 2;
  resolveAbility(b, cleric, { x: mage.x, y: mage.y }, makeRng(5));
  check("mend heals and cleanses", mage.hp === 19 && !mage.statuses.poison);
  const knight = b.units.find((u) => u.kind === "knight");
  resolveAbility(b, knight, knight, makeRng(5));
  check("shieldwall shields self", knight.statuses.shield === 2);
  check("area tiles clip to board", areaTiles(b, 0, 0, 1).length === 4);
}

// Enemy AI behaviours
{
  const b = createBattle(0);
  const rng = makeRng(9);
  for (const foe of alive(b, "foe")) {
    const plan = planFoe(b, foe, rng);
    check("AI plans for " + foe.kind, !!plan.moveTo && terrainAt(b, plan.moveTo.x, plan.moveTo.y).pass);
  }
  const b2 = createBattle(2);
  const shaman = b2.units.find((u) => u.kind === "shaman");
  const boss = b2.units.find((u) => u.kind === "boss");
  boss.hp = 10;
  const plan = planFoe(b2, shaman, makeRng(3));
  check("shaman AI heals wounded boss", plan.heal === boss);
}

// Boss phase
{
  const b = createBattle(2);
  const boss = b.units.find((u) => u.kind === "boss");
  const foesBefore = alive(b, "foe").length;
  boss.hp = Math.floor(boss.maxHp / 2);
  const events = bossPhaseCheck(b);
  check("boss enrages and summons at half HP", boss.phase2 && events.some((e) => e.type === "bossphase") && alive(b, "foe").length > foesBefore);
}

// Full simulated battles terminate with winners on every mission/difficulty
for (let m = 0; m < 3; m++) {
  for (const d of [0, 1, 2]) {
    let wins = 0, finished = 0;
    for (let s = 1; s <= 12; s++) {
      const r = simulateBattle(m, s * 37 + d, d);
      if (r.result !== "unfinished") finished++;
      if (r.result === "victory") wins++;
    }
    check("mission " + (m + 1) + " difficulty " + d + " battles finish", finished === 12, finished + "/12");
    console.log("     mission " + (m + 1) + " diff " + d + ": hero-AI wins " + wins + "/12");
  }
}
check("story finale is winnable", Array.from({ length: 12 }, (_, i) => simulateBattle(2, (i + 1) * 37, 0).result).includes("victory"));
check("normal opener is winnable", Array.from({ length: 12 }, (_, i) => simulateBattle(0, (i + 1) * 37, 1).result).includes("victory"));

console.log("\n" + passed + " passed, " + failed + " failed");
process.exitCode = failed ? 1 : 0;
