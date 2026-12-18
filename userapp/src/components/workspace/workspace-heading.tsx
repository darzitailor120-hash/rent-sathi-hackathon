import type { ReactNode } from "react";

/** Title row of a workspace page: what this is, one line about it, and the page's main controls. */
export function WorkspaceHead({ title, intro, children }: { title: ReactNode; intro?: ReactNode; children?: ReactNode }) {
  return (
    <header className="rs-page-head">
      <div><h1 className="rs-workspace-title" dir="auto">{title}</h1>{intro && <p>{intro}</p>}</div>
      {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
    </header>
  );
}
