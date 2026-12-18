import { ToastDetails } from "./ToastDetails";
import { GastricFlow, surfaceHeight } from "./GastricFlow";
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
  | "reflux_pool"
  | "awake_roam"
  | "awake_lar"
  | "awake_cough"
  | "anesthesia_roam"
  | "anesthesia_slip"
  | "trachea_roam"
  | "bronchus_risk_end";

export function isAnesthesiaPhase(phase: JourneyPhase) {
  return phase === "anesthesia_roam" || phase === "reflux_pool" ||
    phase === "anesthesia_slip" || phase === "trachea_roam" || phase === "bronchus_risk_end";
}

export type ActiveRegion = "plate" | "mouth" | "pharynx" | "esophagus" | "stomach" | "trachea" | "bronchus";

export type CoughDestination = "stomach_clear" | "mouth_cough";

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
  paused: boolean;
  attempts: number;
  onReady: () => void;
  speech: React.RefObject<HTMLDivElement>;
  landmark: React.RefObject<HTMLDivElement>;
  breathCue: React.RefObject<HTMLDivElement>;
  teleportTarget: { nonce: number; pos: [number, number, number]; yaw?: number } | null;
  onPhaseChange: (next: JourneyPhase) => void;
  onRegionChange: (region: ActiveRegion) => void;
  onMiniMapUpdate: (svgPos: [number, number]) => void;
  onQteUpdate: (qte: WorldQTEState) => void;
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

