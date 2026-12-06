import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 45_000,
  use: {
    baseURL: "http://localhost:3000",
    channel: "chrome",
    headless: true,
  },
});
