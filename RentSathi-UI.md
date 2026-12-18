# RentSathi AI • Responsive UI and motion guide

Use with RentSathi-AI.md and RentSathi-Roadmap.md. Apply the foundation during step 05 and the screen-specific checks as each feature is built. Keep the existing database, permission rules and booking flows.

## 1. Install only what each screen needs

Use the Next.js App Router web workspace. Run commands inside apps/web. Inspect package.json first and reuse installed dependencies. Keep the existing Tailwind setup if configured.

| Need | Recommended library | First use |
|---|---|---|
| Responsive layout and states | Tailwind CSS | 05 |
| Accessible customizable controls | shadcn/ui with Radix primitives | 05 |
| Drawers, layout transitions and feedback | Motion for React | 05 |
| Consistent icons | Lucide React | 05 |
| Forms and shared validation | React Hook Form, Zod, Hookform Resolvers | 06 |
| API caching and mutations | TanStack Query | 06 |
| Date selection and time zones | shadcn Calendar, date-fns, @date-fns/tz | 11 |
| Equipment gallery | shadcn Carousel using Embla | 14 |
| Owner orders | TanStack Table | 20 |
| Metrics | Recharts through shadcn Chart | 24 |

~~~bash
# New Tailwind v4 setup only, if Tailwind is missing
npm install tailwindcss @tailwindcss/postcss postcss

# Initialize once if components.json is absent
npx shadcn@latest init
npx shadcn@latest add button card input label badge skeleton sheet dialog dropdown-menu sonner
npm install motion lucide-react @tanstack/react-query react-hook-form @hookform/resolvers zod

# Add these as their screens are implemented
npx shadcn@latest add calendar popover
npm install date-fns @date-fns/tz
npx shadcn@latest add carousel
npm install @tanstack/react-table
npx shadcn@latest add chart
~~~

For a new Tailwind v4 install, configure @tailwindcss/postcss in postcss.config.mjs and import Tailwind at the top of the global stylesheet. Import that stylesheet from the root layout. Check the CLI changes before committing. Avoid duplicate providers, resets and animation libraries.

~~~js
export default { plugins: { "@tailwindcss/postcss": {} } }
~~~

~~~css
@import "tailwindcss";

@theme {
  --color-canvas: #f7f8f5;
  --color-ink: #152825;
  --color-brand: #09665c;
  --color-brand-strong: #064e47;
  --color-pending: #854d0e;
}
~~~

## 2. Visual direction

Use an off-white background, white surfaces, dark ink headings, teal actions and amber pending labels. Let equipment photography carry the color. Keep cards at 16px radius with subtle borders. Use one primary action per panel. Use a Latin sans-serif and an Urdu-capable Arabic font with comfortable line height. Set lang and dir at the document root. Isolate PKR values, phone numbers and asset IDs with bdi.

### First screen

- Header with RentSathi wordmark, city selector, saved items, profile and List equipment action.
- Lead with “What do you need to rent?” and a working task search. Offer “Projector for a workshop” as an example. Follow with dates, location and Search.
- Place category shortcuts above nearby listings. Show a compact “Help me choose” action that opens the assistant. Do not force users through a chat.
- Cards show a 4:3 photograph, title, area, review count, rate and separate deposit. Show availability only for selected dates. Give the favorite button its own accessible label outside the detail link.

## 3. Responsive layouts

| Viewport | Catalog | Detail and checkout | Owner workspace |
|---|---|---|---|
| 320–639px | One column, filter sheet, bottom navigation | Full-width gallery, sticky bottom action with safe-area padding | Agenda and stacked order rows |
| 640–767px | Two columns | One column with expanded summary | Compact navigation rail |
| 768–1023px | Two or three columns depending on map | Two-column detail if both panels fit | Collapsible sidebar and scrollable data table |
| 1024px and above | Filter sidebar, three cards per row, optional split map with fewer columns | Sticky booking summary on the logical end | Full sidebar, drill-down charts and tables |

Use a max-width container and test the actual space remaining after sidebars. Keep the map as a toggle on phones. Do not shrink controls to fit. Leave at least 44px for touch targets. Hide bottom navigation during checkout and reserve space for the sticky action so the last input remains reachable.

~~~tsx
<section className="mx-auto max-w-screen-2xl px-4 py-6 sm:px-6 lg:px-8">
  <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
    <aside className="hidden lg:block">{filters}</aside>
    <div className="@container min-w-0">
      <div className="grid grid-cols-1 gap-4 @min-[34rem]:grid-cols-2 @min-[52rem]:grid-cols-3">
        {cards}
      </div>
    </div>
  </div>
