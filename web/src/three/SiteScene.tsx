import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

export interface Unit { id: number; code: string; status: string; floor: number | null; facing?: string | null; geom: { x: number; z: number; w: number; d: number; rot: number } | null }
export interface Layout { roads?: Rect[]; parks?: Rect[]; bounds?: { w: number; d: number; cz: number }; floor_height?: number }
interface Rect { x: number; z: number; w: number; d: number }
const COLOR: Record<string, string> = { available: '#35b27f', reserved: '#e09a1c', sold: '#8b999f', blocked: '#8b999f' };
const SOFT: Record<string, string> = { available: '#a5cfb0', reserved: '#e3c78d', sold: '#c3cac8', blocked: '#c3cac8' };
const LOOK: Record<string, [number, number]> = { North: [0, -1], South: [0, 1], East: [1, 0], West: [-1, 0] };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const box = new THREE.BoxGeometry(1, 1, 1), trunk = new THREE.CylinderGeometry(0.16, 0.22, 2, 6), crown = new THREE.IcosahedronGeometry(1.7, 1);
const wall = new THREE.MeshLambertMaterial({ color: '#f3efe8' }), roofM = new THREE.MeshLambertMaterial({ color: '#b0563f' }), dark = new THREE.MeshLambertMaterial({ color: '#3b4a50' });
const roof = (() => { const s = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 0.5)]); const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }); g.translate(0, 0, -0.5); return g; })();

const labels = new Map<string, THREE.CanvasTexture>();
function labelTexture(text: string) {
  let t = labels.get(text);
  if (!t) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 64;
    const g = c.getContext('2d')!; g.font = '600 38px "Anek Latin Variable", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#0b2e33'; g.fillText(text, 64, 34);
    t = new THREE.CanvasTexture(c); t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; labels.set(text, t);
  }
  return t;
}

