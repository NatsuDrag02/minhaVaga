import fs from "fs/promises";
import path from "path";
import { expect, test } from "@playwright/test";

const LOCAL_DB_PATH = path.join(process.cwd(), ".local-preview-db.json");
const ADMIN_EMAIL = "admin@altodosfranceses.com.br";
const ADMIN_PASSWORD = "E2eStrongPassword!2026";

test.describe("E2E Full Flow — Condomínio Alto dos Franceses", () => {
  test.beforeAll(async () => {
    await fs.rm(LOCAL_DB_PATH, { force: true });
  });

  test.afterAll(async () => {
    await fs.rm(LOCAL_DB_PATH, { force: true });
  });

  test("1. Homepage security headers, 3D Three.js canvas, zero test notices & plan toggle", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    // Verify HTTP security headers
    const headers = response?.headers() || {};
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["x-powered-by"]).toBeUndefined();

    // Verify Three.js canvas renders with real dimensions
    const canvas = page.locator("canvas").first();
    await expect(canvas).toBeVisible({ timeout: 10_000 });
    const box = await canvas.boundingBox();
    expect(box?.width).toBeGreaterThan(600);
    expect(box?.height).toBeGreaterThan(400);

    // Verify zero test/demo/preview notices, no "Subsolo", "Coberta", "Vaga Privativa", or generic car-size copy, AND no public admin link
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toMatch(
      /Preview local|Modo Demo|Modo demonstração|admin123|Painel do Anunciante|Subsolo|Vaga Coberta|\bCoberta\b|Vaga Privativa|hatch, sedan ou SUV/i
    );
    await expect(page.locator('a[href="/admin"]')).toHaveCount(0);

    // Verify anchor scroll to #vagas clears sticky header cleanly (UX spacing check)
    await page.getByRole("link", { name: /Reservar vaga/i }).first().click();
    await page.waitForTimeout(450);
    const headingBox = await page
      .getByRole("heading", { name: /Disponibilidade e valores/i })
      .boundingBox();
    expect(headingBox).toBeTruthy();
    expect(headingBox!.y).toBeGreaterThanOrEqual(56);

    // Verify live 3D topographic view in #vagas + Perspective toggle + compact single-screen Step 1
    await expect(page.getByText(/Localização da vaga no condomínio/i)).toBeVisible();
    const topoCanvas = page.locator("#vagas canvas").first();
    await expect(topoCanvas).toBeVisible({ timeout: 10_000 });
    const topoBox = await topoCanvas.boundingBox();
    expect(topoBox?.width).toBeGreaterThan(300);
    expect(topoBox?.height).toBeGreaterThan(220);
    await expect(page.getByRole("button", { name: /Perspectiva 3D/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Visão Topográfica/i })).toBeVisible();

    // Verify Step 1 BookingWidget fits cleanly within a single viewport height
    const bookingBox = await page.locator("#booking-panel").boundingBox();
    expect(bookingBox).toBeTruthy();
    expect(bookingBox!.height).toBeLessThan(680);

    // Verify Diária <-> Mensal live quote toggle on Step 1
    await page.getByRole("button", { name: /Mensal/i }).click();
    await expect(page.getByText("R$ 280,00").first()).toBeVisible();
    await page.getByRole("button", { name: /Diária/i }).click();
    await expect(page.getByText("R$ 25,00").first()).toBeVisible();

    // Advance to Step 2 and verify ONLY Mercado Pago + WhatsApp payment options exist
    await page.getByRole("button", { name: /Continuar reserva/i }).click();
    await expect(page.getByText("Pix (Mercado Pago)")).toBeVisible();
    await expect(page.getByText("Cartão / Saldo Mercado Pago")).toBeVisible();
    await expect(page.getByText("Combinar pelo WhatsApp")).toBeVisible();
    await expect(page.getByText("Apple Pay / Cartão")).toHaveCount(0);
    await expect(page.getByText("NuPay (Nubank)")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
  });

  test("2. Full reservation lifecycle: public booking -> admin login -> confirm -> calendar locked + XSS safety", async ({
    page,
    request,
  }) => {
    let dialogTriggered = false;
    page.on("dialog", async (dialog) => {
      dialogTriggered = true;
      await dialog.dismiss();
    });

    await page.goto("/");

    // Step 1 -> Step 2 progressive disclosure
    await page.getByRole("button", { name: /Continuar reserva/i }).click();

    // Expand optional apartment/vehicle details and fill guest form (with XSS probe payload in guestName)
    await page.fill("#guest-name", 'Carlos <img src=x onerror="alert(1)">');
    await page.fill("#guest-phone", "98991234567");
    await page.getByRole("button", { name: /Informar apartamento e veículo/i }).click();
    await page.fill("#guest-apt", "Rio Sena 904");
    await page.fill("#vehicle-model", "Civic Cinza");
    await page.fill("#vehicle-plate", "SLZ-7E42");

    // Choose WhatsApp manual so it succeeds without external live MP token in E2E
    await page.getByText("Combinar pelo WhatsApp").click();
    await page.getByRole("button", { name: /Solicitar pelo WhatsApp/i }).click();

    // Verify PENDING reservation card renders with strong AF-XXXXXX code
    const badge = page.getByText(/Aguardando Pagamento • AF-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}/);
    await expect(badge).toBeVisible({ timeout: 10_000 });
    const badgeText = await badge.innerText();
    const codeMatch = badgeText.match(/AF-[A-Z0-9]{6}/);
    expect(codeMatch).toBeTruthy();
    const bookingCode = codeMatch![0];

    // Public status API must hide spotCode while PENDING
    const pendingApiRes = await request.get(`/api/bookings?code=${bookingCode}`);
    expect(pendingApiRes.status()).toBe(200);
    const pendingApiJson = await pendingApiRes.json();
    expect(pendingApiJson.status).toBe("PENDING");
    expect(pendingApiJson.spotCode).toBeNull();

    // Unauthenticated admin API must return 401
    const unauthDash = await request.get("/api/admin/dashboard");
    expect(unauthDash.status()).toBe(401);

    // Forged Mercado Pago webhook must return 401
    const forgedMp = await request.post("/api/webhooks/mercadopago", {
      data: { data: { id: "123456" } },
      headers: { "x-signature": "ts=1700000000,v1=invalid", "x-request-id": "req-1" },
    });
    expect(forgedMp.status()).toBe(401);

    // Forged Stripe webhook must return 400
    const forgedStripe = await request.post("/api/webhooks/stripe", {
      data: { type: "checkout.session.completed" },
      headers: { "stripe-signature": "t=1700000000,v1=forged" },
    });
    expect(forgedStripe.status()).toBe(400);

    // Navigate to /admin and test wrong password first
    await page.goto("/admin");
    await page.fill("#admin-email", ADMIN_EMAIL);
    await page.fill("#admin-pass", "WrongPassword123");
    await page.getByRole("button", { name: /Entrar no painel/i }).click();
    await expect(page.getByText("E-mail ou senha incorretos.")).toBeVisible();

    // Now sign in with real admin password
    await page.fill("#admin-pass", ADMIN_PASSWORD);
    await page.getByRole("button", { name: /Entrar no painel/i }).click();
    await expect(page.getByText("Gestão de Vagas — Alto dos Franceses")).toBeVisible();

    // Verify booking appears in Reservas AND XSS did NOT execute
    await expect(page.getByText(bookingCode)).toBeVisible();
    expect(dialogTriggered).toBe(false);

    // Confirm payment in /admin
    await page.getByRole("button", { name: /Confirmar manualmente/i }).first().click();
    await expect(page.getByText(/Confirmada \(Datas bloqueadas\)/i)).toBeVisible();

    // Public status API now reveals spotCode automatically!
    const confirmedApiRes = await request.get(`/api/bookings?code=${bookingCode}`);
    const confirmedApiJson = await confirmedApiRes.json();
    expect(confirmedApiJson.status).toBe("CONFIRMED");
    expect(confirmedApiJson.spotCode).toBe("V-14");

    // Verify Multi-owner 0% commission tab works end-to-end
    await page.getByRole("button", { name: /Recebedores \/ Condôminos/i }).click();
    await page.fill('input[placeholder="Ex.: Carlos Eduardo"]', "Ana Vizinha");
    await page.fill('input[placeholder="Torre Rio Anil — 1104"]', "Torre Rio Anil — 604");
    await page.fill('input[placeholder="5598999990000"]', "5598998887777");
    await page.getByRole("button", { name: /Salvar condômino recebedor/i }).click();
    await expect(page.getByText("Ana Vizinha")).toBeVisible();

    // Return to homepage and verify confirmed booking now shows under Datas já reservadas
    await page.goto("/");
    await expect(page.getByText("Datas já reservadas:")).toBeVisible();
  });

  test("3. Mobile 390x844 responsive layout renders cleanly without horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: /Continuar reserva/i })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
