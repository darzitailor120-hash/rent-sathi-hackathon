import { Shell } from "@/components/workspace/shell";
import { DuesBanner } from "@/components/workspace/dues-banner";

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <Shell><DuesBanner />{children}</Shell>;
}
