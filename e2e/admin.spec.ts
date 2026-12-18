// Platform journeys on desktop: finance pays a supplier and reconciles; support/admin see disputes and failed jobs.
import { expect, test } from "@playwright/test";
import { resetSignInLimit, workspaceLogin, USERAPP, expectAccessible, expectNoHorizontalScroll } from "./support";

test.beforeEach(resetSignInLimit);

test("finance pays out the seeded completed rental and runs reconciliation", async ({ page }) => {
  await workspaceLogin(page, "finance@demo.rentsathi.pk");
  await page.goto(`${USERAPP}/admin/payouts`);
  const row = page.getByRole("listitem").filter({ hasText: "Sana's Projector & Sound" });
  await expect(row).toBeVisible();
  await expectAccessible(page, "payouts");
  await row.getByRole("button", { name: /^Pay Rs/ }).click();
  await expect(page.getByText("Nothing to pay right now.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Sana's Projector & Sound" }).filter({ hasText: "Paid" })).toBeVisible();

  await page.getByRole("button", { name: "Run now" }).click();
  await expect(page.getByText(/All matched|issue\(s\)/).first()).toBeVisible();
});

test("admin sees the seeded disputed deposit with its evidence, and the failed-jobs view", async ({ page }) => {
  await workspaceLogin(page, "admin@demo.rentsathi.pk");
  await page.goto(`${USERAPP}/admin/disputes`);
  await expect(page.getByText(/Sana's Projector & Sound/).first()).toBeVisible();
  // Evidence is served by the API on another origin: check that the photo really decodes.
  const photo = page.getByRole("link", { name: /^Photo 1 of/ }).first().locator("img");
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expectAccessible(page, "disputes");
  await page.goto(`${USERAPP}/admin/jobs`);
  await expect(page.getByRole("heading", { name: "Failed background jobs" })).toBeVisible();
  await expectAccessible(page, "failed jobs");
});

test("every platform queue is accessible and fits desktop and 360 px screens", async ({ page }, info) => {
  await workspaceLogin(page, "admin@demo.rentsathi.pk");
  for (const [path, heading] of [["", null], ["/disputes", null], ["/refunds", null], ["/payouts", null], ["/jobs", "Failed background jobs"]] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${USERAPP}/admin${path}`);
    await expect(page.getByRole("heading", { level: 1, ...(heading && { name: heading }) })).toBeVisible();
    await page.waitForLoadState("networkidle");
    for (const width of [1440, 360]) {
      await page.setViewportSize({ width, height: 900 });
      const label = `admin${path.replace("/", "-")}-${width}`;
      await expectNoHorizontalScroll(page);
      await expectAccessible(page, label);
      await page.screenshot({ path: info.outputPath(`${label}.png`), fullPage: true });
    }
  }
});
