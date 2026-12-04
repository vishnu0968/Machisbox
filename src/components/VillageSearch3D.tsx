import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Compass,
  Footprints,
  MapPin,
  RotateCcw,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { BRAND_MAP, COMMON_BRANDS, MatchboxBrandId, RARE_BRANDS } from '../shared/matchbox';
import {
  getMatchboxBackTexture,
  getMatchboxFrontTexture,
} from '../utils/cardTexture';
import {
  CHARACTER_MAP,
  CHARACTER_SPECS,
  CharacterActor,
  CharacterId,
  loadAllCharacterActors,
} from '../utils/glbCharacters';
import { type ColliderOptions, SpatialMeshCollider } from '../utils/meshPhysics';
import { soundEngine } from '../utils/sound';

const CLOCK_TOWER_MODEL_URL = '/models/clock_tower_3d_model_for_prisma_3d.glb';
const NEW_PEAK_MODEL_URL = '/models/free_fire_new_peak_compressed.glb';

const SKY_COLOR = 0xdbe6ef;
const FOG_DENSITY = 0.0042;
const CAMERA_FAR = 320;
const UNIFIED_CARD_COUNT = 32;

const PEAK_HIDE_NAMES = new Set([
  'Object_262',
  'Object_14',
  'Object_110',
  'Object_234',
  'Object_258',
]);

const UNIFIED_COLLIDER_OPTIONS: ColliderOptions = {
  preferredSpawns: [
    [4, 0],
    [8, -6],
    [0, -10],
    [6, -16],
    [0, 6],
    [-4, -14],
  ],
  spawnScanMaxY: 9.5,
  spawnMinY: 4.5,
  spawnMaxY: 9.5,
  perimeterBounds: { minX: -185, maxX: 54, minZ: -85, maxZ: 95 },
  spotBounds: { minX: -165, maxX: 42, minZ: -55, maxZ: 60 },
  spotMinY: 3.5,
  spotMaxY: 14.5,
  spotSpacing: 7.5,
  shouldIncludeMesh: (mesh) => !mesh.userData.isPeakFoliage,
};

interface VillageSearch3DProps {
  totalCards: number;
  onCollectCard: (brand: MatchboxBrandId) => void;
  onExit: () => void;
}

interface PickupItem {
  id: number;
  brand: MatchboxBrandId;
  group: THREE.Group;
  cardMesh: THREE.Group;
  ringMesh: THREE.Mesh;
  x: number;
  baseY: number;
  z: number;
  collected: boolean;
  respawnTimer: number;
  phase: number;
}

interface NpcAgent {
  id: CharacterId;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  heading: number;
  grounded: boolean;
  targetSpotIdx: number;
  pauseTimer: number;
  landSquash: number;
}

// Module-level reusable math helpers (zero GC inside animation loop)
const _camForward = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _moveDir = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();
const _clippedCamPos = new THREE.Vector3();
const _desiredLookAt = new THREE.Vector3();
const _currentLookAt = new THREE.Vector3();
const _lookOrigin = new THREE.Vector3();

const WEIGHTED_BRANDS: MatchboxBrandId[] = [
  ...Array.from({ length: 4 }, () => COMMON_BRANDS).flat(),
  ...RARE_BRANDS,
];

function randomBrand(): MatchboxBrandId {
  return WEIGHTED_BRANDS[Math.floor(Math.random() * WEIGHTED_BRANDS.length)];
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(15, 12, 8, 0.56)');
  grad.addColorStop(0.55, 'rgba(15, 12, 8, 0.22)');
  grad.addColorStop(1, 'rgba(15, 12, 8, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCollectibleCard(
  brand: MatchboxBrandId,
  maxAnisotropy: number,
): { group: THREE.Group; cardMesh: THREE.Group; ringMesh: THREE.Mesh } {
  const group = new THREE.Group();
  const info = BRAND_MAP[brand];

  const ringMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.86, 24),
    new THREE.MeshBasicMaterial({
      color: info.secondary,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }),
  );
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.05;
  group.add(ringMesh);

  const cardMesh = new THREE.Group();
  cardMesh.position.y = 0.98;

  const frontTex = getMatchboxFrontTexture(brand, maxAnisotropy);
  const backTex = getMatchboxBackTexture(maxAnisotropy);

  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf7f1e1, roughness: 0.68 });
  const frontMat = new THREE.MeshStandardMaterial({ map: frontTex, roughness: 0.42 });
  const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.82 });

  const slab = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.06, 0.045), [
    edgeMat,
    edgeMat,
    edgeMat,
    edgeMat,
    frontMat,
    backMat,
  ]);
  slab.castShadow = true;
  cardMesh.add(slab);

  group.add(cardMesh);
  return { group, cardMesh, ringMesh };
}

function shortestAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export const VillageSearch3D: React.FC<VillageSearch3DProps> = ({
  totalCards,
  onCollectCard,
  onExit,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onCollectRef = useRef(onCollectCard);
  onCollectRef.current = onCollectCard;

  const [loadingPct, setLoadingPct] = useState(0);
  const [sceneReady, setSceneReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const [activeChar, setActiveChar] = useState<CharacterId>('hero');
  const activeCharRef = useRef<CharacterId>('hero');
  const switchCharFnRef = useRef<((id: CharacterId) => void) | null>(null);
  const resetPosFnRef = useRef<(() => void) | null>(null);
  const warpToPeakFnRef = useRef<(() => void) | null>(null);

  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [sprintLocked, setSprintLocked] = useState(false);
  const sprintLockedRef = useRef(false);

  const [sessionCollected, setSessionCollected] = useState(0);
  const [recentPickup, setRecentPickup] = useState<{
    brand: MatchboxBrandId;
    id: number;
  } | null>(null);
  const [nearestInfo, setNearestInfo] = useState<{
    distance: number;
    angleDeg: number;
    brandName: string;
  } | null>(null);

  // Input refs (zero React re-renders during gameplay)
  const keysRef = useRef<Record<string, boolean>>({});
  const joystickRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const jumpBufferRef = useRef(0);
  const sprintHoldRef = useRef(false);
  const cameraYawRef = useRef(0.35);
  const cameraPitchRef = useRef(0.34);
  const cameraDistRef = useRef(7.8);

  // Touch joystick pointer tracking (independent pointerId for true multi-touch!)
  const [joyKnob, setJoyKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const joyStateRef = useRef<{
    pointerId: number | null;
    originX: number;
    originY: number;
  }>({ pointerId: null, originX: 0, originY: 0 });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    setSceneReady(false);
    setLoadingPct(0);
    setLoadError(null);

    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('3D graphics initialize nahi ho paayi. Browser WebGL check karein.');
      return;
    }

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('3D view temporarily interrupted. Refresh ya table par wapas jayein.');
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(SKY_COLOR);
    scene.fog = new THREE.FogExp2(SKY_COLOR, FOG_DENSITY);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(58, width / height, 0.1, CAMERA_FAR);
    camera.position.set(4, 12, 12);

    // Warm sun + cool sky/ground hemisphere lighting
    const hemiLight = new THREE.HemisphereLight(0xaad8ff, 0x8a7456, 0.85);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffe6bd, 2.0);
    sunLight.position.set(32, 48, 28);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.width = 1024;
    sunLight.shadow.mapSize.height = 1024;
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 130;
    const shadowBound = 28;
    sunLight.shadow.camera.left = -shadowBound;
    sunLight.shadow.camera.right = shadowBound;
    sunLight.shadow.camera.top = shadowBound;
    sunLight.shadow.camera.bottom = -shadowBound;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
    scene.add(sunLight);
    scene.add(sunLight.target);

    // Distant surrounding valley skirt spanning both Clock Tower and New Peak
    const valleyFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(700, 700),
      new THREE.MeshStandardMaterial({ color: 0x6f8254, roughness: 0.96 }),
    );
    valleyFloor.rotation.x = -Math.PI / 2;
    valleyFloor.position.set(-60, 2.4, 5);
    valleyFloor.receiveShadow = true;
    scene.add(valleyFloor);

    const hillMat = new THREE.MeshStandardMaterial({ color: 0x617549, roughness: 0.96 });
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const hill = new THREE.Mesh(
        new THREE.ConeGeometry(34 + (i % 3) * 10, 22 + (i % 4) * 5, 7),
        hillMat,
      );
      hill.position.set(-55 + Math.cos(ang) * 215, 10.5, 5 + Math.sin(ang) * 215);
      scene.add(hill);
    }

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const shadowTex = createContactShadowTexture();
    const loader = new GLTFLoader();

    let disposed = false;
    let frameId = 0;

    // Scene runtime objects populated once GLBs finish loading
    let collider: SpatialMeshCollider | null = null;
    let actors: Record<CharacterId, CharacterActor> | null = null;
    let pickups: PickupItem[] = [];
    let npcs: NpcAgent[] = [];

    // Player physics state
    const playerPos = new THREE.Vector3(4, 6.9, 0);
    const playerVel = new THREE.Vector3(0, 0, 0);
    let playerHeading = Math.PI;
    let playerGrounded = true;
    let coyoteTimer = 0;
    let landSquash = 0;
    let currentFloorY = 6.8;

    // Camera pointer tracking (independent of joystick pointerId!)
    const camDrag = {
      pointerId: null as number | null,
      lastX: 0,
      lastY: 0,
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.target !== renderer.domElement) return;
      if (camDrag.pointerId !== null) return;
      camDrag.pointerId = e.pointerId;
      camDrag.lastX = e.clientX;
      camDrag.lastY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (camDrag.pointerId !== e.pointerId) return;
      const dx = e.clientX - camDrag.lastX;
      const dy = e.clientY - camDrag.lastY;
      camDrag.lastX = e.clientX;
      camDrag.lastY = e.clientY;
      cameraYawRef.current -= dx * 0.0055;
      cameraPitchRef.current = THREE.MathUtils.clamp(
        cameraPitchRef.current + dy * 0.0042,
        0.12,
        0.85,
      );
    };

    const onPointerUp = (e: PointerEvent) => {
      if (camDrag.pointerId === e.pointerId) {
        camDrag.pointerId = null;
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cameraDistRef.current = THREE.MathUtils.clamp(
        cameraDistRef.current + e.deltaY * 0.006,
        4.2,
        14.0,
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current[e.code] = true;
      if (e.code === 'Space') {
        e.preventDefault();
        jumpBufferRef.current = 0.14;
      } else if (e.code === 'Digit1') {
        switchCharFnRef.current?.('hero');
      } else if (e.code === 'Digit2') {
        switchCharFnRef.current?.('suneo');
      } else if (e.code === 'Digit3') {
        switchCharFnRef.current?.('baby');
      } else if (e.code === 'Digit4') {
        switchCharFnRef.current?.('tobot');
      } else if (e.code === 'KeyR') {
        resetPosFnRef.current?.();
      } else if (e.code === 'KeyH') {
        setDockCollapsed((prev) => !prev);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    switchCharFnRef.current = (nextId: CharacterId) => {
      if (!actors || activeCharRef.current === nextId) return;
      const prevId = activeCharRef.current;
      const npcToPromote = npcs.find((n) => n.id === nextId);
      if (npcToPromote) {
        // Hand previous player character to the roaming NPC slot
        npcToPromote.id = prevId;
        npcToPromote.pos.copy(playerPos);
        npcToPromote.vel.set(0, 0, 0);
        npcToPromote.heading = playerHeading;
        npcToPromote.grounded = playerGrounded;
        // Offset NPC slightly sideways so it doesn't stand inside player
        npcToPromote.pos.x += 1.6;
        if (collider) {
          const fy = collider.sampleFloorY(npcToPromote.pos.x, npcToPromote.pos.z, npcToPromote.pos.y + 0.8, 0.9);
          if (fy !== null) npcToPromote.pos.y = fy;
        }
      }
      activeCharRef.current = nextId;
      setActiveChar(nextId);
      // Slight upward nudge for larger capsule when swapping
      if (collider) {
        const fy = collider.sampleFloorY(playerPos.x, playerPos.z, playerPos.y + 0.5, 0.8);
        if (fy !== null && playerPos.y < fy) playerPos.y = fy;
      }
    };

    resetPosFnRef.current = () => {
      if (!collider) return;
      playerPos.set(collider.bounds.spawnX, collider.bounds.spawnY + 0.25, collider.bounds.spawnZ);
      playerVel.set(0, 0, 0);
      playerGrounded = true;
      currentFloorY = collider.bounds.spawnY;
    };

    warpToPeakFnRef.current = () => {
      if (!collider) return;
      const peakX = -86;
      const peakZ = 10;
      const fy = collider.sampleFloorY(peakX, peakZ, 14, 1.0);
      const targetY = fy ?? 10.1;
      playerPos.set(peakX, targetY + 0.25, peakZ);
      playerVel.set(0, 0, 0);
      playerGrounded = true;
      currentFloorY = targetY;
      _currentLookAt.set(peakX, targetY + 1.35, peakZ);
    };

    // Load Clock Tower + New Peak + 4 GLB characters concurrently in one unified village
    (async () => {
      try {
        setLoadingPct(10);
        await MeshoptDecoder.ready;
        loader.setMeshoptDecoder(MeshoptDecoder);

        let modelsDone = 0;
        const loadLandmark = (url: string) =>
          loader.loadAsync(url).then((gltf) => {
            modelsDone += 1;
            if (!disposed) {
              setLoadingPct((prev) => Math.max(prev, 10 + modelsDone * 12));
            }
            return gltf;
          });

        const [clockTowerGltf, peakGltf, loadedActors] = await Promise.all([
          loadLandmark(CLOCK_TOWER_MODEL_URL),
          loadLandmark(NEW_PEAK_MODEL_URL),
          loadAllCharacterActors(loader, shadowTex, (done, total) => {
            if (!disposed) {
              setLoadingPct((prev) => Math.max(prev, 34 + Math.round((done / total) * 51)));
            }
          }),
        ]);

        if (disposed) return;

        const worldRoot = new THREE.Group();

        // 1. Clock Tower Landmark at origin
        const clockTowerRoot = clockTowerGltf.scene;
        clockTowerRoot.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m instanceof THREE.MeshStandardMaterial) {
                m.envMapIntensity = 0.45;
                if (m.map) m.map.anisotropy = maxAnisotropy;
              }
            }
          }
        });
        worldRoot.add(clockTowerRoot);

        // 2. New Peak Estate placed directly beside Clock Tower (west courtyard)
        const peakRoot = peakGltf.scene;
        const nodesToStrip: THREE.Object3D[] = [];
        peakRoot.traverse((obj) => {
          if (PEAK_HIDE_NAMES.has(obj.name)) {
            nodesToStrip.push(obj);
            return;
          }
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            let isFoliage = false;
            for (const m of mats) {
              if (m?.name === 'Material_6') {
                isFoliage = true;
              }
              if (m instanceof THREE.MeshStandardMaterial) {
                m.envMapIntensity = 0.45;
                if (m.map) m.map.anisotropy = maxAnisotropy;
              }
            }
            obj.userData.isPeakFoliage = isFoliage;
            obj.castShadow = !isFoliage;
            obj.receiveShadow = true;
          }
        });

        for (const node of nodesToStrip) {
          node.parent?.remove(node);
          if (node instanceof THREE.Mesh) {
            node.geometry.dispose();
            const mats = Array.isArray(node.material) ? node.material : [node.material];
            mats.forEach((m) => m.dispose());
          }
        }

        peakRoot.scale.setScalar(4.2);
        peakRoot.position.set(-108, -3.2, 10);
        worldRoot.add(peakRoot);

        // 3. Stone walkway ramp seamlessly bridging Clock Tower west gate to New Peak courtyard
        const bridgeStart = new THREE.Vector3(-42, 6.8, 10);
        const bridgeEnd = new THREE.Vector3(-78, 9.88, 10);
        const bridgeLen = bridgeStart.distanceTo(bridgeEnd);
        const bridgeAngle = -Math.atan2(
          bridgeEnd.y - bridgeStart.y,
          Math.abs(bridgeEnd.x - bridgeStart.x),
        );
        const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x8e8677, roughness: 0.92 });
        const bridgeRamp = new THREE.Mesh(new THREE.BoxGeometry(bridgeLen, 0.8, 14), bridgeMat);
        bridgeRamp.position.copy(bridgeStart).lerp(bridgeEnd, 0.5);
        bridgeRamp.position.y -= 0.38;
        bridgeRamp.rotation.z = bridgeAngle;
        bridgeRamp.receiveShadow = true;
        bridgeRamp.castShadow = false;
        worldRoot.add(bridgeRamp);

        const curbMat = new THREE.MeshStandardMaterial({ color: 0x686155, roughness: 0.9 });
        for (const side of [-1, 1]) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(bridgeLen, 0.45, 0.6), curbMat);
          curb.position.copy(bridgeRamp.position);
          curb.position.y += 0.48;
          curb.position.z += side * 6.85;
          curb.rotation.z = bridgeAngle;
          curb.receiveShadow = true;
          curb.castShadow = true;
          worldRoot.add(curb);
        }

        scene.add(worldRoot);

        setLoadingPct(90);
        collider = new SpatialMeshCollider(worldRoot, UNIFIED_COLLIDER_OPTIONS);
        actors = loadedActors;

        playerPos.set(collider.bounds.spawnX, collider.bounds.spawnY + 0.1, collider.bounds.spawnZ);
        currentFloorY = collider.bounds.spawnY;
        _currentLookAt.set(playerPos.x, playerPos.y + 1.35, playerPos.z);

        // Add all 4 character actors to the scene
        for (const spec of CHARACTER_SPECS) {
          scene.add(actors[spec.id].root);
        }
        actors[activeCharRef.current].root.position.copy(playerPos);

        // Spawn collectible Matchbox Cards across both Clock Tower and New Peak
        const spots = collider.findWalkableSpots(UNIFIED_CARD_COUNT);
        pickups = spots.map((spot, idx) => {
          const brand = randomBrand();
          const { group, cardMesh, ringMesh } = createCollectibleCard(brand, maxAnisotropy);
          group.position.set(spot.x, spot.y, spot.z);
          scene.add(group);
          return {
            id: idx,
            brand,
            group,
            cardMesh,
            ringMesh,
            x: spot.x,
            baseY: spot.y,
            z: spot.z,
            collected: false,
            respawnTimer: 0,
            phase: idx * 0.72,
          };
        });

        // Initialize the other 3 characters as active card-searcher NPCs
        const otherIds = CHARACTER_SPECS.map((s) => s.id).filter(
          (id) => id !== activeCharRef.current,
        );
        npcs = otherIds.map((id, idx) => {
          const spot = spots[(idx * 5 + 1) % Math.max(1, spots.length)] || {
            x: collider!.bounds.spawnX + (idx + 1) * 3,
            y: collider!.bounds.spawnY,
            z: collider!.bounds.spawnZ + 3,
          };
          const agent: NpcAgent = {
            id,
            pos: new THREE.Vector3(spot.x, spot.y, spot.z),
            vel: new THREE.Vector3(0, 0, 0),
            heading: idx * 1.4,
            grounded: true,
            targetSpotIdx: (idx * 5 + 3) % Math.max(1, pickups.length),
            pauseTimer: 0.4 + idx * 0.4,
            landSquash: 0,
          };
          actors![id].root.position.copy(agent.pos);
          return agent;
        });

        if (!isSoftwareGl) {
          renderer.compile(scene, camera);
        }

        setLoadingPct(100);
        setSceneReady(true);
      } catch (err) {
        if (!disposed) {
          console.error('3D Village load failed:', err);
          setLoadError('Clock Tower & New Peak 3D models load nahi ho paaye. Refresh karke try karein.');
        }
      }
    })();

    let hudTimer = 0;
    const clock = new THREE.Clock();

    function stepPlayerPhysics(subDt: number) {
      if (!collider || !actors) return;

      const spec = CHARACTER_MAP[activeCharRef.current];
      const keys = keysRef.current;

      const inputRight =
        (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) -
        (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0) +
        joystickRef.current.x;
      const inputForward =
        (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) -
        (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0) -
        joystickRef.current.y;

      _camForward.set(-Math.sin(cameraYawRef.current), 0, -Math.cos(cameraYawRef.current));
      _camRight.set(Math.cos(cameraYawRef.current), 0, -Math.sin(cameraYawRef.current));

      _moveDir.set(0, 0, 0);
      _moveDir.addScaledVector(_camForward, inputForward);
      _moveDir.addScaledVector(_camRight, inputRight);

      const rawMag = _moveDir.length();
      const analogMag = rawMag > 0.1 ? Math.min(1, (rawMag - 0.1) / 0.9) : 0;
      if (rawMag > 0.0001) {
        _moveDir.divideScalar(rawMag);
      }

      const isSprinting = Boolean(
        keys['ShiftLeft'] ||
          keys['ShiftRight'] ||
          sprintHoldRef.current ||
          sprintLockedRef.current ||
          analogMag > 0.92,
      );
      const targetSpeed = (isSprinting ? spec.sprintSpeed : spec.walkSpeed) * analogMag;
      const desiredVx = _moveDir.x * targetSpeed;
      const desiredVz = _moveDir.z * targetSpeed;

      // Inertia-based acceleration & ground/air drag
      const accelRate = playerGrounded
        ? analogMag > 0.05
          ? 44
          : 14
        : analogMag > 0.05
          ? 18
          : 2.5;
      const blend = 1 - Math.exp(-accelRate * subDt);
      playerVel.x = THREE.MathUtils.lerp(playerVel.x, desiredVx, blend);
      playerVel.z = THREE.MathUtils.lerp(playerVel.z, desiredVz, blend);

      // Jump with Coyote Time & Jump Buffer
      if (playerGrounded) {
        coyoteTimer = 0.13;
      } else {
        coyoteTimer = Math.max(0, coyoteTimer - subDt);
      }
      if (jumpBufferRef.current > 0) {
        jumpBufferRef.current = Math.max(0, jumpBufferRef.current - subDt);
      }

      if (jumpBufferRef.current > 0 && coyoteTimer > 0) {
        playerVel.y = spec.jumpSpeed;
        playerGrounded = false;
        coyoteTimer = 0;
        jumpBufferRef.current = 0;
      }

      // Asymmetric crisp platformer gravity (snappier falling)
      const gravity = playerVel.y >= 0 ? 22.0 : 30.0;
      playerVel.y -= gravity * subDt;

      // Integrate position
      playerPos.x += playerVel.x * subDt;
      playerPos.z += playerVel.z * subDt;
      playerPos.y += playerVel.y * subDt;

      // Clamp to Clock Tower town outer perimeter
      playerPos.x = THREE.MathUtils.clamp(
        playerPos.x,
        collider.bounds.minX,
        collider.bounds.maxX,
      );
      playerPos.z = THREE.MathUtils.clamp(
        playerPos.z,
        collider.bounds.minZ,
        collider.bounds.maxZ,
      );

      // Capsule vs Triangle-Mesh Wall Sliding Collision
      collider.resolveWallCollisions(
        playerPos,
        playerVel,
        spec.capsuleRadius,
        spec.targetHeight,
        0.72,
      );

      // Floor / Stairs / Platform Grounding
      const floorY = collider.sampleFloorY(playerPos.x, playerPos.z, playerPos.y, 0.72);
      if (floorY !== null) {
        currentFloorY = floorY;
        const snapThreshold = playerGrounded ? 0.35 : 0.02;
        if (playerPos.y <= floorY + snapThreshold && playerVel.y <= 0.1) {
          if (!playerGrounded && playerVel.y < -5.5) {
            landSquash = Math.min(1, Math.abs(playerVel.y) / 14);
          }
          playerPos.y = floorY;
          playerVel.y = 0;
          playerGrounded = true;
        } else {
          playerGrounded = false;
        }
      } else {
        playerGrounded = false;
      }

      // Safety respawn if ever fallen outside village terrain
      if (playerPos.y < collider.bounds.minY - 8.0) {
        playerPos.set(
          collider.bounds.spawnX,
          collider.bounds.spawnY + 0.3,
          collider.bounds.spawnZ,
        );
        playerVel.set(0, 0, 0);
        playerGrounded = true;
        currentFloorY = collider.bounds.spawnY;
      }

      // Decay landing squash
      landSquash = THREE.MathUtils.damp(landSquash, 0, 14, subDt);

      // Smooth heading rotation toward movement vector
      const horizSpeed = Math.hypot(playerVel.x, playerVel.z);
      let turnRate = 0;
      if (analogMag > 0.08 && horizSpeed > 0.25) {
        const targetAngle = Math.atan2(playerVel.x, playerVel.z);
        const diff = shortestAngleDiff(targetAngle, playerHeading);
        const stepTurn = diff * (1 - Math.exp(-13 * subDt));
        turnRate = stepTurn / Math.max(subDt, 0.001);
        playerHeading += stepTurn;
      }

      const actor = actors[activeCharRef.current];
      actor.root.position.copy(playerPos);
      actor.root.rotation.y = playerHeading;
    }

    function stepNpcSearchers(dt: number, elapsed: number) {
      if (!collider || !actors || pickups.length === 0) return;

      for (const npc of npcs) {
        const actor = actors[npc.id];
        const spec = actor.spec;

        if (npc.pauseTimer > 0) {
          npc.pauseTimer -= dt;
          npc.vel.x = THREE.MathUtils.damp(npc.vel.x, 0, 10, dt);
          npc.vel.z = THREE.MathUtils.damp(npc.vel.z, 0, 10, dt);
        } else {
          let target = pickups[npc.targetSpotIdx];
          if (!target || target.collected) {
            const available = pickups.filter((p) => !p.collected);
            if (available.length > 0) {
              const pick = available[(Math.floor(elapsed * 7) + npc.id.length) % available.length];
              npc.targetSpotIdx = pick.id;
              target = pick;
            }
          }

          if (target) {
            const dx = target.x - npc.pos.x;
            const dz = target.z - npc.pos.z;
            const dist = Math.hypot(dx, dz);

            if (dist < 1.6) {
              // NPC inspects/sparks near card and picks another spot so it doesn't rob player
              npc.pauseTimer = 1.4;
              npc.targetSpotIdx = (npc.targetSpotIdx + 7) % pickups.length;
            } else {
              const dirX = dx / dist;
              const dirZ = dz / dist;
              const speed = spec.walkSpeed * 0.68;
              npc.vel.x = THREE.MathUtils.lerp(npc.vel.x, dirX * speed, 1 - Math.exp(-8 * dt));
              npc.vel.z = THREE.MathUtils.lerp(npc.vel.z, dirZ * speed, 1 - Math.exp(-8 * dt));

              const targetAngle = Math.atan2(npc.vel.x, npc.vel.z);
              const diff = shortestAngleDiff(targetAngle, npc.heading);
              npc.heading += diff * (1 - Math.exp(-9 * dt));
            }
          }
        }

        const prevX = npc.pos.x;
        const prevZ = npc.pos.z;
        npc.vel.y -= 24 * dt;
        npc.pos.x += npc.vel.x * dt;
        npc.pos.z += npc.vel.z * dt;
        npc.pos.y += npc.vel.y * dt;

        npc.pos.x = THREE.MathUtils.clamp(npc.pos.x, collider.bounds.minX, collider.bounds.maxX);
        npc.pos.z = THREE.MathUtils.clamp(npc.pos.z, collider.bounds.minZ, collider.bounds.maxZ);

        collider.resolveWallCollisions(npc.pos, npc.vel, spec.capsuleRadius, spec.targetHeight, 0.72);

        // If NPC gets blocked by a wall, re-route to another spot
        const moved = Math.hypot(npc.pos.x - prevX, npc.pos.z - prevZ);
        if (npc.pauseTimer <= 0 && moved < 0.015 && Math.hypot(npc.vel.x, npc.vel.z) > 1.0) {
          npc.targetSpotIdx = (npc.targetSpotIdx + 3) % pickups.length;
        }

        const floorY = collider.sampleFloorY(npc.pos.x, npc.pos.z, npc.pos.y, 0.72);
        let npcFloor = npc.pos.y;
        if (floorY !== null) {
          npcFloor = floorY;
          if (npc.pos.y <= floorY + 0.35 && npc.vel.y <= 0.1) {
            npc.pos.y = floorY;
            npc.vel.y = 0;
            npc.grounded = true;
          } else {
            npc.grounded = false;
          }
        } else {
          npc.pos.set(collider.bounds.spawnX + 2.5, collider.bounds.spawnY, collider.bounds.spawnZ + 2.5);
          npc.vel.set(0, 0, 0);
          npc.targetSpotIdx = (npc.targetSpotIdx + 5) % pickups.length;
        }

        actor.root.position.copy(npc.pos);
        actor.root.rotation.y = npc.heading;
        actor.update(
          {
            dt,
            elapsed,
            speed: Math.hypot(npc.vel.x, npc.vel.z),
            maxSpeed: spec.walkSpeed,
            turnRate: 0,
            grounded: npc.grounded,
            velY: npc.vel.y,
            landSquash: 0,
          },
          npcFloor,
        );
      }
    }

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const rawDt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.elapsedTime;

      const keys = keysRef.current;
      if (keys['KeyQ']) cameraYawRef.current += 2.0 * rawDt;
      if (keys['KeyE']) cameraYawRef.current -= 2.0 * rawDt;

      if (collider && actors) {
        // Sub-step physics for crisp, zero-tunneling collision & jumping
        const subSteps = rawDt > 0.02 ? 2 : 1;
        const subDt = rawDt / subSteps;
        for (let i = 0; i < subSteps; i++) {
          stepPlayerPhysics(subDt);
        }

        const activeActor = actors[activeCharRef.current];
        const horizSpeed = Math.hypot(playerVel.x, playerVel.z);
        activeActor.update(
          {
            dt: rawDt,
            elapsed,
            speed: horizSpeed,
            maxSpeed: activeActor.spec.walkSpeed,
            turnRate: 0,
            grounded: playerGrounded,
            velY: playerVel.y,
            landSquash,
          },
          currentFloorY,
        );

        // Step the other 3 roaming card-searchers
        stepNpcSearchers(rawDt, elapsed);

        // Shadow sun tracks player across Clock Tower town
        sunLight.position.set(playerPos.x + 28, playerPos.y + 44, playerPos.z + 24);
        sunLight.target.position.copy(playerPos);

        // Update collectible cards & check pickups
        let nearestDist = Infinity;
        let nearestBrand: MatchboxBrandId | null = null;
        let nearestDx = 0;
        let nearestDz = 0;

        for (const item of pickups) {
          if (item.collected) {
            item.respawnTimer -= rawDt;
            if (item.respawnTimer <= 0) {
              const newBrand = randomBrand();
              item.brand = newBrand;
              const slab = item.cardMesh.children[0] as THREE.Mesh;
              const mats = slab.material as THREE.MeshStandardMaterial[];
              mats[4].map = getMatchboxFrontTexture(newBrand, maxAnisotropy);
              mats[4].needsUpdate = true;
              (item.ringMesh.material as THREE.MeshBasicMaterial).color.set(
                BRAND_MAP[newBrand].secondary,
              );
              item.collected = false;
              item.group.visible = true;
            }
            continue;
          }

          item.cardMesh.rotation.y = elapsed * 1.9 + item.phase;
          item.cardMesh.position.y = 0.96 + Math.sin(elapsed * 2.7 + item.phase) * 0.16;

          const dx = item.x - playerPos.x;
          const dy = item.baseY - playerPos.y;
          const dz = item.z - playerPos.z;
          const dist = Math.hypot(dx, dz);

          if (dist < 1.9 && Math.abs(dy) < 2.2) {
            item.collected = true;
            item.respawnTimer = 8;
            item.group.visible = false;
            soundEngine.playVillagePickup();
            setSessionCollected((c) => c + 1);
            setRecentPickup({ brand: item.brand, id: Date.now() });
            onCollectRef.current(item.brand);
            continue;
          }

          if (dist < nearestDist) {
            nearestDist = dist;
            nearestBrand = item.brand;
            nearestDx = dx;
            nearestDz = dz;
          }
        }

        hudTimer += rawDt;
        if (hudTimer >= 0.12 && nearestBrand) {
          hudTimer = 0;
          const worldAngle = Math.atan2(nearestDx, -nearestDz);
          const relAngle = worldAngle + cameraYawRef.current;
          setNearestInfo({
            distance: Math.round(nearestDist),
            angleDeg: Math.round(THREE.MathUtils.radToDeg(relAngle)),
            brandName: BRAND_MAP[nearestBrand].name,
          });
        }

        // Third-person camera with wall-occlusion clipping & smooth exponential damping
        const camDist = cameraDistRef.current;
        const camHeight = Math.sin(cameraPitchRef.current) * camDist + 1.45;
        const horizDist = Math.cos(cameraPitchRef.current) * camDist;

        _lookOrigin.set(
          playerPos.x,
          playerPos.y + activeActor.spec.targetHeight * 0.72,
          playerPos.z,
        );
        _desiredCamPos.set(
          playerPos.x + Math.sin(cameraYawRef.current) * horizDist,
          playerPos.y + camHeight,
          playerPos.z + Math.cos(cameraYawRef.current) * horizDist,
        );

        collider.clipCameraPosition(_lookOrigin, _desiredCamPos, _clippedCamPos, 0.55);

        const camSmooth = 1 - Math.exp(-11 * rawDt);
        camera.position.lerp(_clippedCamPos, camSmooth);

        _desiredLookAt.copy(_lookOrigin);
        _currentLookAt.lerp(_desiredLookAt, camSmooth);
        camera.lookAt(_currentLookAt);
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
      shadowTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const updateJoyFromClient = (cx: number, cy: number) => {
    const maxR = 42;
    const dx = cx - joyStateRef.current.originX;
    const dy = cy - joyStateRef.current.originY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxR);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 0 ? Math.sin(angle) * clamped : 0;
    joystickRef.current = { x: kx / maxR, y: ky / maxR };
    setJoyKnob({ x: kx, y: ky });
  };

  const handleJoyStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    joyStateRef.current = {
      pointerId: e.pointerId,
      originX: rect.left + rect.width / 2,
      originY: rect.top + rect.height / 2,
    };
    updateJoyFromClient(e.clientX, e.clientY);
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyStateRef.current.pointerId !== e.pointerId) return;
    updateJoyFromClient(e.clientX, e.clientY);
  };

  const handleJoyEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyStateRef.current.pointerId !== e.pointerId) return;
    joyStateRef.current.pointerId = null;
    joystickRef.current = { x: 0, y: 0 };
    setJoyKnob({ x: 0, y: 0 });
  };

  const toggleSprintLock = () => {
    const next = !sprintLocked;
    sprintLockedRef.current = next;
    setSprintLocked(next);
  };

  if (webglError || loadError) {
    return (
      <div className="w-full h-[calc(100dvh-108px)] md:h-[calc(100dvh-64px)] bg-[#0A1310] flex items-center justify-center p-6">
        <div className="max-w-md club-panel rounded-2xl p-6 space-y-4 shadow-2xl">
          <h2 className="text-xl font-display font-bold text-[#F7F2E7]">
            Village 3D Unavailable
          </h2>
          <p className="text-sm text-[#A1B0A8]">{webglError || loadError}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onExit}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white text-sm font-semibold cursor-pointer transition-colors"
            >
              Back to Table
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-[calc(100dvh-108px)] md:h-[calc(100dvh-64px)] overflow-hidden bg-[#0A1310] select-none">
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="w-full h-full touch-none" />

      {/* Loading Backdrop while Clock Tower + New Peak + 4 Characters load */}
      {!sceneReady && (
        <div className="absolute inset-0 z-20 bg-[#0A1310] flex flex-col items-center justify-center p-6 text-center">
          <div className="w-full max-w-xs space-y-4">
            <h2 className="text-lg font-display font-bold text-[#F7F2E7]">
              Loading Clock Tower &amp; New Peak
            </h2>
            <p className="text-xs text-[#A1B0A8]">
              Hero, Suneo, Baby &amp; Tobot Z taiyaar ho rahe hain...
            </p>
            <div className="w-full h-2 rounded-full bg-[#162620] border border-[#243930] overflow-hidden">
              <div
                className="h-full bg-[#F59E0B] transition-all duration-200"
                style={{ width: `${loadingPct}%` }}
              />
            </div>
            <p className="text-xs font-mono-num text-[#F59E0B] font-semibold">
              {loadingPct}%
            </p>
          </div>
        </div>
      )}

      {/* Top HUD Bar */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-10">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 sm:gap-3 bg-[#0D1814]/92 backdrop-blur-md border border-[#243930] rounded-xl px-3 py-2 shadow-xl max-w-full">
          <button
            type="button"
            onClick={onExit}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E03E24] hover:bg-[#C8321A] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Table</span>
          </button>

          <span className="text-xs font-semibold text-[#FDE68A] hidden sm:inline">
            Clock Tower &amp; New Peak
          </span>

          <div className="text-xs text-[#E5ECE8] flex items-center gap-2">
            <span className="font-mono-num font-bold text-[#F59E0B]">
              +{sessionCollected} Found
            </span>
            <span aria-hidden="true" className="text-[#2E483D]">·</span>
            <span className="font-mono-num font-semibold">
              {totalCards} Cards
            </span>
          </div>
        </div>

        {nearestInfo && (
          <div className="bg-[#0D1814]/92 backdrop-blur-md border border-[#243930] rounded-xl px-3.5 py-2 flex items-center gap-2 text-xs shadow-xl">
            <Compass
              className="w-4 h-4 text-[#F59E0B] transition-transform duration-150"
              style={{ transform: `rotate(${nearestInfo.angleDeg}deg)` }}
            />
            <span className="text-[#F7F2E7] font-medium whitespace-nowrap">
              {nearestInfo.brandName}
            </span>
            <span className="font-mono-num text-[#F59E0B] font-bold">
              {nearestInfo.distance}m
            </span>
          </div>
        )}
      </div>

      {/* Pickup Floating Notification */}
      {recentPickup && (
        <div
          key={recentPickup.id}
          className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 bg-[#0D1814]/95 border border-[#F59E0B]/60 rounded-xl px-4 py-2 flex items-center gap-2 shadow-xl animate-match-flash z-10"
        >
          <Sparkles className="w-4 h-4 text-[#F59E0B]" />
          <span className="text-sm font-display font-bold text-[#FDE68A] whitespace-nowrap">
            +1 {BRAND_MAP[recentPickup.brand].name} ({BRAND_MAP[recentPickup.brand].label})
          </span>
        </div>
      )}

      {/* Collapsible Bottom Character & Physics Dock (Centered, zero center-viewport occlusion) */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[94vw]">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="pointer-events-auto mb-1.5 flex items-center gap-1 px-3 py-1 rounded-t-lg bg-[#0D1814]/90 border border-[#243930] text-[11px] font-semibold text-[#CBD5CF] hover:text-[#FDE68A] cursor-pointer whitespace-nowrap"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Characters</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hide</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 bg-[#0D1814]/92 backdrop-blur-md border border-[#243930] rounded-xl px-2.5 py-2 shadow-xl">
            <div className="flex items-center gap-1 pr-1.5 border-r border-[#243930]">
              <UserCheck className="w-3.5 h-3.5 text-[#F59E0B] hidden sm:block mr-0.5" />
              {CHARACTER_SPECS.map((spec) => {
                const isSelected = activeChar === spec.id;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    onClick={() => switchCharFnRef.current?.(spec.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-[#E03E24] text-white'
                        : 'bg-[#162620] text-[#CBD5CF] hover:text-[#F7F2E7] hover:bg-[#1E332B]'
                    }`}
                  >
                    {spec.name}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={toggleSprintLock}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                sprintLocked
                  ? 'bg-[#F59E0B] text-[#0A1310]'
                  : 'bg-[#162620] text-[#CBD5CF] hover:text-[#F7F2E7] hover:bg-[#1E332B]'
              }`}
              title="Toggle Auto-Sprint"
            >
              <Footprints className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sprint</span>
            </button>

            <button
              type="button"
              onClick={() => resetPosFnRef.current?.()}
              className="px-2.5 py-1.5 rounded-lg bg-[#162620] hover:bg-[#1E332B] text-[#CBD5CF] hover:text-[#F7F2E7] text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              title="Warp to Clock Tower Plaza (R)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Clock Tower</span>
            </button>

            <button
              type="button"
              onClick={() => warpToPeakFnRef.current?.()}
              className="px-2.5 py-1.5 rounded-lg bg-[#162620] hover:bg-[#1E332B] text-[#CBD5CF] hover:text-[#F7F2E7] text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              title="Walk or Warp to New Peak"
            >
              <MapPin className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span className="hidden sm:inline">New Peak</span>
            </button>
          </div>
        )}
      </div>

      {/* Left Virtual Analog Joystick (Multi-touch independent) */}
      <div
        onPointerDown={handleJoyStart}
        onPointerMove={handleJoyMove}
        onPointerUp={handleJoyEnd}
        onPointerCancel={handleJoyEnd}
        className="absolute bottom-16 sm:bottom-6 left-4 w-24 h-24 rounded-full bg-[#0D1814]/82 border-2 border-[#2C453B] flex items-center justify-center touch-none z-10 md:opacity-85 hover:opacity-100"
        aria-label="Move Joystick"
      >
        <div
          className="w-10 h-10 rounded-full bg-[#F59E0B] border-2 border-[#0A1310] shadow-md pointer-events-none"
          style={{
            transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)`,
          }}
        />
      </div>

      {/* Right Action Buttons (Sprint Hold + Jump) */}
      <div className="absolute bottom-16 sm:bottom-6 right-4 flex items-center gap-2.5 z-10">
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            sprintHoldRef.current = true;
          }}
          onPointerUp={() => {
            sprintHoldRef.current = false;
          }}
          onPointerCancel={() => {
            sprintHoldRef.current = false;
          }}
          onPointerLeave={() => {
            sprintHoldRef.current = false;
          }}
          className="md:hidden w-13 h-13 rounded-full bg-[#0D1814]/90 border border-[#2C453B] text-[#F7F2E7] text-xs font-bold flex flex-col items-center justify-center active:scale-95 touch-none"
        >
          <Footprints className="w-4 h-4 text-[#F59E0B]" />
          <span>Run</span>
        </button>

        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            jumpBufferRef.current = 0.14;
          }}
          className="w-16 h-16 rounded-full bg-[#E03E24] border-2 border-[#FDE68A]/35 text-white text-xs font-bold flex items-center justify-center shadow-lg active:scale-95 cursor-pointer touch-none"
        >
          Jump
        </button>
      </div>
    </div>
  );
};
