import { Check } from "lucide-react";

/** Progress bar of named steps. `at` is the current step; with `done` every step is finished. */
export function Track({ label, steps, at, done }: { label: string; steps: string[]; at: number; done?: boolean }) {
  return (
    <ol aria-label={label} className="grid rounded-3xl border border-line bg-surface px-3 py-4 shadow-card sm:px-5" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((step, i) => {
        const finished = i < at || !!done;
        const current = i === at && !done;
        return (
          <li key={step} aria-current={current ? "step" : undefined} className="relative flex min-w-0 flex-col items-center gap-2 text-center">
            {/* The line to the next step: green once this step is behind us */}
            {i < steps.length - 1 && <span aria-hidden className={`absolute top-4 start-[calc(50%+1.25rem)] end-[calc(-50%+1.25rem)] h-0.5 rounded-full ${i < at || done ? "bg-primary" : "bg-line"}`} />}
            <span aria-hidden className={`relative grid size-8 place-items-center rounded-full text-xs font-bold transition-colors ${
              finished ? "bg-primary text-primary-fg" : current ? "bg-primary text-primary-fg ring-4 ring-primary/20" : "border-2 border-line bg-surface text-muted"}`}>
              {finished ? <Check size={15} strokeWidth={3} /> : i + 1}
            </span>
            <span className={`text-xs leading-tight font-semibold sm:text-sm ${current ? "text-primary" : finished ? "text-ink" : "text-muted"}`}>{step}</span>
          </li>
        );
      })}
    </ol>
  );
}

const STEPS = ["CONFIRMED", "READY", "ACTIVE", "INSPECTION", "COMPLETED"] as const;

/** Where a rental is, from booked to closed. Hidden before payment and after a cancellation. */
export function RentalTrack({ status, label, name }: { status: string; label: string; name: (step: (typeof STEPS)[number]) => string }) {
  const at = STEPS.indexOf((status === "DISPUTED" || status === "SETTLING" ? "INSPECTION" : status) as (typeof STEPS)[number]);
  return at < 0 ? null : <Track label={label} steps={STEPS.map(name)} at={at} done={status === "COMPLETED"} />;
}
