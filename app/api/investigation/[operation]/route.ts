import { NextResponse, type NextRequest } from "next/server";
import { POST as discoverOperation } from "../discover/handler";
import { POST as interrogateOperation } from "../interrogate/handler";
import { POST as revealOperation } from "../reveal/handler";
import { POST as submitTheoryOperation } from "../submit-theory/handler";

export async function POST(request: NextRequest, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  switch (operation) {
    case "discover": return discoverOperation(request);
    case "interrogate": return interrogateOperation(request);
    case "reveal": return revealOperation(request);
    case "submit-theory": return submitTheoryOperation(request);
    default: return NextResponse.json({ ok: false, error: "Unknown investigation operation" }, { status: 404 });
  }
}
