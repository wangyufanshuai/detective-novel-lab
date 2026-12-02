import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { backupSqlite } from "./backup-sqlite.mjs";

function args(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!["--database", "--url", "--out"].includes(key)) throw new Error(`Unknown option ${key}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    values[key.slice(2)] = value;
  }
  if (!values.database || !values.url) throw new Error("Usage: node scripts/release-preflight.mjs --database <path> --url <preview-url> [--out <backup-dir>]");
  return values;
}

async function step(name, fn) {
  try {
    const result = await fn();
    return { name, ok: true, ...result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`preflight step failed: ${name}: ${message}`);
  }
}

async function verifyBackup(backupPath) {
  const db = new Database(backupPath, { readonly: true, fileMustExist: true });
  try {
    assert.equal(db.pragma("quick_check", { simple: true }), "ok");
    return { quickCheck: "ok", bytes: fs.statSync(backupPath).size };
  } finally {
    db.close();
  }
}

function runSmoke(url, expectedBuild) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["scripts/run-production-smoke.mjs", "--url", url], {
      cwd: process.cwd(),
      env: { ...process.env, EXPECTED_SERVICE_BUILD_ID: expectedBuild },
      stdio: "inherit"
    });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error(`read-only smoke exited with ${code ?? "unknown status"}`)));
  });
}

export async function runReleasePreflight({ database, url, out } = {}) {
  const results = [];
  const backup = await step("backup", async () => {
    const receipt = await backupSqlite({ database, out: out || "outputs/backups", label: "release-preflight" });
    results.push({ name: "backup", ok: true, backupPath: receipt.backupPath, sha256: receipt.sha256, bytes: receipt.bytes });
    return receipt;
  });
  await step("backup-quick-check", async () => {
    const receipt = await verifyBackup(backup.backupPath);
    results.push({ name: "backup-quick-check", ok: true, ...receipt });
    return receipt;
  });
  const build = await step("build-artifacts", async () => {
    const buildId = fs.readFileSync(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
    assert.match(buildId, /^[a-z0-9_-]{6,128}$/i, "missing or invalid .next/BUILD_ID");
    for (const directory of [".next/server", ".next/static"]) assert(fs.existsSync(path.join(process.cwd(), directory)), `${directory} is missing`);
    const receipt = { buildId };
    results.push({ name: "build-artifacts", ok: true, ...receipt });
    return receipt;
  });
  await step("read-only-smoke", async () => {
    await runSmoke(url, build.buildId);
    results.push({ name: "read-only-smoke", ok: true, url });
  });
  return { schema: "riverbend-release-preflight.v1", ok: true, steps: results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(await runReleasePreflight(args(process.argv.slice(2))), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ schema: "riverbend-release-preflight.v1", ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
    process.exitCode = 1;
  }
}
