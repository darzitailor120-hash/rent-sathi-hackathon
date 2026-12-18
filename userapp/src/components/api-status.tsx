"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

type Health = { status: string; db: string; postgres: string | null; paymentProvider: string };

export function ApiStatus() {
  const q = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/health"), retry: false });
  if (q.isPending) return <p className="text-muted">Checking API…</p>;
  if (q.isError)
    return (
      <div role="alert" className="rounded-lg border border-line bg-surface p-4">
        <p className="font-medium text-danger">API unreachable</p>
        <button className="mt-2 min-h-11 rounded-md bg-primary px-4 text-primary-fg" onClick={() => q.refetch()}>
          Retry
        </button>
      </div>
    );
  return (
    <dl className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface p-4 text-sm">
      <dt className="text-muted">API</dt><dd>{q.data.status}</dd>
      <dt className="text-muted">Database</dt><dd>{q.data.db}</dd>
      <dt className="text-muted">PostgreSQL</dt><dd>{q.data.postgres ?? "—"}</dd>
      <dt className="text-muted">Payments</dt><dd>{q.data.paymentProvider}</dd>
    </dl>
  );
}
