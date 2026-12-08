import { advancePersistentTownTick } from "@/packages/engine/src/persistent-town";
import { TOWN_PLAY_TICK_POLICY } from "@/packages/engine/src/town-exploration";
import { controlDatabase, controlRevisionConflict, ControlRoomError, incrementControlRevision, readControlReceipt, saveControlReceipt, withControlSession, type ControlCredentials, type ControlWorld } from "./control-room-store";
import { projectControl } from "./control-room-projection";
import { worldRepository } from "./repository";
import { advanceControlM2a } from "./control-room-m2a";
import { advanceControlM2b } from "./control-room-m2b";

type Advance = { command: "advance"; actionId: string; minutes: 15 | 60 | 240; expectedWorldRevision: number; expectedSessionRevision?: number };
type Observation = ReturnType<typeof projectControl>;
const isRevision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export function parseAdvance(actionId: string, body: Record<string, unknown>): Advance {
  const { minutes, expectedWorldRevision, expectedSessionRevision } = body;
  if (minutes !== 15 && minutes !== 60 && minutes !== 240) throw new ControlRoomError("BAD_ADVANCE", "请选择 15、60 或 240 分钟。", 400);
  if (!isRevision(expectedWorldRevision) || (expectedSessionRevision !== undefined && !isRevision(expectedSessionRevision)) ||
      Object.keys(body).some(key => !["command", "actionId", "minutes", "expectedWorldRevision", "expectedSessionRevision"].includes(key))) {
    throw new ControlRoomError("BAD_COMMAND", "请重新载入控制室后再推进。", 400);
  }
  return { command: "advance", actionId, minutes, expectedWorldRevision, expectedSessionRevision };
}

export function advanceControl(credentials: ControlCredentials, command: Advance) {
  const fingerprint = JSON.stringify(command);
  const checkRevision = (world: ControlWorld, sessionRevision: number) => {
    if ((world.persistentRuntime.commandRevision ?? 0) !== command.expectedWorldRevision ||
        (command.expectedSessionRevision !== undefined && command.expectedSessionRevision !== sessionRevision)) {
      throw controlRevisionConflict();
    }
  };
  const prepared = controlDatabase().transaction(() => withControlSession(credentials, owned => {
    const replay = readControlReceipt<Observation>(owned, command.actionId, fingerprint);
    if (replay) return { replay };
    checkRevision(owned.world, owned.row.revision);
    // Resident life validates the provenance of earlier social decisions.
    const events = worldRepository.getEvents(owned.world.id)
      .filter(event => !event.tags.includes("riverbend-authored-history"));
    return { world: owned.world, events };
  }))();
  if (prepared.replay) return { data: prepared.replay, replayed: true };

  const { world, events } = prepared;
  const runtime = world.persistentRuntime;
  const left = runtime.maxTicks - runtime.tick;
  if (left <= 0) throw new ControlRoomError("DAY_COMPLETE", "河湾的模拟日程已经结束。");
  const requestedSteps = command.minutes / runtime.tickIntervalMinutes;
  if (requestedSteps > left) throw new ControlRoomError("DAY_COMPLETE", "这次推进会越过河湾的模拟期限。", 409);
  const steps = requestedSteps;
  // Same tick boundary and snapshot policy as the Riverbend clock. Resident
  // work and life resolve through their existing deterministic rule path.
  const advanced = advancePersistentTownTick(world, events, {
    ...TOWN_PLAY_TICK_POLICY, steps, status: "paused", cloneInput: false,
  });
  const nextWorld: ControlWorld = { ...advanced.world, persistentRuntime: advanced.runtime, updatedAt: new Date().toISOString() };
  nextWorld.persistentRuntime.commandRevision = command.expectedWorldRevision + 1;
  return controlDatabase().transaction(() => withControlSession(credentials, owned => {
    const replay = readControlReceipt<Observation>(owned, command.actionId, fingerprint);
    if (replay) return { data: replay, replayed: true };
    checkRevision(owned.world, owned.row.revision);
    if (!worldRepository.saveWorldBundleIfRuntimeRevision({
      world: nextWorld, events: advanced.events, expectedRevision: command.expectedWorldRevision, compactRiverbend: true,
    })) throw controlRevisionConflict();
    advanceControlM2a(owned, command.minutes, nextWorld, advanced.events);
    advanceControlM2b(owned);
    incrementControlRevision(owned);
    const data = projectControl({ ...owned, world: nextWorld });
    saveControlReceipt(owned, command.actionId, fingerprint, data);
    return { data, replayed: false };
  })).immediate();
}
