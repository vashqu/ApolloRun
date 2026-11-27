import { expect, test } from "@playwright/test";
test("Athens course generates, saves, reopens and exports with the network offline", async ({
  page,
  context,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  await page.goto("/");
  await page.getByLabel("Departure date").fill("2026-06-21");
  await page.getByLabel("Departure time", { exact: true }).fill("09:00");
  await page
    .getByRole("button", { name: "Generate routes", exact: true })
    .click();
  const comparison = page.getByRole("heading", { name: "Compare routes" });
  await expect(comparison.or(page.locator(".form-error"))).toBeVisible({
    timeout: 60000,
  });
  expect(await page.locator(".form-error").allTextContents()).toEqual([]);
  await expect(comparison).toBeVisible();
  await page.getByRole("button", { name: "Save route", exact: true }).click();
  await expect(
    page
      .locator(".result-actions")
      .getByRole("button", { name: "Saved", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Saved" })
    .click();
  await page.getByRole("button", { name: /Best match.*km/ }).click();
  await expect(
    page.getByRole("heading", { name: "Compare routes" }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export to Garmin", exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/\.gpx$/);
  const manifest = await page.evaluate(
    async () => await (await fetch("/manifest.webmanifest")).json(),
  );
  expect(manifest.display).toBe("standalone");
  expect(
    manifest.icons.some((i: { sizes: string }) => i.sizes === "512x512"),
  ).toBe(true);
  expect(pageErrors).toEqual([]);
});
test("mobile foreground GPS pause, recovery, wake lock and segmented activity", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({
    longitude: 23.7348,
    latitude: 37.9755,
    accuracy: 4,
  });
  // Platform permission and power policy are emulated. The recording/storage lifecycle is real.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async () => {
          document.documentElement.setAttribute("data-test-lock", "acquired");
          return {
            release: async () =>
              document.documentElement.setAttribute(
                "data-test-lock",
                "released",
              ),
            addEventListener: () => undefined,
          };
        },
      },
    });
  });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Mobile navigation" });
  await nav.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Start run", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-test-lock",
    "acquired",
  );
  await expect(page.getByText("GPS ready", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause run" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-test-lock",
    "released",
  );
  await page.reload();
  await nav.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByRole("button", { name: "Resume run" })).toBeVisible();
  await context.setGeolocation({
    longitude: 23.73494,
    latitude: 37.9755,
    accuracy: 4,
  });
  await page.getByRole("button", { name: "Resume run" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-test-lock",
    "acquired",
  );
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((r, j) => {
          const q = indexedDB.open("heliorun-fieldbook");
          q.onsuccess = () => r(q.result);
          q.onerror = () => j(q.error);
        });
        return new Promise<number>((r, j) => {
          const q = db.transaction("samples").objectStore("samples").count();
          q.onsuccess = () => {
            r(q.result);
            db.close();
          };
          q.onerror = () => j(q.error);
        });
      }),
    )
    .toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Run complete" }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "Saved", exact: true }).click();
  await page.getByRole("button", { name: /^Runs/ }).click();
  await page.getByRole("button", { name: /Open run.*km/ }).click();
  await expect(page.getByRole("heading", { name: "Run review" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export activity GPX" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.gpx$/);
});
