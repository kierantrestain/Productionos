/**
 * V1.1 close-out journeys: the editable system blueprint (no AI needed) and the form template gallery.
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.DEMO_PASSWORD ?? "demo-password-local-only";
async function login(page: Page) {
  page.on("dialog", (d) => { throw new Error(`Native browser dialog appeared: ${d.message()}`); });
  await page.goto("/login"); await page.fill("#email", "owner@demo.bangonos.test"); await page.fill("#password", PW);
  await page.click("button:has-text('Sign in')"); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("blueprint: design a system by hand, review relationships, forms and permissions, then build it", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(String(e)));
  await login(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByText("Build with AI").click();
  await page.getByRole("button", { name: "Blank blueprint" }).click();
  const name = `Blueprint ${Date.now()}`;
  await page.getByLabel("System name").fill(name);
  await page.getByRole("button", { name: "Add table" }).click();
  await page.getByLabel("Table name").nth(1).fill("Visits");
  await page.getByRole("tab", { name: /Relationships/ }).click();
  await page.getByLabel("Relationship from").selectOption("Visits");
  await page.getByLabel("Relationship to").selectOption("Items");
  await page.getByRole("button", { name: "Add relationship" }).click();
  await expect(page.getByRole("img", { name: /Visits to Items/ })).toBeVisible();
  await page.getByRole("tab", { name: /Forms/ }).click();
  await page.getByRole("button", { name: "Add form" }).click();
  await page.getByLabel("Who can submit").selectOption("public");
  await page.getByRole("tab", { name: /Permissions/ }).click();
  await page.getByLabel("Visits: record visibility").selectOption("own");
  // A broken edit is caught before building.
  await page.getByRole("tab", { name: /Data/ }).click();
  await page.getByLabel("Table name").nth(1).fill("Items");
  await expect(page.getByRole("alert").filter({ hasText: /issue/ })).toContainText(/duplicate table name/i);
  await expect(page.getByRole("button", { name: "Approve & build" })).toBeDisabled();
  await page.getByLabel("Table name").nth(1).fill("Visits");
  await expect(page.getByRole("button", { name: "Approve & build" })).toBeEnabled();
  await page.getByRole("button", { name: "Approve & build" }).click();
  await page.waitForURL(/\/a\//);
  expect(errors).toEqual([]);
});

test("form templates: save a form as a template, preview a starter against the table and install it", async ({ page }) => {
  await login(page);
  await page.goto("/");
  const baseId = (await page.locator("a[href^='/base/']").first().getAttribute("href"))!.split("/")[2];
  await page.goto(`/base/${baseId}`);
  await page.waitForURL(/\/base\/[^/]+\/[^/]+\/[^/?]+/);
  await page.getByRole("button", { name: "Form", exact: true }).first().click();
  await expect(page.getByRole("tablist", { name: "Form designer" })).toBeVisible();
  await page.getByRole("button", { name: "Templates" }).click();
  const dlg = page.getByRole("dialog");
  const tname = `Intake ${Date.now()}`;
  await dlg.getByLabel("Template name").fill(tname);
  await dlg.getByRole("button", { name: "Save template" }).click();
  await expect(dlg.getByText(`Saved “${tname}”`)).toBeVisible();
  await dlg.getByRole("button", { name: new RegExp(tname) }).click();
  await expect(dlg.getByRole("region", { name: "Template preview" })).toContainText(/questions match fields/);
  await dlg.getByRole("button", { name: /Internal request/ }).click();
  await expect(dlg.getByRole("region", { name: "Template preview" })).toContainText(/Request/);
  await dlg.getByRole("button", { name: new RegExp(tname) }).click();
  await expect(dlg.getByRole("button", { name: "Install as new form" })).toBeEnabled();
  await dlg.getByRole("button", { name: "Install as new form" }).click();
  await expect(page.getByRole("tablist", { name: "Form designer" })).toBeVisible();
  await expect(page.locator(".fd-items > li:not(.fd-drop)").first()).toBeVisible();
});
