// Renter journey on a 360 px phone: browse, sign up, reserve, pay with the simulator, see the booking.
import { expect, test } from "@playwright/test";
import { expectAccessible, expectNoHorizontalScroll, uniqueEmail, USERAPP, window, workspaceLogin } from "./support";

const SLUG = "epson-3500-projector-bwp";

test("browse without an account: home, search and equipment are usable and accessible", async ({ page }) => {
  await page.goto(USERAPP);
  await expect(page.getByRole("main")).toBeVisible();
  await expectAccessible(page, "home");
  await expectNoHorizontalScroll(page);

  await page.goto(`${USERAPP}/search?city=bahawalpur`);
  await expect(page.getByRole("link", { name: /Epson/i }).first()).toBeVisible();
  await expectAccessible(page, "search");
  await expectNoHorizontalScroll(page);

  await page.goto(`${USERAPP}/equipment/${SLUG}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Epson/i);
  // U01: the private pickup address is never on a public page.
  await expect(page.getByText("Demo street 4")).toHaveCount(0);
  await expectAccessible(page, "equipment");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Add to compare" }).click();
  await page.getByRole("link", { name: /Compare \(/ }).click();
  await expect(page.locator(".rs-compare-card")).toHaveCount(1);
  await expectAccessible(page, "comparison");
  await expectNoHorizontalScroll(page);

  await page.goto(USERAPP);
  await expect(page.getByRole("heading", { name: "Recently viewed" })).toBeVisible();

  await page.goto(`${USERAPP}/assistant`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectAccessible(page, "assistant");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: /Try an example/ }).click();
  await page.getByRole("button", { name: "2 pm", exact: true }).click();
  await page.getByRole("button", { name: "No, rent only", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Best matches" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Epson 3500/ })).toBeVisible();
});

test("sign up, reserve, pay and see the confirmed booking (U20 at 360 px)", async ({ page }) => {
  const w = window(4);
  const checkout = `/checkout?listing=${SLUG}&start=${encodeURIComponent(w.start)}&end=${encodeURIComponent(w.end)}`;
  await page.goto(`${USERAPP}/auth?mode=register&next=${encodeURIComponent(checkout)}`);
  await page.getByLabel("Full name").fill("E2E Renter");
  await page.getByLabel("Email").fill(uniqueEmail("renter"));
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  await expect(page.getByText("Total to pay now").first()).toBeVisible();
  await expectAccessible(page, "checkout with price");
  await expectNoHorizontalScroll(page);

  await page.getByRole("checkbox", { name: /I accept the rental policy/ }).check();
  await page.getByRole("button", { name: "Hold and continue to payment" }).click();

  await expect(page.getByText("Payment simulator")).toBeVisible();
  await expectAccessible(page, "payment simulator");
  await page.getByRole("button", { name: "Simulate a failed payment" }).click();
  await expect(page.getByText("The payment failed. You can try again while the hold lasts.")).toBeVisible();
  await page.getByRole("button", { name: "Pay successfully" }).click();
  await expect(page.getByText("Payment received. Your booking is confirmed.")).toBeVisible();
  await page.getByRole("link", { name: "View booking" }).first().click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Epson/);
  await expect(page.getByText(/^RS-/)).toBeVisible();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await expectAccessible(page, "booking");
  await expectNoHorizontalScroll(page);

  await page.goto(`${USERAPP}/bookings`);
  await expect(page.getByText(/Epson/i).first()).toBeVisible();
});

test("sign-up offers User and Owner only, and an owner goes on to their business profile", async ({ page }) => {
  await page.goto(`${USERAPP}/auth?mode=register`);
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.getByRole("radio", { name: /^User/ })).toBeChecked();
  await page.getByRole("radio", { name: /^Owner/ }).check();
  await page.getByLabel("Full name").fill("New Owner");
  await page.getByLabel("Email").fill(uniqueEmail("new-owner"));
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(`${USERAPP}/owner/start`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("pay on pickup confirms at once, gives an invoice, and shows the owner the cash to collect", async ({ page, browser }, info) => {
  const w = window(12);
  await workspaceLogin(page, "renter2@demo.rentsathi.pk");
  await page.goto(`${USERAPP}/checkout?listing=${SLUG}&start=${encodeURIComponent(w.start)}&end=${encodeURIComponent(w.end)}`);
  await page.getByRole("radio", { name: /Pay on pickup/ }).check();
  await page.getByRole("checkbox", { name: /I accept the rental policy/ }).check();
  await expectAccessible(page, "checkout with pay on pickup");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Confirm booking" }).click();

  await expect(page.getByRole("heading", { name: "Your booking is confirmed" })).toBeVisible();
  await expectAccessible(page, "confirmed pay-on-pickup booking");
  await page.screenshot({ path: info.outputPath("pickup-booking-360.png"), fullPage: true });
  await expectNoHorizontalScroll(page);
  const invoice = await page.request.get((await page.getByRole("link", { name: "Download invoice" }).first().getAttribute("href"))!);
  expect(invoice.headers()["content-type"]).toContain("application/pdf");
  expect((await invoice.body()).subarray(0, 5).toString()).toBe("%PDF-");

  const id = new URL(page.url()).pathname.split("/").pop();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const owner = await context.newPage();
  await workspaceLogin(owner, "owner.bwp@demo.rentsathi.pk");
  await owner.goto(`${USERAPP}/owner/orders/${id}`);
  await expect(owner.getByRole("heading", { name: /in cash/ })).toBeVisible();
  await expectAccessible(owner, "order with cash to collect");
  await owner.screenshot({ path: info.outputPath("pickup-order-1440.png"), fullPage: true });
  await context.close();
});

test("discovery sheets preserve dates and restore focus, with persisted favorites", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.geolocation, "getCurrentPosition", {
      value: (_success: PositionCallback, deny: PositionErrorCallback) => deny({ code: 1 } as GeolocationPositionError),
    });
  });
  await page.goto(USERAPP);
  const dates = page.getByRole("button", { name: /Rental dates/ });
  await dates.click();
  const dateSheet = page.getByRole("dialog", { name: "Rental dates" });
  await expect(dateSheet.getByLabel("Date", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dateSheet).toHaveCount(0);
  await expect(dates).toBeFocused();
  await dates.click();
  const w = window(6, 4);
  await dateSheet.getByLabel("Date", { exact: true }).fill(w.start.slice(0, 10));
  await dateSheet.getByLabel("Start time").selectOption("14");
  await dateSheet.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(USERAPP + "/");

  await page.getByRole("button", { name: /Location All cities/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByText("Location is off. Choose your city instead.")).toBeVisible();
  await page.getByRole("dialog").getByLabel("City").selectOption("bahawalpur");
  await page.getByRole("textbox", { name: "Equipment or task" }).fill("projector");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/\/search\?.*city=bahawalpur/);
  await expect(page).toHaveURL(/start=/);
  await expect(page.getByText("Available for selected dates").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Epson/ }).first()).toHaveAttribute("href", /start=/);

  const filters = page.getByRole("button", { name: "Filters" });
  await filters.click();
  await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(filters).toBeFocused();

  await page.goto(`${USERAPP}/auth?mode=register&next=${encodeURIComponent("/search?city=bahawalpur&q=projector")}`);
  await page.getByLabel("Full name").fill("Favorite Renter");
  await page.getByLabel("Email").fill(uniqueEmail("favorites"));
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create account" }).click();
  const save = page.getByRole("button", { name: /^Save.*Epson/ });
  await expect(save).toBeEnabled();
  await page.route("**/api/v1/me/favorites/*", (route) => route.request().method() === "PUT" ? route.abort() : route.continue());
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn’t update saved equipment" })).toBeVisible();
  await expect(save).toHaveAttribute("aria-pressed", "false");
  await page.unroute("**/api/v1/me/favorites/*");
  await save.click();
  await expect(page.getByRole("button", { name: /^Remove.*Epson/ })).toHaveAttribute("aria-pressed", "true");
  await page.goto(`${USERAPP}/saved`);
  await expect(page.getByRole("link", { name: /Epson/ })).toBeVisible();
});

test("marketplace reflows in both languages and persists RTL across navigation", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(USERAPP);
  await expect(page.locator("article").first()).toBeVisible();
  for (const direction of ["ltr", "rtl"] as const) {
    if (direction === "rtl") {
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "اردو" }).click();
      await page.keyboard.press("Escape");
    }
    await expect(page.locator("html")).toHaveAttribute("dir", direction);
    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalScroll(page);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if ([360, 1440].includes(width)) await page.screenshot({ path: info.outputPath(`marketplace-${direction}-${width}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 360, height: 780 });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ur");
  await expectAccessible(page, "Urdu home");
  // Emulate 200% browser zoom from 768 × 900 device pixels, including the CSS breakpoint change.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 384, height: 450, deviceScaleFactor: 2, mobile: false });
  await expectNoHorizontalScroll(page);
});

