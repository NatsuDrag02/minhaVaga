import type { Sector3D, Tower } from "./types";

export interface PinPosition {
  x: number;
  z: number;
}

export const PIN_BOUNDS = {
  minX: -14.2,
  maxX: 11.6,
  minZ: -20.5,
  maxZ: 16.5,
} as const;

export const DEFAULT_SECTOR_PIN_POS: Record<Sector3D, PinPosition> = {
  rio_sena_covered: { x: 10.15, z: 8.2 },
  front_bay: { x: 10.15, z: -5.5 },
  rio_anil_covered: { x: -1.5, z: -18.8 },
  podium_deck: { x: -12.8, z: 6.2 },
};

export function inferRegionFromPin(
  x: number,
  z: number
): { sector: Sector3D; tower: Tower } {
  const candidates: Array<{ sector: Sector3D; tower: Tower; x: number; z: number }> = [
    { sector: "rio_sena_covered", tower: "RIO_SENA", x: 10.15, z: 8.2 },
    { sector: "front_bay", tower: "RIO_ANIL", x: 10.15, z: -5.5 },
    { sector: "rio_anil_covered", tower: "RIO_ANIL", x: -1.5, z: -18.8 },
    { sector: "podium_deck", tower: "RIO_SENA", x: -12.8, z: 6.2 },
  ];
  let best = candidates[0];
  let bestDist = Infinity;
  for (const c of candidates) {
    const dist = (x - c.x) ** 2 + (z - c.z) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return { sector: best.sector, tower: best.tower };
}
