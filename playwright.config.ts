import { defineConfig } from "@playwright/test";

const baseURL = process.env.TEST_URL ?? "http://127.0.0.1:8765";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: process.env.TEST_URL
    ? undefined
    : {
        command: "python -m uvicorn app:app --port 8765",
        url: baseURL,
        reuseExistingServer: false,
      },
});
