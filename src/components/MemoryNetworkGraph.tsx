import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Maximize2,
  MessageSquare,
  Minimize2,
  Orbit,
  Pause,
  Pin,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MemoryCategory, MemoryItem } from '../types/pi';

interface MemoryNetworkGraphProps {
  memories: MemoryItem[];
  lowGraphicsMode?: boolean;
  onTogglePin: (id: string) => void;
  onDeleteMemory: (id: string) => void;
  onContinueInChat?: (memory: MemoryItem) => void;
}

type NodeKind = 'root' | 'category' | 'role' | 'memory';

interface GraphNode {
  id: string;
  kind: NodeKind;
  label: string;
  subLabel?: string;
  colorHex: string;
  radius: number;
  position: THREE.Vector3;
  importance?: number;
  pinned?: boolean;
  memory?: MemoryItem;
}

interface GraphEdge {
  sourceIdx: number;
  targetIdx: number;
  kind: 'structural' | 'cobweb-ring' | 'role-link' | 'synapse';
  colorHex: string;
  alpha: number;
}

interface ProjectedTag {
  id: string;
  kind: NodeKind;
  label: string;
  x: number;
  y: number;
  visible: boolean;
  colorHex: string;
  pinned?: boolean;
}

type NeuralPaletteId = 'aurora' | 'oceano' | 'atardecer';

interface NeuralPalette {
  id: NeuralPaletteId;
  label: string;
  bg: string;
  fog: string;
  root: string;
  coreEmissive: string;
  cage: string;
  ringA: string;
  ringB: string;
  ringC: string;
  dust: string;
  hemiSky: string;
  hemiGround: string;
  rimLight: string;
  role: string;
  synapse: string;
  ringEdge: string;
  pinHalo: string;
  categories: Record<MemoryCategory, string>;
}

const NEURAL_PALETTES: Record<NeuralPaletteId, NeuralPalette> = {
  aurora: {
    id: 'aurora',
    label: 'Aurora',
    bg: '#070b1a',
    fog: '#090e22',
    root: '#7ce8ff',
    coreEmissive: '#0891b2',
    cage: '#c4b5fd',
    ringA: '#5eead4',
    ringB: '#c4b5fd',
    ringC: '#fcd34d',
    dust: '#bae6fd',
    hemiSky: '#a5f3fc',
    hemiGround: '#1e1b4b',
    rimLight: '#e879f9',
    role: '#f9a8d4',
    synapse: '#a5b4fc',
    ringEdge: '#64748b',
    pinHalo: '#fde68a',
    categories: {
      preferencias: '#67e8f9',
      conocimiento: '#5eead4',
      tecnico: '#c4b5fd',
      proyectos: '#6ee7b7',
      adaptacion: '#fcd34d',
    },
  },
  oceano: {
    id: 'oceano',
    label: 'Océano',
    bg: '#05131f',
    fog: '#061826',
    root: '#38bdf8',
    coreEmissive: '#0369a1',
    cage: '#67e8f9',
    ringA: '#2dd4bf',
    ringB: '#818cf8',
    ringC: '#fda4af',
    dust: '#7dd3fc',
    hemiSky: '#bae6fd',
    hemiGround: '#082f49',
    rimLight: '#2dd4bf',
    role: '#f5d0fe',
    synapse: '#67e8f9',
    ringEdge: '#38bdf8',
    pinHalo: '#fef08a',
    categories: {
      preferencias: '#7dd3fc',
      conocimiento: '#2dd4bf',
      tecnico: '#818cf8',
      proyectos: '#4ade80',
      adaptacion: '#fda4af',
    },
  },
  atardecer: {
    id: 'atardecer',
    label: 'Atardecer',
    bg: '#12091c',
    fog: '#170c24',
    root: '#fde68a',
    coreEmissive: '#d97706',
    cage: '#f9a8d4',
    ringA: '#fb7185',
    ringB: '#c4b5fd',
    ringC: '#fdba74',
    dust: '#f5d0fe',
    hemiSky: '#fde68a',
    hemiGround: '#2e1065',
    rimLight: '#fb7185',
    role: '#fb7185',
    synapse: '#e9d5ff',
    ringEdge: '#a78bfa',
    pinHalo: '#fef3c7',
    categories: {
      preferencias: '#fdba74',
      conocimiento: '#f9a8d4',
      tecnico: '#c4b5fd',
      proyectos: '#6ee7b7',
      adaptacion: '#fcd34d',
    },
  },
};

const PALETTE_STORAGE_KEY = 'piagent_neural_palette';

const CATEGORY_META: Record<MemoryCategory, { label: string; color: string; angle: number }> = {
  preferencias: { label: 'Preferencias', color: '#67e8f9', angle: 0 },
  conocimiento: { label: 'Conocimiento', color: '#5eead4', angle: (Math.PI * 2) / 5 },
  tecnico: { label: 'Técnico', color: '#c4b5fd', angle: ((Math.PI * 2) / 5) * 2 },
  proyectos: { label: 'Proyectos', color: '#6ee7b7', angle: ((Math.PI * 2) / 5) * 3 },
  adaptacion: { label: 'Adaptación', color: '#fcd34d', angle: ((Math.PI * 2) / 5) * 4 },
};

const ROLE_COLOR = '#f9a8d4';
const ROOT_COLOR = '#7ce8ff';
const MAX_DISPLAY_MEMORIES = 150;

