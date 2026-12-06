import type { Metadata } from "next";
import ControlRoom from "./ControlRoom";

export const metadata: Metadata = {
  title: "河湾 · 天道控制室",
  description: "看河湾的居民怎样过日子，暂停、快进，并随时问他们。"
};

export default function Page() { return <ControlRoom />; }
