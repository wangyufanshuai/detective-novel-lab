import { POST as benchmarkCommand } from "../benchmark/handler";
import { POST as caseExtractCommand } from "../case-extract/handler";
import { POST as commitCommand } from "../commit/handler";
import { POST as interveneCommand } from "../intervene/handler";
import { POST as packageExportCommand } from "../package-export/handler";
import { POST as populationFlowCommand } from "../population-flow/handler";
import { POST as proposeCommand } from "../propose/handler";
import { POST as reviewCommand } from "../review/handler";
import { fail } from "@/app/api/v1/_utils";

export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
  const { operation } = await context.params;
  switch (operation) {
    case "benchmark": return benchmarkCommand(request);
    case "case-extract": return caseExtractCommand(request);
    case "commit": return commitCommand(request);
    case "intervene": return interveneCommand(request);
    case "package-export": return packageExportCommand(request);
    case "population-flow": return populationFlowCommand(request);
    case "propose": return proposeCommand(request);
    case "review": return reviewCommand(request);
    default:
      return fail("NOT_FOUND", "Unknown town agent operation", 404);
  }
}
