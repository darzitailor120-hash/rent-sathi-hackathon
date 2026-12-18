"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { MotionConfig } from "motion/react";
import { ThemeProvider, useTheme } from "next-themes";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import { localeDirection, type Locale } from "@rentsathi/shared";
import { I18nProvider, useI18n } from "./i18n-provider";

function Notifications() {
  const { locale } = useI18n();
  const { resolvedTheme } = useTheme();

  return (
    <Toaster dir={localeDirection(locale)} position="top-center" theme={resolvedTheme === "dark" ? "dark" : "light"}
      offset={16} mobileOffset={12} toastOptions={{ className: "foundation-toast" }} />
  );
}

export function Providers({ children, initialLocale }: { children: ReactNode; initialLocale: Locale }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } }));

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem storageKey="rentsathi-theme" disableTransitionOnChange>
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale={initialLocale}>
          <MotionConfig reducedMotion="user" transition={{ duration: 0.18, ease: "easeOut" }}>
            <TooltipProvider delayDuration={250}>
              <NuqsAdapter>{children}</NuqsAdapter>
              <Notifications />
            </TooltipProvider>
          </MotionConfig>
        </I18nProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
