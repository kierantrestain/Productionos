/**
 * Hosted onboarding in a real browser: register → land in a new organisation as owner → reload keeps the
 * session → sign out → sign back in → forgot-password page responds without revealing accounts.
 * Requires SIGNUP_MODE=open on the server under test.
 */
import { expect, test } from "@playwright/test";

const stamp = Date.now();
const email = `e2e-founder-${stamp}@example.test`;
const PW = "e2e-founder-password";

test.describe.serial("hosted onboarding", () => {
  test("register a new organisation and sign back in", async ({ page }) => {
    await page.goto("/signup");
    await page.fill("#orgName", `E2E Org ${stamp}`);
    await page.fill("#name", "E2E Founder");
    await page.fill("#email", email);
    await page.fill("#password", PW);
    await page.getByRole("button", { name: "Create organisation" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 30_000 });
    await expect(page.getByText(`E2E Org ${stamp}`).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(`E2E Org ${stamp}`).first()).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(/\/login/);
    await page.fill("#email", email); await page.fill("#password", PW);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"));
    await expect(page.getByText(`E2E Org ${stamp}`).first()).toBeVisible();
  });

  test("forgot password never reveals whether an account exists", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.fill("#email", `nobody-${stamp}@example.test`);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.locator(".notice[role=status]")).toContainText("If an account exists");
  });

  test("a wrong password is refused with a generic message", async ({ page }) => {
    await page.goto("/login");
    await page.fill("#email", email); await page.fill("#password", "not-the-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.locator(".notice.bad[role=alert]")).toContainText("Email or password is incorrect");
  });
});
