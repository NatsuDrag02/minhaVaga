export type PayoutMode =
  | "ADMIN_DEFAULT"
  | "MERCADOPAGO_DIRECT"
  | "STRIPE_DIRECT"
  | "NUPAY_DIRECT"
  | "PIX_DIRECT";

export type Tower = "RIO_SENA" | "RIO_ANIL" | "SHARED_GARAGE";
export type VehicleSize = "COMPACT" | "SEDAN" | "SUV" | "MOTO";
export type RentalPlan = "DAILY" | "MONTHLY";
export type BookingStatus = "PENDING" | "CONFIRMED" | "CANCELLED" | "EXPIRED";

export type PaymentProvider =
  | "MERCADOPAGO_PIX"
  | "MERCADOPAGO_CHECKOUT"
  | "APPLE_PAY"
  | "NUPAY"
  | "PIX_MANUAL"
  | "WHATSAPP_MANUAL";

export type PaymentStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

export type Sector3D =
  | "rio_sena_covered"
  | "rio_anil_covered"
  | "podium_deck"
  | "front_bay";

export interface OwnerRecord {
  id: string;
  name: string;
  apartment: string | null;
  whatsapp: string;
  isPrimaryAdmin: boolean;
  payoutMode: PayoutMode;
  mpAccessToken: string | null;
  mpPublicKey: string | null;
  stripeAccountId: string | null;
  nupayMerchantKey: string | null;
  nupayMerchantToken: string | null;
  pixKey: string | null;
  pixReceiverName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicOwnerSummary {
  id: string;
  isPrimaryAdmin: boolean;
  payoutMode: PayoutMode;
  supportsMercadoPago: boolean;
  supportsApplePay: boolean;
  supportsNuPay: boolean;
  supportsPixDirect: boolean;
}

export interface BlockedRange {
  id: string;
  spotId: string;
  startDate: string;
  endDate: string;
  reason: string | null;
  source: "BOOKING_CONFIRMED" | "MANUAL_BLOCK" | "ACTIVE_HOLD";
}

export interface ParkingSpotRecord {
  id: string;
  slug: string;
  title: string;
  spotCode: string;
  showSpotCodePublicly: boolean;
  tower: Tower;
  level: string;
  sector3d: Sector3D;
  pinX: number | null;
  pinZ: number | null;
  covered: boolean;
  vehicleSize: VehicleSize;
  description: string;
  highlights: string[];
  imageUrl: string | null;
  dailyPriceCents: number | null;
  monthlyPriceCents: number | null;
  minDailyDays: number;
  active: boolean;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicSpotDTO {
  id: string;
  slug: string;
  title: string;
  spotCodeDisplay: string;
  tower: Tower;
  towerLabel: string;
  level: string;
  sector3d: Sector3D;
  pinX: number | null;
  pinZ: number | null;
  covered: boolean;
  vehicleSize: VehicleSize;
  vehicleSizeLabel: string;
  description: string;
  highlights: string[];
  imageUrl: string | null;
  dailyPriceCents: number | null;
  monthlyPriceCents: number | null;
  minDailyDays: number;
  active: boolean;
  ownerSummary: PublicOwnerSummary;
  unavailableRanges: BlockedRange[];
}

export interface BookingRecord {
  id: string;
  code: string;
  spotId: string;
  spotTitle?: string;
  spotCode?: string;
  ownerId: string;
  ownerName?: string;
  planType: RentalPlan;
  startDate: string;
  endDate: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  commissionCents: number;
  guestName: string;
  guestPhone: string;
  guestApartment: string | null;
  vehiclePlate: string | null;
  vehicleModel: string | null;
  notes: string | null;
  status: BookingStatus;
  paymentProvider: PaymentProvider;
  paymentStatus: PaymentStatus;
  externalPaymentId: string | null;
  checkoutUrl: string | null;
  pixQrCode: string | null;
  pixQrCodeBase64: string | null;
  holdExpiresAt: string | null;
  paidAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BlockedDateRecord {
  id: string;
  spotId: string;
  startDate: string;
  endDate: string;
  reason: string | null;
  createdAt: string;
}

export interface ReceiptDTO {
  code: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  paymentProvider: PaymentProvider;
  paymentProviderLabel: string;
  spotTitle: string;
  spotCode: string | null;
  towerLabel: string;
  spotLevel: string;
  planType: RentalPlan;
  startDate: string;
  endDate: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  commissionCents: number;
  guestNameMasked: string;
  guestPhoneMasked: string;
  vehiclePlateMasked: string | null;
  externalPaymentId: string | null;
  paidAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
  holdExpiresAt: string | null;
  checkoutUrl: string | null;
  pixQrCode: string | null;
  receiverLabel: string;
}

export const TOWER_LABELS: Record<Tower, string> = {
  RIO_SENA: "Torre Rio Sena",
  RIO_ANIL: "Torre Rio Anil",
  SHARED_GARAGE: "Estacionamento Central",
};

export const VEHICLE_SIZE_LABELS: Record<VehicleSize, string> = {
  COMPACT: "Hatch / Compacto",
  SEDAN: "Sedan",
  SUV: "SUV / Caminonete média",
  MOTO: "Motocicleta",
};

export const SECTOR_3D_LABELS: Record<Sector3D, string> = {
  rio_sena_covered: "Frente da Torre Rio Sena",
  front_bay: "Frente da Torre Rio Anil",
  rio_anil_covered: "Atrás da Torre Rio Anil",
  podium_deck: "Lateral da Torre Rio Sena",
};

export const PAYMENT_PROVIDER_LABELS: Record<PaymentProvider, string> = {
  MERCADOPAGO_PIX: "Pix Instantâneo (Mercado Pago)",
  MERCADOPAGO_CHECKOUT: "Cartão / Carteira (Mercado Pago)",
  APPLE_PAY: "Apple Pay / Cartão (Stripe)",
  NUPAY: "NuPay (Nubank Pay)",
  PIX_MANUAL: "Pix Direto ao Proprietário",
  WHATSAPP_MANUAL: "Acerto pelo WhatsApp",
};
