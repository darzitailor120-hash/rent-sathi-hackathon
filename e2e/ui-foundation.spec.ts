import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const widths = [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920];

async function checkLayout(page: Page, label: string) {
  const layout = await page.getByRole("tabpanel").evaluate((panel) => {
    const limit = document.documentElement.clientWidth;
    const box = panel.getBoundingClientRect();
    const heading = document.querySelector("h1")!.getBoundingClientRect();
    const rows = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) => tab.getBoundingClientRect());
    return {
      pageOverflow: document.documentElement.scrollWidth - limit,
      panelOverflow: panel.scrollWidth - panel.clientWidth,
      panelInsideViewport: box.left >= -1 && box.right <= limit + 1,
      headingBeforeTabs: rows.every((tab) => heading.bottom <= tab.top),
      tabsMeetTouchTarget: rows.every((tab) => tab.height >= 44),
    };
  });
  expect(layout, label).toEqual({
    pageOverflow: 0, panelOverflow: 0, panelInsideViewport: true, headingBeforeTabs: true, tabsMeetTouchTarget: true,
  });
}

test("preview reflows at nine widths in English and Urdu with both themes", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const hydration: string[] = [];
  const apiRequests: string[] = [];
  page.on("pageerror", (error) => hydration.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /hydration|did not match|server rendered/i.test(message.text())) hydration.push(message.text());
  });
  await page.route("**/api/v1/**", (route) => { apiRequests.push(route.request().url()); return route.abort(); });
  await page.goto("/ui-preview");
  await expect(page.getByRole("heading", { name: "UI foundation" })).toBeVisible();

  for (const locale of ["en", "ur"] as const) {
    if (locale === "ur") await page.getByRole("button", { name: "اردو", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");
    await page.evaluate(() => document.fonts.ready);
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") await page.getByRole("button", { name: locale === "ur" ? "گہری تھیم" : "Use dark mode" }).click();
      await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        for (const section of [0, 1, 2]) {
          await page.getByRole("tab").nth(section).click();
          await checkLayout(page, `${locale} ${theme} ${width}px section ${section}`);
        }
      }
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 920 });
        await page.getByRole("tab").first().click();
        await page.screenshot({ path: info.outputPath(`${locale}-${theme}-${width}.png`), fullPage: true, animations: "disabled" });
      }
      if (theme === "dark" && locale === "en") await page.getByRole("button", { name: "Use light mode" }).click();
    }
  }

  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(apiRequests).toEqual([]);
  expect(hydration).toEqual([]);
});

