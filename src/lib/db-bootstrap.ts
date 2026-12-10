import { prisma } from "./prisma";

let bootstrapPromise: Promise<void> | null = null;
let isBootstrapped = false;

const POSTGRES_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE SCHEMA IF NOT EXISTS "public"`,

  `DO $$ BEGIN
    CREATE TYPE "PayoutMode" AS ENUM ('ADMIN_DEFAULT', 'MERCADOPAGO_DIRECT', 'STRIPE_DIRECT', 'NUPAY_DIRECT', 'PIX_DIRECT');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    CREATE TYPE "Tower" AS ENUM ('RIO_SENA', 'RIO_ANIL', 'SHARED_GARAGE');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    CREATE TYPE "VehicleSize" AS ENUM ('COMPACT', 'SEDAN', 'SUV', 'MOTO');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    CREATE TYPE "RentalPlan" AS ENUM ('DAILY', 'MONTHLY');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    CREATE TYPE "BookingStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    CREATE TYPE "PaymentProvider" AS ENUM ('MERCADOPAGO_PIX', 'MERCADOPAGO_CHECKOUT', 'APPLE_PAY', 'NUPAY', 'PIX_MANUAL', 'WHATSAPP_MANUAL');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `CREATE TABLE IF NOT EXISTS "Owner" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "apartment" TEXT,
    "whatsapp" TEXT NOT NULL,
    "isPrimaryAdmin" BOOLEAN NOT NULL DEFAULT false,
    "payoutMode" "PayoutMode" NOT NULL DEFAULT 'ADMIN_DEFAULT',
    "mpAccessToken" TEXT,
    "mpPublicKey" TEXT,
    "stripeAccountId" TEXT,
    "nupayMerchantKey" TEXT,
    "nupayMerchantToken" TEXT,
    "pixKey" TEXT,
    "pixReceiverName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Owner_pkey" PRIMARY KEY ("id")
  )`,

  `CREATE TABLE IF NOT EXISTS "ParkingSpot" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "spotCode" TEXT NOT NULL,
    "showSpotCodePublicly" BOOLEAN NOT NULL DEFAULT false,
    "tower" "Tower" NOT NULL DEFAULT 'RIO_SENA',
    "level" TEXT NOT NULL,
    "sector3d" TEXT NOT NULL DEFAULT 'rio_sena_covered',
    "pinX" DOUBLE PRECISION,
    "pinZ" DOUBLE PRECISION,
    "covered" BOOLEAN NOT NULL DEFAULT true,
    "vehicleSize" "VehicleSize" NOT NULL DEFAULT 'SUV',
    "description" TEXT NOT NULL,
    "highlights" TEXT[],
    "imageUrl" TEXT,
    "dailyPriceCents" INTEGER,
    "monthlyPriceCents" INTEGER,
    "minDailyDays" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ownerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ParkingSpot_pkey" PRIMARY KEY ("id")
  )`,

  `CREATE TABLE IF NOT EXISTS "Booking" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "spotId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "planType" "RentalPlan" NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "commissionCents" INTEGER NOT NULL DEFAULT 0,
    "guestName" TEXT NOT NULL,
    "guestPhone" TEXT NOT NULL,
    "guestApartment" TEXT,
    "vehiclePlate" TEXT,
    "vehicleModel" TEXT,
    "notes" TEXT,
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING',
    "paymentProvider" "PaymentProvider" NOT NULL DEFAULT 'MERCADOPAGO_PIX',
    "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "externalPaymentId" TEXT,
    "checkoutUrl" TEXT,
    "pixQrCode" TEXT,
    "pixQrCodeBase64" TEXT,
    "holdExpiresAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Booking_pkey" PRIMARY KEY ("id")
  )`,

  `CREATE TABLE IF NOT EXISTS "BlockedDate" (
    "id" TEXT NOT NULL,
    "spotId" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BlockedDate_pkey" PRIMARY KEY ("id")
  )`,

  `CREATE UNIQUE INDEX IF NOT EXISTS "ParkingSpot_slug_key" ON "ParkingSpot"("slug")`,
  `CREATE INDEX IF NOT EXISTS "ParkingSpot_active_idx" ON "ParkingSpot"("active")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Booking_code_key" ON "Booking"("code")`,
  `CREATE INDEX IF NOT EXISTS "Booking_spotId_status_idx" ON "Booking"("spotId", "status")`,
  `CREATE INDEX IF NOT EXISTS "Booking_externalPaymentId_idx" ON "Booking"("externalPaymentId")`,
  `CREATE INDEX IF NOT EXISTS "BlockedDate_spotId_idx" ON "BlockedDate"("spotId")`,

  `DO $$ BEGIN
    ALTER TABLE "ParkingSpot" ADD CONSTRAINT "ParkingSpot_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "Owner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    ALTER TABLE "Booking" ADD CONSTRAINT "Booking_spotId_fkey"
      FOREIGN KEY ("spotId") REFERENCES "ParkingSpot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    ALTER TABLE "Booking" ADD CONSTRAINT "Booking_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "Owner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,

  `DO $$ BEGIN
    ALTER TABLE "BlockedDate" ADD CONSTRAINT "BlockedDate_spotId_fkey"
      FOREIGN KEY ("spotId") REFERENCES "ParkingSpot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
];

