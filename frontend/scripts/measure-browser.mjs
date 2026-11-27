// Run against a production deployment. Fresh profiles avoid service-worker carryover.
import { chromium } from "playwright";
const browser = await chromium.launch({
  args: ["--enable-unsafe-swiftshader"],
});
try {
  for (const [name, viewport] of [
    ["desktop", { width: 1360, height: 820 }],
    ["mobile viewport", { width: 393, height: 852 }],
  ]) {
    const page = await browser.newPage({ viewport });
    await page.goto(process.env.APOLLORUN_URL ?? "http://127.0.0.1:8080");
    await page.waitForFunction(
      () =>
        performance.getEntriesByName("apollorun-shadows-first-frame").length >
        0,
      undefined,
      { timeout: 60000 },
    );
    const entries = await page.evaluate(() => {
      const marks = Object.fromEntries(
        [
          "first-contentful-paint",
          "apollorun-map-first-frame",
          "apollorun-shadows-first-frame",
        ].map((n) => [
          n,
          Math.round(performance.getEntriesByName(n)[0]?.startTime ?? 0),
        ]),
      );
      const resources = performance
        .getEntriesByType("resource")
        .filter(
          (r) =>
            r.name.includes("/api/map?") || r.name.includes("/api/shadows?"),
        )
        .map((r) => ({
          layer: r.name.includes("shadows?") ? "shadows" : "map",
          bytes: r.encodedBodySize,
          uncompressed: r.decodedBodySize,
        }));
      return { milliseconds: marks, resources };
    });
    console.log(name, JSON.stringify(entries));
    await page.close();
  }
} finally {
  await browser.close();
}
