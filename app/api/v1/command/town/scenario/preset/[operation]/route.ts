import { fail } from "@/app/api/v1/_utils";
import { POST as deleteOperation } from "../delete/handler";
import { POST as saveOperation } from "../save/handler";

export async function POST(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  switch (operation) {
    case "delete": return deleteOperation(request);
    case "save": return saveOperation(request);
    default: return fail("NOT_FOUND", "Unknown operation", 404);
  }
}
