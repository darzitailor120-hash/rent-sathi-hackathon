// One app, one sign-in: where each role lands, who can open what, and the renter page layouts.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { apiAs, expectAccessible, expectNoHorizontalScroll, paidBooking, resetSignInLimit, uniqueEmail, USERAPP, window as rentalWindow, workspaceLogin } from "./support";

const SLUG = "epson-3500-projector-bwp";

test.describe.configure({ mode: "parallel" });
test.beforeEach(resetSignInLimit);

for (const [email, home] of [
  ["owner.bwp", "/owner"], ["staff.gulberg", "/owner"], ["admin", "/admin"], ["finance", "/admin/payouts"], ["support", "/admin/disputes"], ["renter", "/"],
] as const) {
  test(`${email} signs in and lands on ${home}`, async ({ page }) => {
    await workspaceLogin(page, `${email}@demo.rentsathi.pk`);
    await expect(page).toHaveURL(USERAPP + home);
  });
}

test("the old sign-in address and protected pages lead to sign-in and back", async ({ page }) => {
  await page.goto(`${USERAPP}/login?next=/owner/finance`);
  await expect(page).toHaveURL(/\/auth\?next=(\/|%2F)owner(\/|%2F)finance$/);
  await page.goto(`${USERAPP}/owner/orders`);
  await expect(page).toHaveURL(/\/auth\?next=%2Fowner%2Forders$/);
  await page.getByLabel("Email").fill("owner.bwp@demo.rentsathi.pk");
  await page.getByLabel("Password").fill("rentsathi-demo-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${USERAPP}/owner/orders`);

  // Owner to marketplace and back without signing in again.
  await page.getByRole("link", { name: "Switch to renter view" }).click();
  await expect(page).toHaveURL(`${USERAPP}/`);
  await page.getByRole("banner").getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL(`${USERAPP}/owner`);
});

test("sign-in never redirects to another site", async ({ page }) => {
  await page.goto(`${USERAPP}/auth?next=${encodeURIComponent("/\\example.com")}`);
  await page.getByLabel("Email").fill("renter@demo.rentsathi.pk");
  await page.getByLabel("Password").fill("rentsathi-demo-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${USERAPP}/`);
});

test("admin pages stay closed to renters, and finance can't open admin-only pages", async ({ page }) => {
  await workspaceLogin(page, "renter@demo.rentsathi.pk");
  await page.goto(`${USERAPP}/admin`);
  await expect(page.getByText("You don't have access to the admin workspace.")).toBeVisible();
  await page.context().clearCookies();
  await workspaceLogin(page, "finance@demo.rentsathi.pk");
  await page.goto(`${USERAPP}/admin/jobs`);
  await expect(page.getByText("You don't have access to the admin workspace.")).toBeVisible();
});

test("renter pages are accessible and fit desktop and 360 px screens", async ({ page }, info) => {
  const check = async (path: string, label: string) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(USERAPP + path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    for (const width of [1440, 360]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalScroll(page);
      await expectAccessible(page, `${label} at ${width}px`);
      await page.screenshot({ path: info.outputPath(`${label}-${width}.png`), fullPage: true });
    }
  };
  for (const [path, label] of [["/auth", "sign-in"], ["/auth?mode=register", "register"], ["/auth/recover", "recover"], ["/auth/reset?token=x", "reset"],
    ["/saved", "saved-signed-out"], ["/compare", "compare-empty"], ["/no-such-page", "not-found"], ["/search", "search"], ["/packages/seminar-kit-bwp", "package"]] as const) await check(path, label);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${USERAPP}/auth?mode=register&next=/account`);
  await page.getByLabel("Full name").fill("Layout Renter");
  await page.getByLabel("Email").fill(uniqueEmail("layout"));
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(`${USERAPP}/account`);
  for (const [path, label] of [["/account", "account"], ["/saved", "saved-empty"], ["/bookings", "bookings-empty"], ["/owner/start", "become-supplier"]] as const) await check(path, label);
});

// Every page below in both themes and at both widths.
async function checkThemes(page: Page, info: TestInfo, pages: readonly (readonly [path: string, label: string])[]) {
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((v) => localStorage.setItem("rentsathi-theme", v), theme);
    for (const [path, label] of pages) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(USERAPP + path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      for (const width of [1440, 360]) {
        await page.setViewportSize({ width, height: 900 });
        await expectNoHorizontalScroll(page);
        await expectAccessible(page, `${label} (${theme}) at ${width}px`);
        await page.screenshot({ path: info.outputPath(`${label}-${theme}-${width}.png`), fullPage: true });
      }
    }
  }
}

test("renter pages with data work in light and dark mode", async ({ page }, info) => {
  test.setTimeout(240_000);
  const api = await apiAs("renter2@demo.rentsathi.pk");
  const w = rentalWindow(9);
  const booking = await paidBooking(api, SLUG, w);
  const { items } = (await (await api.get("listings")).json()) as { items: { id: string }[] };
  const ids = items.slice(0, 3).map((i) => i.id);
  for (const id of ids) expect((await api.put(`me/favorites/${id}`)).ok()).toBe(true);
  await workspaceLogin(page, "renter2@demo.rentsathi.pk");
  await checkThemes(page, info, [["/", "home"], ["/assistant", "assistant"], [`/equipment/${SLUG}`, "equipment"], [`/compare?ids=${ids.join(",")}`, "compare"],
    ["/saved", "saved"], ["/bookings", "bookings"], [`/bookings/${booking}`, "booking"], [`/bookings/${booking}/receipt`, "receipt"],
    [`/checkout?listing=${SLUG}&start=${encodeURIComponent(w.start)}&end=${encodeURIComponent(w.end)}`, "checkout"]]);
});

test("owner pages work in light and dark mode", async ({ page }, info) => {
  test.setTimeout(240_000);
  await workspaceLogin(page, "owner.bwp@demo.rentsathi.pk");
  await checkThemes(page, info, [["/owner", "owner"], ["/owner/orders", "owner-orders"], ["/owner/calendar", "owner-calendar"], ["/owner/finance", "owner-finance"],
    ["/owner/settings", "owner-settings"], ["/owner/inventory", "owner-inventory"], ["/owner/packages", "owner-packages"], ["/account", "owner-account"]]);
});

test("admin pages work in light and dark mode", async ({ page }, info) => {
  test.setTimeout(240_000);
  await workspaceLogin(page, "admin@demo.rentsathi.pk");
  await checkThemes(page, info, [["/admin", "admin"], ["/admin/disputes", "admin-disputes"], ["/admin/payouts", "admin-payouts"], ["/admin/jobs", "admin-jobs"]]);
});
