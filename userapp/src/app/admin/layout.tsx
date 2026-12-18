import { Shell } from "@/components/workspace/shell";

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>;
}
