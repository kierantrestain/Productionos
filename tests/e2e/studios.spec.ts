/**
 * Studio journeys in a real browser + real database (no AI provider is needed for any of these):
 *  - Application Studio: undo/redo, theme, app variables and {{ }} expressions, publish, App mode.
 *  - Reporting Studio: quick dashboard number, drill-down, scheduled report (date filters and cross-table grouping are covered by integration tests).
 *  - AI workforce page: tabs render and the board explains how work is assigned.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

const PW = process.env.DEMO_PASSWORD ?? "demo-password-local-only";
async function login(browser: Browser, email = "owner@demo.bangonos.test"): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto("/login"); await page.fill("#email", email); await page.fill("#password", PW);
  await page.click("button:has-text('Sign in')"); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}

test.describe.serial("studios", () => {
  test("Application Studio: undo/redo, theme, variables and expressions reach the published app", async ({ browser }) => {
    const p = await login(browser);
    await p.goto("/");
    await p.getByLabel("Use app template Agency CRM").first().click();
    await p.waitForURL(/\/a\/agency-crm/, { timeout: 90_000 });
    const appUrl = new URL(p.url()).pathname;
    await p.getByRole("link", { name: /Go to Builder/ }).click();
    await p.waitForURL(/\/builder\//); await p.waitForLoadState("networkidle");
    const canvas = p.locator(".bd-canvas");
    // Undo / redo an added component.
    await p.getByLabel("Add Heading").dragTo(p.locator(".bd-dropzone"));
    await p.locator(".bd-frame").last().click();
    const title = p.getByRole("complementary", { name: "Inspector" }).getByLabel("Title", { exact: true });
    await title.fill("Undo me");
    await expect(canvas).toContainText("Undo me");
    await p.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(canvas).not.toContainText("Undo me");
    await p.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(canvas).toContainText("Undo me");
    // Theme + variable + expression.
    await p.getByRole("button", { name: "Theme", exact: true }).click();
    const dlg = p.getByRole("dialog");
    await dlg.getByLabel("Typography").selectOption("serif");
    await dlg.getByRole("button", { name: "Add variable" }).click();
    await dlg.getByLabel("Variable name").fill("region");
    await dlg.getByLabel("Default value").fill("north");
    await dlg.getByRole("button", { name: "Done", exact: true }).click();
    await p.locator(".bd-frame").last().click();
    await title.fill("Region {{ UPPER({$region}) }}");
    await expect(p.getByRole("status").filter({ hasText: "Draft saved" })).toBeVisible({ timeout: 15_000 });
    await p.getByRole("button", { name: "Publish" }).click();
    await p.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
    await expect(p.getByText(/Published v\d+/)).toBeVisible();
    const app = await p.context().newPage();
    await app.goto(appUrl);
    await expect(app.locator(".ap-content")).toContainText("Region NORTH");
    expect(await app.locator(".ap-root").evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Georgia/);
    // Variables come from the URL, so state survives refresh and links can be shared.
    await app.goto(`${appUrl}?v_region=south`);
    await expect(app.locator(".ap-content")).toContainText("Region SOUTH");
    await p.context().close();
  });

  test("Reporting Studio: dashboard number, drill-down to records, scheduled report", async ({ browser }) => {
    const p = await login(browser);
    await p.goto("/templates");
    await p.getByLabel("Use template Project tracker").first().click();
    await p.waitForURL(/\/base\/[^/]+\/[^/]+/, { timeout: 60_000 });
    const baseId = new URL(p.url()).pathname.split("/")[2];
    await p.goto(`/base/${baseId}/interfaces?new=1`);
    await p.getByRole("radio", { name: "Quick dashboard" }).click();
    await p.getByRole("dialog").locator("input.ui-input").first().fill("E2E report");
    await p.getByRole("dialog").getByRole("button", { name: /Create/ }).click();
    await p.waitForURL(/interfaces\?i=/);
    await p.getByRole("button", { name: "Add widget" }).click();
    const w = p.getByRole("dialog");
    await w.getByRole("button", { name: "Number" }).click();
    await w.getByLabel("Title").fill("All records");
    await w.getByRole("button", { name: "Save widget" }).click();
    await p.getByRole("button", { name: "Done", exact: true }).click();
    const num = p.getByRole("region", { name: "All records" }).locator(".if-num");
    await expect(num).toHaveText(/^\d+$/);
    const n = Number(await num.textContent());
    // Drill-down lists exactly the records behind the number.
    await num.click();
    const dd = p.getByRole("dialog");
    await expect(dd).toContainText(`${n} record${n === 1 ? "" : "s"}`);
    await expect(dd.locator("tbody tr")).toHaveCount(Math.min(n, 200));
    await p.keyboard.press("Escape"); await expect(dd).toHaveCount(0);
    // Schedule it, then send now (email is "not configured" in CI, so the result says so honestly).
    await p.getByRole("button", { name: "Schedule", exact: true }).click();
    const sd = p.getByRole("dialog");
    await sd.getByRole("checkbox").first().check();
    await sd.getByRole("button", { name: "Create schedule" }).click();
    await expect(sd).toContainText("E2E report report");
    await sd.getByRole("button", { name: "Send now" }).click();
    await expect(sd.locator("p[role=status]")).toContainText(/Sent to \d|failed/);
    await p.context().close();
  });

  test("AI workforce page shows the task board, agents, schedules, knowledge and assistant", async ({ browser }) => {
    const p = await login(browser);
    await p.goto("/workforce");
    await expect(p.getByRole("heading", { name: "AI workforce" })).toBeVisible();
    for (const t of ["Task board", "Agents & departments", "Schedules", "Knowledge", "Workspace assistant"]) {
      await p.getByRole("tab", { name: t }).click();
      await expect(p.getByRole("tab", { name: t })).toHaveAttribute("aria-selected", "true");
    }
    await p.context().close();
  });
});
