import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  timeout: 180000,
  expect: { timeout: 20000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: process.env.APOLLORUN_URL ?? "http://127.0.0.1:4173",
    viewport: { width: 1280, height: 810 },
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  },
});
