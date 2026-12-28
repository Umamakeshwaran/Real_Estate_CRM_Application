import { Canvas, useLoader } from '@react-three/fiber';
import { Bounds, OrbitControls } from '@react-three/drei';
import { Component, Suspense, type ReactNode } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

class Guard extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }; static getDerivedStateFromError() { return { bad: true }; }
  render() { return this.state.bad ? <div className="empty">This file could not be shown. Check that it is a valid GLB model or a 2:1 panorama image.</div> : this.props.children; }
}
function Sphere({ url }: { url: string }) {
  const map = useLoader(THREE.TextureLoader, url); map.colorSpace = THREE.SRGBColorSpace;
  return <mesh scale={[-1, 1, 1]}><sphereGeometry args={[50, 64, 40]} /><meshBasicMaterial map={map} side={THREE.BackSide} toneMapped={false} /></mesh>;
}
function Model({ url }: { url: string }) { const g = useLoader(GLTFLoader, url); return <primitive object={g.scene} />; }
export default function Viewer({ kind, url }: { kind: 'panorama' | 'model'; url: string }) {
  return <Guard><div className="stage3d"><Canvas key={url} frameloop="demand" dpr={[1, 2]} camera={kind === 'panorama' ? { fov: 72, position: [0, 0, 0.1] } : { fov: 40, position: [8, 6, 10] }}>
    <color attach="background" args={['#dfe9ea']} />
    <Suspense fallback={null}>{kind === 'panorama' ? <Sphere url={url} /> : <><hemisphereLight args={['#fff', '#99a', 2.4]} /><directionalLight position={[6, 10, 5]} intensity={2} /><Bounds fit clip observe margin={1.2}><Model url={url} /></Bounds></>}</Suspense>
    <OrbitControls makeDefault enableZoom={kind === 'model'} enablePan={false} rotateSpeed={kind === 'panorama' ? -0.35 : 0.7} />
  </Canvas></div></Guard>;
}
