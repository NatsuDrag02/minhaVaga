import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const adminWhatsapp = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "5598999990000";

  const primaryOwner = await prisma.owner.upsert({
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

  await prisma.parkingSpot.upsert({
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

  console.log("Seed de produção concluído.");
}

main()
  .catch((e) => {
    console.error("Erro ao executar seed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
