import { backupSqlite, parseBackupArgs } from "./backup-sqlite.mjs";

const args = parseBackupArgs(process.argv.slice(2));
const backup = await backupSqlite({ ...args, label: args.label || "predeploy" });
console.log(JSON.stringify(backup, null, 2));
