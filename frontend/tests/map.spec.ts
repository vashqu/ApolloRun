import { expect, test } from "@playwright/test";

test("solar map, 3D controls and interactive day animation", async ({
  page,
  context,
}) => {
  const issues: string[] = [];
  page.on("pageerror", (e) => issues.push(e.message));
  const first = page.waitForResponse(
    (r) => r.url().includes("/api/shadows?") && r.ok(),
  );
  await page.goto("/");
  const result = await (await first).json();
  expect(result.display_limited).toBeFalsy();
  if (!result.solar.night)
    expect(result.shadows.features.length).toBeGreaterThan(0);
  await expect(page.getByTitle("Toggle 3D buildings")).toBeVisible();
  await page.getByTitle("Toggle 3D buildings").click();
  await expect(page.getByTitle("Toggle 3D buildings")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTitle("Map layers").click();
  const shadows = page.getByRole("button", { name: "shadows", exact: true });
  await shadows.click();
  await expect(shadows).toHaveAttribute("aria-pressed", "false");
  await page.getByTitle("Map layers").click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Explore" })
    .click();
  const original = await page
    .getByLabel("Departure time", { exact: true })
    .inputValue();
  await page.getByRole("button", { name: "Play sun animation" }).click();
  await expect(
    page.getByLabel("Departure time", { exact: true }),
  ).not.toHaveValue(original);
  await page.getByRole("button", { name: "Pause sun animation" }).click();
  await page.getByTitle("Toggle light and dark theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.evaluate(
    async () => await navigator.serviceWorker.ready.then(() => true),
  );
  const cdp = await context.newCDPSession(page);
  const install = await cdp.send("Page.getInstallabilityErrors");
  expect(install.installabilityErrors).toEqual([]);
  expect(issues).toEqual([]);
});
