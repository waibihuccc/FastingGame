import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

interface Props {
  hero: React.MutableRefObject<THREE.Mesh | null>;
  plate: React.MutableRefObject<THREE.Mesh | null>;
  mist: THREE.CanvasTexture;
  braced: boolean;
  paused: boolean;
}

// Keep facial features in the local coordinate system of the GLB slice.
export function ToastDetails({hero, plate, mist, braced, paused}: Props) {
  const face = useRef<THREE.Group>(null);
  const eyes = useRef<THREE.Group>(null);
  const crumbs = useRef<THREE.InstancedMesh>(null);
  const table = useRef<THREE.Group>(null);
  useEffect(()=>{
    if (!crumbs.current) return;
    const model = new THREE.Object3D();
    for(let i=0;i<64;i++) {
      const angle = i*2.39996;
      const radius = 0.28 + (i%17)*0.047;
      const size = 0.004 + 0.0013*(i%10);
      model.position.set(0.15+Math.cos(angle)*radius,6.132+size*0.48,13.85+Math.sin(angle)*radius*0.67);
      model.rotation.set(i*0.78,i*0.37,0.2*i);
      model.scale.set(size*1.4,size*0.63,size);
      model.updateMatrix();
      crumbs.current.setMatrixAt(i,model.matrix);
      crumbs.current.setColorAt(i,new THREE.Color(i%2?"#bb6b29":"#dca551"));
    }
    crumbs.current.instanceMatrix.needsUpdate = true;
  },[]);
  useFrame(({clock})=>{
    if (paused || !face.current || !hero.current || !eyes.current || !table.current) return;
    face.current.position.copy(hero.current.position);
    face.current.quaternion.copy(hero.current.quaternion);
    face.current.scale.copy(hero.current.scale);
    eyes.current.scale.y = braced ? 0.22 : (clock.elapsedTime % 4.3 < 0.14 ? 0.1 : 1);
    table.current.visible = !!plate.current?.visible;
  });
  return <>
    <group ref={face}>
      <group ref={eyes} position={[0,0.017,0.107]}>
        {[-1,1].map(i=><group key={i} position={[i*0.063,0,0]}>
          <mesh scale={[0.015,0.022,0.009]}><sphereGeometry args={[1,16,12]}/><meshBasicMaterial color="#371d16"/></mesh>
          <mesh position={[-0.004,0.007,0.009]}><sphereGeometry args={[0.0045,10,8]}/><meshBasicMaterial color="#fff0d7"/></mesh>
        </group>)}
      </group>
      {[-1,1].map(i=><mesh key={i} position={[i*0.09,-0.021,0.107]} scale={[0.025,0.012,0.003]}>
        <sphereGeometry args={[1,16,8]}/><meshBasicMaterial transparent opacity={0.77} color="#da6745"/>
      </mesh>)}
      <mesh position={[0,-0.014,0.11]} rotation={[0,0,Math.PI*1.12]}>
        <torusGeometry args={[0.022,0.0045,8,24,Math.PI*0.76]}/><meshBasicMaterial color="#522015"/>
      </mesh>
    </group>
    <group ref={table}>
      <mesh position={[0.14,6.135,13.85]} rotation={[-Math.PI/2,0,0]}>
        <planeGeometry args={[1,0.63]}/><meshBasicMaterial map={mist} color="#210b06" transparent opacity={0.93} depthWrite={false}/>
      </mesh>
      <instancedMesh ref={crumbs} args={[undefined,undefined,64]} frustumCulled={false}>
        <dodecahedronGeometry args={[1,0]}/><meshStandardMaterial roughness={0.84}/>
      </instancedMesh>
    </group>
  </>;
}
