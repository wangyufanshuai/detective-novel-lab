import { POST as cancelCommand } from "../cancel/handler";
import { POST as resumeCommand } from "../resume/handler";
import { POST as startCommand } from "../start/handler";
import { POST as tickCommand } from "../tick/handler";
import { fail } from "@/app/api/v1/_utils";

export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
  const { operation } = await context.params;
  switch (operation) {
    case "cancel": return cancelCommand(request);
    case "resume": return resumeCommand(request);
    case "start": return startCommand(request);
    case "tick": return tickCommand(request);
    default:
      return fail("NOT_FOUND", "Unknown town run-job operation", 404);
  }
}
