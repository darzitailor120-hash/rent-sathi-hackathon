"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts";

export default function PreviewChart({ data }: { data: { label: string; total: number }[] }) {
  return <div aria-hidden className="h-56 min-w-0">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <BarChart accessibilityLayer={false} data={data} margin={{ top: 8, right: 12, bottom: 4 }}>
        <CartesianGrid vertical={false} stroke="var(--rs-line)" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--rs-muted)", fontSize: 12 }} />
        <YAxis width={28} allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "var(--rs-muted)", fontSize: 12 }} />
        <Bar dataKey="total" fill="var(--rs-primary)" radius={[5, 5, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}