function truncateLabel(text: string, maxLen = 36): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function extractSignificantWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 5);
}

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.72)');
    grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.16)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function isSoftwareGlContext(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = String(
      (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '') ||
        gl.getParameter(gl.RENDERER) ||
        '',
    );
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function afterDraw(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  cb: () => void,
) {
  if ('fenceSync' in gl && typeof gl.fenceSync === 'function') {
    const gl2 = gl as WebGL2RenderingContext;
    const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (sync) {
      const start = performance.now();
      const poll = () => {
        const res = gl2.clientWaitSync(sync, 0, 0);
        if (res === gl2.TIMEOUT_EXPIRED && performance.now() - start < 240) {
          requestAnimationFrame(poll);
          return;
        }
        gl2.deleteSync(sync);
        window.setTimeout(cb, 80);
      };
      requestAnimationFrame(poll);
      return;
    }
  }
  window.setTimeout(cb, 90);
}

function buildNeuralSpiderwebTopology(
  memories: MemoryItem[],
  denseWeb: boolean,
  palette: NeuralPalette,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  // 0: Central PiAgent Soma Core
  nodes.push({
    id: 'root-pi',
    kind: 'root',
    label: 'Red Neuronal PiAgent',
    subLabel: `${memories.length} memorias locales`,
    colorHex: palette.root || ROOT_COLOR,
    radius: 1.55,
    position: new THREE.Vector3(0, 0, 0),
  });

  // Sort memories deterministically so layout doesn't jump wildly
  const cappedMemories = [...memories]
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.importance - a.importance || b.lastUsedAt - a.lastUsedAt;
    })
    .slice(0, MAX_DISPLAY_MEMORIES);

  // Layer 1: Category Hubs arranged on a tilted Fibonacci ring
  const presentCategories = Array.from(
    new Set(cappedMemories.map((m) => m.category)),
  ) as MemoryCategory[];
  const categoriesToDraw: MemoryCategory[] =
    presentCategories.length > 0
      ? presentCategories
      : (Object.keys(CATEGORY_META) as MemoryCategory[]);

  const catNodeIndexMap = new Map<MemoryCategory, number>();
  categoriesToDraw.forEach((cat, i) => {
    const meta = CATEGORY_META[cat];
    const catColor = palette.categories[cat] || meta.color;
    const theta = (i / Math.max(1, categoriesToDraw.length)) * Math.PI * 2;
    const r = 10.5;
    const pos = new THREE.Vector3(
      Math.cos(theta) * r,
      Math.sin(theta * 2) * 2.4,
      Math.sin(theta) * r,
    );
    const idx = nodes.length;
    catNodeIndexMap.set(cat, idx);
    nodes.push({
      id: `cat-${cat}`,
      kind: 'category',
      label: meta.label,
      colorHex: catColor,
      radius: 0.92,
      position: pos,
    });
    edges.push({
      sourceIdx: 0,
      targetIdx: idx,
      kind: 'structural',
      colorHex: catColor,
      alpha: 0.78,
    });
  });

  // Connect adjacent Category hubs into the inner spiderweb ring
  const catIndices = Array.from(catNodeIndexMap.values());
  if (catIndices.length >= 2) {
    for (let i = 0; i < catIndices.length; i++) {
      const a = catIndices[i];
      const b = catIndices[(i + 1) % catIndices.length];
      edges.push({
        sourceIdx: a,
        targetIdx: b,
        kind: 'cobweb-ring',
        colorHex: palette.ringEdge,
        alpha: 0.42,
      });
    }
  }

  // Layer 2: Role Ganglia positioned in upper/lower polar neural canopy
  const uniqueRoles = Array.from(
    new Set(cappedMemories.map((m) => m.sourceRole || 'General')),
  ).slice(0, 14);
  const roleNodeIndexMap = new Map<string, number>();
  uniqueRoles.forEach((roleName, i) => {
    const theta = (i / Math.max(1, uniqueRoles.length)) * Math.PI * 2 + 0.35;
    const polarSign = i % 2 === 0 ? 1 : -1;
    const ringR = 12.5 + (i % 3) * 1.4;
    const pos = new THREE.Vector3(
      Math.cos(theta) * ringR,
      polarSign * (8.5 + (i % 2) * 2.2),
      Math.sin(theta) * ringR,
    );
    const idx = nodes.length;
    roleNodeIndexMap.set(roleName, idx);
    nodes.push({
      id: `role-${roleName}`,
      kind: 'role',
      label: truncateLabel(roleName, 26),
      colorHex: palette.role || ROLE_COLOR,
      radius: 0.74,
      position: pos,
    });
    edges.push({
      sourceIdx: 0,
      targetIdx: idx,
      kind: 'role-link',
      colorHex: palette.role || ROLE_COLOR,
      alpha: 0.44,
    });
  });

  // Layer 3: Memory Neurons placed around each category sector in concentric 3D spiderweb shells
  const memWords: Array<{ idx: number; words: Set<string>; mem: MemoryItem }> = [];
  const memoriesByCategory = new Map<MemoryCategory, number[]>();

  cappedMemories.forEach((mem) => {
    const catIdx = catNodeIndexMap.get(mem.category);
    const catPos = catIdx !== undefined ? nodes[catIdx].position : new THREE.Vector3(10, 0, 0);
    const listForCat = memoriesByCategory.get(mem.category) || [];
    const localIdx = listForCat.length;

    const shellTier = Math.floor(localIdx / 7);
    const angleInSector = Math.atan2(catPos.z, catPos.x);
    const spreadSpan = Math.min(1.15, (Math.PI * 2) / Math.max(2, categoriesToDraw.length) * 0.92);
    const goldenFrac = ((localIdx * 0.6180339887) % 1) - 0.5;
    const az = angleInSector + goldenFrac * spreadSpan;
    const elevAngle = (((localIdx * 1.324717957) % 1) - 0.5) * 1.25;
    const radialDist = 15.2 + shellTier * 3.4 + (mem.pinned ? -1.4 : (localIdx % 3) * 0.75);

    const roleIdx = roleNodeIndexMap.get(mem.sourceRole || 'General');
    const rolePos = roleIdx !== undefined ? nodes[roleIdx].position : null;

    const pos = new THREE.Vector3(
      Math.cos(az) * Math.cos(elevAngle) * radialDist,
      Math.sin(elevAngle) * radialDist * 0.85 + (rolePos ? rolePos.y * 0.16 : 0),
      Math.sin(az) * Math.cos(elevAngle) * radialDist,
    );

    const nodeRadius =
      0.34 + Math.min(0.32, (mem.importance || 3) * 0.055) + (mem.pinned ? 0.12 : 0);
    const memIdx = nodes.length;
    const catColor = palette.categories[mem.category] || CATEGORY_META[mem.category].color;

    nodes.push({
      id: mem.id,
      kind: 'memory',
      label: truncateLabel(mem.content, 42),
      subLabel: mem.sourceRole,
      colorHex: catColor,
      radius: nodeRadius,
      position: pos,
      importance: mem.importance,
      pinned: mem.pinned,
      memory: mem,
    });

    listForCat.push(memIdx);
    memoriesByCategory.set(mem.category, listForCat);
    memWords.push({
      idx: memIdx,
      words: new Set(extractSignificantWords(mem.content)),
      mem,
    });

    // Primary axon from Category Hub -> Memory Neuron
    if (catIdx !== undefined) {
      edges.push({
        sourceIdx: catIdx,
        targetIdx: memIdx,
        kind: 'structural',
        colorHex: catColor,
        alpha: 0.62,
      });
    }

    // Secondary axon from Role Ganglion -> Memory Neuron
    if (roleIdx !== undefined) {
      edges.push({
        sourceIdx: roleIdx,
        targetIdx: memIdx,
        kind: 'role-link',
        colorHex: palette.role || ROLE_COLOR,
        alpha: 0.28,
      });
    }
  });

  // Cobweb circumferential & radial web threads inside each category sector
  memoriesByCategory.forEach((indices, cat) => {
    const color = palette.categories[cat] || CATEGORY_META[cat].color;
    for (let i = 0; i < indices.length; i++) {
      const aIdx = indices[i];
      // Connect along concentric spiral ring
      if (i + 1 < indices.length) {
        edges.push({
          sourceIdx: aIdx,
          targetIdx: indices[i + 1],
          kind: 'cobweb-ring',
          colorHex: color,
          alpha: denseWeb ? 0.34 : 0.22,
        });
      }
      // Connect radial cobweb spoke to outer shell neighbor
      if (i + 7 < indices.length) {
        edges.push({
          sourceIdx: aIdx,
          targetIdx: indices[i + 7],
          kind: 'cobweb-ring',
          colorHex: color,
          alpha: 0.2,
        });
      }
    }
  });

  // Cross-category cobweb rings + keyword synaptic filaments
  const maxSynapsesPerNode = denseWeb ? 3 : 1;
  for (let i = 0; i < memWords.length; i++) {
    let added = 0;
    const a = memWords[i];
    for (let j = i + 1; j < memWords.length && added < maxSynapsesPerNode; j++) {
      const b = memWords[j];
      if (a.mem.category === b.mem.category && !denseWeb) continue;
      let shared = 0;
      for (const w of a.words) {
        if (b.words.has(w)) {
          shared += 1;
          if (shared >= 1) break;
        }
      }
      if (shared >= 1) {
        edges.push({
          sourceIdx: a.idx,
          targetIdx: b.idx,
          kind: 'synapse',
          colorHex: palette.synapse,
          alpha: denseWeb ? 0.42 : 0.26,
        });
        added += 1;
      }
    }
  }

  return { nodes, edges };
}

