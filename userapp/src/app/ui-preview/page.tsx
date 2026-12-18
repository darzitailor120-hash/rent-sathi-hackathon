import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Preview } from "./preview";

export default function ComponentPreview() {
  if (process.env.NODE_ENV !== "development") notFound();

  return <Suspense fallback={<div className="h-48 rounded-2xl bg-accent" aria-hidden />}><Preview /></Suspense>;
}
