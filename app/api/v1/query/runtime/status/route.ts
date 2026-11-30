import { readFile } from "node:fs/promises";
import path from "node:path";
import { ok } from "@/app/api/v1/_utils";
import { getAiModelName } from "@/lib/world/ai";
import { worldRepository } from "@/lib/world/repository";
import { RIVERBEND_SAVE_STORAGE_VERSION } from "@/lib/world/riverbend-save-codec";

export async function GET() {
  const serviceBuild = process.env.SERVICE_BUILD_ID?.trim() || process.env.VERCEL_GIT_COMMIT_SHA?.trim()
    || (await readFile(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").catch(() => undefined))?.trim();
  return ok({
    service: "detective-town",
    mode: "local-first",
    database: "sqlite",
    storage: worldRepository.storageHealth(),
    aiProvider: process.env.AI_PROVIDER || "deepseek",
    model: getAiModelName(),
    hasDeepSeekKey: Boolean(process.env.DEEPSEEK_API_KEY),
    capabilities: {
      detectiveTown: true,
      livingWorldLab: true,
      livingWorldAuditStudio: true,
      agentInterventionLoop: true,
      persistentAgentTown: true,
      caseEmergenceFactory: true,
      scenarioRunner: true,
      worldStateTimeMachine: true,
      benchmarkDashboard: true,
      staticDemo: true
    },
    version: "v1",
    storageEncoding: RIVERBEND_SAVE_STORAGE_VERSION,
    serviceBuild
  });
}
