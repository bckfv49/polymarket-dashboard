import { defineConfig } from "@playwright/test";

const isStatic =
  process.env.TEST_STATIC === "1" ||
  process.env.npm_lifecycle_event === "test:static";
const baseURL =
  process.env.TEST_URL ??
  (isStatic
    ? "http://127.0.0.1:8766/polymarket-dashboard/"
    : "http://127.0.0.1:8765");
export default defineConfig({
  testDir: "tests",
  testMatch: isStatic
    ? ["**/static.spec.ts", "**/screens.spec.ts"]
    : [
        "**/terminal.spec.ts",
        "**/audit.spec.ts",
        "**/controls.spec.ts",
        "**/screens.spec.ts",
      ],
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: process.env.TEST_URL
    ? undefined
    : {
        command: isStatic
          ? "python -m http.server 8766 --bind 127.0.0.1 --directory static-dist"
          : "python -m uvicorn app:app --port 8765",
        url: baseURL,
        reuseExistingServer: false,
      },
});
