// Emberfall Tactics hand-in (Node 22, standard library only).
// The game is the static site under game/ (canvas tactics, offline, keyboard+mouse).
// This program copies game/ and screenshots/ to /output (MAKEFUN_OUTPUT_DIR outside
// the grader) and writes dossier.json with the vendored make.fun library, which is
// the summary the judge reads alongside the screenshots.
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play locally with `node serve.ts`, then open http://localhost:8080.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps: dossier text budget, at most 4 screenshots of 256 KiB,
// and generous file/count/path limits for the static game tree.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  console.log('Emberfall Tactics handed in: game/, screenshots/ and dossier.json (' + dossier.length + ' bytes) in ' + out);
} catch (err) {
  if (err instanceof DossierError) {
    console.error('main.ts: no dossier.json written: ' + err.message);
    console.error('Check: 3-4 screenshots under 256 KiB each, game/index.html present, no file outside game/ referenced.');
    process.exitCode = 1;
  } else {
    throw err;
  }
}
