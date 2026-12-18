"use client";

import { LazyMotion, domAnimation, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import type { ReactNode } from "react";

export function ResultReveal({ children, index, requested }: { children: ReactNode; index: number; requested: boolean }) {
  const reduce = useReducedMotion();
  if (!requested || reduce || index >= 6) return children;
  return (
    <LazyMotion features={domAnimation}>
      <m.div className="min-w-0" initial={{ opacity: 0.85, y: 6 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, delay: index * 0.02, ease: "easeOut" }}>
        {children}
      </m.div>
    </LazyMotion>
  );
}
