import { MercadoPagoConfig, Payment, PaymentRefund, Preference } from "mercadopago";
import Stripe from "stripe";
import { decryptSecret } from "./security";
import type { OwnerRecord, PaymentProvider, RentalPlan } from "./types";

export function resolveOwnerMercadoPagoToken(owner: OwnerRecord): string | null {
  if (owner.payoutMode === "MERCADOPAGO_DIRECT") {
    return decryptSecret(owner.mpAccessToken)?.trim() || null;
  }
  if (owner.payoutMode === "ADMIN_DEFAULT") {
    return process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() || null;
  }
  return null;
}

export function resolveOwnerStripeConfig(owner: OwnerRecord): {
  secretKey: string | null;
  connectedAccountId: string | null;
} {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim() || null;
  if (!secretKey) return { secretKey: null, connectedAccountId: null };

  if (owner.payoutMode === "STRIPE_DIRECT" && owner.stripeAccountId?.trim()) {
    return { secretKey, connectedAccountId: owner.stripeAccountId.trim() };
  }
  if (owner.payoutMode === "ADMIN_DEFAULT") {
    return { secretKey, connectedAccountId: null };
  }
  return { secretKey: null, connectedAccountId: null };
}

export function resolveOwnerNuPayConfig(owner: OwnerRecord): {
  baseUrl: string;
  merchantKey: string | null;
  merchantToken: string | null;
} {
  const baseUrl = (
    process.env.NUPAY_API_BASE_URL || "https://api.spinpay.com.br"
  ).replace(/\/$/, "");

  const decKey = decryptSecret(owner.nupayMerchantKey)?.trim() || null;
  const decToken = decryptSecret(owner.nupayMerchantToken)?.trim() || null;

  if (owner.payoutMode === "NUPAY_DIRECT" && decKey && decToken) {
    return {
      baseUrl,
      merchantKey: decKey,
      merchantToken: decToken,
    };
  }
  if (owner.payoutMode === "ADMIN_DEFAULT") {
    return {
      baseUrl,
      merchantKey: process.env.NUPAY_MERCHANT_KEY?.trim() || null,
      merchantToken: process.env.NUPAY_MERCHANT_TOKEN?.trim() || null,
    };
  }
  return { baseUrl, merchantKey: null, merchantToken: null };
}

function buildStaticPixCopyPaste(params: {
  pixKey: string;
  receiverName: string;
  city: string;
  amountBRL: number;
  txid: string;
}): string {
  const field = (id: string, value: string) =>
    `${id}${String(value.length).padStart(2, "0")}${value}`;

  const cleanName = params.receiverName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 ]/g, "")
    .slice(0, 25)
    .toUpperCase();

  const cleanCity = params.city
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 ]/g, "")
    .slice(0, 15)
    .toUpperCase();

  const cleanTxid =
    params.txid.replace(/[^a-zA-Z0-9]/g, "").slice(0, 25) || "ALTOFRANCESES";

  const merchantAccount =
    field("00", "br.gov.bcb.pix") + field("01", params.pixKey.trim());

  const payloadWithoutCrc =
    field("00", "01") +
    field("26", merchantAccount) +
    field("52", "0000") +
    field("53", "986") +
    field("54", params.amountBRL.toFixed(2)) +
    field("58", "BR") +
    field("59", cleanName || "ALTO DOS FRANCESES") +
    field("60", cleanCity || "SAO LUIS") +
    field("62", field("05", cleanTxid)) +
    "6304";

  let crc = 0xffff;
  for (let i = 0; i < payloadWithoutCrc.length; i++) {
    crc ^= payloadWithoutCrc.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  const crcHex = crc.toString(16).toUpperCase().padStart(4, "0");
  return `${payloadWithoutCrc}${crcHex}`;
}

export interface PaymentCreationResult {
  provider: PaymentProvider;
  externalPaymentId: string | null;
  checkoutUrl: string | null;
  pixQrCode: string | null;
  pixQrCodeBase64: string | null;
  receiverLabel: string;
  autoConfirmSupported: boolean;
  note: string;
}

