import { deflateSync, inflateSync } from "node:zlib";
import { deserialize, serialize } from "node:v8";
import type { PersistentTownRuntime } from "@/packages/engine/src/persistent-town";
import type { WorldState } from "@/packages/engine/src/world-types";

type RuntimeWorld = WorldState & { persistentRuntime?: PersistentTownRuntime };
const storage = "riverbend.deflate.v1";
export const RIVERBEND_SAVE_STORAGE_VERSION = storage;

/** The revision remains queryable by the existing SQLite CAS predicate. */
export function encodeRiverbendWorldSave(world: RuntimeWorld) {
  return JSON.stringify({
    storage,
    id: world.id,
    persistentRuntime: { commandRevision: world.persistentRuntime?.commandRevision ?? 0 },
    payload: deflateSync(serialize(world), { level: 1 }).toString("base64")
  });
}

export function decodeWorldSave(raw: string): RuntimeWorld {
  const stored = JSON.parse(raw) as RuntimeWorld | {
    storage: typeof storage;
    id: string;
    persistentRuntime: { commandRevision: number };
    payload: string;
  };
  if (!("storage" in stored) || stored.storage !== storage) return stored as RuntimeWorld;
  const world = deserialize(inflateSync(Buffer.from(stored.payload, "base64"))) as RuntimeWorld;
  if (world.id !== stored.id || (world.persistentRuntime?.commandRevision ?? 0) !== stored.persistentRuntime.commandRevision) {
    throw new Error("Riverbend world save does not match its storage metadata");
  }
  return world;
}
