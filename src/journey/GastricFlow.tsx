import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const smooth = THREE.MathUtils.smoothstep;

// The moving wave front travels from the stomach to the throat. Its trailing
// surface supports both the player and the morsels, including at the junction.
export function surfaceHeight(x: number, z: number, time: number, clock: number) {
  const arrival = Math.max(0, (16 - z) / 3.25);
  const rise = smooth(time - arrival, 1.55, 3.75);
  const crest = Math.sin(Math.PI * rise) * 0.13;
  const pool = THREE.MathUtils.lerp(-2.2, -0.65, smooth(z, 11, 13.7));
  const wave = 0.036 * Math.sin(3*z + 3.6*clock + x) + 0.024 * Math.cos(4*x + clock*2.5);
  return THREE.MathUtils.lerp(pool, 0.32 + 0.06*smooth(z, 4, 17), rise) + crest + wave;
}

const seeds = Array.from({length: 44}, (_,i) => {
  const a = i * 2.39996;
  const r = Math.sqrt((i+1)/44);
  return {
    x: i === 0 ? -1.12 : -0.23 + Math.cos(a)*2.75*r,
    z: i === 0 ? 15.72 : 17.83 + Math.sin(a)*4.1*r,
    size: i === 0 ? 0.235 : 0.074 + (i*7 % 13)*0.011,
    speed: i === 0 ? 2.94 : 2.26 + 0.06*(i%9)
  };
});
const colors = ["#a9bd58", "#ed9b42", "#ffdaa0", "#c47231", "#a0ac50"];

interface Props {
  time: React.MutableRefObject<number>;
  player: React.MutableRefObject<THREE.Vector3>;
  speech: React.RefObject<HTMLDivElement>;
  paused: boolean;
  visible: boolean;
  talking: boolean;
}

export function GastricFlow({time, player, speech, paused, visible, talking}: Props) {
  const bits = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => {
    const grid = new THREE.PlaneGeometry(2, 20.7, 48, 104);
    grid.rotateX(-Math.PI/2);
    grid.translate(0,0,12.35);
    const v = grid.attributes.position;
    for (let i=0; i<v.count; i++) {
      const z = v.getZ(i);
      const width = 1.52 + 2.28*smooth(z,12.4,16.5) + 2.38*(1-smooth(z,2.5,4.1));
      const x = width*v.getX(i) + 0.88*smooth(z,18,22);
      v.setX(i, x);
      // End the liquid mesh on the pharyngeal side. There is no liquid plane below the cords.
      v.setZ(i, z - 0.9 * smooth(Math.abs(x),0.6,2.65) * (1-smooth(z,2,4)));
    }
    return grid;
  }, []);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const bubblePoint = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const mesh = bits.current;
    if (mesh) seeds.forEach((_,i) => mesh.setColorAt(i, new THREE.Color(colors[i%5])));
    return () => geo.dispose();
  }, [geo]);
  useFrame(({clock, camera}) => {
    const bubble = speech.current;
    if (bubble) bubble.hidden = true;
    if (!visible || paused || !bits.current) return;
    const t = clock.elapsedTime, u = time.current;
    const v = geo.attributes.position;
    for (let i=0; i<v.count; i++) {
      const x = v.getX(i), z = v.getZ(i);
      const bank = 2 - 0.9*smooth(Math.abs(x),0.6,2.65);
      v.setY(i, surfaceHeight(x,z,u,t) - 0.18*(1-smooth(z,bank,bank+0.16)));
    }
    v.needsUpdate = true;
    geo.computeVertexNormals();
    seeds.forEach(({x,z,size,speed},i) => {
      const travel = i%4 === 3 ? 0 : Math.max(0,u-3.1-(i%5)*0.21) * speed;
      const bank = 2.25 + (i%7)*0.27;
      const settle = smooth(travel,z-bank-1.6,z-bank);
      const pz = Math.max(bank,z-travel) + settle*0.05*Math.sin(t+i);
      const lane = (i%2 ? 1 : -1)*(0.76+0.19*(i%4));
      const px = THREE.MathUtils.lerp(x*(1-0.72*smooth(travel,0,3)),lane,settle) + 0.08*Math.sin(t*1.65+i);
      const py = surfaceHeight(px,pz,u,t) + size*0.4;
      dummy.position.set(px,py,pz);
      dummy.rotation.set(0.16*Math.sin(t+i)+Math.min(z-bank,travel)*0.6,i*0.5,0.21*Math.sin(t*2+i));
      const scale = size * (1 - settle*(i%3 === 0 ? 0 : 0.65));
      dummy.scale.set(scale*(i%5===2?1.7:1),scale*(i%5===1?0.56:1),scale);
      dummy.updateMatrix();
      bits.current!.setMatrixAt(i,dummy.matrix);
      if (i!==0 || !bubble || !talking || player.current.y>3 || player.current.distanceTo(dummy.position)>4 || u>4.8) return;
      bubblePoint.copy(dummy.position);
      bubblePoint.y += 0.35;
      bubblePoint.project(camera);
      if (Math.abs(bubblePoint.x)>0.72 || Math.abs(bubblePoint.y)>0.65 || Math.abs(bubblePoint.z)>1) return;
      bubble.hidden = false;
      bubble.style.left = (bubblePoint.x+1)*50+"%";
      bubble.style.top = (1-bubblePoint.y)*50+"%";
      const msg = u>2.4 ? "咦？我们在往回漂！" : u>0 ? "怎么晃起来了？" : "嘿，新来的！我还没消化呢。";
      if (bubble.textContent !== msg) bubble.textContent = msg;
    });
    bits.current.instanceMatrix.needsUpdate = true;
  });
  return <group visible={visible}>
    <mesh geometry={geo} renderOrder={3} frustumCulled={false}>
      <meshPhysicalMaterial color="#b76015" emissive="#512103" emissiveIntensity={0.19}
        transparent opacity={0.59} roughness={0.16} clearcoat={1} clearcoatRoughness={0.08} depthWrite={false}/>
    </mesh>
    <instancedMesh ref={bits} args={[undefined, undefined, seeds.length]} frustumCulled={false}>
      <dodecahedronGeometry args={[1,2]}/>
      <meshStandardMaterial roughness={0.42}/>
    </instancedMesh>
  </group>;
}
