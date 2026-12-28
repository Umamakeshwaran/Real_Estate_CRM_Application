import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, has3d, useT, type ApiError } from '../lib.ts';
import { Btn, Field, Problem } from '../ui.tsx';
const SiteScene = lazy(() => import('../three/SiteScene.tsx'));

// A small stand-in layout. Real inventory is never sent before sign-in.
const units = Array.from({ length: 40 }, (_, i) => { const side = i % 2 ? 1 : -1, row = Math.floor(i / 10), col = Math.floor((i % 10) / 2); return { id: i, code: `${i + 1}`, floor: null, status: ['available', 'sold', 'available', 'reserved', 'sold', 'available', 'available'][(i * 5) % 7], geom: { x: side * (11 + col * 9.4), z: (row - 1.5) * 12.4 + (row > 1 ? 9 : 0) - 4, w: 9.1, d: 12.2, rot: 0 } }; });
const layout = { roads: [{ x: 0, z: 0.4, w: 108, d: 8.6 }, { x: 0, z: 0, w: 11, d: 68 }], parks: [{ x: 0, z: -38, w: 100, d: 10 }], bounds: { w: 108, d: 64, cz: 0 } };

export default function Login({ onDone }: { onDone: () => void }) {
  const t = useT(), company = useQuery({ queryKey: ['/company'], queryFn: () => api('/company') });
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const wide = has3d && matchMedia('(min-width: 821px)').matches;
  return <div className="login">
    <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { await api('/auth/login', 'POST', { email, password }); onDone(); } catch (x) { setErr(x as ApiError); } finally { setBusy(false); } }}>
      <div className="korvai" aria-hidden /><img src="/mark.svg" alt="" width={44} /><div><h1>{company.data?.name ?? 'Uyron RealtyFlow'}</h1><p className="muted">{company.data?.tagline}</p></div>
      <Field label="Email"><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password"><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Problem error={err} /><Btn kind="main" type="submit" busy={busy}>{t('Sign in')}</Btn><p className="muted">Forgot your password? Ask your administrator to reset it.</p>
    </form>
    <div className="view" aria-hidden>{wide && <Suspense fallback={null}><SiteScene units={units} layout={layout} kind="plots" spin /></Suspense>}</div>
  </div>;
}
