import { POST as exportCommand } from "../export/handler";
import { POST as importCommand } from "../import/handler";
import { POST as validateCommand } from "../validate/handler";
import { fail } from "@/app/api/v1/_utils";

export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
  const { operation } = await context.params;
  switch (operation) {
    case "export": return exportCommand(request);
    case "import": return importCommand(request);
    case "validate": return validateCommand(request);
    default:
      return fail("NOT_FOUND", "Unknown town scenario-pack operation", 404);
  }
}
