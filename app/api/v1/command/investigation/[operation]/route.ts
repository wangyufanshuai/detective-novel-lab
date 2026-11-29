import { fail } from "@/app/api/v1/_utils";
import { POST as autosolveOperation } from "../autosolve/handler";
import { POST as discoverOperation } from "../discover/handler";
import { POST as interrogateOperation } from "../interrogate/handler";
import { POST as submitTheoryOperation } from "../submit-theory/handler";

export async function POST(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  switch (operation) {
    case "autosolve": return autosolveOperation(request);
    case "discover": return discoverOperation(request);
    case "interrogate": return interrogateOperation(request);
    case "submit-theory": return submitTheoryOperation(request);
    default: return fail("NOT_FOUND", "Unknown operation", 404);
  }
}
