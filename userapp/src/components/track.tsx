import { Check } from "lucide-react";

/** Progress bar of named steps. `at` is the current step; with `done` every step is finished. */
export function Track({ label, steps, at, done }: { label: string; steps: string[]; at: number; done?: boolean }) {
  return (
    <ol aria-label={label} className="rs-track" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((step, i) => (
        <li key={step} aria-current={i === at && !done ? "step" : undefined} data-done={i < at || done || undefined}>
          <span aria-hidden>{(i < at || done) && <Check size={14} />}</span>{step}
        </li>
      ))}
    </ol>
  );
}

const STEPS = ["CONFIRMED", "READY", "ACTIVE", "INSPECTION", "COMPLETED"] as const;

/** Where a rental is, from booked to closed. Hidden before payment and after a cancellation. */
export function RentalTrack({ status, label, name }: { status: string; label: string; name: (step: (typeof STEPS)[number]) => string }) {
  const at = STEPS.indexOf((status === "DISPUTED" || status === "SETTLING" ? "INSPECTION" : status) as (typeof STEPS)[number]);
  return at < 0 ? null : <Track label={label} steps={STEPS.map(name)} at={at} done={status === "COMPLETED"} />;
}
