import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import { SliceAudioEngine } from "./SliceAudioEngine";
import { MucosaShaderUniforms, upgradeToSubsurfaceMucosa } from "./mucosaShader";

export type SlicePhase =
  | "intro_glide"
  | "explore_awake"
  | "awake_qte_anticipation"
  | "awake_cough_hurricane"
  | "awake_recover"
  | "anesthesia_dusk"
  | "explore_anesthesia"
  | "anesthesia_silent_slip"
  | "tracheal_plunge"
  | "conclusion";

export interface DiegeticQTE {
  visible: boolean;
  screenX: number; // 0..1 normalized viewport X
  screenY: number; // 0..1 normalized viewport Y
  label: string;
  sublabel: string;
  urgency: "awake_brace" | "anesthesia_reach";
  gripStrength: number; // 0..1 feedback when player presses Space
}

export interface LarynxVerticalSliceProps {
  phase: SlicePhase;
  firstPerson: boolean;
  hideHud: boolean;
  audio: SliceAudioEngine;
  resetNonce: number;
  freezeElapsed?: number;
  onPhaseChange: (next: SlicePhase) => void;
  onQteUpdate: (qte: DiegeticQTE) => void;
  onCaptionChange: (caption: string | null) => void;
}

const MORSEL_RADIUS = 0.23;
const DUMMY = new THREE.Object3D();

/** Smooth 2D value noise for organic handheld camera breathing (never Math.random() jitter!) */
function organicSway(t: number, freq: number, seed: number): number {
  return (
    Math.sin(t * freq + seed) * 0.55 +
    Math.sin(t * freq * 2.13 + seed * 1.7) * 0.30 +
    Math.cos(t * freq * 3.47 + seed * 2.9) * 0.15
  );
}

/** Soft radial Gaussian mist sprite texture so airflow never looks like solid CG ovals */
function createSoftMistTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.32, "rgba(235, 246, 255, 0.42)");
    grad.addColorStop(0.70, "rgba(210, 232, 255, 0.08)");
    grad.addColorStop(1.0, "rgba(200, 225, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Animated Translucent Golden-Amber Reflux Fluid Surface filling Posterior UES & Twin Piriform Sinuses */
function PiriformRefluxFluid({ levelRef }: { levelRef: React.MutableRefObject<number> }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const MESH_Z = 1.25;
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(10.8, 8.8, 68, 56);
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
      // Wide exclusion envelope around the entire Larynx_Sanctuary vestibule so fluid ONLY pools outside in the Twin Piriform Sinuses & UES!
      const radialInner = Math.hypot(worldX / 2.46, (worldZ + 0.62) / 2.56);
      const innerCut = radialInner < 1.08 ? -(1.08 - radialInner) * 6.2 : 0;
      const ripple =
        Math.sin(worldX * 2.5 + t * 1.9) * 0.022 +
        Math.cos(worldZ * 2.9 - t * 1.6) * 0.022 +
        Math.sin((worldX + worldZ) * 4.2 + t * 2.6) * 0.010;
      pos.setY(i, ripple + innerCut);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    mesh.position.y = lv;
  });

  return (
    <mesh ref={meshRef} geometry={geo} position={[0, -1.95, MESH_Z]} visible={false} renderOrder={4}>
      <meshPhysicalMaterial
        color="#5e2908"
        emissive="#291002"
        emissiveIntensity={0.18}
        transparent
        opacity={0.56}
        roughness={0.06}
        metalness={0.02}
        clearcoat={1.0}
        clearcoatRoughness={0.06}
        depthWrite={false}
      />
    </mesh>
  );
}