function Trees({ parks }: { parks: Rect[] }) {
  const a = useRef<THREE.InstancedMesh>(null), b = useRef<THREE.InstancedMesh>(null);
  const pts = useMemo(() => parks.flatMap((p, k) => { const n = Math.min(40, Math.max(3, Math.round((p.w * p.d) / 42))); return Array.from({ length: n }, (_, i) => { const u = (i * 0.618 + k * 0.3) % 1, v = (i * 0.7549 + 0.2) % 1; return [p.x + (u - 0.5) * (p.w - 3), p.z + (v - 0.5) * (p.d - 3), 0.75 + ((i * 7) % 5) / 9] as const; }); }), [parks]);
  useLayoutEffect(() => { const m = new THREE.Matrix4(); pts.forEach(([x, z, s], i) => { a.current!.setMatrixAt(i, m.makeScale(s, s, s).setPosition(x, s, z)); b.current!.setMatrixAt(i, m.makeScale(s, s * 1.1, s).setPosition(x, 3.1 * s, z)); }); a.current!.instanceMatrix.needsUpdate = b.current!.instanceMatrix.needsUpdate = true; }, [pts]);
  if (!pts.length) return null;
  return <><instancedMesh ref={a} args={[trunk, undefined, pts.length]}><meshLambertMaterial color="#7a5c44" /></instancedMesh><instancedMesh ref={b} args={[crown, undefined, pts.length]}><meshLambertMaterial color="#3f8a5a" flatShading /></instancedMesh></>;
}
function House({ w, d }: { w: number; d: number }) {
  const hw = w * 0.66, hd = d * 0.58, h = 3.4;
  return <group position={[0, 0.35, -d * 0.06]}><mesh geometry={box} material={wall} scale={[hw, h, hd]} position-y={h / 2} /><mesh geometry={roof} material={roofM} scale={[hw * 1.12, 3.6, hd * 1.08]} position-y={h} /><mesh geometry={box} material={dark} scale={[1.1, 2.1, 0.1]} position={[0, 1.05, hd / 2]} /></group>;
}
/** Form carries status as well as colour: open slab = available, flag = reserved, house = sold. */
function UnitMesh({ u, wait, view, kind, fh, on, onSelect, onHover }: { u: Unit; wait: number; view: 'map' | 'near' | 'own'; kind: string; fh: number; on: boolean; onSelect?: (id: number) => void; onHover?: (u: Unit | null) => void }) {
  const g = u.geom!, ref = useRef<THREE.Group>(null), t = useRef(calm() ? 1 : -wait), stacked = u.floor != null, invalidate = useThree((s) => s.invalidate);
  useFrame((_, dt) => {
    if (!ref.current || t.current >= 1) return;
    t.current = Math.min(1, t.current + Math.min(dt, 0.2) * 2.2);
    const k = Math.max(0.001, 1 - (1 - Math.max(0, t.current)) ** 3);
    ref.current.visible = t.current > 0; ref.current.scale.y = k; if (stacked) ref.current.position.y = (u.floor! - 1) * fh * k;
    invalidate();
  });
  const handlers = onSelect ? { onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (e.delta < 6) onSelect(u.id); }, onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; onHover?.(u); }, onPointerOut: () => { document.body.style.cursor = ''; onHover?.(null); } } : {};
  const h = stacked ? fh - 0.35 : 0.35, color = view === 'own' ? '#8fbb78' : view === 'near' ? SOFT[u.status] : on ? '#c22a70' : COLOR[u.status];
  return <group ref={ref} position={[g.x, stacked ? (u.floor! - 1) * fh : 0, g.z]} rotation-y={g.rot} scale-y={calm() ? 1 : 0.001} visible={calm()} {...handlers}>
    <mesh geometry={box} scale={[g.w - 0.35, h, g.d - 0.35]} position-y={h / 2}><meshLambertMaterial color={color} transparent={stacked && u.status !== 'available' && !on} opacity={stacked && u.status !== 'available' && !on ? 0.86 : 1} /></mesh>
    {stacked && <><mesh geometry={box} material={wall} scale={[g.w + 0.7, 0.3, g.d + 0.7]} position-y={fh - 0.17} /><mesh geometry={box} material={dark} scale={[g.w * 0.62, h * 0.5, g.d - 0.2]} position-y={h * 0.55} /></>}
    {!stacked && view !== 'own' && <mesh rotation-x={-Math.PI / 2} position={[0, h + 0.03, kind === 'villas' || u.status === 'sold' ? g.d * 0.38 : 0]}><planeGeometry args={[Math.min(g.w * 0.85, 8), Math.min(g.w * 0.42, 4)]} /><meshBasicMaterial map={labelTexture(u.code)} transparent depthWrite={false} /></mesh>}
    {view === 'own' && !stacked && [-1, 1].flatMap((x) => [-1, 1].map((z) => <mesh key={`${x}${z}`} geometry={box} scale={[0.22, 1.1, 0.22]} position={[(x * (g.w - 0.6)) / 2, 0.85, (z * (g.d - 0.6)) / 2]}><meshLambertMaterial color="#c22a70" /></mesh>))}
    {!stacked && view !== 'own' && (kind === 'villas' || u.status === 'sold') && <House w={g.w} d={g.d} />}
    {!stacked && u.status === 'reserved' && <group position={[g.w * 0.34, 0.35, -g.d * 0.36]}><mesh geometry={box} material={dark} scale={[0.14, 5, 0.14]} position-y={2.5} /><mesh geometry={box} scale={[2, 1.2, 0.08]} position={[1, 4.3, 0]}><meshLambertMaterial color="#e09a1c" /></mesh></group>}
  </group>;
}

