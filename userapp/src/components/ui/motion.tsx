"use client";

import { LazyMotion, domAnimation, useReducedMotion, type Variants } from "motion/react";
import * as m from "motion/react-m";
import { useSyncExternalStore, type ReactNode } from "react";

const subscribe = () => () => {};

const styles = {
  fade: { opacity: 0 },
  up: { opacity: 0, y: 8 },
  down: { opacity: 0, y: -8 },
  start: { opacity: 0, x: -12 },
  end: { opacity: 0, x: 12 },
  scale: { opacity: 0, scale: 0.97 },
} as const;

export function Reveal({ children, kind = "up", direction = "ltr", index = 0 }: {
  children: ReactNode;
  kind?: keyof typeof styles;
  direction?: "ltr" | "rtl";
  index?: number;
}) {
  const reduced = useReducedMotion();
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const style = styles[kind];
  const variants: Variants = {
    initial: direction === "rtl" && "x" in style ? { ...style, x: -style.x } : style,
    visible: { opacity: 1, x: 0, y: 0, scale: 1 },
  };

  return <LazyMotion features={domAnimation}>
    <m.div initial={mounted && !reduced ? "initial" : false} animate="visible" variants={variants}
      transition={{ duration: reduced ? 0 : 0.2, delay: reduced ? 0 : Math.min(index, 5) * 0.05 }}>
      {children}
    </m.div>
  </LazyMotion>;
}
