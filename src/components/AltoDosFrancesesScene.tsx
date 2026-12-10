"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Compass, Layers, MapPin, Pause, Play, RotateCcw } from "lucide-react";
import {
  DEFAULT_SECTOR_PIN_POS,
  inferRegionFromPin,
  PIN_BOUNDS,
  type PinPosition,
} from "@/lib/map-pin";
import type { PublicSpotDTO, Sector3D, Tower } from "@/lib/types";

export type CameraFocusPreset = "overview" | "aerial" | Sector3D;
export type { PinPosition };

interface AltoDosFrancesesSceneProps {
  activeSector?: Sector3D | null;
  forceView?: CameraFocusPreset | null;
  spots?: PublicSpotDTO[];
  selectedSpotId?: string;
  onSelectSpot?: (spot: PublicSpotDTO) => void;
  pickerMode?: boolean;
  onSelectSector?: (sector: Sector3D) => void;
  pinPosition?: PinPosition | null;
  onPinPositionChange?: (pos: PinPosition & { sector: Sector3D; tower: Tower }) => void;
  mode?: "hero" | "topographic";
  className?: string;
  interactiveControls?: boolean;
}

const CAMERA_PRESETS: Record<
  CameraFocusPreset,
  { pos: [number, number, number]; target: [number, number, number]; label: string }
> = {
  overview: {
    pos: [34, 24, 30],
    target: [-3.5, 6.2, 0.5],
    label: "Visão Geral 3D",
  },
  aerial: {
    // True vertical topographic view (narrow polar angle, shifted slightly left on desktop Hero so condo clears left card)
    pos: [-4.5, 68, 2.2],
    target: [-4.5, 2.2, 0.5],
    label: "Visão Topográfica",
  },
  rio_sena_covered: {
    pos: [24, 26, 18],
    target: [5.5, 3.0, 8.2],
    label: "Frente Torre Rio Sena",
  },
  rio_anil_covered: {
    pos: [20, 26, -16],
    target: [-2.8, 3.0, -10.5],
    label: "Atrás da Torre Rio Anil",
  },
  podium_deck: {
    pos: [-26, 26, 14],
    target: [-8.5, 2.5, 6.2],
    label: "Lateral Torre Rio Sena",
  },
  front_bay: {
    pos: [26, 24, -6],
    target: [6.5, 2.4, -5.5],
    label: "Frente Torre Rio Anil",
  },
};

// Centered topographic framing when rendered standalone inside #vagas or /admin picker
const TOPO_CENTERED_CAM = {
  pos: [1.8, 68, 1.8] as [number, number, number],
  target: [1.8, 2.2, -0.4] as [number, number, number],
};

const TOPO_PICKER_CAM = {
  pos: [1.6, 84, 1.0] as [number, number, number],
  target: [1.6, 2.2, -1.2] as [number, number, number],
};

// Exact 3D world coordinates of painted parking stalls around the two towers
const SPOT_3D_SLOTS: Record<Sector3D, [number, number, number][]> = {
  rio_sena_covered: [
    [10.15, 2.45, 8.2],
    [10.15, 2.45, 4.8],
    [10.15, 2.45, 11.0],
  ],
  front_bay: [
    [10.15, 2.45, -5.5],
    [10.15, 2.45, -2.4],
    [10.15, 2.45, -8.5],
  ],
  rio_anil_covered: [
    [-1.5, 2.45, -18.8],
    [1.6, 2.45, -18.8],
    [-4.8, 2.45, -18.8],
  ],
  podium_deck: [
    [-12.8, 2.45, 6.2],
    [-12.8, 2.45, 9.5],
    [-3.4, 2.45, 15.1],
  ],
};

interface PickerRegion {
  sector: Sector3D;
  badge: string;
  shortLabel: string;
  pos: [number, number, number];
}

const PICKER_REGIONS: PickerRegion[] = [
  { sector: "rio_sena_covered", badge: "1", shortLabel: "Frente Torre Rio Sena", pos: [10.15, 2.6, 8.2] },
  { sector: "front_bay", badge: "2", shortLabel: "Frente Torre Rio Anil", pos: [10.15, 2.6, -5.5] },
  { sector: "rio_anil_covered", badge: "3", shortLabel: "Atrás da Torre Rio Anil", pos: [-1.5, 2.6, -18.8] },
  { sector: "podium_deck", badge: "4", shortLabel: "Lateral Torre Rio Sena", pos: [-12.8, 2.6, 6.2] },
];

const SECTOR_BEACON_POS: Record<Sector3D, [number, number, number]> = {
  rio_sena_covered: SPOT_3D_SLOTS.rio_sena_covered[0],
  rio_anil_covered: SPOT_3D_SLOTS.rio_anil_covered[0],
  podium_deck: SPOT_3D_SLOTS.podium_deck[0],
  front_bay: SPOT_3D_SLOTS.front_bay[0],
};

interface TopographicLandmark {
  id: string;
  label: string;
  tone: "dark" | "teal" | "muted";
  pos: [number, number, number];
}

const TOPO_LANDMARKS: TopographicLandmark[] = [
  { id: "sena", label: "Torre Rio Sena", tone: "dark", pos: [1.2, 18.6, 7.6] },
  { id: "anil", label: "Torre Rio Anil", tone: "dark", pos: [-3.6, 18.6, -7.2] },
  { id: "quadra", label: "Quadra", tone: "muted", pos: [-7.6, 2.6, 0.9] },
  { id: "piscina", label: "Piscina", tone: "muted", pos: [3.2, 2.6, -0.3] },
  { id: "portaria", label: "Portaria 24h", tone: "teal", pos: [13.2, 2.6, 13.8] },
  { id: "avenida", label: "Av. dos Franceses", tone: "muted", pos: [18.8, 0.8, -5.0] },
];

function computeSpotWorldPositions(spots: PublicSpotDTO[]) {
  const counters: Record<Sector3D, number> = {
    rio_sena_covered: 0,
    rio_anil_covered: 0,
    podium_deck: 0,
    front_bay: 0,
  };
  return spots.map((spot, idx) => {
    if (
      typeof spot.pinX === "number" &&
      Number.isFinite(spot.pinX) &&
      typeof spot.pinZ === "number" &&
      Number.isFinite(spot.pinZ)
    ) {
      return {
        spot,
        index: idx + 1,
        pos: [spot.pinX, 2.45, spot.pinZ] as [number, number, number],
      };
    }
    const slots = SPOT_3D_SLOTS[spot.sector3d] || SPOT_3D_SLOTS.rio_sena_covered;
    const c = counters[spot.sector3d] ?? 0;
    counters[spot.sector3d] = c + 1;
    const pos = slots[c % slots.length];
    return { spot, index: idx + 1, pos };
  });
}

/**
 * Generates authentic Mota Machado facade texture for Alto dos Franceses:
 * Warm cream stucco (#F2EFE6) + vertical warm sand/beige-taupe recessed bands (#D9CEB8),
 * 15 residential floors with solid masonry balcony parapets (peitoril) and dark-tinted glazing.
 */
function createAltoDosFrancesesFacadeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  // Base warm cream / off-white stucco
  ctx.fillStyle = "#f2efe6";
  ctx.fillRect(0, 0, 512, 1024);

  // Vertical warm sand / beige-taupe accent stripes running up the balcony bays
  const beigeStripes: [number, number][] = [
    [22, 118],
    [172, 76],
    [264, 76],
    [372, 118],
  ];
  ctx.fillStyle = "#d9ceb8";
  for (const [sx, sw] of beigeStripes) {
    ctx.fillRect(sx, 0, sw, 1024);
  }

  const floors = 15;
  const floorH = 1024 / floors;

  for (let i = 0; i < floors; i++) {
    const y = i * floorH;

    // Subtle horizontal slab shadow line
    ctx.fillStyle = "#e1dbd0";
    ctx.fillRect(0, y, 512, 5);

    // Outer recessed balcony bays (left & right wings)
    for (const bx of [30, 380]) {
      // Dark tinted balcony opening
      ctx.fillStyle = "#2d3741";
      ctx.fillRect(bx, y + 10, 102, floorH - 28);

      // Glass window pane highlight
      const glassGrad = ctx.createLinearGradient(bx, y + 10, bx + 102, y + floorH - 20);
      glassGrad.addColorStop(0, "#516575");
      glassGrad.addColorStop(0.55, "#364654");
      glassGrad.addColorStop(1, "#232d36");
      ctx.fillStyle = glassGrad;
      ctx.fillRect(bx + 5, y + 13, 92, floorH - 36);

      // Thin light window mullion
      ctx.fillStyle = "#d8d4ca";
      ctx.fillRect(bx + 50, y + 13, 3, floorH - 36);

      // Solid masonry balcony parapet wall (peitoril)
      ctx.fillStyle = "#efeae0";
      ctx.fillRect(bx - 2, y + floorH - 20, 106, 15);
      ctx.fillStyle = "#c9bfa9";
      ctx.fillRect(bx - 2, y + floorH - 22, 106, 2);
    }

    // Center apartment windows inside inner beige stripes
    for (const wx of [180, 272]) {
      ctx.fillStyle = "#313d48";
      ctx.fillRect(wx, y + 14, 60, floorH - 32);
      ctx.fillStyle = "#4d6171";
      ctx.fillRect(wx + 4, y + 17, 24, floorH - 38);
      ctx.fillRect(wx + 32, y + 17, 24, floorH - 38);
      // Thin sill
      ctx.fillStyle = "#ebe6db";
      ctx.fillRect(wx - 2, y + floorH - 18, 64, 4);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Generates the iconic two-tier cream-white concrete podium garage retaining wall
 * facing Avenida dos Franceses with its turquoise/teal base stripe and stacked slatted vents.
 */
function createPodiumVentWallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  // Cream-white concrete grid
  ctx.fillStyle = "#efece3";
  ctx.fillRect(0, 0, 1024, 256);

  // Iconic teal/turquoise bottom street base stripe
  ctx.fillStyle = "#1f7d82";
  ctx.fillRect(0, 212, 1024, 44);

  // Structural concrete columns & two stacked rows of rectangular teal slatted vents
  const bays = 12;
  const bayW = 1024 / bays;
  for (let i = 0; i < bays; i++) {
    const x = i * bayW + 10;
    const w = bayW - 20;

    // Upper vent row
    ctx.fillStyle = "#23787d";
    ctx.fillRect(x, 26, w, 66);
    // Lower vent row
    ctx.fillRect(x, 118, w, 66);

    // Horizontal louver slats inside each teal vent panel
    ctx.fillStyle = "#165559";
    for (let s = 0; s < 6; s++) {
      ctx.fillRect(x + 3, 32 + s * 10, w - 6, 3);
      ctx.fillRect(x + 3, 124 + s * 10, w - 6, 3);
    }
  }

  // Top parapet cap
  ctx.fillStyle = "#ded9cd";
  ctx.fillRect(0, 0, 1024, 12);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);
  texture.anisotropy = 8;
  return texture;
}

