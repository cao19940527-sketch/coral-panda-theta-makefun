// Sandbox entrypoint for predicted-options-all-week-01 (Node 22, stdlib only).
// Copies PREDICTED.json from the repository root (/bot) to /output/PREDICTED.json.
// The live bot (bot.mjs) runs outside the sandbox; no secrets are read here.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const SOURCE = join(BOT_DIR, 'PREDICTED.json');

if (!existsSync(SOURCE)) {
  console.error(`PREDICTED.json not found at ${SOURCE}`);
  process.exit(1);
}
mkdirSync(OUTPUT_DIR, { recursive: true });
try {
  copyFileSync(SOURCE, join(OUTPUT_DIR, 'PREDICTED.json'));
} catch (err) {
  console.error(`PREDICTED.json could not be copied from ${BOT_DIR}: ${(err as Error).message}`);
  process.exit(1);
}
