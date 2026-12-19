"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { Wordmark } from "./market-header";

/** The two-panel sign-in card (photo story on one side, the form on the other) for the account recovery pages. */
export function AuthShell({ heading, text, children }: { heading: string; text: string; children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-5xl overflow-hidden rounded-[2rem] border border-line bg-surface shadow-lift md:min-h-[36rem] md:grid-cols-2">
      <aside aria-hidden className="relative isolate hidden flex-col justify-between overflow-hidden bg-[#06130f] p-9 text-white md:flex">
        <Image src="/marketplace/hero.webp" alt="" fill priority sizes="32rem" className="-z-20 object-cover object-[78%_center] opacity-80" />
        <div className="absolute inset-0 -z-10 bg-linear-to-t from-[#06130f] via-[#06130f]/60 via-45% to-[#06130f]/20" />
        <div className="absolute -top-24 -start-24 -z-10 size-80 rounded-full bg-[radial-gradient(closest-side,rgb(16_185_129/.35),transparent)]" />
        <span className="w-fit rounded-full border border-white/15 bg-white/10 px-3 py-2 backdrop-blur-md"><Wordmark onDark /></span>
        <div>
          <p className="max-w-[16ch] font-heading text-[2.1rem] leading-[1.08] font-extrabold tracking-[-.035em]">{heading}</p>
          <p className="mt-3 max-w-[38ch] leading-relaxed text-white/75">{text}</p>
        </div>
      </aside>
      <div className="min-w-0 self-center px-5 py-8 sm:px-10 sm:py-10">{children}</div>
    </div>
  );
}

/** Heading block used inside the card. */
export function AuthHeading({ icon, title, lead }: { icon?: ReactNode; title: string; lead: string }) {
  return (
    <div>
      {icon && <span className="mb-5 grid size-14 place-items-center rounded-2xl bg-accent text-primary">{icon}</span>}
      <h1 className="font-heading text-[1.9rem] leading-tight font-extrabold tracking-[-.03em]">{title}</h1>
      <p className="mt-1.5 text-muted">{lead}</p>
    </div>
  );
}
