import { lazy, Suspense, useState } from 'react';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Building2, CalendarClock, Columns3, FileSignature, LayoutDashboard, LogOut, Menu, PhoneCall, Settings2, UserRound, Users, UsersRound } from 'lucide-react';
import { api, ApiError, langStore, setLang, toast, useApi, useT, type Lang } from './lib.ts';
import { MetaCtx, type Meta } from './meta.tsx';
import { Btn, Empty, Load, Modal, Toast } from './ui.tsx';
import Login from './pages/Login.tsx';
import Dashboard from './pages/Dashboard.tsx';
import { LeadDetail, Leads, Pipeline } from './pages/Leads.tsx';
import { Clients, FollowUps } from './pages/People.tsx';
const Projects = lazy(() => import('./pages/Projects.tsx').then((m) => ({ default: m.Projects })));
const ProjectDetail = lazy(() => import('./pages/Projects.tsx').then((m) => ({ default: m.ProjectDetail })));
const Bookings = lazy(() => import('./pages/Bookings.tsx').then((m) => ({ default: m.Bookings })));
const BookingDetail = lazy(() => import('./pages/Bookings.tsx').then((m) => ({ default: m.BookingDetail })));
const Calls = lazy(() => import('./pages/Calls.tsx'));
const Reports = lazy(() => import('./pages/Reports.tsx'));
const Team = lazy(() => import('./pages/Team.tsx'));
const Settings = lazy(() => import('./pages/Settings.tsx'));

const NAV = [
  ['/', 'Dashboard', LayoutDashboard], ['/leads', 'Leads', UserRound], ['/pipeline', 'Pipeline', Columns3], ['/clients', 'Clients', Users], ['/projects', 'Projects', Building2], ['/followups', 'Follow-ups', CalendarClock], ['/calls', 'AI calls', PhoneCall],
  ['/bookings', 'Bookings', FileSignature], ['/team', 'Team', UsersRound, 'manager'], ['/reports', 'Reports', BarChart3], ['/settings', 'Settings', Settings2, 'admin'],
] as const;
const can = (role: string, need?: string) => !need || role === 'admin' || role === need;

function LangPick() {
  const l = langStore.use();
  return <div className="lang" role="group" aria-label="Language">{([['en', 'English'], ['ta', 'தமிழ்'], ['hi', 'हिन्दी']] as [Lang, string][]).map(([k, n]) => <button key={k} type="button" lang={k} aria-pressed={l === k} onClick={() => setLang(k)}>{n}</button>)}</div>;
}
function Shell() {
  const meta = useApi<Meta>('/meta'), t = useT(), qc = useQueryClient(), { pathname } = useLocation(), [more, setMore] = useState(false);
  if (meta.error instanceof ApiError && meta.error.status === 401) return <Login onDone={() => qc.resetQueries()} />;
  if (!meta.data) return <main><Load q={meta}>{null}</Load></main>;
  const { me, company } = meta.data, nav = NAV.filter(([, , , need]) => can(me.role, need));
  const signOut = async () => { try { await api('/auth/logout', 'POST'); qc.resetQueries(); } catch (e) { toast((e as Error).message, true); } };
  const main = ['/', '/leads', '/projects', '/followups'], rest = nav.filter(([to]) => !main.includes(to));
  return <MetaCtx value={meta.data}>
    <div className="shell">
      <aside className="side"><div className="korvai" aria-hidden />
        <div className="brand"><img src="/mark.svg" alt="" /><span>{company.name}</span></div>
        <nav aria-label="Main">{nav.map(([to, name, I]) => <NavLink key={to} to={to} end={to === '/'}><I size={19} aria-hidden />{t(name)}</NavLink>)}</nav>
        <footer><LangPick /><div><b>{me.name}</b>{t({ admin: 'Administrator', manager: 'Branch manager', agent: 'Agent' }[me.role])}</div><Btn kind="quiet" icon={LogOut} onClick={signOut} style={{ justifyContent: 'flex-start', paddingLeft: 0 }}>{t('Sign out')}</Btn></footer>
      </aside>
      <main key={pathname.split('/')[1]}><Suspense fallback={<div className="skeleton"><i /><i /></div>}><Routes>
        <Route path="/" element={<Dashboard />} /><Route path="/leads" element={<Leads />} /><Route path="/leads/:id" element={<LeadDetail />} /><Route path="/pipeline" element={<Pipeline />} /><Route path="/clients" element={<Clients />} />
        <Route path="/projects" element={<Projects />} /><Route path="/projects/:id" element={<ProjectDetail />} /><Route path="/followups" element={<FollowUps />} /><Route path="/calls" element={<Calls />} /><Route path="/bookings" element={<Bookings />} /><Route path="/bookings/:id" element={<BookingDetail />} />
        <Route path="/reports" element={<Reports />} />{can(me.role, 'manager') && <Route path="/team" element={<Team />} />}{me.role === 'admin' && <Route path="/settings" element={<Settings />} />}
        <Route path="*" element={<Empty action={<Link className="btn" to="/">Go to the dashboard</Link>}>There is no page at this address, or your role cannot open it.</Empty>} />
      </Routes></Suspense></main>
      <nav className="tabbar" aria-label="Main">{nav.filter(([to]) => main.includes(to)).map(([to, name, I]) => <NavLink key={to} to={to} end={to === '/'}><I size={21} aria-hidden />{t(name)}</NavLink>)}<button type="button" onClick={() => setMore(true)} className={rest.some(([to]) => pathname.startsWith(to)) ? 'active' : ''}><Menu size={21} aria-hidden />{t('More')}</button></nav>
    </div>
    {more && <Modal title={t('More')} onClose={() => setMore(false)}><nav className="more-list">{rest.map(([to, name, I]) => <Link key={to} to={to} onClick={() => setMore(false)}><I size={20} aria-hidden />{t(name)}</Link>)}</nav><div style={{ background: 'var(--peacock-950)', color: '#fff', padding: 10, borderRadius: 6, margin: '12px 0' }}><LangPick /></div><Btn icon={LogOut} onClick={signOut}>{t('Sign out')}</Btn></Modal>}
  </MetaCtx>;
}
const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2 } } });
export default function App() { return <QueryClientProvider client={client}><BrowserRouter><Shell /><Toast /></BrowserRouter></QueryClientProvider>; }
