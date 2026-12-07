import { NextRequest, NextResponse } from "next/server";
import { controlCookieName, credentialsFromCookie, ControlRoomError, withControlSession } from "@/lib/world/control-room-store";
import { exportControlM2aReplay } from "@/lib/world/control-room-m2a";

export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  try {
    if (process.env.NODE_ENV === "production") throw new ControlRoomError("NOT_FOUND", "找不到这个开发入口。", 404);
    const credentials = credentialsFromCookie(request.cookies.get(controlCookieName)?.value);
    if (!credentials) throw new ControlRoomError("SESSION_MISSING", "请先开始控制室手记。", 401);
    return NextResponse.json({ ok: true, data: withControlSession(credentials, exportControlM2aReplay) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ControlRoomError) return NextResponse.json({ ok: false, error: { code: error.code, message: error.message } }, { status: error.status });
    return NextResponse.json({ ok: false, error: { code: "SAVE_UNAVAILABLE", message: "河湾暂时无法导出。" } }, { status: 500 });
  }
}
