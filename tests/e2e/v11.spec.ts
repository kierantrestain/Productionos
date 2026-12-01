/**
 * V1.1 journeys in a real browser + real database: install the Recruitment system, share its relational
 * application form, answer it anonymously (published choices, nested candidate creation), see the records;
 * relationship diagram with suggestions; AI Connections.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

const PW = process.env.DEMO_PASSWORD ?? "demo-password-local-only";
async function login(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto("/login"); await page.fill("#email", "owner@demo.bangonos.test"); await page.fill("#password", PW);
  await page.click("button:has-text('Sign in')"); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}
let baseId = ""; let formUrl = "";

test.describe.serial("V1.1", () => {
  test("Recruitment system: share the application form, answer it anonymously, see the new records", async ({ browser }) => {
    const p = await login(browser);
    await p.goto("/templates");
    await p.getByLabel("Use app template Recruitment Agency").first().click();
    await p.waitForURL(/\/a\//, { timeout: 90_000 });
    await p.goto("/");
    await p.getByRole("link", { name: /Recruitment agency \(demo\)/ }).first().click();
    await p.waitForURL(/\/base\//); baseId = new URL(p.url()).pathname.split("/")[2];
    await p.locator(".p-tables").getByRole("button", { name: "Applications" }).click();
    await p.locator(".p-views a.p-viewitem", { hasText: "Apply for a role" }).click();
    await p.getByRole("tab", { name: "Share" }).click();
    formUrl = await p.getByLabel("Form link").inputValue();
    expect(formUrl).toMatch(/\/form\//);
    await expect(p.getByAltText(/QR code/)).toBeVisible();
    await p.context().close();

    const anon = await (await browser.newContext()).newPage();
    await anon.goto(formUrl);
    await expect(anon.getByRole("heading", { name: "Apply for a role" })).toBeVisible();
    await anon.getByRole("combobox", { name: /Role/ }).click();
    await anon.getByRole("option", { name: /Practice Nurse \(demo\)/ }).click();
    await expect(anon.locator(".fr-chips")).toContainText("Practice Nurse");
    const about = anon.getByRole("combobox", { name: /About you/ });
    await about.click(); await about.fill("Casey E2E");
    await anon.getByRole("option", { name: /Create a new one/ }).click();
    await anon.locator("fieldset.fr-nested input").nth(1).fill("casey.e2e@example.test");
    await anon.getByRole("button", { name: "Add", exact: true }).click();
    await anon.getByLabel("Cover note").fill("Keen to join.");
    await anon.getByRole("button", { name: "Submit" }).click();
    await expect(anon.getByText("Thanks — we'll be in touch within 5 working days.")).toBeVisible();
    await anon.context().close();

    const o = await login(browser);
    await o.goto(`/base/${baseId}`);
    await o.locator(".p-tables").getByRole("button", { name: "Candidates" }).click();
    await expect(o.locator(".g-row", { hasText: "Casey E2E" })).toHaveCount(1);
    await o.context().close();
  });

  test("relationship diagram shows cardinality and suggestions", async ({ browser }) => {
    const p = await login(browser);
    await p.goto(`/base/${baseId}/relationships`);
    await expect(p.getByRole("region", { name: "Relationship diagram" })).toBeVisible();
    await expect(p.locator("svg text", { hasText: /many-to-one|one-to-many/ }).first()).toBeVisible();
    await p.getByRole("button", { name: "Suggestions" }).click();
    await expect(p.getByRole("complementary", { name: "Suggestions" })).toBeVisible();
    await p.context().close();
  });

  test("AI Connections explains every provider and checks the MCP server", async ({ browser }) => {
    const p = await login(browser);
    await p.goto("/workspace/ai");
    for (const name of ["OpenAI", "Claude", "Gemini", "Grok", "Private model"]) await expect(p.getByRole("region", { name })).toBeVisible();
    await p.getByRole("button", { name: /Use Bang On OS inside Claude/ }).click();
    await expect(p.getByText(/claude mcp add --transport http bang-on-os/)).toBeVisible();
    await p.getByRole("button", { name: "Check server" }).click();
    await expect(p.getByText(/is reachable at/)).toBeVisible();
    await p.context().close();
  });
});
