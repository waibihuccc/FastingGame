import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import { JourneyAudioEngine } from "./JourneyAudioEngine";
import { worldToMiniMapSvg } from "./AnatomyMiniMap";
import { MucosaShaderUniforms, upgradeToSubsurfaceMucosa } from "../slice/mucosaShader";

export type JourneyPhase =
  | "title_plate"
  | "fork_entry"
  | "first_swallow_glide"
  | "mouth_drop_to_pharynx"
  | "awake_roam"
  | "awake_lar"
  | "awake_cough"
  | "anesthesia_roam"
  | "anesthesia_slip"
  | "trachea_roam"
  | "bronchus_risk_end";

export type ActiveRegion = "plate" | "mouth" | "pharynx" | "esophagus" | "stomach" | "trachea" | "bronchus";

export type CoughDestination = "pharynx_grip" | "stomach_clear" | "mouth_cough";

export interface WorldQTEState {
  visible: boolean;
  screenX: number;
  screenY: number;
  prompt: string;
  gripStrength: number;
  softMode: boolean;
}

export interface FastingJourneyWorldProps {
  phase: JourneyPhase;
  audio: JourneyAudioEngine;
  resetNonce: number;
  teleportTarget: { nonce: number; pos: [number, number, number]; yaw?: number } | null;
  onPhaseChange: (next: JourneyPhase) => void;
  onRegionChange: (region: ActiveRegion) => void;
  onMiniMapUpdate: (svgPos: [number, number]) => void;
  onQteUpdate: (qte: WorldQTEState) => void;
  onFirstPharynxArrival: () => void;
  onCoughOutcome: (outcome: CoughDestination) => void;
  onControlsMastered: () => void;
}

// Unified Physically Connected Supine World Coordinates (matching build_v2_world.py)
const ORAL_Y = 6.95;
const ORAL_Z = 6.80;
const TOAST_HALF_H = 0.185;
const DUMMY = new THREE.Object3D();

function organicSway(t: number, freq: number, seed: number): number {
  return (
    Math.sin(t * freq + seed) * 0.55 +
    Math.sin(t * freq * 2.13 + seed * 1.7) * 0.30 +
    Math.cos(t * freq * 3.47 + seed * 2.9) * 0.15
  );
}

function createSoftMistTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.34, "rgba(245, 238, 220, 0.44)");
    grad.addColorStop(0.72, "rgba(220, 232, 255, 0.09)");
    grad.addColorStop(1.0, "rgba(200, 225, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Translucent Golden-Amber Reflux Fluid Surface pooling from Horizontal Esophagus into Twin Piriform Sinuses */
function PiriformRefluxFluid({ levelRef }: { levelRef: React.MutableRefObject<number> }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const MESH_Z = 4.5;
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(10.8, 15.6, 64, 72);
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);

  const basePositions = useMemo(() => {
    const attr = geo.attributes.position as THREE.BufferAttribute;
    return new Float32Array(attr.array);
  }, [geo]);

  useEffect(() => () => geo.dispose(), [geo]);

  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const lv = levelRef.current;
    const isVisible = lv > -1.82;
    mesh.visible = isVisible;
    if (!isVisible) return;

    const t = clock.getElapsedTime();
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const worldX = basePositions[i * 3];
      const worldZ = basePositions[i * 3 + 2] + MESH_Z;
      const radialInner = Math.hypot(worldX / 2.46, (worldZ + 0.62) / 2.56);
      const innerCut = radialInner < 1.08 ? -(1.08 - radialInner) * 6.2 : 0;
      // Narrow fluid width inside the Horizontal Esophagus (worldZ > 3.9) so it never pokes outside the corridor!
      const esophMask = worldZ > 3.85 && Math.abs(worldX) > 1.52 ? -3.0 : 0;
      const ripple =
        Math.sin(worldX * 2.4 + t * 1.8) * 0.02 +
        Math.cos(worldZ * 2.6 - t * 1.6) * 0.02;
      pos.setY(i, ripple + innerCut + esophMask);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    mesh.position.y = lv;
  });

  return (
    <mesh ref={meshRef} geometry={geo} position={[0, -1.95, MESH_Z]} visible={false} renderOrder={4}>
      <meshPhysicalMaterial
        color="#6a2e08"
        emissive="#2b1102"
        emissiveIntensity={0.18}
        transparent
        opacity={0.55}
        roughness={0.07}
        metalness={0.02}
        clearcoat={1.0}
        clearcoatRoughness={0.07}
        depthWrite={false}
      />
    </mesh>
  );
}

/** Warm Golden-Amber Gastric Content Pool inside the Horizontal Lying-Down J-Shaped Stomach (Z ~ 14..23) */
function StomachAmberPool() {
  const meshRef = useRef<THREE.Mesh>(null);
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(7.2, 8.6, 36, 40);
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);

  const basePositions = useMemo(() => {
    const attr = geo.attributes.position as THREE.BufferAttribute;
    return new Float32Array(attr.array);
  }, [geo]);

  useEffect(() => () => geo.dispose(), [geo]);

  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const t = clock.getElapsedTime();
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const lx = basePositions[i * 3];
      const lz = basePositions[i * 3 + 2];
      // Taper edges smoothly so fluid stays purely inside the stomach basin
      const edgeDist = Math.hypot(lx / 3.3, lz / 4.0);
      const basinDrop = edgeDist > 0.82 ? -(edgeDist - 0.82) * 4.5 : 0;
      const wave =
        Math.sin(lx * 1.9 + t * 1.5) * 0.025 +
        Math.cos(lz * 2.1 - t * 1.3) * 0.025;
      pos.setY(i, wave + basinDrop);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  });

  return (
    <group position={[-0.35, -0.96, 18.8]}>
      <mesh ref={meshRef} geometry={geo} renderOrder={3}>
        <meshPhysicalMaterial
          color="#b45309"
          emissive="#451a03"
          emissiveIntensity={0.26}
          transparent
          opacity={0.58}
          roughness={0.08}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
          depthWrite={false}
        />
      </mesh>
      {[
        [-1.1, 0.01, 0.6, 0.22],
        [0.7, 0.0, 1.2, 0.19],
        [-0.3, 0.02, -0.9, 0.21],
        [1.3, -0.01, 0.2, 0.17]
      ].map(([cx, cy, cz, cr], idx) => (
        <mesh key={idx} position={[cx, cy, cz]} rotation={[0.3 * idx, 0.7 * idx, 0.2]}>
          <dodecahedronGeometry args={[cr, 1]} />
          <meshStandardMaterial color="#eab364" roughness={0.52} transparent opacity={0.85} />
        </mesh>
      ))}
    </group>
  );
}

