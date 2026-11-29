import { fail } from "@/app/api/v1/_utils";
import { GET as eventsOperation } from "../events/handler";
import { GET as mapOperation } from "../map/handler";
import { GET as memoriesOperation } from "../memories/handler";
import { GET as stateOperation } from "../state/handler";

export async function GET(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  switch (operation) {
    case "events": return eventsOperation(request);
    case "map": return mapOperation(request);
    case "memories": return memoriesOperation(request);
    case "state": return stateOperation(request);
    default: return fail("NOT_FOUND", "Unknown operation", 404);
  }
}
