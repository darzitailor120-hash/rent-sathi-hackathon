import { Monitor, Smartphone, Tablet, Terminal, type LucideIcon } from "lucide-react";
import { fmt as fill } from "@/lib/format";
import type { MessageKey } from "@/i18n/messages";

export type Device = { name: string; Icon: LucideIcon; browser: boolean };

/** "Chrome on Windows" and a matching icon; scripts and API clients (curl, Postman…) are named as apps. */
export function device(ua: string | null, t: (k: MessageKey) => string): Device {
  if (!ua) return { name: t("common.unknownDevice"), Icon: Monitor, browser: false };
  const browser = ([["Edg", "Edge"], ["OPR", "Opera"], ["SamsungBrowser", "Samsung Internet"], ["Firefox", "Firefox"], ["Chrome", "Chrome"], ["Safari", "Safari"]] as const).find(([k]) => ua.includes(`${k}/`))?.[1];
  const system = ([["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Windows", "Windows"], ["Mac OS X", "Mac"], ["Linux", "Linux"]] as const).find(([k]) => ua.includes(k))?.[1];
  if (browser && system) {
    const Icon = system === "iPad" ? Tablet : system === "Android" || system === "iPhone" ? Smartphone : Monitor;
    return { name: `${browser} on ${system}`, Icon, browser: true };
  }
  return { name: fill(t("account.otherApp"), { name: ua.split(/[\s/]/)[0] || ua }), Icon: Terminal, browser: false };
}

export function DeviceIcon({ d }: { d: Device }) {
  return (
    <span className={`grid size-11 shrink-0 place-items-center rounded-2xl ${d.browser ? "bg-accent text-primary" : "bg-canvas text-muted"}`}>
      <d.Icon size={20} strokeWidth={1.8} aria-hidden />
    </span>
  );
}