</section>
~~~

## 4. Motion by interaction

| Interaction | Effect | Timing and behavior |
|---|---|---|
| Search results | Fade in new results with 6px upward movement | 160ms, first six cards only, never replay on background refresh |
| Equipment card | Lift 2px and slightly enlarge image | 160ms, hover-capable devices only |
| Save favorite | Heart briefly scales to 1.12 | 140ms, revert on API failure and announce error |
| Filter sheet | Slide from bottom on phones or logical end on desktop | 220ms open, 160ms close. Trap focus and restore it on close |
| Calendar | Highlight selected interval and update quote | 120ms, text labels for blocked dates, no delayed input |
| Gallery | Swipe or arrow navigation | No autoplay. Support keyboard and labeled controls |
| Checkout | Fade between steps and focus new heading | 160ms, preserve form state and browser back behavior |
| Payment | Pending status followed by a single checkmark | Only after server confirmation. Keep receipt visible |
| Owner calendar | Highlight changed reservation | 180ms after save. Roll back failed reschedules |
| Assistant | Reveal complete recommendation cards | Avoid artificial typing delays. Keep search usable during loading |

Use CSS for hover, focus and pressed states. Use Motion for coordinated transitions. Keep one animation owner per element. Retain shadcn dialog transitions when they already fit. Avoid animating width, height or position on long lists. Respect reduced motion in both CSS and JS.

### Example for components/ui/result-reveal.tsx

~~~tsx
"use client"

import type { ReactNode } from "react"
import { motion, useReducedMotion } from "motion/react"

export function ResultReveal({ children, index }: {
  children: ReactNode
  index: number
}) {
  const reduce = useReducedMotion()
  if (reduce || index >= 6) return <div>{children}</div>
  return (
    <motion.div
      initial={{ opacity: 0.85, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, delay: index * 0.02, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  )
}
~~~

Use stable listing IDs as React keys. Apply this only to newly requested search results. Keep initial server-rendered content immediately readable. For ordinary actions use Tailwind classes such as motion-safe:transition-transform motion-safe:duration-150 motion-safe:active:scale-[0.98] focus-visible:ring-2.

## 5. Keep the app responsive under load

- Default to Server Components. Use small client components for interactive controls. Load maps and charts only when needed. Use next/image with known aspect ratios and responsive sizes.
- Debounce text search by about 250ms, cancel obsolete requests and include city, dates, filters and pagination in query keys. Keep typing responsive. Mark stale results while refreshing and disable checkout until the latest quote matches the selection.
- Keep previous results during pagination. Use dimension-matched skeletons on first load. Provide retry, empty, offline and permission-denied states. Do not cache private checkout pages in a service worker.
- Use optimistic updates for reversible favorites. Wait for server confirmation for availability, payment, refund and handover. Disable duplicate submissions and preserve idempotency keys across retries.
- Target LCP ≤ 2.5s, INP ≤ 200ms and CLS ≤ 0.1 at the 75th percentile for real users. Before launch, use throttled browser traces to find slow interactions. Report lab measurements separately.

## 6. Implementation checklist

- [ ] Step 05 • Build tokens, typography, buttons, inputs, sheets, skeletons, navigation and a development-only component preview.
- [ ] Steps 06–10 • Apply shared form errors, upload progress and accessible verification statuses.
- [ ] Steps 11–14 • Implement calendars, map toggle, cards, gallery, filters and responsive search.
- [ ] Steps 15–19 • Implement sticky quote summary, hold timer and verified payment transitions.
- [ ] Steps 20–25 • Build mobile order rows, return comparison, admin tables, charts and accessible data alternatives.
- [ ] Steps 26–27 • Render ranked assistant results with reasons and usable fallback search.
- [ ] Steps 28–30 • Run Playwright at 320, 360, 390, 768, 1024 and 1440px in English and Urdu. Check reduced motion, keyboard, 200% zoom, slow connections, long names, missing images and failed requests. Capture screenshots and fix overflow, focus loss and covered actions.

## Coding agent prompt

Read RentSathi-AI.md, RentSathi-Roadmap.md and RentSathi-UI.md. Apply this UI guide to the current roadmap step. Inspect installed versions before changing dependencies. Implement responsive layouts and accessible motion, connect real APIs when available, and report tested widths, failures and screenshots. Keep future features unchecked.

## Setup references

- [Tailwind CSS with Next.js](https://tailwindcss.com/docs/installation/framework-guides/nextjs)
- [shadcn/ui for Next.js](https://ui.shadcn.com/docs/installation/next)
- [Motion for React](https://motion.dev/docs/react-installation)