test("keyboard overlays, URL state, validation, toasts, gallery and data examples operate", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ui-preview?view=controls");
  await expect(page.getByRole("tab", { name: "Controls and overlays" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Save example" }).click();
  await expect(page.getByText("Enter a name.")).toBeVisible();
  await page.getByLabel("Equipment name").fill("Tripod");
  await page.getByRole("button", { name: "Save example" }).click();
  await expect(page.getByText("Sample saved")).toBeVisible();

  for (const [trigger, title] of [["Open modal", "Sample modal"], ["Open sheet", "Filter sheet"], ["Open drawer", "Sample drawer"]]) {
    const button = page.getByRole("button", { name: trigger });
    await button.focus();
    await page.keyboard.press("Enter");
    const overlay = page.getByRole("dialog", { name: title });
    await expect(overlay).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(overlay).toHaveCount(0);
    await expect(button).toBeFocused();
  }
  await page.getByRole("button", { name: "Browse", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Data and media" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Data and media" }).click();
  await expect(page).toHaveURL(/view=data/);
  await expect(page.getByRole("table", { name: "Sample weekly rentals" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Choose a sample range" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: "Next photo" }).click();
  await expect(page.getByRole("region", { name: "Example equipment photos" }).getByRole("status")).toHaveText("2 / 3");

  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(result.violations.filter((item) => item.impact === "serious" || item.impact === "critical").map((item) => ({ id: item.id, targets: item.nodes.map((node) => node.target) }))).toEqual([]);
});

test.describe("marketplace mobile shell", () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 800 } });

  test("bottom navigation and the Urdu header fit in dark mode", async ({ page }) => {
    await page.route("**/api/v1/**", (route) => route.fulfill({ status: 503, json: { message: "Preview fixture" } }));
    await page.goto("/ui-preview");
    await page.getByRole("button", { name: "Use dark mode" }).click();
    await page.getByRole("button", { name: "اردو", exact: true }).click();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveCSS("background-color", "rgb(13, 20, 18)");
    const navigation = page.getByRole("navigation", { name: "مرکزی نیویگیشن" });
    await expect(navigation).toBeVisible();
    expect(await navigation.getByRole("link").count()).toBe(5);
    const bounds = await page.evaluate(() => {
      const header = document.querySelector("header")!;
      return { body: document.documentElement.scrollWidth - document.documentElement.clientWidth, header: header.scrollWidth - header.clientWidth };
    });
    expect(bounds).toEqual({ body: 0, header: 0 });
    await page.setViewportSize({ width: 768, height: 800 });
    await expect(navigation).toBeHidden();
  });
});

test("assistant header and footer share a viewport-height layout in English and Urdu", async ({ page }, testInfo) => {
  await page.route("**/api/v1/**", (route) => route.fulfill({ status: 401, json: { message: "Signed out fixture" } }));
  await page.setViewportSize({ width: 1678, height: 972 });
  await page.goto("/assistant");
  const header = page.getByRole("banner");
  const footer = page.getByRole("contentinfo");
  const main = page.getByRole("main");
  await expect(header.getByRole("link", { name: "Assistant", exact: true })).toHaveAttribute("aria-current", "page");
  await header.getByRole("button", { name: "Open menu" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Use dark mode" })).toBeVisible();
  await page.keyboard.press("Escape");

  for (const locale of ["en", "ur"]) {
    if (locale === "ur") {
      await header.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "اردو", exact: true }).click();
      await page.keyboard.press("Escape");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(header.getByRole("link", { name: "معاون", exact: true })).toHaveAttribute("aria-current", "page");
    }

    for (const width of [1024, 1280, 1678, 1920]) {
      await page.setViewportSize({ width, height: 972 });
      const bounds = await page.evaluate(() => {
        const header = document.querySelector("body header")!;
        const main = document.querySelector("main")!;
        const footer = document.querySelector("footer")!;
        return {
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          headerOverflow: header.scrollWidth - header.clientWidth,
          gap: Math.abs(footer.getBoundingClientRect().bottom - window.innerHeight),
          footerAfterMain: footer.getBoundingClientRect().top >= main.getBoundingClientRect().bottom,
        };
      });
      expect(bounds, `${locale} at ${width}px`).toEqual({ pageOverflow: 0, headerOverflow: 0, gap: 0, footerAfterMain: true });
    }

    await page.setViewportSize({ width: 1678, height: 972 });
    await page.screenshot({ path: testInfo.outputPath(`assistant-shell-${locale}.png`), animations: "disabled" });
  }

  await page.setViewportSize({ width: 768, height: 600 });
  const menu = header.getByRole("button", { name: "مینو کھولیں" });
  await menu.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "مینو", exact: true });
  await expect(sheet.getByRole("link", { name: "معاون", exact: true })).toHaveAttribute("aria-current", "page");
  // Rentals belong to a signed-in person: guests don't get the link.
  await expect(sheet.getByRole("link", { name: "کرائے", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();

  await page.setViewportSize({ width: 320, height: 700 });
  const city = header.getByRole("button", { name: "شہر: شہر منتخب کریں" });
  await city.click();
  await page.getByRole("dialog").getByRole("combobox").selectOption("lahore");
  await expect(page).toHaveURL(/\/assistant$/);
  await expect(header.getByRole("button", { name: "شہر: لاہور" })).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const footerEnd = (await footer.boundingBox())!;
  const bottomNav = (await page.getByRole("navigation", { name: "مرکزی نیویگیشن" }).boundingBox())!;
  expect(Math.abs(footerEnd.y + footerEnd.height - bottomNav.y)).toBeLessThanOrEqual(1);
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();

  await page.goto("/checkout");
  await expect(footer).toHaveCount(0);
  await expect(header.getByRole("button", { name: "English" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("a stalled storefront catalog request times out and retry recovers", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("rs_last_place", '{"city":"lahore"}'));
  let stalled = true;
  let attempts = 0;
  await page.route("**/api/v1/listings?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("city") !== "lahore") return route.continue();
    attempts++;
    if (stalled) return;
    await route.fulfill({ json: { items: [], nextCursor: null, applied: { city: "lahore", radiusKm: null, sort: "recommended" } } });
  });
  await page.goto("/");
  const catalog = page.locator('section[aria-labelledby="nearby"]');
  const retry = catalog.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible({ timeout: 12000 });
  expect(attempts).toBe(1);
  stalled = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(catalog.locator("p.text-muted")).toBeVisible();
  expect(attempts).toBe(2);
});
