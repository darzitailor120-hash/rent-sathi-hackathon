import type { ReactNode } from "react";
import { PageHeader } from "./kit";

/** Title row of a workspace page, in the same style as the admin console. */
export function WorkspaceHead({ title, intro, eyebrow, children }: { title: ReactNode; intro?: ReactNode; eyebrow?: ReactNode; children?: ReactNode }) {
  return <PageHeader eyebrow={eyebrow} title={<span dir="auto">{title}</span>} description={intro} actions={children} />;
}
