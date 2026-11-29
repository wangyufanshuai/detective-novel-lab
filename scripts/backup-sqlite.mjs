import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export function parseBackupArgs(argv) {
  const result = {};
  const keys = { "--database": "database", "--out": "out", "--output-dir": "out", "--label": "label" };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!Object.hasOwn(keys, item)) throw new Error(`Unknown backup option: ${item}`);
    const value = argv[index += 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${item}`);
    result[keys[item]] = value;
  }
  return result;
}

function databasePath(input = process.env.DATABASE_URL || "file:./data/mystery-town.db") {
  if (input === "file:./data/mystery-town.db" || input === "./data/mystery-town.db") {
    return path.join(process.cwd(), "data", "mystery-town.db");
  }
  const rawPath = input.startsWith("file:") ? input.slice(5) : input;
  return path.isAbsolute(rawPath) ? rawPath : path.join(process.cwd(), "data", path.basename(rawPath));
}

function safeLabel(input) {
  return (input || "manual").replace(/[^a-z0-9-]/gi, "-").toLowerCase().replace(/-+/g, "-").replace(/^-|-$/g, "") || "manual";
}

export async function backupSqlite(args = {}) {
  const sourcePath = databasePath(args.database);
  const outputDir = path.resolve(args.out || "outputs/backups");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(outputDir, `mystery-town-${safeLabel(args.label)}-${timestamp}.db`);
  fs.mkdirSync(outputDir, { recursive: true });
  const stagingDir = fs.mkdtempSync(path.join(outputDir, ".sqlite-"));
  const stagingPath = path.join(stagingDir, "snapshot.db");
  try {
    const db = new Database(sourcePath, { readonly: true, fileMustExist: true });
    try {
      await db.backup(stagingPath);
    } finally {
      db.close();
    }
    const verify = new Database(stagingPath, { fileMustExist: true });
    try {
      // The published snapshot must stand on its own without SQLite sidecars.
      const mode = verify.pragma("journal_mode = DELETE", { simple: true });
      if (mode !== "delete") throw new Error(`Unexpected snapshot journal mode: ${mode}`);
      const check = verify.pragma("quick_check", { simple: true });
      if (check !== "ok") throw new Error(`SQLite snapshot quick_check failed: ${check}`);
    } finally {
      verify.close();
    }
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(stagingPath)) hash.update(chunk);
    fs.copyFileSync(stagingPath, backupPath, fs.constants.COPYFILE_EXCL);
    return { ok: true, sourcePath, backupPath, bytes: fs.statSync(backupPath).size, sha256: hash.digest("hex"), quickCheck: "ok", createdAt: new Date().toISOString() };
  } finally {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(stagingPath + suffix, { force: true });
    fs.rmdirSync(stagingDir);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await backupSqlite(parseBackupArgs(process.argv.slice(2))), null, 2));
}
