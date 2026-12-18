import * as THREE from "three";

export interface MucosaShaderUniforms {
  uTime: { value: number };
  uSubsurfaceColor: { value: THREE.Color };
  uSubsurfaceStrength: { value: number };
  uBioElectricPulse: { value: number }; // 0..1 sensory nerve ripple across laryngeal rim
  uAnesthesiaDesat: { value: number };  // 0..1 gentle cooling of mucosal warmth during general anesthesia
}

/**
 * Upgrades Blender's exported MeshStandardMaterial into a clean Real-Time Subsurface Scattering (SSS)
 * & Bio-Responsive Mucosal Shader via Three.js `onBeforeCompile` across all anatomical zones.
 */
export function upgradeToSubsurfaceMucosa(
  mat: THREE.MeshStandardMaterial,
  uniforms: MucosaShaderUniforms,
  doubleSided = false
): THREE.MeshStandardMaterial {
  const upgraded = mat.clone();
  upgraded.roughness = Math.max(0.32, mat.roughness || 0.38);
  upgraded.metalness = 0.01;
  upgraded.side = doubleSided ? THREE.DoubleSide : THREE.FrontSide;

  upgraded.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSubsurfaceColor = uniforms.uSubsurfaceColor;
    shader.uniforms.uSubsurfaceStrength = uniforms.uSubsurfaceStrength;
    shader.uniforms.uBioElectricPulse = uniforms.uBioElectricPulse;
    shader.uniforms.uAnesthesiaDesat = uniforms.uAnesthesiaDesat;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
         varying vec3 vWorldPosSSS;`
      )
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
         vWorldPosSSS = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
         uniform float uTime;
         uniform vec3 uSubsurfaceColor;
         uniform float uSubsurfaceStrength;
         uniform float uBioElectricPulse;
         uniform float uAnesthesiaDesat;
         varying vec3 vWorldPosSSS;`
      )
      .replace(
        "#include <dithering_fragment>",
        `
         // 1. Clean Zone-Independent Subsurface Translucency & Rim Back-Scattering
         vec3 viewDirW = normalize(cameraPosition - vWorldPosSSS);
         vec3 keyDir = normalize(vec3(0.0, 0.85, -0.45));
         float backTransmit = pow( clamp( dot(viewDirW, -keyDir) * 0.5 + 0.5, 0.0, 1.0 ), 2.5 );
         float fresnelRim = pow( 1.0 - abs(dot(normal, viewDirW)), 2.3 );

         vec3 sssGlow = uSubsurfaceColor * (backTransmit * 0.24 + fresnelRim * 0.18) * uSubsurfaceStrength;
         gl_FragColor.rgb += sssGlow * (1.0 - uAnesthesiaDesat * 0.55);

         // 2. Subtle Anesthesia Mucosal Tone Cooling
         if (uAnesthesiaDesat > 0.001) {
           float luma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
           vec3 coolTint = mix(gl_FragColor.rgb, vec3(luma * 0.86, luma * 0.88, luma * 1.15), 0.34);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, coolTint, uAnesthesiaDesat);
         }

         // 3. Sensory Nerve Trigger Shiver around Laryngeal Inlet (World Y ~ 0)
         if (uBioElectricPulse > 0.001 && abs(vWorldPosSSS.y) < 8.0) {
           float distFromRim = length(vWorldPosSSS - vec3(0.0, 0.25, 1.35));
           float waveRadius = (1.0 - uBioElectricPulse) * 4.4;
           float ring = exp( -pow((distFromRim - waveRadius) / 0.30, 2.0) ) * uBioElectricPulse;
           gl_FragColor.rgb += vec3(1.0, 0.88, 0.72) * ring * 0.42;
         }

         #include <dithering_fragment>
        `
      );
  };

  upgraded.needsUpdate = true;
  return upgraded;
}