export function MemoryNetworkGraph({
  memories,
  lowGraphicsMode = false,
  onTogglePin,
  onDeleteMemory,
  onContinueInChat,
}: MemoryNetworkGraphProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredInfo, setHoveredInfo] = useState<{
    node: GraphNode;
    x: number;
    y: number;
  } | null>(null);
  const [projectedTags, setProjectedTags] = useState<ProjectedTag[]>([]);
  const [autoOrbit, setAutoOrbit] = useState(true);
  const [denseWeb, setDenseWeb] = useState(true);
  const [expandedHeight, setExpandedHeight] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [paletteId, setPaletteId] = useState<NeuralPaletteId>(() => {
    try {
      const saved = window.localStorage.getItem(PALETTE_STORAGE_KEY);
      if (saved === 'aurora' || saved === 'oceano' || saved === 'atardecer') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'aurora';
  });

  const activePalette = NEURAL_PALETTES[paletteId];

  const handleSelectPalette = (nextId: NeuralPaletteId) => {
    setPaletteId(nextId);
    try {
      window.localStorage.setItem(PALETTE_STORAGE_KEY, nextId);
    } catch {
      // ignore storage errors
    }
  };

  const autoOrbitRef = useRef(autoOrbit);
  autoOrbitRef.current = autoOrbit;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);
  const renderOnceRef = useRef<(() => void) | null>(null);

  const graphData = useMemo(
    () => buildNeuralSpiderwebTopology(memories, denseWeb, activePalette),
    [memories, denseWeb, activePalette],
  );

  const selectedMemory = useMemo(
    () =>
      selectedId
        ? memories.find((m) => m.id === selectedId) || null
        : null,
    [memories, selectedId],
  );

  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    mountEl.innerHTML = '';
    setWebglError(null);

    const width = Math.max(320, mountEl.clientWidth || 720);
    const height = Math.max(420, mountEl.clientHeight || 520);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !lowGraphicsMode,
        alpha: false,
        powerPreference: lowGraphicsMode ? 'low-power' : 'high-performance',
      });
    } catch (err) {
      setWebglError(
        err instanceof Error
          ? err.message
          : 'WebGL no está disponible en este entorno.',
      );
      return;
    }

    const gl = renderer.getContext();
    const software = isSoftwareGlContext(gl);
    const liteMode = software || lowGraphicsMode;
    renderer.setSize(width, height);
    renderer.setPixelRatio(liteMode ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mountEl.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(activePalette.bg);
    scene.fog = new THREE.FogExp2(activePalette.fog, 0.0105);

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.25, 220);
    camera.position.set(0, 18, 44);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !liteMode;
    controls.dampingFactor = 0.06;
    controls.rotateSpeed = 0.72;
    controls.zoomSpeed = 0.9;
    controls.minDistance = 9;
    controls.maxDistance = 95;
    controls.autoRotate = !liteMode && autoOrbitRef.current;
    controls.autoRotateSpeed = 0.45;
    controls.target.set(0, 0, 0);
    controlsRef.current = controls;

    resetViewRef.current = () => {
      camera.position.set(0, 18, 44);
      controls.target.set(0, 0, 0);
      controls.update();
      renderOnceRef.current?.();
    };

    // 3-point harmonious neural lighting
    const hemiLight = new THREE.HemisphereLight(
      new THREE.Color(activePalette.hemiSky),
      new THREE.Color(activePalette.hemiGround),
      0.92,
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.38);
    keyLight.position.set(22, 32, 24);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(new THREE.Color(activePalette.rimLight), 1.05);
    rimLight.position.set(-28, -14, -22);
    scene.add(rimLight);

    const coreLight = new THREE.PointLight(new THREE.Color(activePalette.root), 2.6, 52, 1.35);
    coreLight.position.set(0, 0, 0);
    scene.add(coreLight);

    const glowTex = createRadialGlowTexture();
    const disposables: Array<{ dispose: () => void }> = [glowTex];

    // Subtle deep-space star/synapse dust field
    const dustCount = 260;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      const r = 36 + (i % 7) * 5;
      const t = i * 2.39996;
      const y = ((i % 19) - 9) * 3.8;
      dustPos[i * 3] = Math.cos(t) * r;
      dustPos[i * 3 + 1] = y;
      dustPos[i * 3 + 2] = Math.sin(t) * r;
    }
    const dustGeom = new THREE.BufferGeometry();
    dustGeom.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = new THREE.PointsMaterial({
      color: new THREE.Color(activePalette.dust),
      size: 0.55,
      map: glowTex,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dustPoints = new THREE.Points(dustGeom, dustMat);
    scene.add(dustPoints);
    disposables.push(dustGeom, dustMat);

    // 1. Composite PiAgent Neural Core (Root at 0,0,0)
    const rootCoreGroup = new THREE.Group();
    const somaGeom = new THREE.IcosahedronGeometry(1.55, 2);
    const somaMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(activePalette.root),
      emissive: new THREE.Color(activePalette.coreEmissive),
      emissiveIntensity: 1.05,
      roughness: 0.2,
      metalness: 0.32,
    });
    const somaMesh = new THREE.Mesh(somaGeom, somaMat);
    somaMesh.userData = { nodeIndex: 0 };
    rootCoreGroup.add(somaMesh);

    const cageGeom = new THREE.IcosahedronGeometry(2.15, 1);
    const cageMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(activePalette.cage),
      wireframe: true,
      transparent: true,
      opacity: 0.46,
    });
    const cageMesh = new THREE.Mesh(cageGeom, cageMat);
    rootCoreGroup.add(cageMesh);

    const ringGeom = new THREE.TorusGeometry(2.75, 0.045, 10, 64);
    const ringMatA = new THREE.MeshStandardMaterial({
      color: new THREE.Color(activePalette.ringA),
      emissive: new THREE.Color(activePalette.ringA),
      emissiveIntensity: 0.72,
      metalness: 0.72,
      roughness: 0.22,
    });
    const ringMatB = new THREE.MeshStandardMaterial({
      color: new THREE.Color(activePalette.ringB),
      emissive: new THREE.Color(activePalette.ringB),
      emissiveIntensity: 0.72,
      metalness: 0.72,
      roughness: 0.22,
    });
    const ringMatC = new THREE.MeshStandardMaterial({
      color: new THREE.Color(activePalette.ringC),
      emissive: new THREE.Color(activePalette.ringC),
      emissiveIntensity: 0.62,
      metalness: 0.76,
      roughness: 0.24,
    });
    const ringA = new THREE.Mesh(ringGeom, ringMatA);
    ringA.rotation.set(Math.PI / 3, 0.2, 0);
    const ringB = new THREE.Mesh(ringGeom, ringMatB);
    ringB.rotation.set(-Math.PI / 3, -0.4, Math.PI / 4);
    const ringC = new THREE.Mesh(ringGeom, ringMatC);
    ringC.rotation.set(Math.PI / 2, 0.6, 0);
    rootCoreGroup.add(ringA, ringB, ringC);
    scene.add(rootCoreGroup);
    disposables.push(somaGeom, somaMat, cageGeom, cageMat, ringGeom, ringMatA, ringMatB, ringMatC);

    // 2. Render Cobweb / Neural Axons as vertex-colored LineSegments
    const { nodes, edges } = graphData;
    const edgePositions = new Float32Array(edges.length * 6);
    const edgeColors = new Float32Array(edges.length * 6);
    const tmpColor = new THREE.Color();

    edges.forEach((edge, i) => {
      const a = nodes[edge.sourceIdx].position;
      const b = nodes[edge.targetIdx].position;
      const offset = i * 6;
      edgePositions[offset] = a.x;
      edgePositions[offset + 1] = a.y;
      edgePositions[offset + 2] = a.z;
      edgePositions[offset + 3] = b.x;
      edgePositions[offset + 4] = b.y;
      edgePositions[offset + 5] = b.z;

      tmpColor.set(edge.colorHex);
      const brightness = Math.min(1, edge.alpha * 1.15);
      edgeColors[offset] = tmpColor.r * brightness;
      edgeColors[offset + 1] = tmpColor.g * brightness;
      edgeColors[offset + 2] = tmpColor.b * brightness;
      edgeColors[offset + 3] = tmpColor.r * brightness * 0.72;
      edgeColors[offset + 4] = tmpColor.g * brightness * 0.72;
      edgeColors[offset + 5] = tmpColor.b * brightness * 0.72;
    });

    const linesGeom = new THREE.BufferGeometry();
    linesGeom.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
    linesGeom.setAttribute('color', new THREE.BufferAttribute(edgeColors, 3));
    const linesMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const webLines = new THREE.LineSegments(linesGeom, linesMat);
    scene.add(webLines);
    disposables.push(linesGeom, linesMat);

    // 3. Render Category Hubs, Role Ganglia, and Memory Neurons (shared geometries)
    const sphereGeom = new THREE.SphereGeometry(1, 20, 16);
    const octaGeom = new THREE.OctahedronGeometry(1, 0);
    const haloRingGeom = new THREE.TorusGeometry(1.42, 0.1, 8, 32);
    const pickableMeshes: THREE.Object3D[] = [somaMesh];
    const nodeMeshByIndex = new Map<number, THREE.Mesh>();
    nodeMeshByIndex.set(0, somaMesh);

    const spriteMatCache = new Map<string, THREE.SpriteMaterial>();
    const materialCache = new Map<string, THREE.MeshStandardMaterial>();

    const getStdMat = (hex: string, emissiveFactor: number) => {
      const key = `${hex}:${emissiveFactor}`;
      let mat = materialCache.get(key);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(hex),
          emissive: new THREE.Color(hex),
          emissiveIntensity: emissiveFactor,
          roughness: 0.28,
          metalness: 0.42,
        });
        materialCache.set(key, mat);
        disposables.push(mat);
      }
      return mat;
    };

    const getGlowSpriteMat = (hex: string, opacity: number) => {
      const key = `${hex}:${opacity}`;
      let mat = spriteMatCache.get(key);
      if (!mat) {
        mat = new THREE.SpriteMaterial({
          map: glowTex,
          color: new THREE.Color(hex),
          transparent: true,
          opacity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        spriteMatCache.set(key, mat);
        disposables.push(mat);
      }
      return mat;
    };

    const pinHaloMat = getStdMat(activePalette.pinHalo, 0.95);
    disposables.push(sphereGeom, octaGeom, haloRingGeom);

    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      const geom = n.kind === 'role' ? octaGeom : sphereGeom;
      const emissiveFactor =
        n.kind === 'category' ? 0.84 : n.kind === 'role' ? 0.78 : n.pinned ? 0.95 : 0.7;
      const mesh = new THREE.Mesh(geom, getStdMat(n.colorHex, emissiveFactor));
      mesh.position.copy(n.position);
      mesh.scale.setScalar(n.radius);
      mesh.userData = { nodeIndex: i };
      scene.add(mesh);
      pickableMeshes.push(mesh);
      nodeMeshByIndex.set(i, mesh);

      if (n.kind === 'category' || n.kind === 'role' || n.pinned) {
        const sprite = new THREE.Sprite(
          getGlowSpriteMat(
            n.pinned ? activePalette.pinHalo : n.colorHex,
            n.kind === 'memory' ? 0.62 : 0.76,
          ),
        );
        sprite.scale.setScalar(n.radius * 4.4);
        mesh.add(sprite);
      }

      if (n.pinned) {
        const halo = new THREE.Mesh(haloRingGeom, pinHaloMat);
        halo.rotation.x = Math.PI / 2.5;
        mesh.add(halo);
      }
    }

    // 4. Traveling Synaptic Impulse Particles along active cobweb edges
    const impulseCount = Math.min(84, Math.max(12, Math.floor(edges.length * 0.35)));
    const impulsePositions = new Float32Array(impulseCount * 3);
    const impulseEdgeIndices = new Int32Array(impulseCount);
    const impulseProgress = new Float32Array(impulseCount);
    const impulseSpeeds = new Float32Array(impulseCount);

    for (let i = 0; i < impulseCount; i++) {
      impulseEdgeIndices[i] = edges.length > 0 ? (i * 7) % edges.length : 0;
      impulseProgress[i] = (i * 0.137) % 1;
      impulseSpeeds[i] = 0.22 + (i % 5) * 0.08;
    }

    const impulseGeom = new THREE.BufferGeometry();
    const impulseAttr = new THREE.BufferAttribute(impulsePositions, 3);
    impulseAttr.setUsage(THREE.DynamicDrawUsage);
    impulseGeom.setAttribute('position', impulseAttr);
    const impulseMat = new THREE.PointsMaterial({
      color: 0xe0f2fe,
      size: 0.72,
      map: glowTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const impulsePoints = new THREE.Points(impulseGeom, impulseMat);
    scene.add(impulsePoints);
    disposables.push(impulseGeom, impulseMat);

    // Pre-allocated math helpers (zero per-frame GC)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const projVec = new THREE.Vector3();
    const lerpVec = new THREE.Vector3();

    let pointerDownPos: { x: number; y: number } | null = null;
    let lastTagUpdate = 0;
    let lastTagSig = '';
    let disposed = false;
    let rafId = 0;
    let prevTime = performance.now();

    const updateProjectedTags = () => {
      const curWidth = mountEl.clientWidth || width;
      const curHeight = mountEl.clientHeight || height;
      const nextTags: ProjectedTag[] = [];
      const curSelected = selectedIdRef.current;

      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const shouldTag =
          n.kind === 'root' ||
          n.kind === 'category' ||
          n.kind === 'role' ||
          n.id === curSelected;
        if (!shouldTag) continue;

        projVec.copy(n.position);
        projVec.y += n.radius + 0.55;
        projVec.project(camera);

        const inFront = projVec.z >= -1 && projVec.z <= 1;
        const sx = Math.round((projVec.x * 0.5 + 0.5) * curWidth);
        const sy = Math.round((-projVec.y * 0.5 + 0.5) * curHeight);
        const inBounds = sx > 24 && sx < curWidth - 24 && sy > 18 && sy < curHeight - 18;

        nextTags.push({
          id: n.id,
          kind: n.kind,
          label: n.label,
          x: sx,
          y: sy,
          visible: inFront && inBounds,
          colorHex: n.colorHex,
          pinned: n.pinned,
        });
      }
      const sig = `${curSelected || ''}|${nextTags
        .map((t) => `${t.id}:${t.visible ? 1 : 0}:${t.x},${t.y}`)
        .join(';')}`;
      if (sig !== lastTagSig) {
        lastTagSig = sig;
        setProjectedTags(nextTags);
      }
    };

    const handlePointerMove = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData?.nodeIndex as number | undefined;
        if (idx !== undefined && nodes[idx]) {
          renderer.domElement.style.cursor = 'pointer';
          setHoveredInfo({
            node: nodes[idx],
            x: ev.clientX - rect.left,
            y: ev.clientY - rect.top,
          });
          return;
        }
      }
      renderer.domElement.style.cursor = 'grab';
      setHoveredInfo(null);
    };

    const handlePointerDown = (ev: PointerEvent) => {
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const handlePointerUp = (ev: PointerEvent) => {
      if (!pointerDownPos) return;
      const dist = Math.hypot(
        ev.clientX - pointerDownPos.x,
        ev.clientY - pointerDownPos.y,
      );
      pointerDownPos = null;
      if (dist > 6) return; // Dragging camera, not clicking a node

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData?.nodeIndex as number | undefined;
        if (idx !== undefined && nodes[idx]) {
          const hitNode = nodes[idx];
          if (hitNode.kind === 'memory' && hitNode.memory) {
            setSelectedId((prev) => (prev === hitNode.id ? null : hitNode.id));
          } else {
            // Focus camera target toward clicked hub smoothly
            controls.target.lerp(hitNode.position, 0.65);
            controls.update();
          }
          return;
        }
      }
      setSelectedId(null);
    };

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      disposed = true;
      cancelAnimationFrame(rafId);
      setWebglError('Contexto WebGL reiniciado por el navegador.');
    };

    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const renderStaticFrame = () => {
      if (disposed) return;
      renderer.render(scene, camera);
      updateProjectedTags();
    };
    renderOnceRef.current = renderStaticFrame;

    const handleControlsChange = () => {
      if (lowGraphicsMode) {
        renderStaticFrame();
      }
    };
    controls.addEventListener('change', handleControlsChange);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !mountEl) return;
      const nextW = Math.max(320, mountEl.clientWidth || width);
      const nextH = Math.max(420, mountEl.clientHeight || height);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
      if (lowGraphicsMode) {
        renderStaticFrame();
      } else {
        updateProjectedTags();
      }
    });
    resizeObserver.observe(mountEl);

    const scheduleNext = () => {
      if (disposed || lowGraphicsMode) return;
      if (software) {
        afterDraw(gl, tick);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;

      if (!lowGraphicsMode) {
        // Animate core & orbital rings
        cageMesh.rotation.y += dt * 0.25;
        ringA.rotation.z += dt * 0.36;
        ringB.rotation.x -= dt * 0.28;
        ringC.rotation.y += dt * 0.22;
        dustPoints.rotation.y += dt * 0.03;

        // Advance synaptic impulses along cobweb threads
        if (edges.length > 0) {
          for (let i = 0; i < impulseCount; i++) {
            let t = impulseProgress[i] + dt * impulseSpeeds[i];
            if (t >= 1) {
              t = t % 1;
              impulseEdgeIndices[i] = (impulseEdgeIndices[i] + 13) % edges.length;
            }
            impulseProgress[i] = t;
            const e = edges[impulseEdgeIndices[i]];
            const a = nodes[e.sourceIdx].position;
            const b = nodes[e.targetIdx].position;
            lerpVec.lerpVectors(a, b, t);
            impulsePositions[i * 3] = lerpVec.x;
            impulsePositions[i * 3 + 1] = lerpVec.y;
            impulsePositions[i * 3 + 2] = lerpVec.z;
          }
          impulseAttr.needsUpdate = true;
        }
      }

      controls.autoRotate = !liteMode && autoOrbitRef.current;
      controls.update();
      renderer.render(scene, camera);

      if (lowGraphicsMode || now - lastTagUpdate > 110) {
        lastTagUpdate = now;
        updateProjectedTags();
      }

      scheduleNext();
    };

    updateProjectedTags();
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', handleControlsChange);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      for (const d of disposables) {
        d.dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement);
      }
      controlsRef.current = null;
      cameraRef.current = null;
      resetViewRef.current = null;
      renderOnceRef.current = null;
    };
  }, [graphData, lowGraphicsMode, activePalette]);

  const zoomStep = (factor: number) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const dir = cam.position.clone().sub(ctrl.target);
    const nextLen = Math.max(9, Math.min(95, dir.length() * factor));
    dir.setLength(nextLen);
    cam.position.copy(ctrl.target).add(dir);
    ctrl.update();
  };

  if (memories.length === 0) {
    return (
      <div className="pi-neon-surface rounded-xl p-8 text-center">
        <p className="text-sm font-medium text-slate-900 dark:text-white">
          Red Neuronal 3D vacía
        </p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Cuando guardes recuerdos o Pi aprenda de tus conversaciones, verás sus nodos neuronales y telaraña 3D conectada por categoría y rol.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className="pi-neon-card relative overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800"
    >
      {/* Top Legend Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#070b1a] px-3.5 py-2.5 text-slate-100">
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <span className="font-semibold text-white">
            Red Neuronal &amp; Telaraña 3D
          </span>
          {(Object.keys(CATEGORY_META) as MemoryCategory[]).map((cat) => (
            <span
              key={cat}
              className="inline-flex items-center gap-1.5 text-[10px] text-slate-200"
            >
              <span
                className="h-2 w-2 rounded-full shadow-sm"
                style={{ backgroundColor: activePalette.categories[cat] }}
              />
              {CATEGORY_META[cat].label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-200">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: activePalette.role }}
            />
            Roles
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          <div
            role="group"
            aria-label="Paleta de colores de la red neuronal"
            className="flex items-center gap-0.5 rounded-md border border-slate-700/80 bg-slate-900/90 p-0.5"
          >
            {(['aurora', 'oceano', 'atardecer'] as NeuralPaletteId[]).map((pid) => {
              const p = NEURAL_PALETTES[pid];
              const active = paletteId === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handleSelectPalette(pid)}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    active
                      ? 'bg-white/15 text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: p.categories.preferencias }}
                  />
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
          <span className="text-slate-400">
            {memories.length > MAX_DISPLAY_MEMORIES
              ? `Mostrando ${MAX_DISPLAY_MEMORIES} de ${memories.length} neuronas`
              : `${memories.length} neuronas · ${graphData.edges.length} sinapsis`}
          </span>
        </div>
      </div>

      {/* Interactive 3D Viewport */}
      <div
        style={{ backgroundColor: activePalette.bg }}
        className={`relative w-full overflow-hidden select-none transition-[height,background-color] duration-300 ${
          expandedHeight
            ? 'h-[460px] sm:h-[580px] lg:h-[660px]'
            : 'h-[340px] sm:h-[430px] lg:h-[490px]'
        }`}
      >
        {/* Dedicated empty Three.js WebGL mount container */}
        <div ref={canvasMountRef} className="h-full w-full" />

        {webglError && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#070b1a] p-6 text-center text-xs text-rose-300">
            No se pudo inicializar el visor 3D WebGL ({webglError}). Usa el modo Lista mientras tanto.
          </div>
        )}

        {/* Smart projected 3D Labels (Root, Categories, Roles, Selected Memory only - zero clutter) */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {projectedTags.map(
            (tag) =>
              tag.visible && (
                <div
                  key={tag.id}
                  style={{
                    transform: `translate3d(${Math.round(tag.x)}px, ${Math.round(tag.y)}px, 0) translate(-50%, -100%)`,
                  }}
                  className={`absolute left-0 top-0 rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                    tag.kind === 'root'
                      ? 'bg-sky-950/95 text-sky-200 border border-sky-400/50 font-semibold'
                      : tag.kind === 'category'
                        ? 'bg-slate-950/90 text-slate-100 border border-slate-700/80'
                        : tag.kind === 'role'
                          ? 'bg-fuchsia-950/90 text-fuchsia-200 border border-fuchsia-500/40'
                          : 'bg-slate-950/95 text-amber-200 border border-amber-400/60 max-w-[200px] truncate'
                  }`}
                >
                  {tag.label}
                </div>
              ),
          )}
        </div>

        {/* Hover Tooltip (Solid rgba over WebGL, no backdrop-blur) */}
        {hoveredInfo && hoveredInfo.node.id !== selectedId && (
          <div
            style={{
              left: Math.min(
                Math.max(12, hoveredInfo.x + 14),
                typeof window !== 'undefined' ? Math.max(40, window.innerWidth - 260) : 480,
              ),
              top: Math.max(12, hoveredInfo.y - 12),
            }}
            className="pointer-events-none absolute z-20 max-w-[calc(100%-1.5rem)] sm:max-w-xs rounded-lg border border-cyan-500/40 bg-[#070f24]/95 px-2.5 py-2 text-[11px] text-slate-100 shadow-xl"
          >
            <p className="font-semibold text-white">{hoveredInfo.node.label}</p>
            {hoveredInfo.node.subLabel && (
              <p className="mt-0.5 text-[10px] text-cyan-300">
                {hoveredInfo.node.subLabel}
                {hoveredInfo.node.importance
                  ? ` · Prioridad ${hoveredInfo.node.importance}/5`
                  : ''}
              </p>
            )}
          </div>
        )}

        {/* Selected Memory Neuron Inspector Card */}
        {selectedMemory && (
          <div className="absolute bottom-14 left-3 right-3 sm:right-auto sm:w-96 z-20 rounded-xl border border-cyan-500/50 bg-[#070f24]/95 p-3.5 text-slate-100 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-[11px]">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: activePalette.categories[selectedMemory.category],
                  }}
                />
                <span className="font-semibold text-white">
                  {CATEGORY_META[selectedMemory.category].label}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-cyan-300 truncate max-w-[140px]">
                  {selectedMemory.sourceRole}
                </span>
              </div>
              <button
                type="button"
                aria-label="Cerrar detalle de neurona"
                onClick={() => setSelectedId(null)}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-100">
              {selectedMemory.content}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2 text-[11px]">
              <span className="text-slate-400 tabular-nums">
                Prioridad {selectedMemory.importance}/5 · Refuerzos{' '}
                {selectedMemory.reinforcements || 1}x
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {onContinueInChat && (
                  <button
                    type="button"
                    onClick={() => onContinueInChat(selectedMemory)}
                    className="inline-flex items-center gap-1 rounded bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 transition-colors"
                  >
                    <MessageSquare className="h-3 w-3" />
                    <span>Continuar en Chat</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onTogglePin(selectedMemory.id)}
                  className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    selectedMemory.pinned
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <Pin className="h-3 w-3" />
                  <span>{selectedMemory.pinned ? 'Fijada' : 'Fijar'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMemory(selectedMemory.id);
                    setSelectedId(null);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-rose-950/80 px-2 py-1 text-[11px] font-medium text-rose-300 border border-rose-700/40 hover:bg-rose-900"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Eliminar</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Bottom Dock Controls (Solid dark surface, zero backdrop-blur) */}
        <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto rounded-lg border border-slate-800 bg-[#070f24]/95 px-2.5 py-1 text-[10px] text-slate-300">
            Arrastra para rotar 3D · Rueda para zoom · Clic en neurona para inspeccionar
          </div>

          <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-[#070f24]/95 p-1">
            <button
              type="button"
              onClick={() => setDenseWeb((v) => !v)}
              title="Alternar densidad de telaraña sináptica"
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-medium transition-colors ${
                denseWeb
                  ? 'bg-cyan-950 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              <span>{denseWeb ? 'Telaraña densa' : 'Telaraña limpia'}</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoOrbit((v) => !v)}
              title={autoOrbit ? 'Pausar órbita automática' : 'Activar órbita automática'}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-medium transition-colors ${
                autoOrbit
                  ? 'bg-blue-950 text-sky-200 border border-sky-500/40'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              {autoOrbit ? <Pause className="h-3 w-3" /> : <Orbit className="h-3 w-3" />}
              <span>{autoOrbit ? 'Pausar giro' : 'Orbital'}</span>
            </button>
            <button
              type="button"
              aria-label="Acercar cámara 3D"
              onClick={() => zoomStep(0.8)}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Alejar cámara 3D"
              onClick={() => zoomStep(1.25)}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Restablecer vista 3D"
              onClick={() => resetViewRef.current?.()}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label={expandedHeight ? 'Contraer altura del grafo 3D' : 'Ampliar altura del grafo 3D'}
              onClick={() => setExpandedHeight((v) => !v)}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {expandedHeight ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