function JourneyScene({
  phase,
  audio,
  resetNonce,
  teleportTarget,
  onPhaseChange,
  onRegionChange,
  onMiniMapUpdate,
  onQteUpdate,
  onFirstPharynxArrival,
  onCoughOutcome,
  onControlsMastered
}: FastingJourneyWorldProps) {
  const gltf = useGLTF("/models/fasting_journey_v2.glb");
  const { camera, scene, gl } = useThree();

  const toastMeshRef = useRef<THREE.Mesh | null>(null);
  const plateMeshRef = useRef<THREE.Mesh | null>(null);
  const forkMeshRef = useRef<THREE.Mesh | null>(null);
  const oralVaultRef = useRef<THREE.Mesh | null>(null);
  const oralTongueRef = useRef<THREE.Mesh | null>(null);
  const oralTeethRef = useRef<THREE.Mesh | null>(null);
  const oralGumsRef = useRef<THREE.Mesh | null>(null);
  const esophTunnelRef = useRef<THREE.Mesh | null>(null);
  const stomachCavernRef = useRef<THREE.Mesh | null>(null);
  const hypopharynxRef = useRef<THREE.Mesh | null>(null);
  const larynxMeshRef = useRef<THREE.Mesh | null>(null);
  const bronchusRightRef = useRef<THREE.Mesh | null>(null);
  const bronchusLeftRef = useRef<THREE.Mesh | null>(null);

  const larynxMorphs = useRef<Record<string, number>>({});
  const tongueMorphs = useRef<Record<string, number>>({});
  const stomachMorphs = useRef<Record<string, number>>({});

  // Lights
  const larSkyLightRef = useRef<THREE.PointLight>(null);
  const larRimLightRef = useRef<THREE.PointLight>(null);
  const larFgLightRef = useRef<THREE.PointLight>(null);
  const trUpperLightRef = useRef<THREE.PointLight>(null);
  const trDeepLightRef = useRef<THREE.PointLight>(null);
  const esophLightRef = useRef<THREE.PointLight>(null);
  const stomMainLightRef = useRef<THREE.PointLight>(null);
  const oralChuteLightRef = useRef<THREE.PointLight>(null);
  const toastCarryLightRef = useRef<THREE.PointLight>(null);

  // Particles
  const breathWispsRef = useRef<THREE.InstancedMesh>(null);
  const coughVortexRef = useRef<THREE.InstancedMesh>(null);
  const guideMotesRef = useRef<THREE.InstancedMesh>(null);

  const shaderUniforms = useMemo<MucosaShaderUniforms>(
    () => ({
      uTime: { value: 0 },
      uSubsurfaceColor: { value: new THREE.Color("#ff7555") },
      uSubsurfaceStrength: { value: 0.92 },
      uBioElectricPulse: { value: 0 },
      uAnesthesiaDesat: { value: 0 }
    }),
    []
  );

  // Player State
  const playerPos = useRef(new THREE.Vector3(0.15, ORAL_Y - 0.61, ORAL_Z + 7.05));
  const playerVel = useRef(new THREE.Vector3(0, 0, 0));
  const toastQuat = useRef(new THREE.Quaternion());
  const toastFacingYaw = useRef(0);
  const toastDeform = useRef(new THREE.Vector3(1, 1, 1));
  const groundedRef = useRef(true);
  const hopCycleRef = useRef(0);
  const lastHopStepRef = useRef(0);

  // Story & Spatial Flags
  const visitedStomachRef = useRef(false);
  const reachedPharynxFromStomachRef = useRef(false);
  const ungrippedCoughCountRef = useRef(0);
  const activeCoughDestRef = useRef<CoughDestination>("pharynx_grip");
  const lastRegionRef = useRef<ActiveRegion>("plate");
  const miniMapThrottleRef = useRef(0);

  // Controls Mastery
  const walkedDistRef = useRef(0);
  const jumpedOrLookedRef = useRef(false);
  const masteredSentRef = useRef(false);

  // Camera
  const camPosSmooth = useRef(new THREE.Vector3(-1.12, ORAL_Y + 0.52, ORAL_Z + 8.85));
  const camLookSmooth = useRef(new THREE.Vector3(-0.08, ORAL_Y - 0.54, ORAL_Z + 6.85));
  const camFovSmooth = useRef(44);
  const yawRef = useRef(0);
  const pitchRef = useRef(-0.18);
  const draggingRef = useRef(false);
  const lastLookInputTime = useRef(0);
  const keysRef = useRef<Set<string>>(new Set());

  // Physiological Timers
  const phaseRef = useRef<JourneyPhase>(phase);
  phaseRef.current = phase;
  const phaseClock = useRef(0);
  const regionDwellClock = useRef(0);
  const anesthesiaBlend = useRef(0);
  const refluxFluidLevel = useRef(-1.95);
  const gripStrengthRef = useRef(0);
  const gripPressedInWindow = useRef(false);
  const vocalPassiveYield = useRef(0);
  const trajectoryStart = useRef(new THREE.Vector3());
  const coughFired = useRef(false);

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const downVec = useMemo(() => new THREE.Vector3(0, -1, 0), []);
  const mistTex = useMemo(() => createSoftMistTexture(), []);
  useEffect(() => () => mistTex.dispose(), [mistTex]);

  const wispSeeds = useMemo(
    () =>
      Array.from({ length: 48 }, (_, i) => ({
        offset: i / 48,
        angle: i * 2.39996,
        rad: 0.14 + (i % 7) * 0.08,
        size: 0.034 + (i % 4) * 0.014
      })),
    []
  );

  const vortexSeeds = useMemo(
    () =>
      Array.from({ length: 140 }, (_, i) => ({
        offset: i / 140,
        angle: i * 1.91,
        rad: 0.15 + (i % 9) * 0.13,
        speed: 0.85 + (i % 5) * 0.16,
        size: 0.045 + (i % 5) * 0.022
      })),
    []
  );

  const guideSeeds = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => ({
        offset: i / 22,
        swirl: i * 1.7,
        size: 0.032 + (i % 3) * 0.012
      })),
    []
  );

  const emitRegion = (r: ActiveRegion) => {
    if (lastRegionRef.current !== r) {
      lastRegionRef.current = r;
      regionDwellClock.current = 0;
      onRegionChange(r);
    }
  };

  // Bind GLB Meshes & Shaders
  useEffect(() => {
    const mucosalNames = new Set([
      "Oral_Vault",
      "Oral_Tongue",
      "Esophagus_Tunnel",
      "Stomach_Cavern",
      "Hypopharynx_Vault",
      "Larynx_Sanctuary",
      "Bronchus_Right",
      "Bronchus_Left"
    ]);

    gltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;

      if (mucosalNames.has(obj.name) && obj.material instanceof THREE.MeshStandardMaterial) {
        const doubleSided =
          obj.name === "Larynx_Sanctuary" ||
          obj.name === "Oral_Tongue" ||
          obj.name === "Bronchus_Right" ||
          obj.name === "Bronchus_Left";
        obj.material = upgradeToSubsurfaceMucosa(obj.material, shaderUniforms, doubleSided);
      }

      switch (obj.name) {
        case "Toast_Hero":
          toastMeshRef.current = obj;
          break;
        case "Oral_Plate":
          plateMeshRef.current = obj;
          obj.material = new THREE.MeshPhysicalMaterial({
            color: "#2b201d",
            roughness: 0.34,
            metalness: 0.04,
            clearcoat: 0.45,
            clearcoatRoughness: 0.24
          });
          break;
        case "Oral_Fork":
          forkMeshRef.current = obj;
          break;
        case "Oral_Vault":
          oralVaultRef.current = obj;
          break;
        case "Oral_Tongue":
          oralTongueRef.current = obj;
          if (obj.morphTargetDictionary) tongueMorphs.current = { ...obj.morphTargetDictionary };
          break;
        case "Oral_Teeth":
          oralTeethRef.current = obj;
          break;
        case "Oral_Gums":
          oralGumsRef.current = obj;
          break;
        case "Esophagus_Tunnel":
          esophTunnelRef.current = obj;
          break;
        case "Stomach_Cavern":
          stomachCavernRef.current = obj;
          if (obj.morphTargetDictionary) stomachMorphs.current = { ...obj.morphTargetDictionary };
          break;
        case "Hypopharynx_Vault":
          hypopharynxRef.current = obj;
          break;
        case "Larynx_Sanctuary":
          larynxMeshRef.current = obj;
          if (obj.morphTargetDictionary) larynxMorphs.current = { ...obj.morphTargetDictionary };
          break;
        case "Bronchus_Right":
          bronchusRightRef.current = obj;
          break;
        case "Bronchus_Left":
          bronchusLeftRef.current = obj;
          break;
      }
    });
  }, [gltf, shaderUniforms]);

  // Reset on full story restart
  useEffect(() => {
    if (resetNonce === 0) return;
    visitedStomachRef.current = false;
    reachedPharynxFromStomachRef.current = false;
    ungrippedCoughCountRef.current = 0;
    walkedDistRef.current = 0;
    jumpedOrLookedRef.current = false;
    masteredSentRef.current = false;
    anesthesiaBlend.current = 0;
    refluxFluidLevel.current = -1.95;
    shaderUniforms.uAnesthesiaDesat.value = 0;
    shaderUniforms.uBioElectricPulse.value = 0;
  }, [resetNonce, shaderUniforms]);

  // Explicit Teleport Handler (only when user clicks an organ on the Mini-Map after completing story)
  useEffect(() => {
    if (!teleportTarget) return;
    playerPos.current.set(...teleportTarget.pos);
    playerVel.current.set(0, 0, 0);
    if (teleportTarget.yaw !== undefined) {
      yawRef.current = teleportTarget.yaw;
      toastFacingYaw.current = teleportTarget.yaw;
    }
  }, [teleportTarget]);

  // Phase Entry Setup (Zero jarring camera teleports during gameplay!)
  useEffect(() => {
    phaseClock.current = 0;
    playerVel.current.set(0, 0, 0);
    onQteUpdate({
      visible: false,
      screenX: 0.5,
      screenY: 0.5,
      prompt: "",
      gripStrength: 0,
      softMode: false
    });

    const setConnectedWorldVisible = (vis: boolean) => {
      if (oralVaultRef.current) oralVaultRef.current.visible = vis;
      if (oralTongueRef.current) oralTongueRef.current.visible = vis;
      if (oralTeethRef.current) oralTeethRef.current.visible = vis;
      if (oralGumsRef.current) oralGumsRef.current.visible = vis;
      if (esophTunnelRef.current) esophTunnelRef.current.visible = vis;
      if (stomachCavernRef.current) stomachCavernRef.current.visible = vis;
      if (hypopharynxRef.current) hypopharynxRef.current.visible = vis;
      if (larynxMeshRef.current) larynxMeshRef.current.visible = vis;
    };

    if (phase === "title_plate") {
      setConnectedWorldVisible(false);
      if (plateMeshRef.current) plateMeshRef.current.visible = true;
      if (forkMeshRef.current) {
        forkMeshRef.current.visible = true;
        forkMeshRef.current.position.set(0.95, ORAL_Y - 0.64, ORAL_Z + 7.35);
        forkMeshRef.current.rotation.set(0.05, -0.26, 0);
      }
      playerPos.current.set(0.15, ORAL_Y - 0.61, ORAL_Z + 7.05);
      camPosSmooth.current.set(-1.12, ORAL_Y + 0.52, ORAL_Z + 8.85);
      camLookSmooth.current.set(-0.08, ORAL_Y - 0.54, ORAL_Z + 6.85);
      yawRef.current = 0;
      pitchRef.current = -0.18;
      emitRegion("plate");
    } else if (phase === "fork_entry") {
      setConnectedWorldVisible(true);
      if (plateMeshRef.current) plateMeshRef.current.visible = true;
      if (forkMeshRef.current) forkMeshRef.current.visible = true;
      audio.playForkLift();
      emitRegion("plate");
    } else {
      setConnectedWorldVisible(true);
      if (plateMeshRef.current) plateMeshRef.current.visible = false;
      if (forkMeshRef.current) forkMeshRef.current.visible = false;

      if (phase === "first_swallow_glide") {
        trajectoryStart.current.copy(playerPos.current);
        audio.playSwallowWave();
      } else if (phase === "mouth_drop_to_pharynx") {
        trajectoryStart.current.copy(playerPos.current);
        audio.playToastHop(true);
      } else if (phase === "awake_lar") {
        gripStrengthRef.current = 0;
        gripPressedInWindow.current = false;
        coughFired.current = false;
        audio.playLarSnapAndRumble();
      } else if (phase === "awake_cough") {
        trajectoryStart.current.copy(playerPos.current);
        if (gripPressedInWindow.current) {
          activeCoughDestRef.current = "pharynx_grip";
        } else {
          // Alternate between the two real clinical clearance destinations so player can experience BOTH!
          ungrippedCoughCountRef.current += 1;
          activeCoughDestRef.current =
            ungrippedCoughCountRef.current % 2 === 1 ? "stomach_clear" : "mouth_cough";
        }
      } else if (phase === "anesthesia_roam") {
        // Seamless in-place General Anesthesia transition — ZERO camera cut!
        if (anesthesiaBlend.current < 0.2) {
          audio.playAnesthesiaDusk();
        }
      } else if (phase === "anesthesia_slip") {
        gripStrengthRef.current = 0;
        gripPressedInWindow.current = false;
        vocalPassiveYield.current = 0;
      } else if (phase === "bronchus_risk_end") {
        audio.playBronchialRiskTone();
        emitRegion("bronchus");
      }
    }
  }, [audio, onQteUpdate, phase]);

  // Input Listeners
  useEffect(() => {
    const dom = gl.domElement;

    const isRoamPhase = (p: JourneyPhase) =>
      p === "awake_roam" || p === "anesthesia_roam" || p === "trachea_roam";

    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current.add(e.code);
      audio.init();

      if (e.code === "Space") {
        const cur = phaseRef.current;
        if (cur === "awake_lar") {
          e.preventDefault();
          gripPressedInWindow.current = true;
          gripStrengthRef.current = Math.min(1, gripStrengthRef.current + 0.48);
          toastDeform.current.set(1.34, 0.55, 1.28);
          camFovSmooth.current = Math.max(35, camFovSmooth.current - 1.6);
          audio.playMucosalGrip(false);
          return;
        }
        if (cur === "anesthesia_slip") {
          e.preventDefault();
          gripPressedInWindow.current = true;
          gripStrengthRef.current = Math.min(1, gripStrengthRef.current + 0.55);
          vocalPassiveYield.current = 0.28;
          toastDeform.current.set(1.22, 0.84, 0.90);
          audio.playMucosalGrip(true);
          return;
        }
        if (groundedRef.current && isRoamPhase(cur)) {
          e.preventDefault();
          playerVel.current.y = 3.55;
          groundedRef.current = false;
          toastDeform.current.set(0.80, 1.30, 0.82);
          jumpedOrLookedRef.current = true;
          audio.playToastHop(true);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onPointerDown = () => {
      draggingRef.current = true;
      audio.init();
    };
    const onPointerUp = () => {
      draggingRef.current = false;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      yawRef.current -= e.movementX * 0.0042;
      pitchRef.current = THREE.MathUtils.clamp(pitchRef.current - e.movementY * 0.0036, -0.78, 1.08);
      lastLookInputTime.current = performance.now();
      jumpedOrLookedRef.current = true;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    dom.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointermove", onPointerMove);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      dom.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, [audio, gl]);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const t = clock.getElapsedTime();
    const cur = phaseRef.current;

    let timeScale = 1.0;
    if (cur === "awake_lar" && phaseClock.current > 0.40 && phaseClock.current < 1.55) {
      timeScale = 0.44;
    } else if (cur === "anesthesia_slip" && phaseClock.current > 0.35 && phaseClock.current < 1.85) {
      timeScale = 0.54;
    }
    const simDt = dt * timeScale;
    phaseClock.current += dt;
    regionDwellClock.current += dt;
    const elapsed = phaseClock.current;

    shaderUniforms.uTime.value = t;

    // 1. Anesthesia Atmosphere & Lighting
    const isAnesth =
      cur === "anesthesia_roam" ||
      cur === "anesthesia_slip" ||
      cur === "trachea_roam" ||
      cur === "bronchus_risk_end";

    anesthesiaBlend.current = THREE.MathUtils.lerp(
      anesthesiaBlend.current,
      isAnesth ? 1 : 0,
      1 - Math.exp(-dt * 0.85)
    );
    const anesth = anesthesiaBlend.current;
    shaderUniforms.uAnesthesiaDesat.value = anesth;

    const isPlate = cur === "title_plate" || (cur === "fork_entry" && elapsed < 1.4);
    const awakeBg = isPlate ? new THREE.Color("#241512") : new THREE.Color("#18080b");
    const bgCol = awakeBg.lerp(new THREE.Color("#070c18"), anesth);
    scene.background = bgCol;
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(bgCol);
      scene.fog.density = isPlate ? 0.018 : THREE.MathUtils.lerp(0.024, 0.038, anesth);
    }

    if (larSkyLightRef.current) {
      larSkyLightRef.current.color.set("#ffdfc8").lerp(new THREE.Color("#8da5f2"), anesth);
      larSkyLightRef.current.intensity = THREE.MathUtils.lerp(24, 15, anesth);
    }
    if (larRimLightRef.current) {
      larRimLightRef.current.color.set("#ff9d6e").lerp(new THREE.Color("#647bc7"), anesth);
      larRimLightRef.current.intensity = THREE.MathUtils.lerp(17, 9.5, anesth);
    }
    if (larFgLightRef.current) {
      larFgLightRef.current.color.set("#ffd4c4").lerp(new THREE.Color("#93a5e8"), anesth);
      larFgLightRef.current.intensity = THREE.MathUtils.lerp(8.5, 6.0, anesth);
    }
    if (esophLightRef.current) {
      esophLightRef.current.color.set("#ffc6ad").lerp(new THREE.Color("#8198e6"), anesth);
    }
    if (stomMainLightRef.current) {
      stomMainLightRef.current.color.set("#ffd2bc").lerp(new THREE.Color("#7f95e0"), anesth);
    }
    if (oralChuteLightRef.current) {
      oralChuteLightRef.current.color.set("#ffe2b8").lerp(new THREE.Color("#8da5f2"), anesth);
    }
    if (trUpperLightRef.current) {
      trUpperLightRef.current.color.set("#f1f5f9").lerp(new THREE.Color("#93c5fd"), anesth);
      trUpperLightRef.current.intensity = THREE.MathUtils.lerp(10, 13, anesth);
    }
    if (trDeepLightRef.current) {
      trDeepLightRef.current.color.set("#cbd5e1").lerp(new THREE.Color("#60a5fa"), anesth);
      trDeepLightRef.current.intensity = THREE.MathUtils.lerp(13, 18, anesth);
    }

    // 2. Reflux Tidepool flowing horizontally from Stomach/Esophagus into Pharynx Side Grooves under Anesthesia
    const targetFluidY = isAnesth ? 0.28 + Math.sin(t * 1.1) * 0.025 : -1.95;
    refluxFluidLevel.current = THREE.MathUtils.lerp(
      refluxFluidLevel.current,
      targetFluidY,
      1 - Math.exp(-dt * 1.2)
    );

    // 3. Organ Shape Keys
    const breathWave = Math.sin(t * (2.05 - anesth * 0.95));
    let targetBreathOpen = 0.24 + Math.max(0, breathWave) * 0.56;
    let targetLarSeal = 0;
    let targetBulge = 0;
    let targetBlast = 0;
    let breathSoundAmp = 0.85;

    if (cur === "first_swallow_glide" && elapsed < 1.6) {
      // Protective vocal cord & epiglottis closure during normal awake swallowing!
      targetLarSeal = 1.0;
      targetBreathOpen = 0;
      breathSoundAmp = 0.1;
    } else if (cur === "awake_lar") {
      breathSoundAmp = 0.0;
      shaderUniforms.uBioElectricPulse.value = Math.max(0, 1.0 - elapsed / 0.85);
      targetLarSeal = THREE.MathUtils.smoothstep(elapsed, 0.05, 0.28);
      targetBulge =
        THREE.MathUtils.smoothstep(elapsed, 0.35, 1.60) +
        Math.sin(t * 28) * 0.08 * THREE.MathUtils.smoothstep(elapsed, 0.5, 1.55);
      targetBreathOpen = 0;
    } else if (cur === "awake_cough") {
      breathSoundAmp = 0.0;
      shaderUniforms.uBioElectricPulse.value = 0;
      const holdDelay = gripPressedInWindow.current ? 0.34 : 0.05;
      if (elapsed < holdDelay) {
        targetLarSeal = 1.0;
        targetBulge = 1.15;
      } else {
        if (!coughFired.current) {
          coughFired.current = true;
          audio.playExplosiveCough();
        }
        const blastT = elapsed - holdDelay;
        targetLarSeal = blastT > 1.35 ? 0.15 : 0.0;
        targetBlast = Math.max(0, Math.exp(-blastT * 1.9) * (0.85 + 0.25 * Math.sin(blastT * 24)));
      }
      targetBreathOpen = 0;
    } else if (isAnesth) {
      vocalPassiveYield.current = THREE.MathUtils.lerp(vocalPassiveYield.current, 0, 1 - Math.exp(-dt * 3.5));
      targetBreathOpen = 0.16 + breathWave * 0.03 + vocalPassiveYield.current;
      targetLarSeal = 0;
      breathSoundAmp = 0.16;
    }

    audio.updateFrame(dt, breathWave, breathSoundAmp, anesth, cur === "title_plate");

    if (larynxMeshRef.current?.morphTargetInfluences) {
      const inf = larynxMeshRef.current.morphTargetInfluences;
      const d = larynxMorphs.current;
      const rate = cur === "awake_lar" || cur === "awake_cough" ? 16 : 6;
      const a = 1 - Math.exp(-dt * rate);
      if (d.Breath_Open !== undefined) inf[d.Breath_Open] = THREE.MathUtils.lerp(inf[d.Breath_Open], targetBreathOpen, a);
      if (d.LAR_Seal !== undefined) inf[d.LAR_Seal] = THREE.MathUtils.lerp(inf[d.LAR_Seal], targetLarSeal, a);
      if (d.Cough_Bulge !== undefined) inf[d.Cough_Bulge] = THREE.MathUtils.lerp(inf[d.Cough_Bulge], targetBulge, a);
      if (d.Cough_Blast !== undefined) inf[d.Cough_Blast] = THREE.MathUtils.lerp(inf[d.Cough_Blast], targetBlast, a);
    }

    if (oralTongueRef.current?.morphTargetInfluences) {
      const d = tongueMorphs.current;
      const targetSwallow = cur === "first_swallow_glide" && elapsed < 1.2 ? Math.sin(Math.min(1, elapsed / 1.1) * Math.PI) : 0;
      if (d.Swallow_Lift !== undefined) {
        oralTongueRef.current.morphTargetInfluences[d.Swallow_Lift] = THREE.MathUtils.lerp(
          oralTongueRef.current.morphTargetInfluences[d.Swallow_Lift],
          targetSwallow,
          1 - Math.exp(-dt * 8)
        );
      }
    }

    if (stomachCavernRef.current?.morphTargetInfluences) {
      const d = stomachMorphs.current;
      if (d.LES_Open !== undefined) {
        stomachCavernRef.current.morphTargetInfluences[d.LES_Open] = THREE.MathUtils.lerp(
          stomachCavernRef.current.morphTargetInfluences[d.LES_Open],
          isAnesth ? 0.85 : 0.25,
          1 - Math.exp(-dt * 4)
        );
      }
    }

    // 4. Unified Free-Roam Physics Helper
    gripStrengthRef.current = Math.max(0, gripStrengthRef.current - dt * 0.35);

    const stepConnectedMovement = (
      floorMeshes: (THREE.Object3D | null)[],
      wallMeshes: (THREE.Object3D | null)[],
      minY: number,
      maxY: number,
      floatLevel?: number
    ) => {
      const k = keysRef.current;
      const fwd = new THREE.Vector3(-Math.sin(yawRef.current), 0, -Math.cos(yawRef.current));
      const rgt = new THREE.Vector3(Math.cos(yawRef.current), 0, -Math.sin(yawRef.current));
      const wish = new THREE.Vector3();
      if (k.has("KeyW") || k.has("ArrowUp")) wish.add(fwd);
      if (k.has("KeyS") || k.has("ArrowDown")) wish.sub(fwd);
      if (k.has("KeyD") || k.has("ArrowRight")) wish.add(rgt);
      if (k.has("KeyA") || k.has("ArrowLeft")) wish.sub(rgt);

      // Faster effortless horizontal pace inside the Esophagus & Stomach!
      const inEsophOrStom = playerPos.current.z > 3.8 && playerPos.current.y < 4.0;
      const maxSpd = inEsophOrStom ? 4.15 : 2.85;
      const isMovingInput = wish.lengthSq() > 0.001;

      if (isMovingInput) {
        wish.normalize().multiplyScalar(maxSpd);
        playerVel.current.x = THREE.MathUtils.lerp(playerVel.current.x, wish.x, 1 - Math.exp(-simDt * 12));
        playerVel.current.z = THREE.MathUtils.lerp(playerVel.current.z, wish.z, 1 - Math.exp(-simDt * 12));

        const targetYaw = Math.atan2(-wish.x, -wish.z);
        let diff = targetYaw - toastFacingYaw.current;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        toastFacingYaw.current += diff * (1 - Math.exp(-simDt * 12));
      } else {
        playerVel.current.x = THREE.MathUtils.lerp(playerVel.current.x, 0, 1 - Math.exp(-simDt * 9));
        playerVel.current.z = THREE.MathUtils.lerp(playerVel.current.z, 0, 1 - Math.exp(-simDt * 9));
      }

      const validWalls = wallMeshes.filter((m): m is THREE.Object3D => m !== null);
      const horizSpd = Math.hypot(playerVel.current.x, playerVel.current.z);
      if (validWalls.length > 0 && horizSpd > 0.05) {
        const moveDir = new THREE.Vector3(playerVel.current.x, 0, playerVel.current.z).normalize();
        raycaster.set(
          new THREE.Vector3(playerPos.current.x, playerPos.current.y + 0.36, playerPos.current.z),
          moveDir
        );
        const wallHits = raycaster.intersectObjects(validWalls, false);
        if (wallHits.length > 0 && wallHits[0].distance < 0.44 && wallHits[0].face) {
          const worldN = wallHits[0].face.normal.clone().transformDirection(wallHits[0].object.matrixWorld);
          if (Math.abs(worldN.y) < 0.42) {
            const horizN = new THREE.Vector3(worldN.x, 0, worldN.z).normalize();
            const intoWall = playerVel.current.x * horizN.x + playerVel.current.z * horizN.z;
            if (intoWall < 0) {
              playerVel.current.x -= horizN.x * intoWall;
              playerVel.current.z -= horizN.z * intoWall;
            }
          }
        }
      }

      playerVel.current.y -= 11.2 * simDt;
      const prevX = playerPos.current.x;
      const prevZ = playerPos.current.z;
      playerPos.current.addScaledVector(playerVel.current, simDt);
      walkedDistRef.current += Math.hypot(playerPos.current.x - prevX, playerPos.current.z - prevZ);

      if (
        !masteredSentRef.current &&
        ((walkedDistRef.current > 2.4 && jumpedOrLookedRef.current) || walkedDistRef.current > 7.5)
      ) {
        masteredSentRef.current = true;
        onControlsMastered();
      }

      const validFloors = floorMeshes.filter((m): m is THREE.Object3D => m !== null);
      if (validFloors.length > 0) {
        raycaster.set(
          new THREE.Vector3(playerPos.current.x, playerPos.current.y + 1.4, playerPos.current.z),
          downVec
        );
        const hits = raycaster.intersectObjects(validFloors, false);
        const validHit = hits.find((h) => {
          if (h.point.y <= minY || h.point.y >= maxY || h.point.y >= playerPos.current.y + 1.1) {
            return false;
          }
          if (!h.face) return true;
          const wn = h.face.normal.clone().transformDirection(h.object.matrixWorld);
          return wn.y > -0.15;
        });
        if (validHit) {
          let floorY = validHit.point.y + TOAST_HALF_H;
          if (floatLevel !== undefined && floatLevel + 0.14 > floorY) {
            floorY = floatLevel + 0.14;
          }
          const downhillSnap = groundedRef.current && playerPos.current.y - floorY < 0.45 && playerVel.current.y <= 0.1;
          if (playerPos.current.y <= floorY + 0.08 || downhillSnap) {
            const wasAirborne = !groundedRef.current && playerVel.current.y < -1.4;
            playerPos.current.y = THREE.MathUtils.lerp(playerPos.current.y, floorY, 0.65);
            if (playerVel.current.y < 0) playerVel.current.y = 0;
            groundedRef.current = true;
            if (wasAirborne) {
              toastDeform.current.set(1.22, 0.72, 1.18);
              audio.playToastLand();
            }
          }
        }
      }

      if (groundedRef.current && horizSpd > 0.25) {
        hopCycleRef.current += simDt * (8.5 + horizSpd * 1.4);
        const hopIdx = Math.floor(hopCycleRef.current / Math.PI);
        if (hopIdx !== lastHopStepRef.current) {
          lastHopStepRef.current = hopIdx;
          audio.playToastHop(false);
        }
        const hopSin = Math.abs(Math.sin(hopCycleRef.current));
        const waddle = Math.sin(hopCycleRef.current) * 0.085;
        const forwardLean = -0.10 * Math.min(1, horizSpd / maxSpd);
        toastQuat.current.setFromEuler(new THREE.Euler(forwardLean, toastFacingYaw.current, waddle, "YXZ"));
        toastDeform.current.set(1.06 - hopSin * 0.12, 0.92 + hopSin * 0.18, 1.04 - hopSin * 0.10);
      } else if (groundedRef.current) {
        const idleBreath = Math.sin(t * 3.1) * 0.035;
        const targetIdleQ = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(0, toastFacingYaw.current, 0, "YXZ")
        );
        toastQuat.current.slerp(targetIdleQ, 1 - Math.exp(-dt * 8));
        toastDeform.current.lerp(
          new THREE.Vector3(1 - idleBreath * 0.5, 1 + idleBreath, 1 - idleBreath * 0.5),
          1 - Math.exp(-dt * 7)
        );
      }
    };

    // 5. Phase Simulation & Physical Connected Transitions
    const desiredCamPos = new THREE.Vector3();
    const desiredCamLook = new THREE.Vector3();
    let desiredFov = 52;
    let camLerpRate = 6.5;
    let guideTarget: THREE.Vector3 | null = null;
    let visualHopOffset = 0;

    if (cur === "title_plate") {
      const idleHop = Math.max(0, Math.sin(t * 2.6)) * 0.032;
      playerPos.current.set(0.15, ORAL_Y - 0.61 + idleHop, ORAL_Z + 7.05);
      toastDeform.current.set(1 - idleHop * 0.6, 1 + idleHop * 1.1, 1 - idleHop * 0.6);
      toastQuat.current.setFromEuler(new THREE.Euler(0, -0.24 + Math.sin(t * 0.8) * 0.05, 0));

      desiredCamPos.set(-1.12 + Math.sin(t * 0.26) * 0.12, ORAL_Y + 0.52, ORAL_Z + 8.85);
      desiredCamLook.set(-0.08, ORAL_Y - 0.54, ORAL_Z + 6.85);
      desiredFov = 42;
      camLerpRate = 3.5;
    } else if (cur === "fork_entry") {
      const u = THREE.MathUtils.clamp(elapsed / 3.0, 0, 1);
      if (u < 0.24) {
        const s = THREE.MathUtils.smoothstep(u / 0.24, 0, 1);
        if (forkMeshRef.current) {
          forkMeshRef.current.position.set(
            0.95 * (1 - s) + 0.15 * s,
            ORAL_Y - 0.65,
            ORAL_Z + 7.35 - s * 0.25
          );
          forkMeshRef.current.rotation.set(0.05 * (1 - s), -0.26 * (1 - s), 0);
        }
        playerPos.current.set(0.15, ORAL_Y - 0.60 + s * 0.04, ORAL_Z + 7.05);
      } else if (u < 0.80) {
        const s = THREE.MathUtils.smoothstep((u - 0.24) / 0.56, 0, 1);
        const arcY = ORAL_Y - 0.56 + Math.sin(s * Math.PI) * 0.68 + s * 0.32;
        const x = THREE.MathUtils.lerp(0.15, 0.0, s);
        const z = THREE.MathUtils.lerp(ORAL_Z + 7.05, ORAL_Z + 1.55, s);
        playerPos.current.set(x, arcY, z);
        if (forkMeshRef.current) {
          forkMeshRef.current.position.set(x, arcY - 0.06, z + 0.05);
          forkMeshRef.current.rotation.set(-0.08 * Math.sin(s * Math.PI), 0, 0);
        }
      } else {
        const s = THREE.MathUtils.smoothstep((u - 0.80) / 0.20, 0, 1);
        playerPos.current.set(0, ORAL_Y - 0.24 - Math.sin(s * Math.PI) * 0.04, ORAL_Z + 1.55);
        if (forkMeshRef.current) {
          forkMeshRef.current.position.set(0, ORAL_Y - 0.22, ORAL_Z + 1.60 + s * 6.8);
        }
      }
      toastQuat.current.identity();
      desiredCamPos.set(0, playerPos.current.y + 0.90, playerPos.current.z + 2.10);
      desiredCamLook.set(0, ORAL_Y - 0.08, playerPos.current.z - 3.6);
      desiredFov = 52;
      camLerpRate = 6.2;

      if (elapsed >= 3.0) {
        yawRef.current = 0;
        pitchRef.current = -0.16;
        onPhaseChange("awake_roam");
      }
    } else if (cur === "first_swallow_glide") {
      // Real physical 3D path through the connected world: Mouth -> Ceiling Hole (0, 5.05, 1.15) -> Pharynx Hall -> Horizontal Esophagus -> Stomach!
      const u = THREE.MathUtils.clamp(elapsed / 2.8, 0, 1);
      if (u < 0.36) {
        // Drop down through the Pharynx Hall Ceiling Hole!
        const s = THREE.MathUtils.smoothstep(u / 0.36, 0, 1);
        playerPos.current.set(
          THREE.MathUtils.lerp(trajectoryStart.current.x, 0.0, s),
          THREE.MathUtils.lerp(trajectoryStart.current.y, 0.45, s * s),
          THREE.MathUtils.lerp(trajectoryStart.current.z, 2.55, s)
        );
      } else {
        // Coordinated swallow pushes Toast straight horizontally down the Esophagus into the Horizontal Stomach!
        const s = THREE.MathUtils.smoothstep((u - 0.36) / 0.64, 0, 1);
        playerPos.current.set(
          THREE.MathUtils.lerp(0.0, -0.35, s),
          THREE.MathUtils.lerp(0.45, -0.72, s) + Math.sin(s * Math.PI) * 0.18,
          THREE.MathUtils.lerp(2.55, 17.6, s)
        );
      }
      toastQuat.current.setFromEuler(new THREE.Euler(u * 2.2, 0, 0));
      // Smooth continuous follow camera facing forward (-Z) toward the Esophagus archway so player immediately sees how to walk back out!
      desiredCamPos.set(playerPos.current.x, playerPos.current.y + 1.15, playerPos.current.z + 2.35);
      desiredCamLook.set(0.0, playerPos.current.y + 0.35, playerPos.current.z - 3.2);
      desiredFov = 54;
      camLerpRate = 8.5;

      if (elapsed >= 2.8) {
        visitedStomachRef.current = true;
        yawRef.current = 0;
        pitchRef.current = -0.10;
        toastFacingYaw.current = 0;
        onPhaseChange("awake_roam");
      }
    } else if (cur === "mouth_drop_to_pharynx") {
      // Quick 1.05s physical gravity drop straight through the Ceiling Hole onto the Pharynx Hall floor (after being coughed to Mouth!)
      const u = THREE.MathUtils.clamp(elapsed / 1.05, 0, 1);
      const s = u * u;
      playerPos.current.set(
        THREE.MathUtils.lerp(trajectoryStart.current.x, -0.20, u),
        THREE.MathUtils.lerp(trajectoryStart.current.y, 0.42, s),
        THREE.MathUtils.lerp(trajectoryStart.current.z, 2.25, u)
      );
      toastQuat.current.setFromEuler(new THREE.Euler(u * 1.4, 0, 0));
      desiredCamPos.set(0.0, playerPos.current.y + 1.65, playerPos.current.z + 1.65);
      desiredCamLook.set(0.0, 0.25, -1.45);
      desiredFov = 53;
      camLerpRate = 9.0;

      if (elapsed >= 1.05) {
        audio.playToastLand();
        toastDeform.current.set(1.24, 0.70, 1.20);
        yawRef.current = 0;
        pitchRef.current = -0.22;
        toastFacingYaw.current = 0;
        onPhaseChange(isAnesth ? "anesthesia_roam" : "awake_roam");
      }
    } else if (cur === "awake_roam" || cur === "anesthesia_roam") {
      const inMouth = playerPos.current.y > 4.2;

      if (inMouth) {
        emitRegion("mouth");
        stepConnectedMovement([oralTongueRef.current], [oralVaultRef.current], ORAL_Y - 2.2, ORAL_Y + 1.4);
        playerPos.current.x = THREE.MathUtils.clamp(playerPos.current.x, -1.72, 1.72);
        playerPos.current.z = THREE.MathUtils.clamp(playerPos.current.z, ORAL_Z - 2.6, ORAL_Z + 2.85);
        guideTarget = new THREE.Vector3(0, ORAL_Y - 0.25, ORAL_Z - 2.45);

        // Walking past the Uvula drops through the real Ceiling Hole!
        if (playerPos.current.z < ORAL_Z - 2.02) {
          onPhaseChange(visitedStomachRef.current ? "mouth_drop_to_pharynx" : "first_swallow_glide");
        }
      } else {
        // Unified Connected Lower Level: Pharynx Hall (Z < 3.95) <-> Horizontal Esophagus (3.95..12.55) <-> Horizontal Stomach (Z > 12.55)
        const pz = playerPos.current.z;
        if (pz > 12.55) {
          emitRegion("stomach");
          visitedStomachRef.current = true;
          guideTarget = new THREE.Vector3(0.0, 0.35, 11.2);
        } else if (pz > 3.95) {
          emitRegion("esophagus");
          guideTarget = new THREE.Vector3(0.0, 0.45, 2.2);
        } else {
          emitRegion("pharynx");
          if (visitedStomachRef.current && !reachedPharynxFromStomachRef.current) {
            reachedPharynxFromStomachRef.current = true;
            onFirstPharynxArrival();
          }
          guideTarget = new THREE.Vector3(0.0, 0.45, 1.25);
        }

        const craterRadial = Math.hypot(playerPos.current.x / 1.48, (pz + 0.55) / 1.78);
        const overGlotticHole = pz < 1.6 && craterRadial <= 0.78;
        const floors = overGlotticHole
          ? []
          : [larynxMeshRef.current, hypopharynxRef.current, esophTunnelRef.current, stomachCavernRef.current];
        const walls = [hypopharynxRef.current, esophTunnelRef.current, stomachCavernRef.current];

        const floatLv =
          pz > 12.8
            ? -0.96
            : isAnesth && pz < 12.6
            ? refluxFluidLevel.current
            : undefined;

        stepConnectedMovement(floors, walls, -2.6, 3.6, floatLv);

        // Clean spatial boundary clamping for each connected zone without blocking the Z=4.0 Esophagus doorway!
        if (playerPos.current.z <= 3.92) {
          const inDoorwayCorridor = playerPos.current.z > 2.9 && Math.abs(playerPos.current.x) < 1.42;
          if (!inDoorwayCorridor) {
            const outerR = Math.hypot(playerPos.current.x / 4.35, (playerPos.current.z - 0.6) / 3.85);
            if (outerR > 1.0) {
              playerPos.current.x /= outerR;
              playerPos.current.z = 0.6 + (playerPos.current.z - 0.6) / outerR;
            }
          }
          playerPos.current.z = Math.max(-1.6, playerPos.current.z);
        } else if (playerPos.current.z <= 12.55) {
          // Inside Horizontal Esophagus Corridor
          playerPos.current.x = THREE.MathUtils.clamp(playerPos.current.x, -1.36, 1.36);
        } else {
          // Inside Horizontal J-Shaped Stomach
          playerPos.current.x = THREE.MathUtils.clamp(playerPos.current.x, -3.5, 5.2);
          playerPos.current.z = Math.min(23.5, playerPos.current.z);
        }

        // Laryngeal Airway Inlet Trigger (Repeatable in Awake! Silent Aspiration in Anesthesia!)
        const crossedAirwayRim =
          craterRadial < 1.06 && playerPos.current.z < 1.68 && Math.abs(playerPos.current.x) < 1.38;
        if (crossedAirwayRim) {
          onPhaseChange(cur === "anesthesia_roam" ? "anesthesia_slip" : "awake_lar");
        }
      }

      if (groundedRef.current && Math.hypot(playerVel.current.x, playerVel.current.z) > 0.25) {
        visualHopOffset = Math.abs(Math.sin(hopCycleRef.current)) * 0.09;
      }
    } else if (cur === "awake_lar") {
      const rimTarget = new THREE.Vector3(
        THREE.MathUtils.clamp(playerPos.current.x, -0.35, 0.35),
        0.36 - gripStrengthRef.current * 0.08,
        1.32
      );
      playerPos.current.lerp(rimTarget, 1 - Math.exp(-dt * 8));
      playerPos.current.x += Math.sin(t * 42) * 0.008 * THREE.MathUtils.smoothstep(elapsed, 0.4, 1.6);

      const proj = playerPos.current.clone().project(camera);
      onQteUpdate({
        visible: elapsed > 0.20 && elapsed < 1.75,
        screenX: (proj.x + 1) * 0.5,
        screenY: (1 - proj.y) * 0.5,
        prompt: gripPressedInWindow.current
          ? "抓稳了咽喉侧壁！"
          : "按 空格 抓稳！（不抓稳会被咳回胃或口腔）",
        gripStrength: gripStrengthRef.current,
        softMode: false
      });

      const tension = THREE.MathUtils.clamp(elapsed / 1.72, 0, 1);
      desiredCamPos.set(
        playerPos.current.x * 0.75 + 0.16,
        playerPos.current.y + 1.32 - tension * 0.30,
        Math.min(3.65, playerPos.current.z + 1.55 - tension * 0.28)
      );
      desiredCamLook.set(0.0, -0.62, -0.68);
      desiredFov = 46 - tension * 6.5;
      camLerpRate = 7.5;

      if (elapsed >= 1.80) {
        onPhaseChange("awake_cough");
      }
    } else if (cur === "awake_cough") {
      const destType = activeCoughDestRef.current;
      const holdDelay = destType === "pharynx_grip" ? 0.34 : 0.05;
      const totalDur = destType === "pharynx_grip" ? 1.95 : destType === "mouth_cough" ? 2.15 : 2.35;

      if (elapsed < holdDelay) {
        toastDeform.current.set(1.24, 0.66, 1.34);
        playerPos.current.x += Math.sin(t * 55) * 0.016;
        desiredCamPos.set(playerPos.current.x * 0.6 + 0.2, playerPos.current.y + 1.1, playerPos.current.z + 1.4);
        desiredCamLook.set(0, -0.5, -0.6);
      } else {
        const airT = THREE.MathUtils.clamp((elapsed - holdDelay) / (totalDur - holdDelay), 0, 1);
        const ease = THREE.MathUtils.smoothstep(airT, 0, 1);
        const start = trajectoryStart.current;

        if (destType === "pharynx_grip") {
          // Gripped tightly! Tumbles into safe lateral Piriform groove inside the Pharynx Hall!
          const dest = new THREE.Vector3(-2.35, -0.12, 2.42);
          const p = new THREE.Vector3().lerpVectors(start, dest, ease);
          p.y += Math.sin(airT * Math.PI) * 1.95;
          playerPos.current.copy(p);
          toastQuat.current.setFromEuler(new THREE.Euler(airT * 7.5, airT * 4.2, airT * 5.5));
          desiredCamPos.set(
            THREE.MathUtils.clamp(p.x * 0.45 + 0.55, -3.3, 3.3),
            Math.max(1.85, p.y + 1.15),
            Math.min(3.82, p.z + 1.75)
          );
          desiredCamLook.copy(p).lerp(new THREE.Vector3(0, 0.35, -0.8), 0.38);
        } else if (destType === "stomach_clear") {
          // Un-gripped Clinical Clearance #1: Cough blasts Toast into UES + reflexive swallow sweeps it horizontally down Esophagus into Stomach!
          if (airT < 0.38) {
            const s = THREE.MathUtils.smoothstep(airT / 0.38, 0, 1);
            playerPos.current.set(
              THREE.MathUtils.lerp(start.x, 0.0, s),
              THREE.MathUtils.lerp(start.y, 0.55, s) + Math.sin(s * Math.PI) * 1.35,
              THREE.MathUtils.lerp(start.z, 4.35, s)
            );
          } else {
            const s = THREE.MathUtils.smoothstep((airT - 0.38) / 0.62, 0, 1);
            playerPos.current.set(
              THREE.MathUtils.lerp(0.0, -0.35, s),
              THREE.MathUtils.lerp(0.55, -0.72, s),
              THREE.MathUtils.lerp(4.35, 16.8, s)
            );
          }
          toastQuat.current.setFromEuler(new THREE.Euler(-airT * 9.0, airT * 3.5, 0));
          desiredCamPos.set(playerPos.current.x, playerPos.current.y + 1.05, playerPos.current.z + 2.25);
          desiredCamLook.set(0.0, playerPos.current.y + 0.30, playerPos.current.z - 3.0);
        } else {
          // Un-gripped Clinical Clearance #2: High-velocity cough jet shoots Toast UP through the Ceiling Hole (0, 5.08, 1.15) back onto the Oral Tongue!
          if (airT < 0.55) {
            const s = THREE.MathUtils.smoothstep(airT / 0.55, 0, 1);
            playerPos.current.set(
              THREE.MathUtils.lerp(start.x, 0.0, s),
              THREE.MathUtils.lerp(start.y, 5.35, s),
              THREE.MathUtils.lerp(start.z, 1.25, s)
            );
          } else {
            const s = THREE.MathUtils.smoothstep((airT - 0.55) / 0.45, 0, 1);
            playerPos.current.set(
              0.0,
              THREE.MathUtils.lerp(5.35, ORAL_Y - 0.24, s) + Math.sin(s * Math.PI) * 0.65,
              THREE.MathUtils.lerp(1.25, ORAL_Z + 0.45, s)
            );
          }
          toastQuat.current.setFromEuler(new THREE.Euler(airT * 8.5, airT * 4.0, airT * 3.0));
          desiredCamPos.set(0.0, playerPos.current.y + 0.95, playerPos.current.z + 2.15);
          desiredCamLook.set(0.0, playerPos.current.y - 0.15, playerPos.current.z - 2.6);
        }

        if (airT > 0.90) {
          toastDeform.current.set(1.26, 0.68, 1.22);
        }
      }

      desiredFov = 56;
      camLerpRate = 8.5;

      if (elapsed >= totalDur) {
        // Point camera gently toward the central laryngeal gate (-0.50 rad from left piriform groove, 0 from stomach/mouth)
        const landedYaw = destType === "pharynx_grip" ? -0.48 : 0;
        yawRef.current = landedYaw;
        pitchRef.current = destType === "stomach_clear" ? -0.10 : -0.18;
        toastFacingYaw.current = landedYaw;
        onCoughOutcome(destType);
        onPhaseChange("awake_roam");
      }
    } else if (cur === "anesthesia_slip") {
      const u = THREE.MathUtils.clamp(elapsed / 2.5, 0, 1);
      if (u < 0.65) {
        const s = u / 0.65;
        const reachLat = gripPressedInWindow.current ? -0.28 * Math.sin(s * Math.PI) : 0;
        playerPos.current.set(
          THREE.MathUtils.lerp(playerPos.current.x, -0.06 + reachLat, 0.16),
          THREE.MathUtils.lerp(0.34, -0.95, s * s),
          THREE.MathUtils.lerp(1.30, -0.58, THREE.MathUtils.smoothstep(s, 0, 1))
        );
        const proj = playerPos.current.clone().project(camera);
        onQteUpdate({
          visible: elapsed > 0.20 && elapsed < 1.62,
          screenX: (proj.x + 1) * 0.5,
          screenY: (1 - proj.y) * 0.5,
          prompt: gripPressedInWindow.current ? "声带松弛退让，毫无闭合反应…" : "按 空格 试着抓住声带边缘",
          gripStrength: gripStrengthRef.current,
          softMode: true
        });
        desiredCamPos.set(playerPos.current.x * 0.5, 2.25 - s * 1.35, 3.05 - s * 2.05);
        desiredCamLook.set(0.0, -1.45 - s * 1.8, -1.35 - s * 1.9);
      } else {
        onQteUpdate({ visible: false, screenX: 0.5, screenY: 0.5, prompt: "", gripStrength: 0, softMode: true });
        const s = THREE.MathUtils.smoothstep((u - 0.65) / 0.35, 0, 1);
        playerPos.current.set(
          0.0,
          THREE.MathUtils.lerp(-0.95, -5.85, s),
          THREE.MathUtils.lerp(-0.58, -5.15, s)
        );
        desiredCamPos.set(0.0, playerPos.current.y + 1.45, playerPos.current.z + 1.65);
        desiredCamLook.set(0.05, playerPos.current.y - 2.8, playerPos.current.z - 2.9);
      }
      desiredFov = 48;
      camLerpRate = 6.8;

      if (elapsed >= 2.5) {
        yawRef.current = 0;
        pitchRef.current = -0.26;
        toastFacingYaw.current = 0;
        emitRegion("trachea");
        onPhaseChange("trachea_roam");
      }
    } else if (cur === "trachea_roam") {
      emitRegion("trachea");
      stepConnectedMovement(
        [larynxMeshRef.current, bronchusRightRef.current, bronchusLeftRef.current],
        [larynxMeshRef.current],
        -15.5,
        -1.5
      );
      playerPos.current.x = THREE.MathUtils.clamp(playerPos.current.x, -1.18, 1.18);
      playerPos.current.z = THREE.MathUtils.clamp(playerPos.current.z, -12.2, -3.1);
      if (groundedRef.current && Math.hypot(playerVel.current.x, playerVel.current.z) > 0.25) {
        visualHopOffset = Math.abs(Math.sin(hopCycleRef.current)) * 0.08;
      }

      guideTarget = new THREE.Vector3(0.45, -12.2, -12.0);
      if (playerPos.current.z < -11.25) {
        onPhaseChange("bronchus_risk_end");
      }
    } else if (cur === "bronchus_risk_end") {
      const u = THREE.MathUtils.clamp(elapsed / 2.2, 0, 1);
      const s = THREE.MathUtils.smoothstep(u, 0, 1);
      const targetBronchusPos = new THREE.Vector3(1.68, -14.35, -14.15);
      playerPos.current.lerp(targetBronchusPos, u < 1 ? 0.08 + s * 0.12 : 0.1);
      toastQuat.current.slerp(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, -0.35, 0.06)),
        1 - Math.exp(-dt * 4)
      );
    }

    // 6. Continuous Real-Time Mini-Map Position Update (~18 Hz throttle for crisp React smoothness)
    miniMapThrottleRef.current += dt;
    if (miniMapThrottleRef.current > 0.055) {
      miniMapThrottleRef.current = 0;
      onMiniMapUpdate(
        worldToMiniMapSvg(
          playerPos.current.x,
          playerPos.current.y,
          playerPos.current.z,
          cur === "title_plate" || cur === "fork_entry"
        )
      );
    }

    // 7. Unrestricted 360-Degree Orbit Camera with Multi-Room Wall Anti-Clip Raycast!
    const usesOrbitCam =
      cur === "awake_roam" ||
      cur === "anesthesia_roam" ||
      cur === "trachea_roam" ||
      cur === "bronchus_risk_end";

    if (usesOrbitCam) {
      const sinceLookSec = (performance.now() - lastLookInputTime.current) / 1000;
      const isIdleKeys = keysRef.current.size === 0 && !draggingRef.current;
      if (guideTarget && regionDwellClock.current > 10 && sinceLookSec > 8 && isIdleKeys) {
        const toGoal = guideTarget.clone().sub(playerPos.current);
        const goalYaw = Math.atan2(-toGoal.x, -toGoal.z);
        let dYaw = goalYaw - yawRef.current;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        if (Math.abs(dYaw) > 0.75) {
          yawRef.current += Math.sign(dYaw) * Math.min(Math.abs(dYaw), dt * 0.35);
        }
      }

      const inMouth = playerPos.current.y > 4.2;
      const inEsoph = !inMouth && playerPos.current.z > 3.95 && playerPos.current.z <= 12.55;
      const camDist =
        cur === "bronchus_risk_end"
          ? 1.42
          : cur === "trachea_roam"
          ? 1.52
          : inMouth || inEsoph
          ? 1.56
          : 1.82;
      const camLift =
        cur === "bronchus_risk_end"
          ? 0.58
          : cur === "trachea_roam"
          ? 1.02
          : inMouth
          ? 0.76
          : inEsoph
          ? 0.82
          : 1.38;

      const anchor = playerPos.current.clone().add(new THREE.Vector3(0, 0.20, 0));
      const offset = new THREE.Vector3(
        Math.sin(yawRef.current) * Math.cos(pitchRef.current * 0.5) * camDist,
        camLift - pitchRef.current * 1.15,
        Math.cos(yawRef.current) * Math.cos(pitchRef.current * 0.5) * camDist
      );

      // Raycast against ALL connected chamber walls so walking smoothly through doorways never clips!
      const roomWalls: THREE.Object3D[] =
        cur === "trachea_roam" || cur === "bronchus_risk_end"
          ? [larynxMeshRef.current, bronchusRightRef.current].filter((m): m is THREE.Mesh => m !== null)
          : inMouth
          ? [oralVaultRef.current].filter((m): m is THREE.Mesh => m !== null)
          : [hypopharynxRef.current, esophTunnelRef.current, stomachCavernRef.current].filter(
              (m): m is THREE.Mesh => m !== null
            );

      if (roomWalls.length > 0) {
        const dir = offset.clone().normalize();
        const fullLen = offset.length();
        raycaster.set(anchor, dir);
        const hits = raycaster.intersectObjects(roomWalls, false);
        if (hits.length > 0 && hits[0].distance < fullLen + 0.28) {
          const safeLen = Math.max(0.50, hits[0].distance - 0.30);
          offset.copy(dir).multiplyScalar(safeLen);
        }
      }

      desiredCamPos.copy(anchor).add(offset);
      desiredCamLook.set(
        playerPos.current.x - Math.sin(yawRef.current) * 2.2,
        playerPos.current.y + 0.34 + pitchRef.current * 1.6,
        playerPos.current.z - Math.cos(yawRef.current) * 2.2
      );
      desiredFov = 54;
      camLerpRate = 8.2;
    }

    // 8. Update Little Toast Mesh & Carry Light
    if (toastMeshRef.current) {
      toastMeshRef.current.position.set(
        playerPos.current.x,
        playerPos.current.y + visualHopOffset,
        playerPos.current.z
      );
      toastMeshRef.current.quaternion.copy(toastQuat.current);
      toastMeshRef.current.scale.copy(toastDeform.current);
    }
    if (toastCarryLightRef.current) {
      toastCarryLightRef.current.position.set(
        playerPos.current.x,
        playerPos.current.y + 0.55,
        playerPos.current.z + 0.25
      );
    }

    // 9. Particles
    if (breathWispsRef.current) {
      const nearAirway = playerPos.current.z < 5.0 && playerPos.current.y < 4.2 && cur !== "title_plate";
      breathWispsRef.current.visible = nearAirway;
      if (nearAirway) {
        const amp = isAnesth ? 0.18 : 1.0;
        for (let i = 0; i < wispSeeds.length; i++) {
          const ws = wispSeeds[i];
          const dir = breathWave >= 0 ? -1 : 1;
          const travel = ((t * 0.36 * amp * dir + ws.offset) % 1 + 1) % 1;
          const wy = -2.6 + travel * 2.25;
          const funnel = 0.26 + Math.abs(wy + 0.9) * 0.16;
          const wx = Math.cos(ws.angle + t * 0.6) * ws.rad * funnel * 1.4;
          const wz = -0.62 + (wy < -0.9 ? (wy + 0.9) * 0.88 : 0) + Math.sin(ws.angle + t * 0.6) * ws.rad * funnel * 1.4;

          DUMMY.position.set(wx, wy, wz);
          DUMMY.quaternion.copy(camera.quaternion);
          const fade = Math.sin(travel * Math.PI) * Math.abs(breathWave) * amp;
          const s = ws.size * 6.2 * fade;
          DUMMY.scale.set(s, s * 1.6, 1);
          DUMMY.updateMatrix();
          breathWispsRef.current.setMatrixAt(i, DUMMY.matrix);
        }
        breathWispsRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    if (coughVortexRef.current) {
      const activeCough = cur === "awake_cough" && coughFired.current;
      coughVortexRef.current.visible = activeCough;
      if (activeCough) {
        for (let i = 0; i < vortexSeeds.length; i++) {
          const vs = vortexSeeds[i];
          const p = (t * 2.6 * vs.speed + vs.offset) % 1;
          const vy = -1.0 + p * 6.4;
          const cone = 0.25 + p * 2.2;
          const swirlAng = vs.angle + p * 7.5 - t * 14.0;
          const vx = Math.cos(swirlAng) * vs.rad * cone;
          const vz = -0.58 + Math.sin(swirlAng) * vs.rad * cone + p * 0.85;

          DUMMY.position.set(vx, vy, vz);
          DUMMY.quaternion.copy(camera.quaternion);
          const s = vs.size * 8.2 * Math.sin(p * Math.PI);
          DUMMY.scale.set(s * 0.8, s * 2.2, 1);
          DUMMY.updateMatrix();
          coughVortexRef.current.setMatrixAt(i, DUMMY.matrix);
        }
        coughVortexRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    if (guideMotesRef.current) {
      const showGuide = guideTarget !== null;
      guideMotesRef.current.visible = showGuide;
      if (showGuide && guideTarget) {
        const guideBoost = THREE.MathUtils.smoothstep(regionDwellClock.current, 5.0, 13.0) * 0.65 + 0.35;
        for (let i = 0; i < guideSeeds.length; i++) {
          const gs = guideSeeds[i];
          const p = (t * 0.34 + gs.offset) % 1;
          const pt = new THREE.Vector3().lerpVectors(playerPos.current, guideTarget, p);
          pt.y += 0.22 + Math.sin(p * Math.PI) * 0.36 + Math.sin(t * 2.0 + gs.swirl) * 0.07;
          pt.x += Math.cos(t * 1.6 + gs.swirl) * 0.12 * Math.sin(p * Math.PI);

          DUMMY.position.copy(pt);
          DUMMY.quaternion.copy(camera.quaternion);
          const s = gs.size * 5.0 * Math.sin(p * Math.PI) * guideBoost;
          DUMMY.scale.set(s, s, 1);
          DUMMY.updateMatrix();
          guideMotesRef.current.setMatrixAt(i, DUMMY.matrix);
        }
        guideMotesRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 10. Apply Camera
    const windBuffet =
      cur === "awake_cough" && coughFired.current
        ? Math.exp(-(elapsed - 0.1) * 1.8) * 0.18
        : cur === "awake_lar"
        ? THREE.MathUtils.smoothstep(elapsed, 0.4, 1.7) * 0.028
        : 0.008;

    desiredCamPos.x += organicSway(t, 1.3, 1.1) * windBuffet * 2.0;
    desiredCamPos.y += organicSway(t, 1.7, 3.7) * windBuffet * 2.0;

    const aCam = 1 - Math.exp(-dt * camLerpRate);
    camPosSmooth.current.lerp(desiredCamPos, aCam);
    camLookSmooth.current.lerp(desiredCamLook, aCam);
    camFovSmooth.current = THREE.MathUtils.lerp(camFovSmooth.current, desiredFov, aCam);

    camera.position.copy(camPosSmooth.current);
    camera.lookAt(camLookSmooth.current);
    if (camera instanceof THREE.PerspectiveCamera && Math.abs(camera.fov - camFovSmooth.current) > 0.02) {
      camera.fov = camFovSmooth.current;
      camera.updateProjectionMatrix();
    }
  });

  return (
    <>
      <fogExp2 attach="fog" args={["#18080b", 0.024]} />

      <ambientLight intensity={0.34} color="#f2cdc4" />
      <hemisphereLight args={["#ffe2d4", "#240e14", 0.48]} />

      {/* Connected Oral Cavity & Ceiling Throat Hole Lights (Y ~ 6.95, Z ~ 6.80 -> hole at 0, 5.1, 1.15) */}
      <pointLight position={[-1.2, ORAL_Y + 2.8, ORAL_Z + 8.8]} intensity={24} distance={14} decay={1.5} color="#fff2e2" />
      <pointLight position={[0.0, ORAL_Y + 1.6, ORAL_Z + 3.4]} intensity={13} distance={9} decay={1.5} color="#ffe6dc" />
      <pointLight position={[0.0, ORAL_Y + 1.8, ORAL_Z - 0.2]} intensity={13} distance={9} decay={1.5} color="#ffd8ce" />
      <pointLight ref={oralChuteLightRef} position={[0.0, 5.25, 1.25]} intensity={16} distance={9} decay={1.5} color="#ffe2b8" />

      {/* Connected Horizontal Esophagus Corridor Light (Z = 4.0 .. 12.6, Y ~ 1.1) */}
      <pointLight ref={esophLightRef} position={[0.0, 1.15, 8.3]} intensity={15} distance={13} decay={1.4} color="#ffc6ad" />

      {/* Connected Horizontal J-Shaped Stomach Lights (Z = 12.5 .. 24.5, Y ~ 1.4) */}
      <pointLight ref={stomMainLightRef} position={[-0.5, 1.65, 18.2]} intensity={24} distance={16} decay={1.45} color="#ffd2bc" />
      <pointLight position={[0.0, 1.25, 13.0]} intensity={16} distance={10} decay={1.4} color="#ffe4a8" />
      <pointLight position={[4.2, 0.85, 20.8]} intensity={13} distance={10} decay={1.5} color="#ffb99c" />

      {/* Central Pharynx Hall, Larynx, 14-Ring Trachea & Carina Bronchi Lights */}
      <pointLight ref={larSkyLightRef} position={[0, 4.4, -0.4]} intensity={24} distance={18} decay={1.55} color="#ffdfc8" />
      <pointLight ref={larRimLightRef} position={[0, 3.8, -3.2]} intensity={17} distance={14} decay={1.6} color="#ff9d6e" />
      <pointLight position={[0, 1.45, 0.25]} intensity={6.5} distance={9} decay={1.6} color="#ffe4dc" />
      <pointLight ref={larFgLightRef} position={[0, 3.2, 3.0]} intensity={8.5} distance={13} decay={1.5} color="#ffd4c4" />

      <pointLight ref={trUpperLightRef} position={[0, -3.1, -2.6]} intensity={10} distance={12} decay={1.4} color="#f1f5f9" />
      <pointLight ref={trDeepLightRef} position={[0, -8.5, -8.2]} intensity={14} distance={16} decay={1.3} color="#cbd5e1" />
      <pointLight position={[0.8, -13.8, -13.6]} intensity={15} distance={14} decay={1.3} color="#93c5fd" />

      <pointLight ref={toastCarryLightRef} distance={3.2} intensity={1.15} color="#fde68a" />

      <primitive object={gltf.scene} />

      <StomachAmberPool />
      <PiriformRefluxFluid levelRef={refluxFluidLevel} />

      <instancedMesh ref={breathWispsRef} args={[undefined, undefined, wispSeeds.length]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={mistTex}
          color="#f1f5f9"
          transparent
          opacity={0.14}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </instancedMesh>

      <instancedMesh ref={coughVortexRef} args={[undefined, undefined, vortexSeeds.length]} visible={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={mistTex}
          color="#f8fafc"
          transparent
          opacity={0.38}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </instancedMesh>

      <instancedMesh ref={guideMotesRef} args={[undefined, undefined, guideSeeds.length]} visible={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={mistTex}
          color="#fde68a"
          transparent
          opacity={0.34}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </instancedMesh>
    </>
  );
}

export const FastingJourneyWorld: React.FC<FastingJourneyWorldProps> = (props) => {
  return (
    <Canvas
      className="journey-canvas"
      dpr={[1, 2]}
      camera={{ position: [-1.12, ORAL_Y + 0.52, ORAL_Z + 8.85], fov: 42, near: 0.08, far: 90 }}
      gl={{
        antialias: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.04,
        preserveDrawingBuffer: true
      }}
    >
      <React.Suspense fallback={null}>
        <JourneyScene {...props} />
      </React.Suspense>
      <EffectComposer>
        <Bloom mipmapBlur luminanceThreshold={0.90} intensity={0.18} />
        <Vignette eskil={false} offset={0.22} darkness={0.40} />
      </EffectComposer>
    </Canvas>
  );
};

useGLTF.preload("/models/fasting_journey_v2.glb");