async function runPostgresBootstrap(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Advisory lock serializes concurrent first-boot DDL across workers/containers
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(84729103)`;

    const tableCheck = await tx.$queryRaw<Array<{ exists: boolean }>>`
      SELECT (
        to_regclass('public."Owner"') IS NOT NULL AND
        to_regclass('public."ParkingSpot"') IS NOT NULL AND
        to_regclass('public."Booking"') IS NOT NULL AND
        to_regclass('public."BlockedDate"') IS NOT NULL
      ) AS "exists"
    `;

    if (!tableCheck[0]?.exists) {
      console.info("[db-bootstrap] Criando schema PostgreSQL inicial...");
      for (const stmt of POSTGRES_SCHEMA_STATEMENTS) {
        await tx.$executeRawUnsafe(stmt);
      }
    }

    // Additive idempotent column migrations for existing PostgreSQL databases
    await tx.$executeRawUnsafe(
      `ALTER TABLE "ParkingSpot" ADD COLUMN IF NOT EXISTS "pinX" DOUBLE PRECISION`
    );
    await tx.$executeRawUnsafe(
      `ALTER TABLE "ParkingSpot" ADD COLUMN IF NOT EXISTS "pinZ" DOUBLE PRECISION`
    );

    const ownerCount = await tx.owner.count();
    if (ownerCount === 0) {
      console.info("[db-bootstrap] Inserindo proprietário e vaga inicial...");
      const adminWhatsapp =
        process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "5598999990000";

      const primaryOwner = await tx.owner.upsert({
        where: { id: "owner-admin-primary" },
        update: {},
        create: {
          id: "owner-admin-primary",
          name: "Proprietário Principal",
          apartment: "Torre Rio Sena",
          whatsapp: adminWhatsapp,
          isPrimaryAdmin: true,
          payoutMode: "ADMIN_DEFAULT",
          pixReceiverName: "Condômino Alto dos Franceses",
        },
      });

      const spotCount = await tx.parkingSpot.count();
      if (spotCount === 0) {
        await tx.parkingSpot.upsert({
          where: { slug: "proximo-a-torre-rio-sena" },
          update: {},
          create: {
            id: "spot-rio-sena-principal",
            slug: "proximo-a-torre-rio-sena",
            title: "Próximo à Torre Rio Sena",
            spotCode: "V-14",
            showSpotCodePublicly: false,
            tower: "RIO_SENA",
            level: "Frente da Torre Rio Sena",
            sector3d: "rio_sena_covered",
            covered: false,
            vehicleSize: "SUV",
            description: "Em frente à Torre Rio Sena.",
            highlights: [],
            dailyPriceCents: 2500,
            monthlyPriceCents: 28000,
            minDailyDays: 1,
            active: true,
            ownerId: primaryOwner.id,
          },
        });
      }
    }
  });

  isBootstrapped = true;
}

/**
 * Ensures PostgreSQL tables, enums, indexes, and initial seed exist on first
 * connection. Safe to call concurrently and completely idempotent.
 */
export async function ensurePostgresSchemaReady(): Promise<void> {
  if (isBootstrapped) return;
  if (!bootstrapPromise) {
    bootstrapPromise = runPostgresBootstrap().catch((err) => {
      bootstrapPromise = null;
      console.error("[db-bootstrap] Falha ao inicializar schema PostgreSQL:", err);
      throw err;
    });
  }
  await bootstrapPromise;
}
