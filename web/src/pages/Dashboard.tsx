import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BellRing, CalendarCheck2, MapPin, PhoneCall, Users } from 'lucide-react';
import { has3d, short, useApi, useT, when } from '../lib.ts';
import { useMeta } from '../meta.tsx';
import { Bars, Empty, Head, Load, UnitStatus } from '../ui.tsx';
const SiteScene = lazy(() => import('../three/SiteScene.tsx'));
export const KIND = { call: PhoneCall, site_visit: MapPin, meeting: Users, reminder: BellRing } as Record<string, typeof MapPin>;

export function Trend({ rows }: { rows: { week: string; n: number }[] }) {
  const [at, setAt] = useState<number | null>(null), W = 380, H = 160, max = Math.max(4, ...rows.map((r) => r.n)), top = Math.ceil(max / 4) * 4;
  const x = (i: number) => 26 + (i * (W - 44)) / Math.max(1, rows.length - 1), y = (n: number) => H - 26 - (n / top) * (H - 44), day = (w: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(w)), last = rows.length - 1, k = at ?? last;
  return <><svg className="trend" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`New enquiries each week, ${rows[last]?.n} this week`} onPointerLeave={() => setAt(null)} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(last, Math.round((((e.clientX - r.left) / r.width) * W - 26) / ((W - 44) / last))))); }}>
    {[0, top / 2, top].map((g) => <g key={g}><line x1={26} x2={W - 18} y1={y(g)} y2={y(g)} stroke="#e3e9e7" /><text x={20} y={y(g) + 4} textAnchor="end">{g}</text></g>)}
    <polyline fill="none" stroke="var(--peacock-500)" strokeWidth={2} strokeLinejoin="round" points={rows.map((r, i) => `${x(i)},${y(r.n)}`).join(' ')} />
    {rows[k] && <><line x1={x(k)} x2={x(k)} y1={y(rows[k].n)} y2={H - 26} stroke="var(--line-strong)" strokeDasharray="2 3" /><circle cx={x(k)} cy={y(rows[k].n)} r={5} fill="var(--peacock-500)" stroke="#fff" strokeWidth={2} /><text x={Math.max(80, Math.min(x(k), W - 72))} y={Math.max(12, y(rows[k].n) - 11)} textAnchor="middle" style={{ fill: 'var(--ink)', fontWeight: 600 }}>{rows[k].n}, week of {day(rows[k].week)}</text></>}
    <text x={26} y={H - 7}>{rows[0] && day(rows[0].week)}</text><text x={W - 18} y={H - 7} textAnchor="end">This week</text></svg>
    <details className="data"><summary>Show as a table</summary><table><tbody>{rows.map((r) => <tr key={r.week}><td>{day(r.week)}</td><td className="right">{r.n}</td></tr>)}</tbody></table></details></>;
}

export default function Dashboard() {
  const t = useT(), m = useMeta(), go = useNavigate(), d = useApi('/dashboard', { refetchInterval: 60_000 });
  const mine = m.projects.filter((p) => m.me.role === 'admin' || p.branch_id === m.me.branch_id), [pid, setPid] = useState(mine[0]?.id), site = useApi(pid ? `/projects/${pid}` : null);
  const k = d.data?.kpi, n = (s: string) => site.data?.units.filter((u: any) => u.status === s).length ?? 0;
  return <><Head title={t('Dashboard')} sub={m.me.role === 'agent' ? 'Your leads and today’s work' : m.me.role === 'manager' ? `${m.branches.find((b) => b.id === m.me.branch_id)?.name} branch` : 'All branches'} />
    <Load q={d}>{k && <>
      <section className="ledger" aria-label="Key figures">{([
        ['Total leads', k.total_leads, '/leads'], ['Active clients', k.active_clients, '/clients'], ['Property enquiries', k.property_enquiries, '/leads', 'last 30 days'], ['Site visits', k.site_visits, '/followups', `last 30 days, ${k.visits_ahead} ahead`],
        ['Bookings', k.bookings, '/bookings', k.holds ? `${k.holds} on hold` : 'live now'], ['Sales', k.sales, '/bookings', short(k.sales_value)], ['Pending follow-ups', k.pending_followups, '/followups', k.overdue ? `${k.overdue} overdue` : 'none overdue', k.overdue > 0]] as const).map(([name, v, to, note, warn]) => <Link key={name} to={to}><span>{t(name)}</span><b className="num">{v}</b>{note && <small className={warn ? 'warn' : ''}>{note}</small>}</Link>)}</section>
      <div className="cols"><div className="stack">
        {pid && <section className="panel" style={{ padding: 0, overflow: 'hidden' }}><div className="panel-head" style={{ padding: '14px 18px 0' }}><select aria-label="Project on the map" value={pid} onChange={(e) => setPid(+e.target.value)} style={{ width: 'auto', fontWeight: 600 }}>{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select><div className="legend"><UnitStatus s="available" n={n('available')} /><UnitStatus s="reserved" n={n('reserved')} /><UnitStatus s="sold" n={n('sold')} /></div></div>
          <div className="stage3d small" style={{ border: 0, borderRadius: 0, height: has3d ? undefined : 64 }}>{has3d && site.data && <Suspense fallback={null}><SiteScene key={pid} units={site.data.units} layout={site.data.layout} kind={site.data.kind} onSelect={(u) => go(`/projects/${pid}?unit=${u}`)} /></Suspense>}<div className="overlay"><Link className="btn" to={`/projects/${pid}`}>Open {site.data?.name}</Link></div></div></section>}
        <section className="panel"><h2>{t('Pipeline')}</h2><Bars rows={d.data.pipeline.map((s: any) => ({ key: s.key, name: t(s.name), n: s.n, note: `Budgets total ${short(s.value)}` }))} onPick={(s) => go(`/leads?stage=${s}`)} /></section>
      </div><div className="stack">
        <section className="panel"><h2><CalendarCheck2 size={18} aria-hidden style={{ verticalAlign: -3, marginRight: 7 }} />{t('Up next')}</h2>{d.data.today.length ? <ul className="tasks">{d.data.today.slice(0, 7).map((f: any) => { const I = KIND[f.kind]; return <li key={f.id}><span className="ic"><I size={18} aria-hidden /></span><div><Link to={`/leads/${f.lead_id}`}>{f.client_name}</Link><p>{f.title}</p></div><span className={`num nowrap ${new Date(f.due_at) < new Date() ? 'late' : 'muted'}`}>{when(f.due_at)}</span></li>; })}</ul> : <Empty>Nothing is due today or tomorrow.</Empty>}{d.data.today.length > 7 && <Link to="/followups">See all follow-ups</Link>}</section>
        <section className="panel"><h2>{t('New enquiries each week')}</h2><Trend rows={d.data.trend} /></section>
        <section className="panel"><h2>{t('Where enquiries come from')}</h2><Bars rows={d.data.sources} /></section>
      </div></div></>}</Load></>;
}
