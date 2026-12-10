"use client";

interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Architectural emblem inspired directly by the real 3D silhouette of
 * Condomínio Alto dos Franceses: twin staggered cream-and-sand towers
 * rising over the signature teal-turquoise ventilated garage podium.
 */
export function BrandMark({ size = 38, className = "" }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="14" fill="#17181A" />
      {/* Elevated teal-turquoise ventilated garage base (Av. dos Franceses) */}
      <rect x="8" y="45" width="48" height="9" rx="2.5" fill="#1F7D82" />
      <rect x="12" y="47.5" width="6" height="4" rx="0.8" fill="#134E52" />
      <rect x="21" y="47.5" width="6" height="4" rx="0.8" fill="#134E52" />
      <rect x="30" y="47.5" width="6" height="4" rx="0.8" fill="#134E52" />
      <rect x="39" y="47.5" width="6" height="4" rx="0.8" fill="#134E52" />
      <rect x="48" y="47.5" width="4" height="4" rx="0.8" fill="#134E52" />

      {/* Left Tower — Torre Rio Sena */}
      <rect x="13" y="16" width="16" height="29" rx="1.5" fill="#F2EFE6" />
      <rect x="19" y="16" width="4" height="29" fill="#D9CEB8" />
      <rect x="15" y="20" width="3" height="2.5" fill="#2A343E" />
      <rect x="24" y="20" width="3" height="2.5" fill="#2A343E" />
      <rect x="15" y="26" width="3" height="2.5" fill="#2A343E" />
      <rect x="24" y="26" width="3" height="2.5" fill="#2A343E" />
      <rect x="15" y="32" width="3" height="2.5" fill="#2A343E" />
      <rect x="24" y="32" width="3" height="2.5" fill="#2A343E" />
      <rect x="15" y="38" width="3" height="2.5" fill="#2A343E" />
      <rect x="24" y="38" width="3" height="2.5" fill="#2A343E" />
      <rect x="18" y="12.5" width="6" height="3.5" rx="0.8" fill="#E6E0D3" />
      <rect x="20" y="13.5" width="2" height="1.5" fill="#C84B31" />

      {/* Right Tower — Torre Rio Anil */}
      <rect x="34" y="12" width="17" height="33" rx="1.5" fill="#FAF8F3" />
      <rect x="40.5" y="12" width="4" height="33" fill="#D9CEB8" />
      <rect x="36" y="16" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="45.8" y="16" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="36" y="22" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="45.8" y="22" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="36" y="28" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="45.8" y="28" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="36" y="34" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="45.8" y="34" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="36" y="40" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="45.8" y="40" width="3.2" height="2.5" fill="#2A343E" />
      <rect x="39.5" y="8.5" width="6" height="3.5" rx="0.8" fill="#E6E0D3" />
      <rect x="41.5" y="9.5" width="2" height="1.5" fill="#C84B31" />
    </svg>
  );
}
