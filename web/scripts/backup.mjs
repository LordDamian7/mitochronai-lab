// A consistent copy of the lab database while the app keeps running (SQLite's online backup).
//   node scripts/backup.mjs [folder]     default: var/backups/db
// Keeps the newest 14 copies. To restore: stop the app, copy a backup over var/mitochronai.db, delete the -wal and -shm files, start.
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = process.env.MCL_DB_PATH ?? path.join(WEB, "var", "mitochronai.db");
const DIR = path.resolve(process.argv[2] ?? path.join(WEB, "var", "backups", "db"));
mkdirSync(DIR, { recursive: true });
const out = path.join(DIR, `mitochronai-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
const db = new DatabaseSync(SRC, { readOnly: true });
await backup(db, out);
db.close();
const check = new DatabaseSync(out, { readOnly: true });
const ok = check.prepare("PRAGMA integrity_check").get();
check.close();
for (const x of ["-wal", "-shm"]) rmSync(out + x, { force: true }); // left by the read-only check
if (Object.values(ok)[0] !== "ok") { console.error(`Backup ${out} failed its integrity check.`); process.exit(1); }
const old = readdirSync(DIR).filter((f) => /^mitochronai-.*\.db$/.test(f)).sort().slice(0, -14);
for (const f of old) for (const x of ["", "-wal", "-shm"]) rmSync(path.join(DIR, f + x), { force: true });
console.log(`Backup written and checked: ${out}`);