function SliceWorld({
  phase,
  firstPerson,
  audio,
  resetNonce,
  freezeElapsed,
  onPhaseChange,
  onQteUpdate,
  onCaptionChange
}: LarynxVerticalSliceProps) {
  const gltf = useGLTF("/models/larynx_slice.glb");
  const { camera, scene, gl } = useThree();

  // Meshes & Morph Target Dictionary
  const larynxMeshRef = useRef<THREE.Mesh | null>(null);
  const vaultMeshRef = useRef<THREE.Mesh | null>(null);
  const morselMeshRef = useRef<THREE.Mesh | null>(null);
  const morphIdx = useRef<Record<string, number>>({});

  // Lights for dynamic warm-awake vs twilight-anesthesia lighting choreography
  const skyLightRef = useRef<THREE.PointLight>(null);
  const epiRimLightRef = useRef<THREE.PointLight>(null);
  const bowlLightRef = useRef<THREE.PointLight>(null);
  const fgLightRef = useRef<THREE.PointLight>(null);
  const tracheaUpperLightRef = useRef<THREE.PointLight>(null);
  const tracheaDeepLightRef = useRef<THREE.PointLight>(null);
  const morselLightRef = useRef<THREE.PointLight>(null);

  // Particle systems: Quiet Respiratory Wisps & Explosive Cough Vortex
  const breathWispsRef = useRef<THREE.InstancedMesh>(null);
  const coughVortexRef = useRef<THREE.InstancedMesh>(null);

  // Custom SSS Shader Uniforms
  const shaderUniforms = useMemo<MucosaShaderUniforms>(
    () => ({
      uTime: { value: 0 },
      uSubsurfaceColor: { value: new THREE.Color("#ff6b4a") },
      uSubsurfaceStrength: { value: 1.0 },
      uBioElectricPulse: { value: 0 },
      uAnesthesiaDesat: { value: 0 }
    }),
    []
  );

  // Player Physics, Soft-Body Deformation & Input
  const playerPos = useRef(new THREE.Vector3(-0.38, 0.72, 2.75));
  const playerVel = useRef(new THREE.Vector3(0, 0, 0));
  const morselQuat = useRef(new THREE.Quaternion());
  const morselDeform = useRef(new THREE.Vector3(1, 1, 1));
  const surfaceNormal = useRef(new THREE.Vector3(0, 1, 0));
  const groundedRef = useRef(true);

  // Unbroken One-Shot Camera State
  const camPosSmooth = useRef(new THREE.Vector3(0.0, 3.15, 4.85));
  const camLookSmooth = useRef(new THREE.Vector3(0.0, 0.35, -1.55));
  const camFovSmooth = useRef(48);
  const yawRef = useRef(0);
  const pitchRef = useRef(-0.34);
  const draggingRef = useRef(false);
  const keysRef = useRef<Set<string>>(new Set());

  // Director Timeline Clocks & Physiological Variables
  const phaseRef = useRef<SlicePhase>(phase);
  phaseRef.current = phase;
  const phaseClock = useRef(0);
  const anesthesiaBlend = useRef(0); // 0 = awake warm, 1 = deep anesthesia twilight
  const refluxFluidLevel = useRef(-1.95);
  const gripStrengthRef = useRef(0);
  const gripPressedInWindow = useRef(false);
  const vocalPassiveYield = useRef(0);
  const coughLaunchStart = useRef(new THREE.Vector3());
  const coughFired = useRef(false);

  // Raycaster for exact mucosal surface hugging
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const downVec = useMemo(() => new THREE.Vector3(0, -1, 0), []);

  const wispSeeds = useMemo(
    () =>
      Array.from({ length: 56 }, (_, i) => ({
        offset: i / 56,
        angle: i * 2.39996,
        rad: 0.14 + (i % 7) * 0.08,
        size: 0.035 + (i % 4) * 0.015
      })),
    []
  );

  const vortexSeeds = useMemo(
    () =>
      Array.from({ length: 150 }, (_, i) => ({
        offset: i / 150,
        angle: i * 1.91,
        rad: 0.15 + (i % 9) * 0.13,
        speed: 0.85 + (i % 5) * 0.16,
        size: 0.045 + (i % 5) * 0.022
      })),
    []
  );

  const mistTex = useMemo(() => createSoftMistTexture(), []);
  useEffect(() => () => mistTex.dispose(), [mistTex]);

  // Setup Blender GLB meshes, Morph Target indices & Custom Subsurface Mucosa Shaders
  useEffect(() => {
    let sharedNormalMap: THREE.Texture | null = null;
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name === "Larynx_Sanctuary" && obj.material instanceof THREE.MeshStandardMaterial) {
        sharedNormalMap = obj.material.normalMap;
      }
    });

    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.name === "Larynx_Sanctuary") {
          larynxMeshRef.current = obj;
          if (obj.morphTargetDictionary) {
            morphIdx.current = { ...obj.morphTargetDictionary };
          }
          if (obj.material instanceof THREE.MeshStandardMaterial) {
            obj.material = upgradeToSubsurfaceMucosa(obj.material, shaderUniforms, true);
          }
        } else if (obj.name === "Hypopharynx_Vault") {
          vaultMeshRef.current = obj;
          if (obj.material instanceof THREE.MeshStandardMaterial) {
            obj.material = upgradeToSubsurfaceMucosa(obj.material, shaderUniforms, false);
          }
        } else if (obj.name === "Food_Morsel_Hero") {
          morselMeshRef.current = obj;
          obj.material = new THREE.MeshPhysicalMaterial({
            color: "#c88632",
            emissive: "#3d1b05",
            emissiveIntensity: 0.12,
            roughness: 0.36,
            metalness: 0.0,
            normalMap: sharedNormalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            transmission: 0.24,
            thickness: 0.55,
            clearcoat: 0.58,
            clearcoatRoughness: 0.22
          });
        }
      }
    });
  }, [gltf, shaderUniforms]);

  // Reset full slice state on restart
  useEffect(() => {
    playerPos.current.set(-0.26, 0.70, 2.06);
    playerVel.current.set(0, 0, 0);
    yawRef.current = 0;
    pitchRef.current = -0.26;
    anesthesiaBlend.current = 0;
    refluxFluidLevel.current = -1.95;
    gripStrengthRef.current = 0;
    gripPressedInWindow.current = false;
    vocalPassiveYield.current = 0;
    coughFired.current = false;
    shaderUniforms.uBioElectricPulse.value = 0;
    shaderUniforms.uAnesthesiaDesat.value = 0;
    camPosSmooth.current.set(0.0, 2.68, 3.78);
    camLookSmooth.current.set(0.0, 0.56, -1.65);
    camFovSmooth.current = 53;
  }, [resetNonce, shaderUniforms]);

  // Phase entry narrative & audio triggers
  useEffect(() => {
    phaseClock.current = 0;

    if (phase === "intro_glide") {
      onQteUpdate({
        visible: false,
        screenX: 0.5,
        screenY: 0.5,
        label: "",
        sublabel: "",
        urgency: "awake_brace",
        gripStrength: 0
      });
      onCaptionChange(null);
    } else if (phase === "explore_awake") {
      onQteUpdate({
        visible: false,
        screenX: 0.5,
        screenY: 0.5,
        label: "",
        sublabel: "",
        urgency: "awake_brace",
        gripStrength: 0
      });
      onCaptionChange("你正停留在咽喉后方的环后区褶皱上。前方会厌高悬，下方梨白色的真声带正随呼吸节律开合。");
    } else if (phase === "awake_qte_anticipation") {
      gripStrengthRef.current = 0;
      gripPressedInWindow.current = false;
      coughFired.current = false;
      audio.playLarSnapAndRumble();
      onCaptionChange("触碰喉入口黏膜——声带瞬间咬合紧闭，声门下高压气流正在积聚！");
    } else if (phase === "awake_cough_hurricane") {
      coughLaunchStart.current.copy(playerPos.current);
      onQteUpdate({
        visible: false,
        screenX: 0.5,
        screenY: 0.5,
        label: "",
        sublabel: "",
        urgency: "awake_brace",
        gripStrength: 0
      });
      onCaptionChange(null);
    } else if (phase === "awake_recover") {
      onCaptionChange("清醒状态下，喉内收反射与剧烈呛咳将你吹回外侧的梨状隐窝安全沟谷。");
    } else if (phase === "anesthesia_dusk") {
      audio.playAnesthesiaDusk();
      onCaptionChange("全身麻醉开始起效……呼吸放缓，声带失去主动张力，后方食管裂隙悄然涌出反流液。");
    } else if (phase === "explore_anesthesia") {
      onCaptionChange("梨状隐窝已被反流液漫满。再次越过前方的杓间山鞍，看看同一道门户发生了什么。");
    } else if (phase === "anesthesia_silent_slip") {
      gripStrengthRef.current = 0;
      gripPressedInWindow.current = false;
      vocalPassiveYield.current = 0;
      onCaptionChange("越过同一道边界——没有闭锁，也没有呛咳，只有松弛静止的声带裂隙……");
    } else if (phase === "tracheal_plunge") {
      audio.playTrachealPlunge();
      onQteUpdate({
        visible: false,
        screenX: 0.5,
        screenY: 0.5,
        label: "",
        sublabel: "",
        urgency: "anesthesia_reach",
        gripStrength: 0
      });
      onCaptionChange("反流液裹挟着你穿过松弛的声门，坠入前有 C 形软骨环、后有纵纹膜壁的气管深处。");
    } else if (phase === "conclusion") {
      onCaptionChange(null);
    }
  }, [audio, onCaptionChange, onQteUpdate, phase]);

  // Keyboard & Pointer Input (WASD + Drag Orbit + Space Jump / Action-Anchor QTE)
  useEffect(() => {
    const dom = gl.domElement;

    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current.add(e.code);
      audio.init();

      if (e.code === "Space") {
        const cur = phaseRef.current;
        if (cur === "awake_qte_anticipation") {
          gripPressedInWindow.current = true;
          gripStrengthRef.current = Math.min(1, gripStrengthRef.current + 0.42);
          morselDeform.current.set(1.34, 0.54, 1.28); // Visibly flatten & dig into mucosal fold!
          camFovSmooth.current = Math.max(33, camFovSmooth.current - 1.8);
          audio.playMucosalGrip(false);
          return;
        }
        if (cur === "anesthesia_silent_slip") {
          gripPressedInWindow.current = true;
          gripStrengthRef.current = Math.min(1, gripStrengthRef.current + 0.55);
          vocalPassiveYield.current = 0.28; // Slack vocal fold passively yields limp without closing!
          morselDeform.current.set(1.26, 0.82, 0.88);
          audio.playMucosalGrip(true);
          return;
        }
        if (
          groundedRef.current &&
          (cur === "explore_awake" || cur === "anesthesia_dusk" || cur === "explore_anesthesia")
        ) {
          playerVel.current.y = 3.6;
          groundedRef.current = false;
          morselDeform.current.set(0.84, 1.28, 0.84);
          audio.playMucosalGrip(false);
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
      yawRef.current = THREE.MathUtils.clamp(yawRef.current - e.movementX * 0.0038, -1.35, 1.35);
      pitchRef.current = THREE.MathUtils.clamp(pitchRef.current - e.movementY * 0.0030, -0.72, 0.25);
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

    // Time-dilation factor during QTE anticipation peaks (Marvel's Spider-Man tactile window!)
    let timeScale = 1.0;
    if (cur === "awake_qte_anticipation" && phaseClock.current > 0.45 && phaseClock.current < 1.55) {
      timeScale = 0.42;
    } else if (cur === "anesthesia_silent_slip" && phaseClock.current > 0.35 && phaseClock.current < 1.75) {
      timeScale = 0.52;
    }
    const simDt = freezeElapsed !== undefined ? 0 : dt * timeScale;
    if (freezeElapsed !== undefined) {
      phaseClock.current = freezeElapsed;
    } else {
      phaseClock.current += dt;
    }
    const elapsed = phaseClock.current;

    shaderUniforms.uTime.value = t;

    // 1. Evolve Anesthesia World State & Lighting Atmosphere
    const isAnesth =
      cur === "anesthesia_dusk" ||
      cur === "explore_anesthesia" ||
      cur === "anesthesia_silent_slip" ||
      cur === "tracheal_plunge" ||
      cur === "conclusion";

    anesthesiaBlend.current = THREE.MathUtils.lerp(
      anesthesiaBlend.current,
      isAnesth ? 1 : 0,
      1 - Math.exp(-dt * (freezeElapsed !== undefined ? 10.0 : cur === "anesthesia_dusk" ? 0.38 : 1.2))
    );
    const anesth = anesthesiaBlend.current;
    shaderUniforms.uAnesthesiaDesat.value = anesth;

    // Smoothly transition fog & lights from warm living arterial rose to hushed twilight slate-indigo
    const bgCol = new THREE.Color("#17080b").lerp(new THREE.Color("#070b17"), anesth);
    scene.background = bgCol;
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(bgCol);
      scene.fog.density = THREE.MathUtils.lerp(0.032, 0.045, anesth);
    }

    if (skyLightRef.current) {
      skyLightRef.current.color.set("#ffdfc8").lerp(new THREE.Color("#8da5f2"), anesth);
      skyLightRef.current.intensity = THREE.MathUtils.lerp(27, 15.5, anesth);
    }
    if (epiRimLightRef.current) {
      epiRimLightRef.current.color.set("#ff9d6e").lerp(new THREE.Color("#647bc7"), anesth);
      epiRimLightRef.current.intensity = THREE.MathUtils.lerp(18, 9.0, anesth);
    }
    if (fgLightRef.current) {
      fgLightRef.current.color.set("#ffd4c4").lerp(new THREE.Color("#93a5e8"), anesth);
      fgLightRef.current.intensity = THREE.MathUtils.lerp(8.2, 5.8, anesth);
    }
    if (tracheaUpperLightRef.current) {
      tracheaUpperLightRef.current.color.set("#f1f5f9").lerp(new THREE.Color("#93c5fd"), anesth);
      tracheaUpperLightRef.current.intensity = THREE.MathUtils.lerp(9.5, 11.5, anesth);
    }
    if (tracheaDeepLightRef.current) {
      tracheaDeepLightRef.current.color.set("#cbd5e1").lerp(new THREE.Color("#60a5fa"), anesth);
      tracheaDeepLightRef.current.intensity = THREE.MathUtils.lerp(12.5, 16.0, anesth);
    }

    // 2. Piriform Sinus Amber Reflux Tidepool Rise under General Anesthesia
    const targetFluidY = isAnesth ? 0.30 + Math.sin(t * 1.1) * 0.03 : -1.95;
    refluxFluidLevel.current = THREE.MathUtils.lerp(
      refluxFluidLevel.current,
      targetFluidY,
      1 - Math.exp(-dt * (freezeElapsed !== undefined ? 10.0 : cur === "anesthesia_dusk" ? 0.48 : 2.5))
    );

    // 3. Seamless Physiological Morph Targets (Shape Keys on Larynx_Sanctuary)
    //    - Awake quiet breathing: vocal cords abduct on inhale (+breathWave), narrow gently on exhale!
    //    - Awake LAR trigger: snap airtight shut (`LAR_Seal = 1`), subglottic pressure domes (`Cough_Bulge`), then `Cough_Blast`!
    //    - General anesthesia: motionless paramedian slack V-gap (`Breath_Open ~ 0.14`, `LAR_Seal = 0`)!
    const breathWave = Math.sin(t * (2.05 - anesth * 0.95)); // +1 inhale, -1 exhale
    let targetBreathOpen = 0;
    let targetLarSeal = 0;
    let targetBulge = 0;
    let targetBlast = 0;
    let breathSoundAmp = 1.0;

    if (cur === "intro_glide" || cur === "explore_awake" || cur === "awake_recover") {
      targetBreathOpen = 0.24 + Math.max(0, breathWave) * 0.56;
      breathSoundAmp = 1.0;
    } else if (cur === "awake_qte_anticipation") {
      breathSoundAmp = 0.0; // Sudden inspiratory gasp cut-off!
      shaderUniforms.uBioElectricPulse.value = Math.max(0, 1.0 - elapsed / 0.85);
      // 0.0..0.28s: rapid LAR vocal cord snap! 0.35..1.85s: subglottic pressure bulge builds!
      targetLarSeal = THREE.MathUtils.smoothstep(elapsed, 0.06, 0.32);
      targetBulge =
        THREE.MathUtils.smoothstep(elapsed, 0.38, 1.65) +
        Math.sin(t * 28) * 0.08 * THREE.MathUtils.smoothstep(elapsed, 0.5, 1.6);
    } else if (cur === "awake_cough_hurricane") {
      breathSoundAmp = 0.0;
      shaderUniforms.uBioElectricPulse.value = 0;
      // If player gripped with Space, they resist on the trembling sealed rim for 0.38s before the blast tears open!
      const holdDelay = gripPressedInWindow.current ? 0.38 : 0.04;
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
    } else {
      // General Anesthesia states: motionless slack paramedian gap (plus subtle passive yield if morsel brushes cord!)
      vocalPassiveYield.current = THREE.MathUtils.lerp(vocalPassiveYield.current, 0, 1 - Math.exp(-dt * 3.5));
      targetBreathOpen = 0.15 + breathWave * 0.03 + vocalPassiveYield.current;
      targetLarSeal = 0.0;
      breathSoundAmp = 0.16;
    }

    audio.updateFrame(dt, breathWave, breathSoundAmp, anesth);

    const lMesh = larynxMeshRef.current;
    if (lMesh && lMesh.morphTargetInfluences) {
      const inf = lMesh.morphTargetInfluences;
      const d = morphIdx.current;
      const lerpRate = cur === "awake_qte_anticipation" || cur === "awake_cough_hurricane" ? 16 : 6;
      const a = 1 - Math.exp(-dt * lerpRate);
      if (d.Breath_Open !== undefined) inf[d.Breath_Open] = THREE.MathUtils.lerp(inf[d.Breath_Open], targetBreathOpen, a);
      if (d.LAR_Seal !== undefined) inf[d.LAR_Seal] = THREE.MathUtils.lerp(inf[d.LAR_Seal], targetLarSeal, a);
      if (d.Cough_Bulge !== undefined) inf[d.Cough_Bulge] = THREE.MathUtils.lerp(inf[d.Cough_Bulge], targetBulge, a);
      if (d.Cough_Blast !== undefined) inf[d.Cough_Blast] = THREE.MathUtils.lerp(inf[d.Cough_Blast], targetBlast, a);
    }

    // 4. Phase Choreography, Player Movement & Raycast Mucosal Surface Hugging
    gripStrengthRef.current = Math.max(0, gripStrengthRef.current - dt * 0.35);

    if (cur === "explore_awake" || cur === "anesthesia_dusk" || cur === "explore_anesthesia") {
      // Free tactile exploration across Postcricoid Ledge, Twin Piriform Valleys, and Interarytenoid Saddle!
      const k = keysRef.current;
      const fwd = new THREE.Vector3(-Math.sin(yawRef.current), 0, -Math.cos(yawRef.current));
      const rgt = new THREE.Vector3(Math.cos(yawRef.current), 0, -Math.sin(yawRef.current));
      const wish = new THREE.Vector3();
      if (k.has("KeyW") || k.has("ArrowUp")) wish.add(fwd);
      if (k.has("KeyS") || k.has("ArrowDown")) wish.sub(fwd);
      if (k.has("KeyD") || k.has("ArrowRight")) wish.add(rgt);
      if (k.has("KeyA") || k.has("ArrowLeft")) wish.sub(rgt);

      const maxSpd = 2.65;
      if (wish.lengthSq() > 0.001) {
        wish.normalize().multiplyScalar(maxSpd);
        playerVel.current.x = THREE.MathUtils.lerp(playerVel.current.x, wish.x, 1 - Math.exp(-simDt * 10));
        playerVel.current.z = THREE.MathUtils.lerp(playerVel.current.z, wish.z, 1 - Math.exp(-simDt * 10));
      } else if (
        (cur === "anesthesia_dusk" || cur === "explore_anesthesia") &&
        playerPos.current.y < refluxFluidLevel.current + 0.30
      ) {
        // Gentle buoyant spillover tide carries the floating morsel from the flooded Piriform Sinus over the Interarytenoid Saddle!
        const tideVx = THREE.MathUtils.clamp((0.0 - playerPos.current.x) * 0.62, -0.85, 0.85);
        const tideVz = THREE.MathUtils.clamp((1.10 - playerPos.current.z) * 0.68, -0.90, 0.55);
        playerVel.current.x = THREE.MathUtils.lerp(playerVel.current.x, tideVx, 1 - Math.exp(-simDt * 4.0));
        playerVel.current.z = THREE.MathUtils.lerp(playerVel.current.z, tideVz, 1 - Math.exp(-simDt * 4.0));
      } else {
        playerVel.current.x = THREE.MathUtils.lerp(playerVel.current.x, 0, 1 - Math.exp(-simDt * 8));
        playerVel.current.z = THREE.MathUtils.lerp(playerVel.current.z, 0, 1 - Math.exp(-simDt * 8));
      }

      playerVel.current.y -= 11.5 * simDt;
      playerPos.current.addScaledVector(playerVel.current, simDt);

      // Clamp outer pharyngeal amphitheater radius
      const outerR = Math.hypot(playerPos.current.x / 4.4, (playerPos.current.z - 0.6) / 3.9);
      if (outerR > 1.0) {
        playerPos.current.x /= outerR;
        playerPos.current.z = 0.6 + (playerPos.current.z - 0.6) / outerR;
      }
      playerPos.current.z = THREE.MathUtils.clamp(playerPos.current.z, -1.6, 3.85);

      // Raycast straight down onto actual sculpted mucosal mesh!
      const targets: THREE.Object3D[] = [];
      if (larynxMeshRef.current) targets.push(larynxMeshRef.current);
      if (vaultMeshRef.current) targets.push(vaultMeshRef.current);

      const craterRadial = Math.hypot(playerPos.current.x / 1.48, (playerPos.current.z + 0.55) / 1.78);
      if (targets.length > 0 && craterRadial > 0.78) {
        raycaster.set(
          new THREE.Vector3(playerPos.current.x, playerPos.current.y + 1.8, playerPos.current.z),
          downVec
        );
        const hits = raycaster.intersectObjects(targets, false);
        const validHit = hits.find((h) => h.point.y > -2.4 && h.point.y < 2.8);
        if (validHit) {
          let floorY = validHit.point.y + MORSEL_RADIUS * 0.88;
          // Float buoyantly on rising amber reflux tidepool under anesthesia!
          if (isAnesth && refluxFluidLevel.current + 0.14 > floorY) {
            floorY = refluxFluidLevel.current + 0.14;
          }
          if (playerPos.current.y <= floorY + 0.05) {
            playerPos.current.y = THREE.MathUtils.lerp(playerPos.current.y, floorY, 0.55);
            if (playerVel.current.y < 0) playerVel.current.y = 0;
            groundedRef.current = true;
            if (validHit.face) {
              surfaceNormal.current.lerp(validHit.face.normal, 0.25).normalize();
            }
          }
        }
      }

      // Check Laryngeal Inlet Rim Threshold (`craterRadial < 1.06 && Z < 1.68 && |X| < 1.38`)!
      const crossedRim = craterRadial < 1.06 && playerPos.current.z < 1.68 && Math.abs(playerPos.current.x) < 1.38;
      if (crossedRim) {
        if (cur === "explore_awake") {
          onPhaseChange("awake_qte_anticipation");
        } else if (cur === "explore_anesthesia" || (cur === "anesthesia_dusk" && elapsed > 4.5)) {
          onPhaseChange("anesthesia_silent_slip");
        }
      }

      if (cur === "anesthesia_dusk" && elapsed > 7.5) {
        onPhaseChange("explore_anesthesia");
      }
    } else if (cur === "awake_qte_anticipation") {
      // Morsel trembles right on the sensitive interarytenoid rim above the snapping vocal cords!
      const rimTarget = new THREE.Vector3(
        THREE.MathUtils.clamp(playerPos.current.x, -0.35, 0.35),
        0.34 - gripStrengthRef.current * 0.08,
        1.32
      );
      playerPos.current.lerp(rimTarget, 1 - Math.exp(-dt * 8));
      playerPos.current.x += Math.sin(t * 42) * 0.008 * THREE.MathUtils.smoothstep(elapsed, 0.4, 1.6);

      // Project morsel 3D position to screen for world-anchored diegetic QTE halo!
      const proj = playerPos.current.clone().project(camera);
      onQteUpdate({
        visible: elapsed > 0.22 && elapsed < 1.78,
        screenX: (proj.x + 1) * 0.5,
        screenY: (1 - proj.y) * 0.5,
        label: "SPACE",
        sublabel: gripPressedInWindow.current ? "正在死死扒住黏膜褶皱！" : "按下 [Space] 扒紧黏膜抵御冲击",
        urgency: "awake_brace",
        gripStrength: gripStrengthRef.current
      });

      if (elapsed >= 1.85) {
        onPhaseChange("awake_cough_hurricane");
      }
    } else if (cur === "awake_cough_hurricane") {
      const holdDelay = gripPressedInWindow.current ? 0.38 : 0.04;
      if (elapsed < holdDelay) {
        // Heroic brief struggle against rising wind shear!
        morselDeform.current.set(0.80, 0.72, 1.48);
        playerPos.current.x += Math.sin(t * 58) * 0.018;
      } else {
        // Parabolic airborne tumble arc out of the laryngeal crater into the Left Piriform Sinus Trough (-2.55, -0.25, +2.35)!
        const airT = THREE.MathUtils.clamp((elapsed - holdDelay) / 1.55, 0, 1);
        const start = coughLaunchStart.current;
        const dest = new THREE.Vector3(-2.45, -0.18, 2.42);
        const p = new THREE.Vector3().lerpVectors(start, dest, THREE.MathUtils.smoothstep(airT, 0, 1));
        p.y += Math.sin(airT * Math.PI) * 2.35; // High dramatic expulsion arc under the epiglottis!
        playerPos.current.copy(p);

        // End-over-end aerodynamic tumble!
        morselQuat.current.setFromEuler(new THREE.Euler(airT * 9.5, airT * 5.2, airT * 7.1));
        if (airT > 0.92) {
          morselDeform.current.set(1.26, 0.68, 1.22); // Soft landing squish!
        }
      }

      if (elapsed >= 2.05) {
        onPhaseChange("awake_recover");
      }
    } else if (cur === "awake_recover") {
      // Settle in lateral piriform trough, then seamlessly transition world into General Anesthesia!
      morselQuat.current.slerp(new THREE.Quaternion(), 1 - Math.exp(-dt * 6));
      if (elapsed >= 3.2) {
        onPhaseChange("anesthesia_dusk");
      }
    } else if (cur === "anesthesia_silent_slip") {
      // Slow, eerie viscous slide over the unmoving laryngeal rim down toward the slack pearlescent vocal cords!
      const u = THREE.MathUtils.clamp(elapsed / 2.25, 0, 1);
      const reachLateral = gripPressedInWindow.current ? -0.32 * Math.sin(u * Math.PI) : 0;
      const slipX = THREE.MathUtils.lerp(playerPos.current.x, -0.08 + reachLateral, 1 - Math.exp(-dt * 4));
      const slipY = THREE.MathUtils.lerp(0.32, -0.78, u * u);
      const slipZ = THREE.MathUtils.lerp(1.32, -0.45, THREE.MathUtils.smoothstep(u, 0, 1));
      playerPos.current.set(slipX, slipY, slipZ);

      const proj = playerPos.current.clone().project(camera);
      onQteUpdate({
        visible: elapsed > 0.25 && elapsed < 1.95,
        screenX: (proj.x + 1) * 0.5,
        screenY: (1 - proj.y) * 0.5,
        label: "SPACE",
        sublabel: gripPressedInWindow.current ? "声带绵软退让，毫无闭合反应…" : "按 [Space] 尝试扒住声带边缘",
        urgency: "anesthesia_reach",
        gripStrength: gripStrengthRef.current
      });

      if (elapsed >= 2.25) {
        onPhaseChange("tracheal_plunge");
      }
    } else if (cur === "tracheal_plunge") {
      // Unbroken vertical-oblique plunge right down the C-ringed Tracheal Cathedral!
      const u = THREE.MathUtils.clamp(elapsed / 4.8, 0, 1);
      const easeU = u * u * (3 - 2 * u);
      const trY = -0.82 - easeU * 8.6;
      const trZ = -0.48 - easeU * 8.15;
      const trX = Math.sin(u * Math.PI * 2.0) * 0.22;
      playerPos.current.set(trX, trY, trZ);
      morselQuat.current.setFromEuler(new THREE.Euler(u * 4.2, u * 2.6, u * 1.8));

      if (elapsed >= 5.0) {
        onPhaseChange("conclusion");
      }
    }

    // 5. Update Hero Food Morsel Transform & Soft-Body Elastic Recovery
    morselDeform.current.lerp(new THREE.Vector3(1.12, 0.84, 1.03), 1 - Math.exp(-dt * 7.5));
    if (morselMeshRef.current) {
      morselMeshRef.current.visible = !firstPerson;
      morselMeshRef.current.position.copy(playerPos.current);
      morselMeshRef.current.quaternion.copy(morselQuat.current);
      const spd = Math.hypot(playerVel.current.x, playerVel.current.z);
      const rollSquash = 1 - Math.min(0.12, spd * 0.035) * Math.sin(t * 11);
      morselMeshRef.current.scale.set(
        morselDeform.current.x / Math.sqrt(rollSquash),
        morselDeform.current.y * rollSquash,
        morselDeform.current.z / Math.sqrt(rollSquash)
      );
    }

    if (morselLightRef.current) {
      morselLightRef.current.position.set(
        playerPos.current.x,
        playerPos.current.y + 0.38,
        playerPos.current.z + 0.12
      );
    }

    // 6. Update Soft Gaussian Mist Respiratory Vapor (confined deep inside glottis!) & Cough Vortex
    if (breathWispsRef.current) {
      const showWisps = cur !== "awake_cough_hurricane" && cur !== "awake_qte_anticipation";
      breathWispsRef.current.visible = showWisps;
      if (showWisps) {
        const amp = isAnesth ? 0.16 : 1.0;
        for (let i = 0; i < wispSeeds.length; i++) {
          const ws = wispSeeds[i];
          const dir = breathWave >= 0 ? -1 : 1;
          const travel = ((t * 0.38 * amp * dir + ws.offset) % 1 + 1) % 1;
          // Keep breath vapor strictly at or below vocal cords (-2.6 .. -0.35) so it never floats as dots over the epiglottis!
          const wy = -2.6 + travel * 2.25;
          const funnel = 0.26 + Math.abs(wy + 0.9) * 0.16;
          const wx = Math.cos(ws.angle + t * 0.6) * ws.rad * funnel * 1.4;
          const wz = -0.62 + (wy < -0.9 ? (wy + 0.9) * 0.88 : 0) + Math.sin(ws.angle + t * 0.6) * ws.rad * funnel * 1.4;

          DUMMY.position.set(wx, wy, wz);
          DUMMY.quaternion.copy(camera.quaternion);
          const fade = Math.sin(travel * Math.PI) * Math.abs(breathWave) * amp;
          const s = ws.size * 6.5 * fade;
          DUMMY.scale.set(s, s * 1.6, 1);
          DUMMY.updateMatrix();
          breathWispsRef.current.setMatrixAt(i, DUMMY.matrix);
        }
        breathWispsRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    if (coughVortexRef.current) {
      const activeCough = cur === "awake_cough_hurricane" && coughFired.current;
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
          const s = vs.size * 8.5 * Math.sin(p * Math.PI);
          DUMMY.scale.set(s * 0.8, s * 2.2, 1);
          DUMMY.updateMatrix();
          coughVortexRef.current.setMatrixAt(i, DUMMY.matrix);
        }
        coughVortexRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 7. UNBROKEN ONE-SHOT CAMERA DIRECTOR (God of War continuous rig handoff!)
    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    let desiredFov = 52;
    let camRigLerp = 5.5;

    if (cur === "intro_glide") {
      // Sweeping monumental cathedral establishing shot framing FULL rounded Epiglottis Leaf Crown + Vocal Cords + Foreground Morsel!
      const swayX = Math.sin(t * 0.26) * 0.48;
      desiredPos.set(swayX, 2.68 + Math.sin(t * 0.38) * 0.12, 3.78);
      desiredLook.set(0.0, 0.58, -1.65);
      desiredFov = 53;
      camRigLerp = 3.2;
    } else if (cur === "explore_awake" || cur === "anesthesia_dusk" || cur === "explore_anesthesia") {
      if (firstPerson) {
        desiredPos.copy(playerPos.current).add(new THREE.Vector3(0, 0.22, 0));
        desiredLook.set(
          desiredPos.x - Math.sin(yawRef.current) * 3.0,
          desiredPos.y + Math.sin(pitchRef.current) * 3.0,
          desiredPos.z - Math.cos(yawRef.current) * 3.0
        );
        desiredFov = 58;
        camRigLerp = 14.0;
      } else {
        // Low-angle monumental over-the-shoulder follow rig framing BOTH tiny morsel AND complete Epiglottis petal + Vocal Cords!
        const camDist = 1.68;
        const camLift = 1.72 - pitchRef.current * 1.15;
        desiredPos.set(
          THREE.MathUtils.clamp(playerPos.current.x * 0.62 + Math.sin(yawRef.current) * camDist, -3.4, 3.4),
          playerPos.current.y + camLift,
          Math.min(3.84, playerPos.current.z + Math.cos(yawRef.current) * camDist)
        );
        desiredLook.set(
          playerPos.current.x * 0.32 - Math.sin(yawRef.current) * 2.0,
          0.56 + pitchRef.current * 1.25,
          -1.58
        );
        desiredFov = 52;
        camRigLerp = 6.8;
      }
    } else if (cur === "awake_qte_anticipation") {
      // Intimate tense push-in over morsel's shoulder onto the snapping pearlescent vocal cords!
      const tension = THREE.MathUtils.clamp(elapsed / 1.75, 0, 1);
      desiredPos.set(
        playerPos.current.x * 0.75 + 0.16,
        playerPos.current.y + 1.32 - tension * 0.32,
        Math.min(3.65, playerPos.current.z + 1.55 - tension * 0.30)
      );
      desiredLook.set(0.0, -0.62, -0.68);
      desiredFov = 46 - tension * 7.0; // Dolly-zoom compression!
      camRigLerp = 7.5;
    } else if (cur === "awake_cough_hurricane") {
      // Dynamic tracking pan following the morsel's airborne expulsion arc across the cavern!
      desiredPos.set(
        THREE.MathUtils.clamp(playerPos.current.x * 0.45 + 0.55, -3.3, 3.3),
        Math.max(1.85, playerPos.current.y + 1.10),
        Math.min(3.84, playerPos.current.z + 1.75)
      );
      desiredLook.copy(playerPos.current).lerp(new THREE.Vector3(0, 0.35, -0.8), 0.38);
      desiredFov = 57;
      camRigLerp = 8.5;
    } else if (cur === "awake_recover") {
      desiredPos.set(
        THREE.MathUtils.clamp(playerPos.current.x * 0.62, -3.2, 3.2),
        playerPos.current.y + 1.85,
        Math.min(3.84, playerPos.current.z + 1.65)
      );
      desiredLook.set(-0.35, 0.42, -1.25);
      desiredFov = 52;
      camRigLerp = 4.5;
    } else if (cur === "anesthesia_silent_slip") {
      // Haunting steep top-down-oblique glide following morsel over the brink toward the motionless vocal cords & C-rings!
      const u = THREE.MathUtils.clamp(elapsed / 2.25, 0, 1);
      desiredPos.set(
        playerPos.current.x * 0.5,
        2.35 - u * 1.15,
        3.15 - u * 1.85
      );
      desiredLook.set(0.0, -1.35 - u * 1.6, -1.35 - u * 1.8);
      desiredFov = 46;
      camRigLerp = 6.0;
    } else if (cur === "tracheal_plunge" || cur === "conclusion") {
      // Unbroken dive straight through the open V-shaped True Vocal Cords into the C-ringed Tracheal Cathedral!
      desiredPos.set(
        playerPos.current.x * 0.4,
        playerPos.current.y + 1.65,
        playerPos.current.z + 1.72
      );
      desiredLook.set(0.0, playerPos.current.y - 2.8, playerPos.current.z - 2.9);
      desiredFov = 50;
      camRigLerp = 6.5;
    }

    // Organic handheld breathing micro-sway + visceral low-frequency cough buffeting
    const windBuffet =
      cur === "awake_cough_hurricane" && coughFired.current
        ? Math.exp(-(elapsed - 0.1) * 1.8) * 0.20
        : cur === "awake_qte_anticipation"
        ? THREE.MathUtils.smoothstep(elapsed, 0.4, 1.7) * 0.032
        : 0.010;

    desiredPos.x += organicSway(t, 1.4, 1.1) * windBuffet * 2.0;
    desiredPos.y += organicSway(t, 1.8, 3.7) * windBuffet * 2.0;
    desiredPos.z = Math.min(3.86, desiredPos.z);

    const aCam = 1 - Math.exp(-dt * camRigLerp);
    camPosSmooth.current.lerp(desiredPos, aCam);
    camLookSmooth.current.lerp(desiredLook, aCam);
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
      <fogExp2 attach="fog" args={["#17080b", 0.032]} />

      {/* 6-Point Subsurface & Natural Endoluminal Cinema Lighting */}
      <ambientLight intensity={0.28} color="#eec4bc" />
      <hemisphereLight args={["#ffd9c8", "#230d12", 0.46]} />
      <pointLight ref={skyLightRef} position={[0, 7.2, -0.8]} intensity={27} distance={22} decay={1.55} color="#ffdfc8" />
      <pointLight ref={epiRimLightRef} position={[0, 4.4, -3.6]} intensity={18} distance={14} decay={1.6} color="#ff9d6e" />
      <pointLight ref={bowlLightRef} position={[0, 1.45, 0.25]} intensity={6.5} distance={9} decay={1.6} color="#ffe4dc" />
      <pointLight ref={fgLightRef} position={[0, 4.5, 3.6]} intensity={8.2} distance={15} decay={1.5} color="#ffd4c4" />

      {/* Natural Pale-Ivory / Moonlit Subglottic Tracheal Cathedral Lights illuminating the 14 C-shaped Cartilage Rings */}
      <pointLight ref={tracheaUpperLightRef} position={[0, -3.1, -2.6]} intensity={9.5} distance={11} decay={1.4} color="#f1f5f9" />
      <pointLight ref={tracheaDeepLightRef} position={[0, -7.8, -7.4]} intensity={12.5} distance={16} decay={1.3} color="#cbd5e1" />

      {/* Subtle warm contact fill around the textured golden food morsel */}
      <pointLight ref={morselLightRef} distance={2.6} intensity={0.55} color="#f59e0b" />

      {/* Unified Seamless Blender Anatomical Mesh + Morph Targets */}
      <primitive object={gltf.scene} />

      {/* Rising Translucent Golden-Amber Reflux Tidepool in Piriform Sinuses during General Anesthesia */}
      <PiriformRefluxFluid levelRef={refluxFluidLevel} />

      {/* Delicate Soft-Mist Glottic Respiratory Vapor */}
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

      {/* Supersonic Awake Cough Hurricane Mist Vortex */}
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
    </>
  );
}

export const LarynxVerticalSlice: React.FC<LarynxVerticalSliceProps> = (props) => {
  return (
    <Canvas
      className="slice-canvas"
      dpr={[1, 2]}
      camera={{ position: [0.0, 2.68, 3.78], fov: 53, near: 0.08, far: 80 }}
      gl={{
        antialias: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.05,
        preserveDrawingBuffer: true
      }}
    >
      <React.Suspense fallback={null}>
        <SliceWorld {...props} />
      </React.Suspense>
      <EffectComposer>
        <Bloom mipmapBlur luminanceThreshold={0.88} intensity={0.22} />
        <Vignette eskil={false} offset={0.20} darkness={0.44} />
      </EffectComposer>
    </Canvas>
  );
};

useGLTF.preload("/models/larynx_slice.glb");
