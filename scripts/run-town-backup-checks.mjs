import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "riverbend-backup-"));
const sourcePath = path.join(dir, "source.db");
const writer = new Database(sourcePath);
try {
  writer.pragma("journal_mode = WAL");
  writer.pragma("wal_autocheckpoint = 0");
  writer.exec("create table notebook (record text); insert into notebook values ('in-wal');");
  assert(fs.statSync(sourcePath + "-wal").size > 0);
  writer.exec("begin immediate; insert into notebook values ('uncommitted');");

  const backup = JSON.parse(execFileSync(process.execPath, [
    "scripts/backup-town-db.mjs", "--database", sourcePath, "--out", dir
  ], { encoding: "utf8", timeout: 20_000 }));
  assert.equal(backup.quickCheck, "ok");
  assert.equal(backup.sha256, createHash("sha256").update(fs.readFileSync(backup.backupPath)).digest("hex"));
  assert.equal(fs.existsSync(backup.backupPath + "-wal"), false);
  const snapshot = new Database(backup.backupPath, { readonly: true, fileMustExist: true });
  try {
    assert.deepEqual(snapshot.prepare("select record from notebook").pluck().all(), ["in-wal"]);
  } finally { snapshot.close(); }
  console.log("SQLite backup retained committed WAL rows and excluded the open transaction");
} finally {
  writer.close();
  for (const entry of fs.readdirSync(dir)) fs.rmSync(path.join(dir, entry));
  fs.rmdirSync(dir);
}