function JourneyScene({
  phase,
  audio,
  paused, attempts, onReady, speech, landmark, breathCue, resetNonce,
  teleportTarget,
  onPhaseChange,
  onRegionChange,
  onMiniMapUpdate,
  onQteUpdate,
  onCoughOutcome,
  onControlsMastered
}: FastingJourneyWorldProps) {
  const gltf = useGLTF("/models/fasting_journey_v2.glb");
  const { camera, scene, gl, size } = useThree();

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
  const slide = useRef(0);
  const flowTime = useRef(0);
  const peakSurge = useRef(false);
  const breathPhase = useRef(0);
  const airflow = useRef(0);
  const stopAtChoice = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(() => { onReady(); }, [onReady]);
  const activeCoughDestRef = useRef<CoughDestination>("stomach_clear");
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

  const keysRef = useRef<Set<string>>(new Set());

  // Physiological Timers
  const phaseRef = useRef<JourneyPhase>(phase);
  phaseRef.current = phase;
  const phaseClock = useRef(0);
  const regionDwellClock = useRef(0);
  const anesthesiaBlend = useRef(0);

  const gripStrengthRef = useRef(0);
  const gripPressedInWindow = useRef(false);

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

      // Lengthen the distal airway along its diagonal axis, preserving the larynx and branch seams.
      if (obj.name === "Larynx_Sanctuary" && !obj.geometry.userData.extended) {
        const v = obj.geometry.attributes.position;
        for (let i=0; i<v.count; i++) {
          const d = 4 * THREE.MathUtils.smoothstep(-v.getY(i), 2.5, 12.6);
          // Lift the posterior lip slightly above the pooled liquid, leaving the folds untouched.
          const lip = 0.32 * THREE.MathUtils.smoothstep(v.getZ(i),1.2,1.85)
            * (1-THREE.MathUtils.smoothstep(Math.abs(v.getX(i)),0.4,1.5))
            * THREE.MathUtils.smoothstep(v.getY(i),-0.15,0.25);
          v.setXYZ(i, v.getX(i), v.getY(i)-d+lip, v.getZ(i)-d);
        }
        v.needsUpdate = true;
        obj.geometry.computeBoundingSphere();
        obj.geometry.computeBoundingBox();
        obj.geometry.userData.extended = true;
      }
      if (obj.name.startsWith("Bronchus_")) obj.position.set(0,-4,-4);
      switch (obj.name) {
        case "Toast_Hero":
          toastMeshRef.current = obj;
          obj.material.roughness = 0.85;
          obj.material.color.set("#e9b477");
          break;
        case "Oral_Plate":
          plateMeshRef.current = obj;
          // Close the innermost ring of the procedural plate under the crumbs.
          const rim = obj.geometry.attributes.position;
          for (let i=0; i<rim.count; i++) {
            if (Math.hypot(rim.getX(i), rim.getZ(i)-14) < 0.105) rim.setXYZ(i,0,6.13,14);
          }
          rim.needsUpdate = true;
          obj.material = new THREE.MeshPhysicalMaterial({
            color: "#382922",
            roughness: 0.69,
            metalness: 0.04,
            clearcoat: 0.12,
            clearcoatRoughness: 0.6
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
    flowTime.current = 0;
    walkedDistRef.current = 0;
    jumpedOrLookedRef.current = false;
    masteredSentRef.current = false;
    anesthesiaBlend.current = 0;
    toastDeform.current.setScalar(1);
    shaderUniforms.uAnesthesiaDesat.value = 0;
    shaderUniforms.uBioElectricPulse.value = 0;
  }, [resetNonce, shaderUniforms]);

  // Restore the checkpoint pose before restarting its phase clock.
  useEffect(() => {
    if (!teleportTarget) return;
    keysRef.current.clear();
    playerPos.current.set(...teleportTarget.pos);
    if (phase === "awake_roam") {
      anesthesiaBlend.current = 0;
      shaderUniforms.uBioElectricPulse.value = 0;
    }
    visitedStomachRef.current = teleportTarget.pos[1] < 4 || attempts >= 2;
    toastQuat.current.identity();
    toastDeform.current.setScalar(1);
    groundedRef.current = true;
    pitchRef.current = -0.14;
    camPosSmooth.current.copy(playerPos.current).add(new THREE.Vector3(0,1,1.8));
    camLookSmooth.current.copy(playerPos.current);
    playerVel.current.set(0, 0, 0);
    if (teleportTarget.yaw !== undefined) {
      yawRef.current = teleportTarget.yaw;
      toastFacingYaw.current = teleportTarget.yaw;
    }
  }, [teleportTarget]);

  // Phase Entry Setup (Zero jarring camera teleports during gameplay!)
  useEffect(() => {
    phaseClock.current = 0;
    groundedRef.current = true;
    if (phase === "reflux_pool") {
      keysRef.current.clear();
      yawRef.current = 0;
      pitchRef.current = -0.53;
    }
    if (phase === "trachea_roam") {
      slide.current = gripStrengthRef.current = 0;
      camPosSmooth.current.set(0.15, -0.53, -0.11);
      camLookSmooth.current.set(0, -2.78, -2.35);
    }
    if (phase === "anesthesia_roam") {
      flowTime.current = 0;
      peakSurge.current = false;
    } else if (phase === "awake_roam" || phase === "fork_entry") flowTime.current = 0;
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
        forkMeshRef.current.position.set(0.52, ORAL_Y - 0.7, ORAL_Z + 7.18);
        forkMeshRef.current.rotation.set(0.05, -0.48, 0);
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

      if (phase === "awake_roam") {
        // Stop at the overlook instead of against the food-pipe wall. A fresh W continues the challenge.
        stopAtChoice.current = attempts >= 2;
        if (stopAtChoice.current && playerPos.current.y < 4.2 && playerPos.current.z <= 2.65) {
          keysRef.current.clear();
          stopAtChoice.current = false;
          pitchRef.current = -0.22;
          emitRegion("pharynx");
        }
      }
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
        activeCoughDestRef.current = attempts % 2 === 0 ? "stomach_clear" : "mouth_cough";
      } else if (phase === "anesthesia_roam") {
        // The alternative scenario starts at the gastric checkpoint.
        if (anesthesiaBlend.current < 0.2) {
          audio.playAnesthesiaDusk();
        }
      } else if (phase === "anesthesia_slip") {
        trajectoryStart.current.copy(playerPos.current);
        audio.playToastHop(true);
        gripStrengthRef.current = 0;
        gripPressedInWindow.current = false;

      } else if (phase === "bronchus_risk_end") {
        audio.playBronchialRiskTone();
        emitRegion("bronchus");
      }
    }
  }, [audio, onQteUpdate, phase, teleportTarget, resetNonce]);

  // Input Listeners
  useEffect(() => {
    const dom = gl.domElement;

    const clearInput = () => { keysRef.current.clear(); draggingRef.current = false; };
    window.addEventListener("blur", clearInput);

    const onKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current || e.repeat || e.metaKey || e.altKey || e.ctrlKey) return;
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
        if (cur === "trachea_roam") {
          e.preventDefault();
          gripPressedInWindow.current = true;
          gripStrengthRef.current = Math.min(1, gripStrengthRef.current + 0.55);

          toastDeform.current.set(1.22, 0.84, 0.90);
          audio.playMucosalGrip(true);
          return;
        }
        if (groundedRef.current && cur === "awake_roam") {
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
      if (pausedRef.current || !["awake_roam","reflux_pool"].includes(phaseRef.current)) return;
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

      if (phaseRef.current === "reflux_pool") {
        yawRef.current = THREE.MathUtils.clamp(yawRef.current, -0.58, 0.58);
        pitchRef.current = THREE.MathUtils.clamp(pitchRef.current, -0.82, -0.27);
      }
      jumpedOrLookedRef.current = true;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    dom.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointermove", onPointerMove);

    return () => {
      window.removeEventListener("blur", clearInput);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      dom.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, [audio, gl]);

  useFrame(({ clock }, rawDt) => {
    if (landmark.current) landmark.current.hidden = true;
    if (paused) {
      keysRef.current.clear();
      draggingRef.current = false;
      return;
    }
    const dt = Math.min(rawDt, 0.10);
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
    const isAnesth = isAnesthesiaPhase(cur);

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

    if (cur === "anesthesia_roam") {
      flowTime.current += dt;
      if (flowTime.current >= 2.7 && !peakSurge.current) {
        audio.playRefluxSurge(true);
        peakSurge.current = true;
      }
    } else if (isAnesth) flowTime.current = Math.min(16, flowTime.current + dt);
    else flowTime.current = 0;

    // 3. Organ Shape Keys
    // A single continuous respiratory cycle drives glottic aperture, airflow and sound.
    // This induction vignette represents residual spontaneous ventilation, without paralysis.
    breathPhase.current += dt * 2 * Math.PI / (4.1 + 0.85*anesth);
    const breathWave = Math.sin(breathPhase.current);
    const inspiration = (1 + breathWave) / 2;
    let targetBreathOpen = 0.1 + inspiration * 0.90;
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

      targetBreathOpen = 0.14 + 0.42 * inspiration;
      // A modest, incomplete adduction as the bolus approaches, not a fixed open airway.
      targetLarSeal = cur === "anesthesia_slip" ? 0.22 * Math.exp(-Math.pow((elapsed-0.78)/0.36,2)) : 0;
      breathSoundAmp = 0.44;
    }

    const nearGlottis = playerPos.current.z < 5 && playerPos.current.y < 4.2;
    if (breathCue.current) {
      const cue = breathCue.current;
      cue.style.setProperty("--expansion", String(0.18 + targetBreathOpen*0.82));
      const label = breathWave >= 0 ? "吸气" : "呼气";
      if (cue.dataset.direction !== label) cue.dataset.direction = label;
    }
    if (nearGlottis && trUpperLightRef.current) {
      trUpperLightRef.current.intensity += 6 * targetBreathOpen;
    }
    audio.updateFrame(dt, breathWave, breathSoundAmp * (nearGlottis ? 1.35 : 0.55), anesth, isPlate || cur === "bronchus_risk_end");

    if (larynxMeshRef.current?.morphTargetInfluences) {
      const inf = larynxMeshRef.current.morphTargetInfluences;
      const d = larynxMorphs.current;
      const rate = cur === "awake_lar" || cur === "awake_cough" ? 16 : 6;
      const a = 1 - Math.exp(-dt * rate);
      if (d.Breath_Open !== undefined) inf[d.Breath_Open] = THREE.MathUtils.lerp(inf[d.Breath_Open], targetBreathOpen, a);
      if (d.LAR_Seal !== undefined) inf[d.LAR_Seal] = THREE.MathUtils.lerp(inf[d.LAR_Seal], targetLarSeal, a);
      // Cough_Bulge already incorporates the seal in the Blender asset. Don't add it twice.
      if (d.Cough_Bulge !== undefined) {
        inf[d.Cough_Bulge] = THREE.MathUtils.lerp(inf[d.Cough_Bulge], Math.min(1,targetBulge), a);
        if (d.LAR_Seal !== undefined) inf[d.LAR_Seal] = Math.min(inf[d.LAR_Seal], 1 - inf[d.Cough_Bulge]);
      }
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
          isAnesth ? THREE.MathUtils.smoothstep(flowTime.current, 1, 3.5) : 0.15,
          1 - Math.exp(-dt * 4)
        );
      }
    }

    // 4. Unified Free-Roam Physics Helper
    const held = keysRef.current.has("Space");
    if (cur === "awake_lar" || cur === "trachea_roam") {
      gripStrengthRef.current = THREE.MathUtils.clamp(gripStrengthRef.current + dt * (held ? 2.4 : -3), 0, 1);
      gripPressedInWindow.current = held;
    }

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
      const portrait = size.width < size.height;
      desiredCamLook.set(portrait ? 0.20 : -0.49, ORAL_Y - (portrait ? 0.34 : 0.6), ORAL_Z + 6.74);
      desiredFov = portrait ? 49 : 38;
      camLerpRate = 3.5;
    } else if (cur === "fork_entry") {
      const u = THREE.MathUtils.clamp(elapsed / 3.0, 0, 1);
      if (u < 0.24) {
        const s = THREE.MathUtils.smoothstep(u / 0.24, 0, 1);
        if (forkMeshRef.current) {
          forkMeshRef.current.position.set(
            0.52 * (1 - s) + 0.15 * s,
            ORAL_Y - 0.70 + 0.05 * s,
            ORAL_Z + 7.18 - s * 0.08
          );
          forkMeshRef.current.rotation.set(0.05 * (1 - s), -0.48 * (1 - s), 0);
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
        onPhaseChange("awake_roam");
      }
    } else if (cur === "anesthesia_roam") {
      // The liquid front runs ahead of the toast. Steering can resist the current but cannot start it.
      const pos = playerPos.current;
      const k = keysRef.current;
      const surge = THREE.MathUtils.smoothstep(elapsed, 3.1, 4.7);
      const steer = Number(k.has("KeyD") || k.has("ArrowRight")) - Number(k.has("KeyA") || k.has("ArrowLeft"));
      const resist = Number(k.has("KeyS") || k.has("ArrowDown")) - Number(k.has("KeyW") || k.has("ArrowUp"));
      const nearGate = THREE.MathUtils.smoothstep(pos.z, 2.23, 4);
      pos.z = Math.max(2.23, pos.z - dt * surge * (2.45 - resist * 0.85) * (0.28 + 0.72*nearGate));
      pos.x = THREE.MathUtils.clamp(pos.x + dt * (steer * 1.4 - pos.x * 0.85), -0.75, 0.75) * Math.exp(-(1-nearGate)*dt*3);
      pos.y = surfaceHeight(pos.x, pos.z, elapsed, t) + 0.17;
      toastQuat.current.setFromEuler(new THREE.Euler(0.12 * Math.sin(t*4), steer * -0.4, Math.sin(t*3)*0.15));
      emitRegion(pos.z > 12.55 ? "stomach" : pos.z > 3.95 ? "esophagus" : "pharynx");
      const reveal = 1 - THREE.MathUtils.smoothstep(elapsed, 1, 4);
      desiredCamPos.set(pos.x*0.62 - 0.65*reveal, pos.y + 0.96 + 0.5*reveal, pos.z + 2.05);
      desiredCamLook.set(0, pos.y + 0.04, pos.z - 1.12);
      desiredFov = 57;
      if (pos.z <= 2.23) onPhaseChange("reflux_pool");
    } else if (cur === "reflux_pool") {
      // A persistent supraglottic stop. Only a new Space press / button click can leave it.
      const pos = playerPos.current;
      pos.x = THREE.MathUtils.lerp(pos.x, -0.32 + 0.07*Math.sin(t*1.3), 1-Math.exp(-dt*3));
      pos.z = 2.23 + 0.04*Math.sin(1.6*t);
      pos.y = surfaceHeight(pos.x,pos.z,flowTime.current,t)+0.17;
      toastQuat.current.setFromEuler(new THREE.Euler(-0.04,0.18,0.06*Math.sin(2*t)));
      const yaw = yawRef.current;
      desiredCamPos.set(Math.sin(yaw)*2.35, 2.88 - (pitchRef.current+0.53)*2, 0.72+2.45*Math.cos(yaw));
      desiredCamLook.set(0,0.05,0.91);
      desiredFov = 59;
      camLerpRate = 4.5;
    } else if (cur === "awake_roam") {
      const inMouth = playerPos.current.y > 4.2;

      if (inMouth) {
        emitRegion("mouth");
        stepConnectedMovement([oralTongueRef.current], [oralVaultRef.current], ORAL_Y - 2.2, ORAL_Y + 1.4);
        playerPos.current.x = THREE.MathUtils.clamp(playerPos.current.x, -1.72, 1.72);
        playerPos.current.z = THREE.MathUtils.clamp(playerPos.current.z, ORAL_Z - 2.6, ORAL_Z + 2.85);
        guideTarget = new THREE.Vector3(0, ORAL_Y - 0.25, ORAL_Z - 2.45);

        // Walking past the Uvula drops through the real Ceiling Hole!
        playerPos.current.y = THREE.MathUtils.clamp(playerPos.current.y, ORAL_Y - 0.56, ORAL_Y + 0.83);
        if (Math.abs(playerPos.current.x) > 0.93) playerPos.current.z = Math.max(ORAL_Z - 1.98, playerPos.current.z);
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
          guideTarget = new THREE.Vector3(0.0, 0.45, 1.25);
        }

        const craterRadial = Math.hypot(playerPos.current.x / 1.48, (pz + 0.55) / 1.78);
        const overGlotticHole = pz < 1.6 && craterRadial <= 0.78;
        const floors = overGlotticHole
          ? []
          : [larynxMeshRef.current, hypopharynxRef.current, esophTunnelRef.current, stomachCavernRef.current];
        const walls = [hypopharynxRef.current, esophTunnelRef.current, stomachCavernRef.current];

        const floatLv = pz > 12.8 ? surfaceHeight(playerPos.current.x, pz, 0, t) : undefined;
        stepConnectedMovement(floors, walls, -2.6, 3.6, floatLv);
        const pos = playerPos.current;
        pos.y = THREE.MathUtils.clamp(pos.y, pz > 12.55 ? -0.72 : -0.33, pz > 12.55 ? 1.25 : 1.68);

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
          const expand = THREE.MathUtils.smoothstep(pos.z, 12.55, 16.7);
          const bend = THREE.MathUtils.smoothstep(pos.z, 17.4, 21);
          pos.x = THREE.MathUtils.clamp(pos.x, -1.18 - 1.65*expand + 2*bend, 1.18 + 0.94*expand + 2.25*bend);
          pos.z = Math.min(21.7, pos.z);
        }

        if (stopAtChoice.current && pos.z <= 2.38) {
          keysRef.current.clear();
          playerVel.current.set(0,0,0);
          pitchRef.current = -0.22;
          stopAtChoice.current = false;
        }
        // Repeated approaches during the awake exploration.
        const crossedAirwayRim =
          craterRadial < 1.06 && playerPos.current.z < 1.68 && Math.abs(playerPos.current.x) < 1.38;
        if (crossedAirwayRim) {
          onPhaseChange("awake_lar");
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
          ? "抓紧了，气流越来越强！"
          : "按住空格，抓紧咽壁",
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
      const holdDelay = gripPressedInWindow.current ? 0.34 : 0.05;
      const totalDur = holdDelay + (destType === "mouth_cough" ? 2.15 : 2.35);

      if (elapsed < holdDelay) {
        toastDeform.current.set(1.24, 0.66, 1.34);
        playerPos.current.x += Math.sin(t * 55) * 0.016;
        desiredCamPos.set(playerPos.current.x * 0.6 + 0.2, playerPos.current.y + 1.1, playerPos.current.z + 1.4);
        desiredCamLook.set(0, -0.5, -0.6);
      } else {
        const airT = THREE.MathUtils.clamp((elapsed - holdDelay) / (totalDur - holdDelay), 0, 1);
        const start = trajectoryStart.current;
        if (destType === "stomach_clear") {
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
          const flight = airT;
          if (flight < 0.55) {
            const s = THREE.MathUtils.smoothstep(flight / 0.55, 0, 1);
            playerPos.current.set(
              THREE.MathUtils.lerp(start.x, 0.0, s),
              THREE.MathUtils.lerp(start.y, 5.35, s),
              THREE.MathUtils.lerp(start.z, 1.25, s)
            );
          } else {
            const s = THREE.MathUtils.smoothstep((flight - 0.55) / 0.45, 0, 1);
            playerPos.current.set(
              0.0,
              THREE.MathUtils.lerp(5.35, ORAL_Y - 0.24, s) + Math.sin(s * Math.PI) * 0.65,
              THREE.MathUtils.lerp(1.25, ORAL_Z + 0.45, s)
            );
          }
          toastQuat.current.setFromEuler(new THREE.Euler(airT * 8.5, airT * 4.0, airT * 3.0));
          desiredCamPos.set(0.0, playerPos.current.y + 0.95, playerPos.current.z + 2.15);
          desiredCamLook.copy(playerPos.current);
        }

        if (airT > 0.90) {
          toastDeform.current.set(1.26, 0.68, 1.22);
        }
      }

      desiredFov = 56;
      camLerpRate = 16;

      if (elapsed >= totalDur) {
        yawRef.current = toastFacingYaw.current = 0;
        pitchRef.current = -0.12;
        onCoughOutcome(destType);
        emitRegion(destType === "mouth_cough" ? "mouth" : "stomach");
        onPhaseChange("awake_roam");
      }
    } else if (cur === "anesthesia_slip") {
      const u = THREE.MathUtils.clamp(elapsed / 2.5, 0, 1);
      if (u < 0.65) {
        const s = u / 0.65;
        const jump = Math.sin(Math.PI * s);
        const start = trajectoryStart.current;
        playerPos.current.set(
          THREE.MathUtils.lerp(start.x,0,s),
          THREE.MathUtils.lerp(start.y,-0.95,s*s) + 0.76*jump,
          THREE.MathUtils.lerp(start.z,-0.58,THREE.MathUtils.smoothstep(s,0,1))
        );
        toastQuat.current.setFromEuler(new THREE.Euler(-0.36*jump,0.12*(1-s),0));
        desiredCamPos.set(0, 2.88 - s*1.98, 3.17 - s*2.17);
        desiredCamLook.set(0, 0.05-2.05*s, 0.91-2.54*s);
      } else {
        onQteUpdate({ visible: false, screenX: 0.5, screenY: 0.5, prompt: "", gripStrength: 0, softMode: true });
        const s = THREE.MathUtils.smoothstep((u - 0.65) / 0.35, 0, 1);
        playerPos.current.set(
          0.0,
          THREE.MathUtils.lerp(-0.95, -2.18, s),
          THREE.MathUtils.lerp(-0.58, -1.65, s)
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
      const grip = gripStrengthRef.current;
      slide.current = Math.min(1, slide.current + dt * THREE.MathUtils.lerp(1/3.65, 1/9.4, grip));
      const u = slide.current;
      const branch = THREE.MathUtils.smoothstep(u, 0.76, 1);
      const pos = playerPos.current;
      pos.set(0.09*Math.sin(t*4) + 0.93*grip + 1.54*branch, -2.18 - 16.72*u, -1.65 - 17.04*u);
      toastQuat.current.setFromEuler(new THREE.Euler(0.4 + (1-grip)*Math.sin(t*6)*0.45, -0.25, -grip*0.5));
      toastDeform.current.set(1-grip*0.18, 1+grip*0.22, 1);
      desiredCamPos.set(0.16 + branch*0.82, pos.y+1.65, pos.z+1.54);
      desiredCamLook.set(pos.x*0.75, pos.y-0.6, pos.z-0.7);
      desiredFov = 62 - grip*11;
      camLerpRate = 14;
      const proj = pos.clone().project(camera);
      onQteUpdate({visible:true, screenX:(proj.x+1)/2, screenY:(1-proj.y)/2, gripStrength:grip,
        prompt:held ? "抓住了，下滑变慢了" : "按住空格，抓住气管壁", softMode:true});
      if (u >= 1) onPhaseChange("bronchus_risk_end");
    } else if (cur === "bronchus_risk_end") {
      const pos = playerPos.current;
      pos.lerp(new THREE.Vector3(2.74,-21.1,-20.7), 1-Math.exp(-dt*1.75));
      desiredCamPos.set(1.3, pos.y+1.95, pos.z+1.86);
      desiredCamLook.copy(pos);
      desiredFov = 46 + 15*THREE.MathUtils.smoothstep(elapsed,0,3);
      toastDeform.current.lerp(new THREE.Vector3(1,1,1),0.1);
    }

    // Rate-limit map updates and avoid driving React while the map is hidden.
    miniMapThrottleRef.current += dt;
    if (!isPlate && cur !== "bronchus_risk_end" && miniMapThrottleRef.current > 0.08) {
      miniMapThrottleRef.current = 0;
      onMiniMapUpdate(
        worldToMiniMapSvg(
          playerPos.current.x,
          playerPos.current.y,
          playerPos.current.z,
          cur === "fork_entry"
        )
      );
    }

    // 7. Unrestricted 360-Degree Orbit Camera with Multi-Room Wall Anti-Clip Raycast!
    if (cur === "awake_roam") {
      const inMouth = playerPos.current.y > 4.2;
      const inEsoph = !inMouth && playerPos.current.z > 3.95 && playerPos.current.z <= 12.55;
      const distance = inMouth || inEsoph ? 1.89 : 2.25;
      const elevation = 0.33 - pitchRef.current;
      const anchor = playerPos.current.clone().add(new THREE.Vector3(0, 0.14, 0));
      const offset = new THREE.Vector3(
        Math.sin(yawRef.current) * Math.cos(elevation),
        Math.sin(elevation),
        Math.cos(yawRef.current) * Math.cos(elevation)
      ).multiplyScalar(distance);

      // Raycast against ALL connected chamber walls so walking smoothly through doorways never clips!
      const roomWalls: THREE.Object3D[] =
        inMouth
          ? [oralVaultRef.current, oralTongueRef.current, oralTeethRef.current].filter((m): m is THREE.Mesh => m !== null)
          : [hypopharynxRef.current, esophTunnelRef.current, stomachCavernRef.current, larynxMeshRef.current].filter(
              (m): m is THREE.Mesh => m !== null
            );

      if (roomWalls.length > 0) {
        const dir = offset.clone().normalize();
        const fullLen = offset.length();
        raycaster.set(anchor, dir);
        const hits = raycaster.intersectObjects(roomWalls, false);
        if (hits.length > 0 && hits[0].distance < fullLen + 0.28) {
          const safeLen = Math.max(0.22, hits[0].distance - 0.21);
          offset.copy(dir).multiplyScalar(safeLen);
        }
      }

      desiredCamPos.copy(anchor).add(offset);
      // Orbit around the toast, so that even the highest pitch keeps it in frame.
      desiredCamLook.copy(anchor);
      desiredCamLook.y += Math.min(0.11,offset.length()*0.08);
      desiredFov = 56;
      // Keep the inlet in view on approach; dragging the camera overrides this framing.
      if (!inMouth && !draggingRef.current && Math.abs(yawRef.current) < 0.08 &&
          playerPos.current.z < 4.05 && Math.abs(pitchRef.current+0.22)<0.12) {
        const blend = 1-THREE.MathUtils.smoothstep(playerPos.current.z,2.25,4.05);
        desiredCamPos.y += 0.8*blend;
        desiredCamLook.z -= 1.25*blend;
        desiredCamLook.y -= 0.26*blend;
      }
      camLerpRate = 10;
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
      const nearAirway = nearGlottis && !isPlate && cur !== "bronchus_risk_end";
      breathWispsRef.current.visible = nearAirway;
      if (nearAirway) {
        // Positive flow is inspiration, moving down through the vocal folds.
        const amp = breathSoundAmp;
        airflow.current -= dt*0.64*breathWave*amp;
        for (let i = 0; i < wispSeeds.length; i++) {
          const ws = wispSeeds[i];
          const travel = ((airflow.current + ws.offset) % 1 + 1) % 1;
          const wy = -2.6 + travel * 4.4;
          const funnel = 0.26 + Math.abs(wy + 0.9) * 0.16;
          const wx = Math.cos(ws.angle + t * 0.6) * ws.rad * funnel * 1.4;
          const wz = -0.62 + (wy < -0.9 ? (wy + 0.9) * 0.88 : 0) + Math.sin(ws.angle + t * 0.6) * ws.rad * funnel * 1.4;

          DUMMY.position.set(wx, wy, wz);
          DUMMY.quaternion.copy(camera.quaternion);
          const fade = Math.sin(travel * Math.PI) * Math.abs(breathWave) * amp;
          const s = ws.size * 3.4 * Math.sqrt(fade);
          DUMMY.scale.set(s, s * 2.6, 1);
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
    // Project the destination into the scene after the player has had time to explore.
    const marker = landmark.current;
    if (marker && guideTarget && cur === "awake_roam" && regionDwellClock.current > 5.5) {
      camera.updateMatrixWorld();
      const label = lastRegionRef.current === "mouth" ? "小舌头" :
        lastRegionRef.current === "stomach" ? "食管入口" :
        lastRegionRef.current === "esophagus" ? "咽喉" : "气道入口";
      const pt = guideTarget.clone();
      pt.y += 0.55;
      pt.project(camera);
      if (Math.abs(pt.z)<1 && Math.abs(pt.x)<0.78 && Math.abs(pt.y)<0.68) {
        marker.hidden = false;
        marker.style.left = (pt.x+1)*50+"%";
        marker.style.top = (1-pt.y)*50+"%";
        if (marker.textContent !== label) marker.textContent = label;
      }
    }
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
      <pointLight position={[1.1, -17.8, -17.6]} intensity={15} distance={14} decay={1.3} color="#93c5fd" />

      <pointLight ref={toastCarryLightRef} distance={3.2} intensity={1.15} color="#fde68a" />

      <primitive object={gltf.scene} />
      <ToastDetails hero={toastMeshRef} plate={plateMeshRef} mist={mistTex} paused={paused}
        braced={phase === "awake_cough" || phase === "anesthesia_slip" || phase === "trachea_roam"}/>

      <GastricFlow time={flowTime} player={playerPos} paused={paused} speech={speech}
        visible={phase !== "title_plate" && phase !== "fork_entry"}
        talking={phase === "awake_roam" || phase === "anesthesia_roam"} />

      <instancedMesh ref={breathWispsRef} frustumCulled={false} args={[undefined, undefined, wispSeeds.length]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={mistTex}
          color="#f1f5f9"
          transparent
          opacity={0.60}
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
      dpr={[1, 1.5]}
      camera={{ position: [-1.12, ORAL_Y + 0.52, ORAL_Z + 8.85], fov: 42, near: 0.08, far: 90 }}
      gl={{
        antialias: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 0.84,
        preserveDrawingBuffer: false
      }}
    >
      <React.Suspense fallback={null}>
        <JourneyScene {...props} />
      </React.Suspense>
      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={0.90} intensity={0.18} />
        <Vignette eskil={false} offset={0.22} darkness={0.40} />
      </EffectComposer>
    </Canvas>
  );
};

useGLTF.preload("/models/fasting_journey_v2.glb");