function createTextBadgeSprite(text: string, subtext: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 148;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "rgba(23, 24, 26, 0.88)";
    ctx.beginPath();
    ctx.roundRect(16, 16, 480, 116, 26);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = "#c84b31";
    ctx.beginPath();
    ctx.arc(58, 56, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 34px system-ui, -apple-system, sans-serif";
    ctx.fillText(text, 84, 67);

    ctx.fillStyle = "#d8d3c9";
    ctx.font = "500 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(subtext, 84, 106);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(6.8, 1.95, 1);
  return sprite;
}

export function AltoDosFrancesesScene({
  activeSector = null,
  forceView = null,
  spots = [],
  selectedSpotId = "",
  onSelectSpot,
  pickerMode = false,
  onSelectSector,
  pinPosition = null,
  onPinPositionChange,
  mode = "hero",
  className = "",
  interactiveControls = true,
}: AltoDosFrancesesSceneProps) {
  const isStandaloneTopo = mode === "topographic";
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const raycasterRef = useRef(new THREE.Raycaster());
  const podiumPlaneRef = useRef(new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.45));
  const [selectedView, setSelectedView] = useState<CameraFocusPreset>(
    isStandaloneTopo ? "aerial" : forceView || activeSector || "overview"
  );
  const [focusedSpotId, setFocusedSpotId] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(!isStandaloneTopo);
  const [webglReady, setWebglReady] = useState(true);
  const [isDraggingPin, setIsDraggingPin] = useState(false);

  const spotWorldList = computeSpotWorldPositions(spots);
  const spotWorldListRef = useRef(spotWorldList);
  spotWorldListRef.current = spotWorldList;

  const spotPinRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pickerPinRefs = useRef<Map<Sector3D, HTMLButtonElement>>(new Map());
  const draggablePinRef = useRef<HTMLDivElement | null>(null);
  const landmarkRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const towerSpritesRef = useRef<THREE.Sprite[]>([]);
  const isTopoViewRef = useRef(isStandaloneTopo || selectedView === "aerial");
  isTopoViewRef.current = isStandaloneTopo || selectedView === "aerial";
  const pickerModeRef = useRef(pickerMode);
  pickerModeRef.current = pickerMode;

  const resolvedPickerPin: PinPosition =
    pinPosition ?? DEFAULT_SECTOR_PIN_POS[activeSector || "rio_sena_covered"];
  const pickerPinWorldRef = useRef<PinPosition>(resolvedPickerPin);
  pickerPinWorldRef.current = resolvedPickerPin;

  const initialPreset = pickerMode
    ? TOPO_PICKER_CAM
    : isStandaloneTopo
      ? TOPO_CENTERED_CAM
      : CAMERA_PRESETS.overview;
  const desiredCamPos = useRef(new THREE.Vector3(...initialPreset.pos));
  const desiredTarget = useRef(new THREE.Vector3(...initialPreset.target));
  const isTransitioning = useRef(false);
  const autoRotateRef = useRef(!isStandaloneTopo);
  const beaconPosRef = useRef(
    new THREE.Vector3(
      resolvedPickerPin.x,
      2.45,
      resolvedPickerPin.z
    )
  );

  useEffect(() => {
    if (pickerMode) {
      const targetPin =
        pinPosition ?? DEFAULT_SECTOR_PIN_POS[activeSector || "rio_sena_covered"];
      beaconPosRef.current.set(targetPin.x, 2.45, targetPin.z);
      pickerPinWorldRef.current = targetPin;
      return;
    }
    const activeSpotEntry = spotWorldListRef.current.find(
      (item) => item.spot.id === selectedSpotId
    );
    if (activeSpotEntry) {
      beaconPosRef.current.set(...activeSpotEntry.pos);
    } else if (activeSector) {
      beaconPosRef.current.set(...SECTOR_BEACON_POS[activeSector]);
    }
  }, [selectedSpotId, activeSector, spots, pickerMode, pinPosition]);

  useEffect(() => {
    if (isStandaloneTopo) {
      const wantPerspective = forceView && forceView !== "aerial";
      const nextView: CameraFocusPreset = wantPerspective ? forceView : "aerial";
      setSelectedView(nextView);
      if (nextView === "aerial") {
        const cam = pickerMode ? TOPO_PICKER_CAM : TOPO_CENTERED_CAM;
        desiredCamPos.current.set(...cam.pos);
        desiredTarget.current.set(...cam.target);
        setAutoRotate(false);
      } else {
        const preset = CAMERA_PRESETS[nextView];
        desiredCamPos.current.set(...preset.pos);
        desiredTarget.current.set(...preset.target);
      }
      isTransitioning.current = true;
      return;
    }

    const presetKey: CameraFocusPreset = forceView || activeSector || "overview";
    setSelectedView(presetKey);
    const preset = CAMERA_PRESETS[presetKey];
    desiredCamPos.current.set(...preset.pos);
    desiredTarget.current.set(...preset.target);
    isTransitioning.current = true;
    if (presetKey === "aerial") {
      setAutoRotate(false);
    }
  }, [activeSector, forceView, isStandaloneTopo, pickerMode]);

  useEffect(() => {
    autoRotateRef.current = autoRotate && !isTopoViewRef.current;
  }, [autoRotate, selectedView]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      setAutoRotate(false);
      autoRotateRef.current = false;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglReady(false);
      return;
    }

    const width = container.clientWidth || 1200;
    const height = container.clientHeight || 620;

    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#ece8df");
    scene.fog = new THREE.Fog("#ece8df", 54, 128);

    const camera = new THREE.PerspectiveCamera(
      isStandaloneTopo ? 32 : 36,
      width / height,
      0.5,
      240
    );
    const startCam = pickerMode
      ? TOPO_PICKER_CAM
      : isStandaloneTopo
        ? TOPO_CENTERED_CAM
        : CAMERA_PRESETS.overview;
    camera.position.set(...startCam.pos);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enabled = !pickerMode;
    controls.enableDamping = true;
    controls.dampingFactor = 0.055;
    controls.enablePan = isStandaloneTopo && !pickerMode;
    controls.enableRotate = !pickerMode;
    controls.enableZoom = !pickerMode;
    controls.minDistance = 16;
    controls.maxDistance = 104;
    controls.minPolarAngle = 0.02;
    controls.maxPolarAngle = Math.PI / 2.22;
    controls.target.set(...startCam.target);

    controls.addEventListener("start", () => {
      isTransitioning.current = false;
    });

    // São Luís warm afternoon sunlight + soft coastal ambient
    const hemiLight = new THREE.HemisphereLight("#fff9f0", "#c2bcb0", 1.15);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight("#fff2de", 1.85);
    sunLight.position.set(28, 42, 22);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 6;
    sunLight.shadow.camera.far = 120;
    const d = 38;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight("#cde3eb", 0.5);
    rimLight.position.set(-28, 18, -22);
    scene.add(rimLight);

    // Base neighborhood terrain (Outeiro da Cruz / Radional, São Luís)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(220, 220),
      new THREE.MeshStandardMaterial({ color: "#e1dcd2", roughness: 0.96 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const grid = new THREE.GridHelper(150, 50, "#cfc7ba", "#dcd6ca");
    grid.position.y = 0.02;
    scene.add(grid);

    // =========================================================================
    // 1. ELEVATED TRAPEZOID / WEDGE PODIUM DECK (Real Alto dos Franceses plot)
    // Scale: ~1 unit = 3.5 meters. Plot ~180m N-S (~46u) x ~95m E-W (~27u)
    // =========================================================================
    const podiumHeight = 2.15; // Raised ~5.5-6m above Av. dos Franceses on East flank
    const podiumGroup = new THREE.Group();
    scene.add(podiumGroup);

    // Tapered north-pointing trapezoid footprint (X = East/West, Z = South/North)
    // Note: in ExtrudeGeometry rotated -90° around X, shape (x, y) maps to world (x, z = -y)
    const plotShape = new THREE.Shape();
    plotShape.moveTo(-14.5, -17.5); // SW corner (world z = +17.5)
    plotShape.lineTo(11.8, -15.5);  // SE corner along Av. dos Franceses (world z = +15.5)
    plotShape.lineTo(11.8, 12.5);   // NE edge along Av. dos Franceses (world z = -12.5)
    plotShape.lineTo(4.2, 21.5);    // North wedge tip east (world z = -21.5)
    plotShape.lineTo(-4.8, 21.0);   // North wedge tip west (world z = -21.0)
    plotShape.lineTo(-14.5, 8.0);   // NW angled boundary (world z = -8.0)
    plotShape.closePath();

    const podiumDeckGeo = new THREE.ExtrudeGeometry(plotShape, {
      depth: podiumHeight,
      bevelEnabled: false,
    });
    podiumDeckGeo.rotateX(-Math.PI / 2);

    const podiumTopMat = new THREE.MeshStandardMaterial({
      color: "#d9d3c8",
      roughness: 0.9,
    });
    const podiumSideMat = new THREE.MeshStandardMaterial({
      color: "#eae6dc",
      roughness: 0.85,
    });
    const podiumMesh = new THREE.Mesh(podiumDeckGeo, [podiumTopMat, podiumSideMat]);
    podiumMesh.receiveShadow = true;
    podiumMesh.castShadow = true;
    podiumGroup.add(podiumMesh);

    // Iconic East retaining / under-podium garage facade facing Av. dos Franceses
    // Two-tier cream-white concrete grid with turquoise base stripe & slatted vents
    const ventTex = createPodiumVentWallTexture();
    const eastVentWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, podiumHeight, 27.6),
      new THREE.MeshStandardMaterial({ map: ventTex, roughness: 0.72 })
    );
    eastVentWall.position.set(11.88, podiumHeight / 2, 1.5);
    eastVentWall.castShadow = true;
    eastVentWall.receiveShadow = true;
    podiumGroup.add(eastVentWall);

    // Low perimeter parapet wall along the top edge of the elevated East podium
    const parapetMat = new THREE.MeshStandardMaterial({ color: "#f1ede4", roughness: 0.82 });
    const eastParapet = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.65, 28.0), parapetMat);
    eastParapet.position.set(11.65, podiumHeight + 0.32, 1.5);
    eastParapet.castShadow = true;
    podiumGroup.add(eastParapet);

    // =========================================================================
    // 2. INTERNAL PERIMETER DRIVEWAY & SURFACE PARKING BAYS (ON PODIUM DECK)
    // =========================================================================
    const deckY = podiumHeight + 0.03;
    const asphaltMat = new THREE.MeshStandardMaterial({ color: "#686d73", roughness: 0.92 });
    const stripeMat = new THREE.MeshBasicMaterial({ color: "#f6f4ef" });

    // North Wedge Open Parking Plaza (North of North Tower)
    const northLot = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.06, 8.2), asphaltMat);
    northLot.position.set(-0.6, deckY, -16.2);
    northLot.receiveShadow = true;
    podiumGroup.add(northLot);

    // East Perimeter Driveway + 90° Parking Bays overlooking Av. dos Franceses
    const eastLane = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.06, 26.8), asphaltMat);
    eastLane.position.set(8.6, deckY, 1.2);
    eastLane.receiveShadow = true;
    podiumGroup.add(eastLane);

    // South Perimeter Driveway behind South Tower
    const southLane = new THREE.Mesh(new THREE.BoxGeometry(24.8, 0.06, 3.6), asphaltMat);
    southLane.position.set(-1.4, deckY, 14.4);
    southLane.receiveShadow = true;
    podiumGroup.add(southLane);

    // West Perimeter Lane next to Sports Court
    const westLane = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.06, 23.0), asphaltMat);
    westLane.position.set(-12.8, deckY, 3.8);
    westLane.receiveShadow = true;
    podiumGroup.add(westLane);

    // Painted 90-degree East parking stall lines
    for (let z = -10.5; z <= 12.0; z += 1.6) {
      const stallLine = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.09), stripeMat);
      stallLine.rotation.x = -Math.PI / 2;
      stallLine.position.set(10.15, deckY + 0.04, z);
      podiumGroup.add(stallLine);
    }

    // Painted North Wedge parking stall lines (outer & inner row)
    for (let x = -6.2; x <= 5.0; x += 1.55) {
      const stallLine = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 2.2), stripeMat);
      stallLine.rotation.x = -Math.PI / 2;
      stallLine.position.set(x, deckY + 0.04, -18.8);
      podiumGroup.add(stallLine);
    }
    for (let x = -5.4; x <= 4.2; x += 1.6) {
      const stallInner = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 1.8), stripeMat);
      stallInner.rotation.x = -Math.PI / 2;
      stallInner.position.set(x, deckY + 0.04, -13.6);
      podiumGroup.add(stallInner);
    }

    // Painted South perimeter parking stalls
    for (let x = -10.0; x <= 6.8; x += 1.65) {
      const southStall = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 1.9), stripeMat);
      southStall.rotation.x = -Math.PI / 2;
      southStall.position.set(x, deckY + 0.04, 15.1);
      podiumGroup.add(southStall);
    }

    // Painted West perimeter parking stalls
    for (let z = -5.5; z <= 11.5; z += 1.7) {
      const westStall = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.09), stripeMat);
      westStall.rotation.x = -Math.PI / 2;
      westStall.position.set(-12.9, deckY + 0.04, z);
      podiumGroup.add(westStall);
    }

    // Subtle crisp driving lane center dashes for topographic clarity
    const dashLaneMat = new THREE.MeshBasicMaterial({
      color: "#d4d0c7",
      transparent: true,
      opacity: 0.7,
    });
    for (let z = -9.5; z <= 11.5; z += 2.6) {
      const dEast = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 1.0), dashLaneMat);
      dEast.rotation.x = -Math.PI / 2;
      dEast.position.set(7.4, deckY + 0.045, z);
      podiumGroup.add(dEast);
    }
    for (let x = -9.5; x <= 6.5; x += 2.8) {
      const dSouth = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.11), dashLaneMat);
      dSouth.rotation.x = -Math.PI / 2;
      dSouth.position.set(x, deckY + 0.045, 13.3);
      podiumGroup.add(dSouth);
    }

    // Minimalist parked vehicles on non-highlighted stalls for realistic scale in topographic view
    const parkedCarCoords: [number, number, number, string][] = [
      [10.15, -7.2, Math.PI / 2, "#d8d6d0"],
      [10.15, -4.0, Math.PI / 2, "#464d56"],
      [10.15, 2.4, Math.PI / 2, "#9ca3ab"],
      [-4.6, -18.8, 0, "#d8d6d0"],
      [1.6, -18.8, 0, "#505760"],
      [-6.8, 15.1, 0, "#b8bcc2"],
      [-12.9, 1.3, Math.PI / 2, "#d8d6d0"],
    ];
    for (const [px, pz, rotY, color] of parkedCarCoords) {
      const pCar = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.86, 0.34, 1.65),
        new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.25 })
      );
      body.position.y = 0.2;
      body.castShadow = true;
      const top = new THREE.Mesh(
        new THREE.BoxGeometry(0.7, 0.24, 0.85),
        new THREE.MeshStandardMaterial({ color: "#2d353e", roughness: 0.3 })
      );
      top.position.set(0, 0.45, -0.05);
      pCar.add(body, top);
      pCar.position.set(px, deckY + 0.03, pz);
      pCar.rotation.y = rotY;
      podiumGroup.add(pCar);
    }

    // =========================================================================
    // 3. TWO TWIN H-SHAPED (DUMBBELL) 15-STORY TOWERS (RIO SENA & RIO ANIL)
    // Authentic Mota Machado twin-slab H-shape, ~14° CCW tilt, horizontally staggered
    // =========================================================================
    const facadeTex = createAltoDosFrancesesFacadeTexture();
    const towerFacadeMat = new THREE.MeshStandardMaterial({
      map: facadeTex,
      roughness: 0.64,
      metalness: 0.06,
    });
    const creamStuccoMat = new THREE.MeshStandardMaterial({
      color: "#f2efe6",
      roughness: 0.72,
    });
    const beigeRecessMat = new THREE.MeshStandardMaterial({
      color: "#d9ceb8",
      roughness: 0.76,
    });
    const lobbyGlassMat = new THREE.MeshStandardMaterial({
      color: "#222b33",
      roughness: 0.2,
      metalness: 0.35,
    });
    const roofSlabMat = new THREE.MeshStandardMaterial({
      color: "#cfc9be",
      roughness: 0.9,
    });
    const motaRedMat = new THREE.MeshStandardMaterial({
      color: "#c84b31",
      roughness: 0.45,
    });

    function buildTwinSlabHTower(
      xPos: number,
      zPos: number,
      name: string,
      subtitle: string
    ) {
      const tower = new THREE.Group();
      tower.position.set(xPos, podiumHeight, zPos);
      // Real ~14° counter-clockwise orientation relative to East-West
      tower.rotation.y = THREE.MathUtils.degToRad(14);

      const pilotisH = 1.45;
      const bodyH = 13.8; // 15 pavimentos tipo
      const slabLen = 10.8; // ~38-42m real length
      const wingDepth = 2.25;
      const wingOffsetZ = 1.85;

      // Ground-floor recessed dark-glass pilotis lobby
      const lobbyCore = new THREE.Mesh(
        new THREE.BoxGeometry(slabLen - 0.9, pilotisH, wingOffsetZ * 2 + wingDepth - 1.1),
        lobbyGlassMat
      );
      lobbyCore.position.y = pilotisH / 2;
      lobbyCore.castShadow = true;
      tower.add(lobbyCore);

      // White structural pilotis columns along north & south perimeter
      const colGeo = new THREE.BoxGeometry(0.32, pilotisH, 0.32);
      for (const cx of [-4.9, -2.4, 0, 2.4, 4.9]) {
        for (const cz of [-2.85, 2.85]) {
          const col = new THREE.Mesh(colGeo, creamStuccoMat);
          col.position.set(cx, pilotisH / 2, cz);
          col.castShadow = true;
          tower.add(col);
        }
      }

      // Projecting cream cornice slab separating pilotis from 15 residential floors
      const corniceBase = new THREE.Mesh(
        new THREE.BoxGeometry(slabLen + 0.4, 0.28, wingOffsetZ * 2 + wingDepth + 0.35),
        creamStuccoMat
      );
      corniceBase.position.y = pilotisH + 0.12;
      corniceBase.castShadow = true;
      tower.add(corniceBase);

      // H-Shape North Residential Slab (broad N/S facades get Mota Machado balcony texture)
      const slabMaterials = [
        creamStuccoMat, // +X short end
        creamStuccoMat, // -X short end
        roofSlabMat,    // +Y top
        creamStuccoMat, // -Y bottom
        towerFacadeMat, // +Z broad face
        towerFacadeMat, // -Z broad face
      ];

      const northWing = new THREE.Mesh(
        new THREE.BoxGeometry(slabLen, bodyH, wingDepth),
        slabMaterials
      );
      northWing.position.set(0, pilotisH + 0.25 + bodyH / 2, -wingOffsetZ);
      northWing.castShadow = true;
      northWing.receiveShadow = true;
      tower.add(northWing);

      // H-Shape South Residential Slab
      const southWing = new THREE.Mesh(
        new THREE.BoxGeometry(slabLen, bodyH, wingDepth),
        slabMaterials
      );
      southWing.position.set(0, pilotisH + 0.25 + bodyH / 2, wingOffsetZ);
      southWing.castShadow = true;
      southWing.receiveShadow = true;
      tower.add(southWing);

      // Central Elevator & Stair Core joining the two parallel slabs (creates true H dumbbell recess!)
      const centerCore = new THREE.Mesh(
        new THREE.BoxGeometry(5.0, bodyH + 0.1, wingOffsetZ * 2),
        beigeRecessMat
      );
      centerCore.position.set(0, pilotisH + 0.25 + bodyH / 2, 0);
      centerCore.castShadow = true;
      centerCore.receiveShadow = true;
      tower.add(centerCore);

      // Roof parapet rim around both wings
      const topY = pilotisH + 0.25 + bodyH;
      const parapetN = new THREE.Mesh(
        new THREE.BoxGeometry(slabLen + 0.25, 0.34, wingDepth + 0.22),
        creamStuccoMat
      );
      parapetN.position.set(0, topY + 0.16, -wingOffsetZ);
      tower.add(parapetN);

      const parapetS = new THREE.Mesh(
        new THREE.BoxGeometry(slabLen + 0.25, 0.34, wingDepth + 0.22),
        creamStuccoMat
      );
      parapetS.position.set(0, topY + 0.16, wingOffsetZ);
      tower.add(parapetS);

      // 2-story-tall rooftop mechanical / water-tank crown block
      const crown = new THREE.Mesh(
        new THREE.BoxGeometry(4.4, 1.85, 3.2),
        creamStuccoMat
      );
      crown.position.set(0, topY + 0.92, 0);
      crown.castShadow = true;
      tower.add(crown);

      // Subtle red Mota Machado accent emblem bar on East & North faces of the rooftop crown
      const emblemE = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.55, 0.65), motaRedMat);
      emblemE.position.set(2.22, topY + 1.05, 0);
      tower.add(emblemE);

      const emblemN = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, 0.1), motaRedMat);
      emblemN.position.set(0, topY + 1.05, -1.62);
      tower.add(emblemN);

      // Floating identification label (hidden in topographic view where HTML map pins appear)
      const badge = createTextBadgeSprite(name, subtitle);
      badge.position.set(0, topY + 3.4, 0);
      badge.visible = !isTopoViewRef.current;
      towerSpritesRef.current.push(badge);
      tower.add(badge);

      podiumGroup.add(tower);
    }

    // Real tower placement:
    // Torre Rio Sena = closer to Avenida dos Franceses (+X street side / SE)
    // Torre Rio Anil = inner tower (-X / NW)
    buildTwinSlabHTower(1.2, 7.6, "Torre Rio Sena", "Lado Av. dos Franceses • 15 andares");
    buildTwinSlabHTower(-3.6, -7.2, "Torre Rio Anil", "Torre interna • 15 andares");

    // =========================================================================
    // 4. AUTHENTIC CENTRAL LEISURE COURTYARD & QUADRA POLIESPORTIVA
    // =========================================================================
    // 4a. Clubhouse / Salão de Festas / Gourmet Pavilion (Center between towers)
    const clubhouse = new THREE.Group();
    clubhouse.position.set(-1.8, podiumHeight, 0.4);
    const clubBody = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 1.45, 3.4),
      new THREE.MeshStandardMaterial({ color: "#e8d9be", roughness: 0.85 })
    );
    clubBody.position.y = 0.72;
    clubBody.castShadow = true;
    clubBody.receiveShadow = true;
    const clubRoof = new THREE.Mesh(
      new THREE.ConeGeometry(3.45, 1.3, 4),
      new THREE.MeshStandardMaterial({ color: "#c45735", roughness: 0.75 })
    );
    clubRoof.rotation.y = Math.PI / 4;
    clubRoof.position.y = 2.04;
    clubRoof.castShadow = true;
    clubhouse.add(clubBody, clubRoof);
    podiumGroup.add(clubhouse);

    // 4b. Swimming Pool Deck (East-Center between towers, overlooking Av. dos Franceses)
    const poolDeck = new THREE.Mesh(
      new THREE.BoxGeometry(6.2, 0.12, 5.4),
      new THREE.MeshStandardMaterial({ color: "#e5dac5", roughness: 0.88 })
    );
    poolDeck.position.set(3.2, deckY + 0.04, -0.3);
    poolDeck.receiveShadow = true;
    podiumGroup.add(poolDeck);

    const poolWaterMat = new THREE.MeshStandardMaterial({
      color: "#22a5b8",
      roughness: 0.16,
      metalness: 0.12,
    });

    // Freeform adult pool
    const adultPoolMain = new THREE.Mesh(
      new THREE.CylinderGeometry(1.45, 1.45, 0.12, 24),
      poolWaterMat
    );
    adultPoolMain.scale.set(1.45, 1, 0.85);
    adultPoolMain.position.set(2.3, deckY + 0.08, -0.3);
    podiumGroup.add(adultPoolMain);

    const adultPoolLobe = new THREE.Mesh(
      new THREE.CylinderGeometry(1.05, 1.05, 0.12, 20),
      poolWaterMat
    );
    adultPoolLobe.position.set(3.6, deckY + 0.08, -0.8);
    podiumGroup.add(adultPoolLobe);

    // Circular kids' pool on East side of adult pool
    const kidsPool = new THREE.Mesh(
      new THREE.CylinderGeometry(0.82, 0.82, 0.12, 20),
      poolWaterMat
    );
    kidsPool.position.set(5.0, deckY + 0.08, 0.45);
    podiumGroup.add(kidsPool);

    // Wooden pergola along the north edge of the pool
    const pergolaMat = new THREE.MeshStandardMaterial({ color: "#8c6244", roughness: 0.85 });
    for (let px = 1.0; px <= 5.0; px += 0.6) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 1.1), pergolaMat);
      slat.position.set(px, deckY + 1.05, -2.45);
      slat.castShadow = true;
      podiumGroup.add(slat);
    }

    // 4c. Playground lawn SE of pool
    const playgroundLawn = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.08, 2.3),
      new THREE.MeshStandardMaterial({ color: "#689358", roughness: 0.95 })
    );
    playgroundLawn.position.set(3.6, deckY + 0.02, 3.5);
    playgroundLawn.receiveShadow = true;
    podiumGroup.add(playgroundLawn);

    // 4d. Quadra Poliesportiva — positioned inside the West courtyard between the two towers
    // (behind the clubhouse, along the inner West wall — matching real drone & satellite plan)
    const courtGroup = new THREE.Group();
    courtGroup.position.set(-7.6, deckY + 0.05, 0.9);
    courtGroup.rotation.y = THREE.MathUtils.degToRad(14);

    const courtSurface = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.08, 7.2),
      new THREE.MeshStandardMaterial({ color: "#2b6ca3", roughness: 0.82 })
    );
    courtSurface.receiveShadow = true;
    courtGroup.add(courtSurface);

    const courtOutline = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.7, 24),
      stripeMat
    );
    courtOutline.rotation.x = -Math.PI / 2;
    courtOutline.position.y = 0.05;
    courtGroup.add(courtOutline);

    const midLine = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 0.08), stripeMat);
    midLine.rotation.x = -Math.PI / 2;
    midLine.position.y = 0.05;
    courtGroup.add(midLine);

    // Outer white boundary lines & penalty areas on Quadra for crisp top-down map look
    const borderN = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 0.08), stripeMat);
    borderN.rotation.x = -Math.PI / 2;
    borderN.position.set(0, 0.05, -3.35);
    const borderS = borderN.clone();
    borderS.position.set(0, 0.05, 3.35);
    const borderW = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 6.78), stripeMat);
    borderW.rotation.x = -Math.PI / 2;
    borderW.position.set(-1.96, 0.05, 0);
    const borderE = borderW.clone();
    borderE.position.set(1.96, 0.05, 0);
    const areaN = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.83, 18, 1, 0, Math.PI), stripeMat);
    areaN.rotation.x = -Math.PI / 2;
    areaN.position.set(0, 0.05, -3.35);
    const areaS = areaN.clone();
    areaS.rotation.z = Math.PI;
    areaS.position.set(0, 0.05, 3.35);
    courtGroup.add(borderN, borderS, borderW, borderE, areaN, areaS);

    // Subtle corner fence posts around the quadra
    const fencePostMat = new THREE.MeshStandardMaterial({ color: "#4e5964", roughness: 0.7 });
    for (const [fx, fz] of [
      [-2.15, -3.5],
      [2.15, -3.5],
      [-2.15, 3.5],
      [2.15, 3.5],
    ]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 6), fencePostMat);
      post.position.set(fx, 0.75, fz);
      courtGroup.add(post);
    }

    podiumGroup.add(courtGroup);

    // =========================================================================
    // 5. SE PORTARIA (MAIN GATEHOUSE FACING AVENIDA DOS FRANCESES)
    // Cantilevered cream-white porte-cochère canopy + beige stone booth + green vaulted walkway
    // =========================================================================
    const gateGroup = new THREE.Group();
    gateGroup.position.set(13.2, 0.05, 13.8);
    scene.add(gateGroup);

    const gateCanopy = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.24, 5.2),
      creamStuccoMat
    );
    gateCanopy.position.set(0, 1.95, 0);
    gateCanopy.castShadow = true;
    gateGroup.add(gateCanopy);

    const guardBooth = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, 1.85, 2.2),
      new THREE.MeshStandardMaterial({ color: "#cbb796", roughness: 0.85 })
    );
    guardBooth.position.set(-0.2, 0.92, -0.3);
    guardBooth.castShadow = true;
    gateGroup.add(guardBooth);

    // Green translucent barrel-vaulted pedestrian ramp canopy leading up to podium
    const rampCanopy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.65, 0.65, 4.4, 14, 1, false, 0, Math.PI),
      new THREE.MeshStandardMaterial({
        color: "#3f9c6d",
        transparent: true,
        opacity: 0.72,
        roughness: 0.35,
      })
    );
    rampCanopy.rotation.z = Math.PI / 2;
    rampCanopy.rotation.y = Math.PI / 2;
    rampCanopy.position.set(-1.2, 1.65, -3.2);
    gateGroup.add(rampCanopy);

    // Tropical palms & trees around East edge, North wedge, and courtyard
    const trunkMat = new THREE.MeshStandardMaterial({ color: "#7a614e", roughness: 0.95 });
    const leafMat = new THREE.MeshStandardMaterial({ color: "#4d7c54", roughness: 0.86 });
    const treePositions: [number, number, number][] = [
      [6.4, podiumHeight, -4.5],
      [6.4, podiumHeight, 1.8],
      [6.4, podiumHeight, 6.2],
      [-9.5, podiumHeight, 11.2],
      [-12.2, podiumHeight, 13.0],
      [-8.5, podiumHeight, -13.5],
      [4.5, podiumHeight, -18.5],
      [14.2, 0, 5.5],
      [14.2, 0, -4.5],
      [14.2, 0, -11.0],
    ];
    for (const [tx, ty, tz] of treePositions) {
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 1.55, 6), trunkMat);
      trunk.position.y = 0.78;
      trunk.castShadow = true;
      const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 1), leafMat);
      crown.position.y = 1.85;
      crown.castShadow = true;
      tree.add(trunk, crown);
      tree.position.set(tx, ty, tz);
      scene.add(tree);
    }

    // =========================================================================
    // 6. AVENIDA DOS FRANCESES (DIVIDED MULTI-LANE BOULEVARD ON EAST FRONTAGE)
    // =========================================================================
    const avenueX = 18.8;
    const avenue = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 0.14, 140),
      new THREE.MeshStandardMaterial({ color: "#42474e", roughness: 0.88 })
    );
    avenue.position.set(avenueX, 0.07, 0);
    avenue.receiveShadow = true;
    scene.add(avenue);

    // Central median strip on Avenida dos Franceses
    const median = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.22, 140),
      new THREE.MeshStandardMaterial({ color: "#b6b0a4", roughness: 0.9 })
    );
    median.position.set(avenueX, 0.11, 0);
    scene.add(median);

    // Dashed lane dividers along Avenida dos Franceses
    for (let z = -56; z <= 56; z += 4.5) {
      const dashW = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1.9), stripeMat);
      dashW.rotation.x = -Math.PI / 2;
      dashW.position.set(avenueX - 1.8, 0.15, z);
      scene.add(dashW);

      const dashE = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1.9), stripeMat);
      dashE.rotation.x = -Math.PI / 2;
      dashE.position.set(avenueX + 1.8, 0.15, z);
      scene.add(dashE);
    }

    // Surrounding muted neighborhood context blocks (Colégio Militar across East, SSP West, AGERP South)
    const contextMat = new THREE.MeshStandardMaterial({ color: "#d8d2c6", roughness: 0.92 });
    const contextBlocks: [number, number, number, number, number][] = [
      [31, -8, 11, 3.2, 14],  // Across Av. dos Franceses (East — Colégio Militar / Anexo)
      [31, 10, 10, 2.8, 12],
      [-26, -12, 12, 3.5, 9], // West / NW (SSP area)
      [-25, 8, 10, 2.6, 11],
      [-4, 28, 14, 2.8, 8],   // South (AGERP area)
      [11, 30, 9, 2.4, 7],
    ];
    for (const [bx, bz, bw, bh, bd] of contextBlocks) {
      const blk = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), contextMat);
      blk.position.set(bx, bh / 2, bz);
      blk.castShadow = true;
      blk.receiveShadow = true;
      scene.add(blk);
    }

    // Moving traffic cars along Avenida dos Franceses (North-South axis)
    interface TrafficCar {
      mesh: THREE.Group;
      speed: number;
      dir: 1 | -1;
    }
    const cars: TrafficCar[] = [];
    const carColors = ["#f4f2ee", "#2f363e", "#c84b31", "#5a6b78", "#d7cec1"];
    for (let i = 0; i < 6; i++) {
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const car = new THREE.Group();
      const chassis = new THREE.Mesh(
        new THREE.BoxGeometry(0.82, 0.45, 1.55),
        new THREE.MeshStandardMaterial({
          color: carColors[i % carColors.length],
          roughness: 0.4,
        })
      );
      chassis.position.y = 0.28;
      chassis.castShadow = true;
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(0.7, 0.32, 0.84),
        new THREE.MeshStandardMaterial({ color: "#2c343d", roughness: 0.3 })
      );
      cabin.position.set(0, 0.6, -0.08 * dir);
      car.add(chassis, cabin);
      car.position.set(dir === 1 ? avenueX + 1.85 : avenueX - 1.85, 0.14, -48 + i * 18);
      scene.add(car);
      cars.push({ mesh: car, speed: 3.4 + (i % 3) * 0.9, dir });
    }

    // Interactive Parking Sector Highlight Beacon
    const beaconGroup = new THREE.Group();
    const beaconRing = new THREE.Mesh(
      new THREE.RingGeometry(1.15, 1.55, 36),
      new THREE.MeshBasicMaterial({
        color: "#c84b31",
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      })
    );
    beaconRing.rotation.x = -Math.PI / 2;
    beaconGroup.add(beaconRing);

    const beaconPin = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.45, 0),
      new THREE.MeshStandardMaterial({
        color: "#c84b31",
        emissive: "#a63b24",
        emissiveIntensity: 0.4,
        roughness: 0.3,
      })
    );
    beaconPin.position.y = 1.45;
    beaconGroup.add(beaconPin);

    beaconGroup.position.copy(beaconPosRef.current);
    scene.add(beaconGroup);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    let animFrame = 0;
    const clock = new THREE.Clock();
    const poolEmissiveColor = new THREE.Color("#166775");
    poolWaterMat.emissive.copy(poolEmissiveColor);

    const projVec = new THREE.Vector3();

    const animate = () => {
      animFrame = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();

      if (isTransitioning.current) {
        camera.position.lerp(desiredCamPos.current, 0.075);
        controls.target.lerp(desiredTarget.current, 0.085);
        if (
          camera.position.distanceTo(desiredCamPos.current) < 0.15 &&
          controls.target.distanceTo(desiredTarget.current) < 0.12
        ) {
          isTransitioning.current = false;
        }
      } else if (autoRotateRef.current) {
        const offset = camera.position.clone().sub(controls.target);
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.085);
        camera.position.copy(controls.target).add(offset);
      }

      beaconGroup.position.lerp(beaconPosRef.current, 0.12);
      beaconPin.rotation.y = elapsed * 1.4;
      beaconPin.position.y = 1.45 + Math.sin(elapsed * 2.6) * 0.22;
      const pulse = 1 + Math.sin(elapsed * 2.8) * 0.14;
      beaconRing.scale.set(pulse, pulse, 1);

      const inTopo = isTopoViewRef.current;
      for (const sp of towerSpritesRef.current) {
        sp.visible = !inTopo;
      }

      poolWaterMat.emissiveIntensity = 0.16 + Math.sin(elapsed * 1.8) * 0.06;

      if (autoRotateRef.current || (inTopo && !pickerModeRef.current)) {
        for (const car of cars) {
          car.mesh.position.z += car.speed * car.dir * dt;
          if (car.dir === 1 && car.mesh.position.z > 58) car.mesh.position.z = -58;
          if (car.dir === -1 && car.mesh.position.z < -58) car.mesh.position.z = 58;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // Project 3D spot coordinates & topographic landmarks to crisp HTML overlays at 60fps
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        for (const entry of spotWorldListRef.current) {
          const el = spotPinRefs.current.get(entry.spot.id);
          if (!el) continue;
          projVec.set(entry.pos[0], entry.pos[1] + 0.6, entry.pos[2]).project(camera);
          if (projVec.z > 1) {
            el.style.opacity = "0";
          } else {
            const sx = (projVec.x * 0.5 + 0.5) * w;
            const sy = (-projVec.y * 0.5 + 0.5) * h;
            el.style.opacity = "1";
            el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
          }
        }

        if (pickerModeRef.current) {
          const dragEl = draggablePinRef.current;
          if (dragEl) {
            const p = pickerPinWorldRef.current;
            projVec.set(p.x, 2.5, p.z).project(camera);
            if (projVec.z > 1) {
              dragEl.style.opacity = "0";
            } else {
              const sx = (projVec.x * 0.5 + 0.5) * w;
              const sy = (-projVec.y * 0.5 + 0.5) * h;
              dragEl.style.opacity = "1";
              dragEl.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
            }
          }
          for (const reg of PICKER_REGIONS) {
            const el = pickerPinRefs.current.get(reg.sector);
            if (!el) continue;
            projVec.set(reg.pos[0], reg.pos[1], reg.pos[2]).project(camera);
            if (projVec.z > 1) {
              el.style.opacity = "0";
            } else {
              const sx = (projVec.x * 0.5 + 0.5) * w;
              const sy = (-projVec.y * 0.5 + 0.5) * h;
              el.style.opacity = "1";
              el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
            }
          }
        }

        for (const lm of TOPO_LANDMARKS) {
          const el = landmarkRefs.current.get(lm.id);
          if (!el) continue;
          if (!inTopo || (pickerModeRef.current && lm.tone !== "dark")) {
            el.style.opacity = "0";
            continue;
          }
          projVec.set(lm.pos[0], lm.pos[1], lm.pos[2]).project(camera);
          if (projVec.z > 1) {
            el.style.opacity = "0";
          } else {
            const sx = (projVec.x * 0.5 + 0.5) * w;
            const sy = (-projVec.y * 0.5 + 0.5) * h;
            el.style.opacity = "1";
            el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
          }
        }
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(animFrame);
      resizeObserver.disconnect();
      controls.dispose();
      facadeTex.dispose();
      ventTex.dispose();
      towerSpritesRef.current = [];
      cameraRef.current = null;
      renderer.dispose();
    };
  }, [isStandaloneTopo, pickerMode]);

  const handleSelectView = (view: CameraFocusPreset) => {
    setSelectedView(view);
    if (view === "overview" || view === "aerial") {
      setFocusedSpotId(null);
    }
    if (view === "aerial") {
      setAutoRotate(false);
      const cam = isStandaloneTopo ? TOPO_CENTERED_CAM : CAMERA_PRESETS.aerial;
      desiredCamPos.current.set(...cam.pos);
      desiredTarget.current.set(...cam.target);
    } else {
      const preset = CAMERA_PRESETS[view];
      desiredCamPos.current.set(...preset.pos);
      desiredTarget.current.set(...preset.target);
      if (view !== "overview") {
        beaconPosRef.current.set(...SECTOR_BEACON_POS[view]);
      }
    }
    isTransitioning.current = true;
  };

  const handleSelectSpotPill = (spot: PublicSpotDTO) => {
    setFocusedSpotId(spot.id);
    onSelectSpot?.(spot);
    const matched = spotWorldList.find((item) => item.spot.id === spot.id);
    if (matched) {
      beaconPosRef.current.set(...matched.pos);
    } else {
      beaconPosRef.current.set(...SECTOR_BEACON_POS[spot.sector3d]);
    }
    if (!isTopoViewRef.current) {
      setSelectedView(spot.sector3d);
      const preset = CAMERA_PRESETS[spot.sector3d];
      desiredCamPos.current.set(...preset.pos);
      desiredTarget.current.set(...preset.target);
      isTransitioning.current = true;
    }
  };

  const updatePinFromClientPoint = (clientX: number, clientY: number) => {
    const container = containerRef.current;
    const camera = cameraRef.current;
    if (!container || !camera) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    raycasterRef.current.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hit = new THREE.Vector3();
    if (!raycasterRef.current.ray.intersectPlane(podiumPlaneRef.current, hit)) {
      return;
    }

    const clampedX = Math.max(PIN_BOUNDS.minX, Math.min(PIN_BOUNDS.maxX, hit.x));
    const clampedZ = Math.max(PIN_BOUNDS.minZ, Math.min(PIN_BOUNDS.maxZ, hit.z));
    const x = Math.round(clampedX * 100) / 100;
    const z = Math.round(clampedZ * 100) / 100;

    pickerPinWorldRef.current = { x, z };
    beaconPosRef.current.set(x, 2.45, z);
    const inferred = inferRegionFromPin(x, z);
    onPinPositionChange?.({ x, z, ...inferred });
  };

  const handlePickerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pickerMode || !onPinPositionChange) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingPin(true);
    updatePinFromClientPoint(e.clientX, e.clientY);
  };

  const handlePickerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingPin || !pickerMode || !onPinPositionChange) return;
    e.preventDefault();
    updatePinFromClientPoint(e.clientX, e.clientY);
  };

  const handlePickerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingPin) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingPin(false);
  };

  const isTopoActive = isStandaloneTopo || selectedView === "aerial";
  const activeSpotIdForMap = selectedSpotId || spots[0]?.id || "";

  return (
    <div className={`relative h-full w-full overflow-hidden bg-[#ece8df] ${className}`}>
      {webglReady ? (
        <div
          ref={containerRef}
          className={`h-full w-full ${
            pickerMode ? "pointer-events-none cursor-default" : "cursor-grab active:cursor-grabbing"
          }`}
          aria-label={
            isStandaloneTopo
              ? "Visão topográfica 3D do estacionamento ao redor das torres do Condomínio Alto dos Franceses"
              : "Maquete 3D fiel ao Condomínio Alto dos Franceses na Avenida dos Franceses, São Luís"
          }
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[#e8e2d7] text-sm text-[#4e5359]">
          Visualização 3D indisponível neste navegador.
        </div>
      )}

      {/* Etiquetas topográficas projetadas em 3D sobre os pontos reais do modelo */}
      <div className="pointer-events-none absolute inset-0 z-[4] overflow-hidden">
        {TOPO_LANDMARKS.map((lm) => (
          <div
            key={lm.id}
            ref={(el) => {
              if (el) landmarkRefs.current.set(lm.id, el);
              else landmarkRefs.current.delete(lm.id);
            }}
            style={{ opacity: 0, left: 0, top: 0 }}
            className={`absolute whitespace-nowrap transition-opacity duration-200 ${
              lm.tone === "dark"
                ? "rounded-full bg-[#17181a]/88 px-2.5 py-0.5 text-[10px] font-bold tracking-tight text-white shadow-sm"
                : lm.tone === "teal"
                ? "rounded-md bg-[#0f766e]/92 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white shadow-sm"
                : "rounded-md border border-[#dfd8cc] bg-white/88 px-2 py-0.5 text-[9px] font-bold text-[#3c4147] shadow-2xs"
            }`}
          >
            {lm.label}
          </div>
        ))}
      </div>

      {/* Modo seletor interativo no mapa (usado no painel /admin — pin arrastável ou clique livre) */}
      {pickerMode && onPinPositionChange ? (
        <div
          role="application"
          aria-label="Toque ou arraste no mapa para posicionar o pino exato da vaga"
          onPointerDown={handlePickerPointerDown}
          onPointerMove={handlePickerPointerMove}
          onPointerUp={handlePickerPointerUp}
          onPointerCancel={handlePickerPointerUp}
          className={`absolute inset-0 z-[8] touch-none select-none overflow-hidden ${
            isDraggingPin ? "cursor-grabbing" : "cursor-crosshair"
          }`}
        >
          {/* Pino arrastável projetado na coordenada 3D exata */}
          <div
            ref={draggablePinRef}
            style={{ opacity: 0, left: 0, top: 0 }}
            className="pointer-events-none absolute will-change-transform"
          >
            {/* Sombra/ponto exato no chão */}
            <span
              className={`absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#c84b31]/30 transition-all duration-150 ${
                isDraggingPin ? "h-8 w-8 ring-2 ring-[#c84b31]" : "h-4 w-4"
              }`}
            />
            <span className="absolute left-0 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#17181a]" />
            {/* Cabeça do pin ancorada na ponta inferior */}
            <div
              className={`relative -translate-x-1/2 transition-transform duration-150 ${
                isDraggingPin ? "-translate-y-[128%] scale-115" : "-translate-y-[108%]"
              }`}
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full border-[3px] border-white bg-[#c84b31] text-white shadow-[0_8px_20px_rgba(23,24,26,0.42)]">
                <MapPin className="h-5 w-5" />
              </div>
              <div className="mx-auto -mt-1.5 h-3 w-3 rotate-45 border-b-[3px] border-r-[3px] border-white bg-[#c84b31]" />
            </div>
          </div>

          {/* Dica discreta sobre o mapa */}
          <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#17181a]/82 px-3 py-1 text-[11px] font-semibold text-white shadow-sm backdrop-blur-xs">
            {isDraggingPin ? "Solte para fixar a vaga" : "Toque ou arraste o pino no mapa"}
          </div>
        </div>
      ) : pickerMode ? (
        <div className="pointer-events-none absolute inset-0 z-[7] overflow-hidden">
          {PICKER_REGIONS.map((reg) => {
            const isSelected = activeSector === reg.sector;
            return (
              <button
                key={reg.sector}
                type="button"
                ref={(el) => {
                  if (el) pickerPinRefs.current.set(reg.sector, el);
                  else pickerPinRefs.current.delete(reg.sector);
                }}
                onClick={() => {
                  beaconPosRef.current.set(...SECTOR_BEACON_POS[reg.sector]);
                  onSelectSector?.(reg.sector);
                }}
                title={reg.shortLabel}
                aria-label={`Selecionar região ${reg.badge}: ${reg.shortLabel}`}
                aria-pressed={isSelected}
                style={{ opacity: 0, left: 0, top: 0 }}
                className={`pointer-events-auto absolute flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-xs font-extrabold text-white shadow-[0_4px_12px_rgba(23,24,26,0.34)] transition-transform duration-150 hover:scale-110 focus:outline-none ${
                  isSelected
                    ? "scale-115 bg-[#c84b31] ring-4 ring-[#c84b31]/30"
                    : "bg-[#17181a]/90 hover:bg-[#0f766e]"
                }`}
              >
                {reg.badge}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Marcadores clicáveis das vagas projetados em tempo real sobre cada baia do modelo 3D */}
      {!pickerMode && isTopoActive && spotWorldList.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-[6] overflow-hidden">
          {spotWorldList.map(({ spot, index }) => {
            const isSelected = activeSpotIdForMap === spot.id;
            return (
              <button
                key={spot.id}
                type="button"
                ref={(el) => {
                  if (el) spotPinRefs.current.set(spot.id, el);
                  else spotPinRefs.current.delete(spot.id);
                }}
                onClick={() => handleSelectSpotPill(spot)}
                aria-label={`Selecionar ${spot.title}`}
                aria-pressed={isSelected}
                style={{ opacity: 0, left: 0, top: 0 }}
                className="pointer-events-auto group absolute focus:outline-none"
              >
                {isSelected && (
                  <span className="absolute -inset-2.5 animate-ping rounded-full bg-[#c84b31]/40" />
                )}
                <span
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full border-2 border-white text-xs font-extrabold text-white shadow-[0_6px_16px_rgba(23,24,26,0.38)] transition-transform duration-150 group-hover:scale-110 ${
                    isSelected
                      ? "scale-110 bg-[#c84b31] ring-4 ring-[#c84b31]/30"
                      : "bg-[#0f766e] hover:bg-[#c84b31]"
                  }`}
                >
                  {index}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {interactiveControls && !isStandaloneTopo && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-10 flex items-center justify-between gap-2 px-3 sm:bottom-4 sm:px-6">
          <div className="no-scrollbar pointer-events-auto flex max-w-[calc(100%-84px)] flex-nowrap items-center gap-1 overflow-x-auto rounded-full border border-[#dfd8cc] bg-white/94 p-1 shadow-sm backdrop-blur-md sm:max-w-none">
            <button
              type="button"
              onClick={() => handleSelectView("overview")}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                selectedView === "overview" && !focusedSpotId
                  ? "bg-[#17181a] text-white"
                  : "text-[#4e5359] hover:bg-[#f2ede5] hover:text-[#17181a]"
              }`}
            >
              Visão Geral 3D
            </button>

            <button
              type="button"
              onClick={() => handleSelectView("aerial")}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                isTopoActive
                  ? "bg-[#17181a] text-white"
                  : "text-[#4e5359] hover:bg-[#f2ede5] hover:text-[#17181a]"
              }`}
            >
              <Layers className="h-3 w-3" />
              Visão Topográfica
            </button>

            {spots.length > 0 && (
              <span className="mx-0.5 h-4 w-px shrink-0 bg-[#e5e0d8]" aria-hidden="true" />
            )}

            {spots.map((spot, idx) => {
              const active =
                focusedSpotId === spot.id ||
                (!isTopoActive && selectedView !== "overview" && activeSpotIdForMap === spot.id);
              return (
                <button
                  key={spot.id}
                  type="button"
                  onClick={() => handleSelectSpotPill(spot)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[#c84b31] text-white"
                      : "text-[#4e5359] hover:bg-[#f2ede5] hover:text-[#17181a]"
                  }`}
                >
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-extrabold ${
                      active
                        ? "bg-white/25 text-white"
                        : "bg-[#0f766e]/15 text-[#0f766e]"
                    }`}
                  >
                    {idx + 1}
                  </span>
                  {spot.title}
                </button>
              );
            })}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
            <span className="hidden items-center gap-1.5 rounded-full border border-[#dfd8cc] bg-white/90 px-3 py-1.5 text-xs font-medium text-[#4e5359] backdrop-blur-md lg:inline-flex">
              <Compass className="h-3.5 w-3.5 text-[#c84b31]" />
              Arraste para girar
            </span>
            {!isTopoActive && (
              <button
                type="button"
                onClick={() => setAutoRotate((v) => !v)}
                aria-label={autoRotate ? "Pausar rotação 3D" : "Retomar rotação 3D"}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#dfd8cc] bg-white/94 text-[#17181a] shadow-sm transition hover:bg-[#f2ede5]"
              >
                {autoRotate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSelectView("overview")}
              aria-label="Resetar visão da câmera"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#dfd8cc] bg-white/94 text-[#17181a] shadow-sm transition hover:bg-[#f2ede5]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
