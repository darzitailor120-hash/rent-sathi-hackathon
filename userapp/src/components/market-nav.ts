import { Compass, Heart, Package, Sparkles, UserRound } from "lucide-react";

export const marketNav = [
  { href: "/", label: "nav.explore", Icon: Compass },
  { href: "/saved", label: "nav.saved", Icon: Heart },
  { href: "/bookings", label: "nav.rentals", Icon: Package },
  { href: "/assistant", label: "nav.assistant", Icon: Sparkles },
  { href: "/account", label: "nav.account", Icon: UserRound },
] as const;

export function marketSection(path: string) {
  if (path === "/" || /^\/(search|equipment|packages|compare)(\/|$)/.test(path)) return "/";
  if (/^\/auth(\/|$)/.test(path)) return "/account";
  return marketNav.find(({ href }) => href !== "/" && (path === href || path.startsWith(`${href}/`)))?.href;
}