function Rig({ layout, height, stand, spin }: { layout: Layout; height: number; stand: Unit | null; spin: boolean }) {
  const { camera, size, invalidate, scene } = useThree(), ctl = useRef<any>(null), b = layout.bounds ?? { w: 80, d: 80, cz: 0 };
  const cam = camera as THREE.PerspectiveCamera;
  useEffect(() => {
    const c = ctl.current;
    if (stand?.geom) {
      // On a plot you stand at the back and look across it the way it faces; in a flat, out of its window.
      const { x, z, w, d } = stand.geom, y = ((stand.floor ?? 1) - 1) * (layout.floor_height ?? 0) + 2.05;
      const [dx, dz] = stand.floor ? [0, z >= 0 ? 1 : -1] : LOOK[stand.facing ?? 'North'] ?? [0, -1], step = stand.floor ? 1 : -0.86, px = x + (dx * (w + 1.5) * step) / 2, pz = z + (dz * (d + 1.5) * step) / 2;
      cam.fov = 68; cam.near = 0.1; cam.position.set(px, y, pz); c.target.set(px + dx * 0.2, y - (stand.floor ? 0 : 0.03), pz + dz * 0.2);
    } else {
      cam.fov = 40; cam.near = 2;
      const [ax, ay, az] = size.width < size.height ? [0.16, 0.82, 0.55] : [0.42, 0.55, 0.72], fog = scene.fog as THREE.Fog | null;
      // Back away until every corner of the site is inside the frame.
      const aim = new THREE.Vector3(0, height * 0.42, b.cz + b.d * 0.04), corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [0, height + 3].map((y) => new THREE.Vector3((x * b.w) / 2, y, b.cz + (z * b.d) / 2)))), v = new THREE.Vector3();
      cam.updateProjectionMatrix();
      for (let dist = 20; dist < 600; dist *= 1.06) {
        cam.position.set(aim.x + dist * ax, aim.y + dist * ay, aim.z + dist * az); if (fog) { fog.near = dist * 1.6; fog.far = dist * 5; } cam.lookAt(aim); cam.updateMatrixWorld();
        if (corners.every((p) => { v.copy(p).project(cam); return v.z < 1 && Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.9; })) break;
      }
      c.target.copy(aim);
    }
    cam.updateProjectionMatrix(); c.update(); invalidate();
  }, [stand, size.width, size.height, b.w, b.d, b.cz, height]);
  return <OrbitControls ref={ctl} makeDefault enableDamping={!stand} enablePan={!stand} enableZoom={!stand} rotateSpeed={stand ? -0.4 : 0.7} minDistance={stand ? 0 : 12} maxDistance={stand ? 1 : 620} maxPolarAngle={stand ? Math.PI * 0.75 : Math.PI * 0.47} autoRotate={spin && !calm()} autoRotateSpeed={0.35} />;
}

export default function SiteScene({ units, layout, kind, selected, onSelect, stand = null, maxFloor, spin = false }: { units: Unit[]; layout: Layout; kind: string; selected?: number | null; onSelect?: (id: number) => void; stand?: Unit | null; maxFloor?: number; spin?: boolean }) {
  const [hover, setHover] = useState<Unit | null>(null), fh = layout.floor_height ?? 3.2;
  const shown = units.filter((u) => u.geom && (!maxFloor || !u.floor || u.floor <= maxFloor)), top = Math.max(0, ...units.map((u) => u.floor ?? 0)) * fh;
  const b = layout.bounds ?? { w: 80, d: 80, cz: 0 };
  useEffect(() => () => { document.body.style.cursor = ''; }, []);
  return <>
    <Canvas frameloop={spin && !calm() ? 'always' : 'demand'} dpr={[1, 1.75]} camera={{ fov: 40, near: 2, far: 1200, position: [60, 70, 100] }} gl={{ antialias: true, powerPreference: 'low-power' }} aria-hidden>
      <color attach="background" args={['#dfe9ea']} /><fog attach="fog" args={['#dfe9ea', 220, 640]} />
      <hemisphereLight args={['#ffffff', '#a9b8a4', 2.1]} /><directionalLight position={[60, 90, 40]} intensity={2} />
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.12, b.cz]}><circleGeometry args={[600, 48]} /><meshLambertMaterial color="#cddbcd" /></mesh>
      <mesh geometry={box} position={[0, -0.05, b.cz]} scale={[b.w + 8, 0.1, b.d + 8]}><meshLambertMaterial color="#e4e2d6" /></mesh>
      {layout.roads?.map((r, i) => <group key={i}><mesh geometry={box} position={[r.x, 0.04 + i * 0.004, r.z]} scale={[r.w, 0.1, r.d]}><meshLambertMaterial color="#6d797d" /></mesh><mesh geometry={box} position={[r.x, 0.12, r.z]} scale={r.w > r.d ? [r.w - 2, 0.02, 0.16] : [0.16, 0.02, r.d - 2]}><meshBasicMaterial color="#e9edec" /></mesh></group>)}
      {layout.parks?.map((p, i) => <mesh key={i} geometry={box} position={[p.x, 0.06, p.z]} scale={[p.w - 0.5, 0.14, p.d - 0.5]}><meshLambertMaterial color="#9cc596" /></mesh>)}
      {layout.parks && <Trees parks={layout.parks} />}
      {shown.map((u, i) => <UnitMesh key={u.id} u={u} view={!stand ? 'map' : stand.id === u.id ? 'own' : 'near'} wait={(i / shown.length) * 1.3} kind={kind} fh={fh} on={u.id === selected} onSelect={onSelect} onHover={setHover} />)}
      <Rig layout={layout} height={top} stand={stand} spin={spin} />
    </Canvas>
    {hover && <div className="hover-tip">{hover.code}<span className="muted">{hover.status}</span></div>}
  </>;
}