export async function createPaymentForBooking(params: {
  bookingCode: string;
  spotTitle: string;
  planType: RentalPlan;
  startDate: string;
  endDate: string;
  totalCents: number;
  guestName: string;
  guestPhone: string;
  guestEmail?: string;
  owner: OwnerRecord;
  requestedProvider: PaymentProvider;
}): Promise<PaymentCreationResult> {
  const amountBRL = Number((params.totalCents / 100).toFixed(2));
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/$/,
    ""
  );
  const isHttps = appUrl.startsWith("https://");

  const receiverLabel = params.owner.isPrimaryAdmin
    ? "Proprietário da Vaga (0% comissão)"
    : `${params.owner.name} — repasse direto (0% comissão)`;

  const description = `${params.spotTitle} — ${
    params.planType === "MONTHLY" ? "Mensalidade" : "Diária"
  } (${params.startDate} a ${params.endDate}) [${params.bookingCode}]`;

  if (params.requestedProvider === "WHATSAPP_MANUAL") {
    return {
      provider: "WHATSAPP_MANUAL",
      externalPaymentId: null,
      checkoutUrl: null,
      pixQrCode: null,
      pixQrCodeBase64: null,
      receiverLabel,
      autoConfirmSupported: false,
      note: "Solicitação registrada como pendente. Conclua o acerto pelo WhatsApp para bloqueio definitivo da vaga.",
    };
  }

  if (
    params.requestedProvider === "PIX_MANUAL" ||
    params.owner.payoutMode === "PIX_DIRECT"
  ) {
    if (!params.owner.pixKey?.trim()) {
      throw new Error(
        "O pagamento via Pix direto ainda não está disponível para esta vaga. Escolha outra forma de pagamento."
      );
    }
    const copyPaste = buildStaticPixCopyPaste({
      pixKey: params.owner.pixKey,
      receiverName: params.owner.pixReceiverName || params.owner.name,
      city: "Sao Luis",
      amountBRL,
      txid: params.bookingCode,
    });
    return {
      provider: "PIX_MANUAL",
      externalPaymentId: `pix-direct-${params.bookingCode}`,
      checkoutUrl: null,
      pixQrCode: copyPaste,
      pixQrCodeBase64: null,
      receiverLabel,
      autoConfirmSupported: false,
      note: "Pix gerado diretamente para a chave do proprietário (0% comissão). A vaga será confirmada assim que o pagamento for identificado.",
    };
  }

  if (params.requestedProvider === "APPLE_PAY") {
    const stripeCfg = resolveOwnerStripeConfig(params.owner);
    if (!stripeCfg.secretKey) {
      throw new Error(
        "O pagamento via Apple Pay / Cartão ainda não foi habilitado para esta vaga. Escolha outra opção."
      );
    }

    const stripe = new Stripe(stripeCfg.secretKey);
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      currency: "brl",
      client_reference_id: params.bookingCode,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "brl",
            unit_amount: params.totalCents,
            product_data: {
              name: params.spotTitle,
              description: `${
                params.planType === "MONTHLY" ? "Mensalidade" : "Diária"
              } • ${params.startDate} a ${params.endDate} • Reserva ${params.bookingCode}`,
            },
          },
        },
      ],
      metadata: {
        booking_code: params.bookingCode,
        owner_id: params.owner.id,
        commission_cents: "0",
      },
      ...(stripeCfg.connectedAccountId
        ? {
            payment_intent_data: {
              application_fee_amount: 0,
              transfer_data: {
                destination: stripeCfg.connectedAccountId,
              },
            },
          }
        : {}),
      success_url: `${appUrl}/?reserva=${params.bookingCode}&pagamento=aprovado`,
      cancel_url: `${appUrl}/?reserva=${params.bookingCode}&pagamento=cancelado`,
    });

    return {
      provider: "APPLE_PAY",
      externalPaymentId: session.id,
      checkoutUrl: session.url,
      pixQrCode: null,
      pixQrCodeBase64: null,
      receiverLabel,
      autoConfirmSupported: true,
      note: "Pagamento via Apple Pay / Cartão. Assim que aprovado, sua reserva é confirmada automaticamente na plataforma sem necessidade de WhatsApp.",
    };
  }

  if (params.requestedProvider === "NUPAY") {
    const nupayCfg = resolveOwnerNuPayConfig(params.owner);
    if (!nupayCfg.merchantKey || !nupayCfg.merchantToken) {
      throw new Error(
        "O pagamento via NuPay ainda não foi habilitado para esta vaga. Escolha outra opção."
      );
    }

    const cleanPhone = params.guestPhone.replace(/\D/g, "");
    const phoneDigits = cleanPhone.startsWith("55") ? cleanPhone.slice(2) : cleanPhone;

    const response = await fetch(`${nupayCfg.baseUrl}/v1/checkouts/payments`, {
      method: "POST",
      signal: AbortSignal.timeout(9000),
      headers: {
        "Content-Type": "application/json",
        "X-Merchant-Key": nupayCfg.merchantKey,
        "X-Merchant-Token": nupayCfg.merchantToken,
      },
      body: JSON.stringify({
        merchantOrderReference: params.bookingCode,
        amount: {
          value: amountBRL,
          currency: "BRL",
        },
        paymentMethod: {
          type: "nupay",
          authorizationType: "manually_authorized",
        },
        shopper: {
          firstName: params.guestName.split(" ")[0] || "Morador",
          lastName: params.guestName.split(" ").slice(1).join(" ") || "Condomino",
          email: params.guestEmail || "morador@altodosfranceses.com.br",
          phone: {
            country: "55",
            number: phoneDigits,
          },
        },
        returnUrl: `${appUrl}/?reserva=${params.bookingCode}&pagamento=aprovado`,
        ...(isHttps ? { callbackUrl: `${appUrl}/api/webhooks/nupay` } : {}),
        items: [
          {
            id: params.bookingCode,
            value: amountBRL,
            quantity: 1,
            description: description.slice(0, 120),
          },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.error("NuPay create payment failed:", response.status, errText);
      throw new Error(
        "Não foi possível iniciar o pagamento no NuPay no momento. Tente outra opção."
      );
    }

    const nupayData = (await response.json()) as {
      pspReferenceId?: string;
      paymentUrl?: string;
    };

    return {
      provider: "NUPAY",
      externalPaymentId: nupayData.pspReferenceId || params.bookingCode,
      checkoutUrl: nupayData.paymentUrl || null,
      pixQrCode: null,
      pixQrCodeBase64: null,
      receiverLabel,
      autoConfirmSupported: true,
      note: "Finalize no app do Nubank via NuPay. Assim que autorizado, sua reserva é confirmada automaticamente e as datas ficam bloqueadas.",
    };
  }

  const accessToken = resolveOwnerMercadoPagoToken(params.owner);
  if (!accessToken) {
    throw new Error(
      "O pagamento via Mercado Pago ainda não foi habilitado para esta vaga. Escolha outra opção."
    );
  }

  const client = new MercadoPagoConfig({
    accessToken,
    options: { timeout: 9000 },
  });

  const webhookUrl = isHttps ? `${appUrl}/api/webhooks/mercadopago` : undefined;

  if (params.requestedProvider === "MERCADOPAGO_PIX") {
    const paymentApi = new Payment(client);
    const created = await paymentApi.create({
      body: {
        transaction_amount: amountBRL,
        description,
        payment_method_id: "pix",
        external_reference: params.bookingCode,
        ...(webhookUrl ? { notification_url: webhookUrl } : {}),
        payer: {
          email: params.guestEmail || "morador@altodosfranceses.com.br",
          first_name: params.guestName.split(" ")[0] || "Morador",
          last_name: params.guestName.split(" ").slice(1).join(" ") || "Condomino",
        },
        metadata: {
          booking_code: params.bookingCode,
          owner_id: params.owner.id,
          commission: 0,
        },
      },
    });

    const txData = created.point_of_interaction?.transaction_data;

    return {
      provider: "MERCADOPAGO_PIX",
      externalPaymentId: created.id ? String(created.id) : null,
      checkoutUrl: txData?.ticket_url || null,
      pixQrCode: txData?.qr_code || null,
      pixQrCodeBase64: txData?.qr_code_base64 || null,
      receiverLabel,
      autoConfirmSupported: true,
      note: "Pague o Pix pelo app do seu banco (inclusive Nubank). A confirmação é automática em segundos — não precisa enviar comprovante no WhatsApp.",
    };
  }

  const preferenceApi = new Preference(client);
  const pref = await preferenceApi.create({
    body: {
      items: [
        {
          id: params.bookingCode,
          title: description.slice(0, 250),
          quantity: 1,
          unit_price: amountBRL,
          currency_id: "BRL",
        },
      ],
      external_reference: params.bookingCode,
      ...(webhookUrl ? { notification_url: webhookUrl } : {}),
      back_urls: {
        success: `${appUrl}/?reserva=${params.bookingCode}&pagamento=aprovado`,
        pending: `${appUrl}/?reserva=${params.bookingCode}&pagamento=pendente`,
        failure: `${appUrl}/?reserva=${params.bookingCode}&pagamento=recusado`,
      },
      ...(isHttps ? { auto_return: "approved" as const } : {}),
      metadata: {
        booking_code: params.bookingCode,
        owner_id: params.owner.id,
        commission: 0,
      },
    },
  });

  return {
    provider: "MERCADOPAGO_CHECKOUT",
    externalPaymentId: pref.id || null,
    checkoutUrl: pref.init_point || pref.sandbox_init_point || null,
    pixQrCode: null,
    pixQrCodeBase64: null,
    receiverLabel,
    autoConfirmSupported: true,
    note: "Finalize no Checkout Seguro do Mercado Pago. Assim que aprovado, sua reserva é confirmada automaticamente sem precisar de WhatsApp.",
  };
}

/**
 * Verifies live payment status AND strictly validates amount + currency + booking reference
 * against the upstream provider API before returning APPROVED.
 */
export async function checkLivePaymentStatus(params: {
  provider: PaymentProvider;
  externalPaymentId: string | null;
  bookingCode: string;
  expectedTotalCents: number;
  owner: OwnerRecord | null;
}): Promise<"APPROVED" | "REJECTED" | "CANCELLED" | "PENDING"> {
  if (!params.externalPaymentId) return "PENDING";

  try {
    if (
      params.provider === "MERCADOPAGO_PIX" ||
      params.provider === "MERCADOPAGO_CHECKOUT"
    ) {
      const token =
        (params.owner ? resolveOwnerMercadoPagoToken(params.owner) : null) ||
        (params.owner?.payoutMode === "MERCADOPAGO_DIRECT"
          ? null
          : process.env.MERCADOPAGO_ACCESS_TOKEN?.trim());
      if (!token) return "PENDING";

      const client = new MercadoPagoConfig({ accessToken: token });
      const paymentApi = new Payment(client);

      if (/^\d+$/.test(params.externalPaymentId)) {
        const payment = await paymentApi.get({ id: params.externalPaymentId });
        const paidCents = Math.round((payment.transaction_amount || 0) * 100);
        const currencyOk = !payment.currency_id || payment.currency_id === "BRL";
        const refOk =
          !payment.external_reference ||
          payment.external_reference === params.bookingCode;

        if (
          payment.status === "approved" &&
          paidCents === params.expectedTotalCents &&
          currencyOk &&
          refOk
        ) {
          return "APPROVED";
        }
        if (payment.status === "rejected") return "REJECTED";
        if (payment.status === "cancelled") return "CANCELLED";
        return "PENDING";
      }

      // Checkout Pro Preference ID fallback: search payments by external_reference
      const searchRes = await paymentApi.search({
        options: { external_reference: params.bookingCode },
      });
      const results = searchRes.results || [];
      const approvedMatch = results.find(
        (p) =>
          p.status === "approved" &&
          Math.round((p.transaction_amount || 0) * 100) === params.expectedTotalCents &&
          (!p.currency_id || p.currency_id === "BRL")
      );
      if (approvedMatch) return "APPROVED";
      return "PENDING";
    }

    if (params.provider === "APPLE_PAY") {
      const stripeCfg = params.owner
        ? resolveOwnerStripeConfig(params.owner)
        : { secretKey: process.env.STRIPE_SECRET_KEY?.trim() || null };
      if (!stripeCfg.secretKey) return "PENDING";

      const stripe = new Stripe(stripeCfg.secretKey);
      const session = await stripe.checkout.sessions.retrieve(
        params.externalPaymentId
      );
      const refMatches =
        session.metadata?.booking_code === params.bookingCode ||
        session.client_reference_id === params.bookingCode;
      const amountMatches = session.amount_total === params.expectedTotalCents;
      const currencyMatches = (session.currency || "").toLowerCase() === "brl";

      if (
        session.payment_status === "paid" &&
        refMatches &&
        amountMatches &&
        currencyMatches
      ) {
        return "APPROVED";
      }
      if (session.status === "expired") return "CANCELLED";
      return "PENDING";
    }

    if (params.provider === "NUPAY") {
      const nupayCfg = params.owner
        ? resolveOwnerNuPayConfig(params.owner)
        : {
            baseUrl: (
              process.env.NUPAY_API_BASE_URL || "https://api.spinpay.com.br"
            ).replace(/\/$/, ""),
            merchantKey: process.env.NUPAY_MERCHANT_KEY?.trim() || null,
            merchantToken: process.env.NUPAY_MERCHANT_TOKEN?.trim() || null,
          };
      if (!nupayCfg.merchantKey || !nupayCfg.merchantToken) return "PENDING";

      const res = await fetch(
        `${nupayCfg.baseUrl}/v1/checkouts/payments/${encodeURIComponent(
          params.externalPaymentId
        )}/status`,
        {
          signal: AbortSignal.timeout(9000),
          headers: {
            "X-Merchant-Key": nupayCfg.merchantKey,
            "X-Merchant-Token": nupayCfg.merchantToken,
          },
        }
      );
      if (!res.ok) return "PENDING";
      const data = (await res.json()) as {
        status?: string;
        merchantOrderReference?: string;
        amount?: { value?: number; currency?: string };
      };
      const st = (data.status || "").toUpperCase();
      const refOk = data.merchantOrderReference === params.bookingCode;
      const amountOk =
        data.amount?.value !== undefined &&
        Math.round(data.amount.value * 100) === params.expectedTotalCents &&
        (!data.amount.currency || data.amount.currency.toUpperCase() === "BRL");

      if ((st === "COMPLETED" || st === "PAID" || st === "APPROVED") && refOk && amountOk) {
        return "APPROVED";
      }
      if ((st === "CANCELLED" || st === "EXPIRED") && refOk) return "CANCELLED";
      if ((st === "ERROR" || st === "REJECTED") && refOk) return "REJECTED";
      return "PENDING";
    }
  } catch (err) {
    console.error("checkLivePaymentStatus error:", err);
  }

  return "PENDING";
}

export async function fetchMercadoPagoPaymentStatus(
  paymentId: string,
  owner?: OwnerRecord | null
): Promise<{
  status: string;
  externalReference: string | null;
  amountCents: number;
  currency: string;
} | null> {
  const token =
    (owner ? resolveOwnerMercadoPagoToken(owner) : null) ||
    (owner?.payoutMode === "MERCADOPAGO_DIRECT"
      ? null
      : process.env.MERCADOPAGO_ACCESS_TOKEN?.trim());

  if (!token) return null;

  const client = new MercadoPagoConfig({ accessToken: token });
  const paymentApi = new Payment(client);
  const payment = await paymentApi.get({ id: paymentId });

  return {
    status: payment.status || "pending",
    externalReference: payment.external_reference || null,
    amountCents: Math.round((payment.transaction_amount || 0) * 100),
    currency: (payment.currency_id || "BRL").toUpperCase(),
  };
}

/**
 * Automatic full refund fallback if a late/concurrent payment arrives after
 * another booking already won the same dates (DOUBLE_BOOKING_CONFLICT).
 */
export async function refundExternalPayment(params: {
  provider: PaymentProvider;
  externalPaymentId: string | null;
  amountCents: number;
  owner: OwnerRecord | null;
}): Promise<{ refunded: boolean; detail: string }> {
  if (!params.externalPaymentId) {
    return { refunded: false, detail: "Sem externalPaymentId para estorno." };
  }

  try {
    if (
      params.provider === "MERCADOPAGO_PIX" ||
      params.provider === "MERCADOPAGO_CHECKOUT"
    ) {
      const token =
        (params.owner ? resolveOwnerMercadoPagoToken(params.owner) : null) ||
        (params.owner?.payoutMode === "MERCADOPAGO_DIRECT"
          ? null
          : process.env.MERCADOPAGO_ACCESS_TOKEN?.trim());
      if (!token || !/^\d+$/.test(params.externalPaymentId)) {
        return { refunded: false, detail: "Token ou ID numérico MP indisponível." };
      }

      const client = new MercadoPagoConfig({ accessToken: token, options: { timeout: 9000 } });
      const refundApi = new PaymentRefund(client);
      await refundApi.create({
        payment_id: params.externalPaymentId,
        body: {},
      });
      return { refunded: true, detail: "Estorno automático solicitado ao Mercado Pago." };
    }

    if (params.provider === "APPLE_PAY") {
      const stripeCfg = params.owner
        ? resolveOwnerStripeConfig(params.owner)
        : { secretKey: process.env.STRIPE_SECRET_KEY?.trim() || null };
      if (!stripeCfg.secretKey) {
        return { refunded: false, detail: "Stripe não configurado." };
      }

      const stripe = new Stripe(stripeCfg.secretKey);
      const session = await stripe.checkout.sessions.retrieve(params.externalPaymentId);
      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;
      if (!paymentIntentId) {
        return { refunded: false, detail: "PaymentIntent Stripe ausente." };
      }
      await stripe.refunds.create({
        payment_intent: paymentIntentId,
        reason: "duplicate",
      });
      return { refunded: true, detail: "Estorno automático solicitado à Stripe." };
    }

    if (params.provider === "NUPAY") {
      const nupayCfg = params.owner
        ? resolveOwnerNuPayConfig(params.owner)
        : {
            baseUrl: (
              process.env.NUPAY_API_BASE_URL || "https://api.spinpay.com.br"
            ).replace(/\/$/, ""),
            merchantKey: process.env.NUPAY_MERCHANT_KEY?.trim() || null,
            merchantToken: process.env.NUPAY_MERCHANT_TOKEN?.trim() || null,
          };
      if (!nupayCfg.merchantKey || !nupayCfg.merchantToken) {
        return { refunded: false, detail: "NuPay não configurado." };
      }

      const res = await fetch(
        `${nupayCfg.baseUrl}/v1/checkouts/payments/${encodeURIComponent(
          params.externalPaymentId
        )}/refunds`,
        {
          method: "POST",
          signal: AbortSignal.timeout(9000),
          headers: {
            "Content-Type": "application/json",
            "X-Merchant-Key": nupayCfg.merchantKey,
            "X-Merchant-Token": nupayCfg.merchantToken,
          },
          body: JSON.stringify({
            transactionRefundId: `ref-${Date.now()}`,
            amount: {
              value: Number((params.amountCents / 100).toFixed(2)),
              currency: "BRL",
            },
          }),
        }
      );
      return {
        refunded: res.ok,
        detail: res.ok
          ? "Estorno automático solicitado ao NuPay."
          : `Falha HTTP ${res.status} no estorno NuPay.`,
      };
    }
  } catch (err) {
    console.error("refundExternalPayment error:", err);
  }

  return { refunded: false, detail: "Estorno automático não suportado para este método." };
}
