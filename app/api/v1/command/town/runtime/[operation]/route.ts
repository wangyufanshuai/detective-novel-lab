import { POST as pauseCommand } from "../pause/handler";
import { POST as resetCommand } from "../reset/handler";
import { POST as startCommand } from "../start/handler";
import { POST as stepCommand } from "../step/handler";
import { fail } from "@/app/api/v1/_utils";

export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
  const { operation } = await context.params;
  switch (operation) {
    case "pause": return pauseCommand(request);
    case "reset": return resetCommand(request);
    case "start": return startCommand(request);
    case "step": return stepCommand(request);
    default:
      return fail("NOT_FOUND", "Unknown town runtime operation", 404);
  }
}
