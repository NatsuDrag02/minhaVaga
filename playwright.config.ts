import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 45_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:3100",
    channel: "msedge",
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm.cmd run start -- -p 3100 -H 127.0.0.1",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3100",
      ADMIN_EMAIL: "admin@altodosfranceses.com.br",
      ADMIN_PASSWORD: "E2eStrongPassword!2026",
      ADMIN_SESSION_SECRET: "e2e-test-session-secret-with-more-than-32-chars",
      MERCADOPAGO_WEBHOOK_SECRET: "e2e-mp-webhook-secret",
      STRIPE_SECRET_KEY: "sk_test_dummy_for_webhook_check",
      STRIPE_WEBHOOK_SECRET: "whsec_e2e_dummy_secret",
    },
  },
});