test("reserve and complete a simulated payment in Urdu at 360 px", async ({ page }, info) => {
  const w = window(8);
  const checkout = `/checkout?listing=${SLUG}&start=${encodeURIComponent(w.start)}&end=${encodeURIComponent(w.end)}`;
  await page.goto(`${USERAPP}/auth?mode=register&next=${encodeURIComponent(checkout)}`);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "اردو" }).click();
  await page.keyboard.press("Escape");
  await page.getByLabel("پورا نام").fill("Urdu Renter");
  await page.getByLabel("ای میل").fill(uniqueEmail("urdu"));
  await page.getByLabel("موبائل نمبر (اختیاری)", { exact: true }).fill("03001234567");
  await expect(page.getByLabel("موبائل نمبر (اختیاری)", { exact: true })).toHaveCSS("direction", "ltr");
  await page.getByLabel("پاس ورڈ", { exact: true }).fill("correct-horse-battery");
  await page.getByRole("button", { name: "اکاؤنٹ بنائیں" }).click();
  await expect(page.getByRole("heading", { name: "چیک آؤٹ" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("navigation", { name: "مرکزی نیویگیشن" })).toHaveCount(0);
  await expect(page.getByText("اب ادا کرنے کی کل رقم").first()).toBeVisible();
  await expectAccessible(page, "Urdu checkout");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: info.outputPath("checkout-ur-360.png"), fullPage: true });
  await page.getByRole("checkbox", { name: /میں کرائے کی پالیسی/ }).check();
  await page.getByRole("button", { name: "سامان روکیں اور ادائیگی پر جائیں" }).click();
  await page.getByRole("button", { name: "کامیاب ادائیگی آزمائیں" }).click();
  await expect(page.getByText("ادائیگی موصول ہو گئی۔ آپ کی بکنگ کی تصدیق ہو گئی۔")).toBeVisible();
});


test("search recovers from an unavailable catalog and shows an actionable empty state", async ({ page }) => {
  await page.route("**/api/v1/listings?*", (route) => route.fulfill({ status: 503, json: { message: "Unavailable" } }));
  await page.goto(`${USERAPP}/search?q=no-item-van-92`);
  await expect(page.getByText("Couldn't load results.")).toBeVisible();
  await page.unroute("**/api/v1/listings?*");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Nothing matches yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Help me choose" })).toHaveAttribute("href", "/assistant");
});
