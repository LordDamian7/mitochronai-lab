// Deletes the demo database so the app re-seeds it from the fictional dataset on its next start.
// Refuses to run unless MCL_DEMO=1, so it can never wipe a real lab's records. Run only while the app is stopped.
import { rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.MCL_DEMO !== "1") { console.error("Refused: MCL_DEMO is not 1. This script only resets the public demo."); process.exit(1); }
const VAR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "var");
for (const f of ["mitochronai.db", "mitochronai.db-wal", "mitochronai.db-shm"]) {
  const p = path.join(VAR, f);
  if (existsSync(p)) rmSync(p);
}
console.log(`Demo database cleared at ${new Date().toISOString()}; the app re-seeds it on start.`);
