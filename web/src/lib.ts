import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

export class ApiError extends Error { constructor(public status: number, message: string, public code?: string, public detail?: any) { super(message); } }
export async function api<T = any>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  let r: Response;
  try {
    r = await fetch(`/api${url}`, { method, headers: { 'x-requested-with': 'manai', ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError(0, 'No connection to the server. Check your network and try again.'); }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) throw new ApiError(r.status, data?.error ?? 'The server did not respond properly. Try again.', data?.code, data?.detail);
  return data;
}
export const useApi = <T = any>(url: string | null, opts: { refetchInterval?: number } = {}) => useQuery<T>({ queryKey: [url], queryFn: () => api<T>(url!), enabled: !!url, ...opts });
/** Runs a change, refreshes what is on screen, and says what happened. */
export function useAct<A = void, R = any>(fn: (a: A) => Promise<R>, done?: string, after?: (r: R, a: A) => void) {
  const qc = useQueryClient();
  return useMutation<R, ApiError, A>({ mutationFn: fn, onSuccess: (r, a) => { qc.invalidateQueries(); if (done) toast(done); after?.(r, a); } });
}

// Toasts and language live in tiny stores, shared across the app.
function store<T>(v: T) { const subs = new Set<() => void>(); return { get: () => v, set: (n: T) => { v = n; subs.forEach((f) => f()); }, use: () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => v) }; }
export const toastStore = store<{ id: number; text: string; bad?: boolean } | null>(null);
let timer = 0;
export function toast(text: string, bad = false) { clearTimeout(timer); toastStore.set({ id: Date.now(), text, bad }); timer = window.setTimeout(() => toastStore.set(null), bad ? 7000 : 3500); }

export type Lang = 'en' | 'ta' | 'hi';
const saved = (() => { try { return localStorage.getItem('manai-lang') as Lang | null; } catch { return null; } })();
export const langStore = store<Lang>(saved ?? 'en');
export function setLang(l: Lang) { try { localStorage.setItem('manai-lang', l); } catch { /* private mode */ } document.documentElement.lang = l; langStore.set(l); }
document.documentElement.lang = langStore.get();

const D: Record<string, [ta: string, hi: string]> = {
  Dashboard: ['முகப்பு', 'डैशबोर्ड'], Leads: ['விசாரணைகள்', 'लीड'], Pipeline: ['விற்பனை நிலை', 'पाइपलाइन'], Clients: ['வாடிக்கையாளர்கள்', 'ग्राहक'], Projects: ['திட்டங்கள்', 'प्रोजेक्ट'], 'Follow-ups': ['தொடர்பணிகள்', 'फ़ॉलो-अप'], 'AI calls': ['AI அழைப்புகள்', 'AI कॉल'],
  Bookings: ['முன்பதிவுகள்', 'बुकिंग'], Team: ['குழு', 'टीम'], Reports: ['அறிக்கைகள்', 'रिपोर्ट'], Settings: ['அமைப்புகள்', 'सेटिंग'], More: ['மேலும்', 'और'], 'Sign out': ['வெளியேறு', 'साइन आउट'], 'Sign in': ['உள்நுழை', 'साइन इन'],
  'Total leads': ['மொத்த விசாரணைகள்', 'कुल लीड'], 'Active clients': ['செயலில் உள்ளோர்', 'सक्रिय ग्राहक'], 'Property enquiries': ['சொத்து விசாரணைகள்', 'प्रॉपर्टी पूछताछ'], 'Site visits': ['இட வருகைகள்', 'साइट विज़िट'], Sales: ['விற்பனை', 'बिक्री'], 'Pending follow-ups': ['நிலுவைப் பணிகள்', 'बाकी फ़ॉलो-अप'],
  'New Lead': ['புதிய விசாரணை', 'नई लीड'], Contacted: ['தொடர்பு கொண்டது', 'संपर्क हुआ'], Interested: ['ஆர்வம் உள்ளது', 'इच्छुक'], 'Follow-Up Scheduled': ['தொடர்பணி உள்ளது', 'फ़ॉलो-अप तय'], 'Site Visit': ['இட வருகை', 'साइट विज़िट'], Negotiation: ['பேச்சுவார்த்தை', 'बातचीत'], Booking: ['முன்பதிவு', 'बुकिंग'], Closed: ['முடிந்தது', 'पूर्ण'], 'Not Interested': ['ஆர்வம் இல்லை', 'इच्छुक नहीं'], 'No Response': ['பதில் இல்லை', 'जवाब नहीं'], 'On Hold': ['நிறுத்திவைப்பு', 'होल्ड पर'],
  Available: ['கிடைக்கும்', 'उपलब्ध'], Reserved: ['ஒதுக்கப்பட்டது', 'आरक्षित'], Sold: ['விற்றது', 'बिक गया'], Blocked: ['தடுக்கப்பட்டது', 'रोका गया'], 'Add lead': ['விசாரணை சேர்', 'लीड जोड़ें'], 'Up next': ['அடுத்து', 'आगे'], 'Where enquiries come from': ['விசாரணை வரும் வழி', 'पूछताछ कहाँ से आती है'], 'New enquiries each week': ['வாராந்திர புதிய விசாரணைகள்', 'हर हफ़्ते नई पूछताछ'],
  Client: ['வாடிக்கையாளர்', 'ग्राहक'], Stage: ['நிலை', 'चरण'], Budget: ['பட்ஜெட்', 'बजट'], Agent: ['முகவர்', 'एजेंट'], 'Next follow-up': ['அடுத்த தொடர்பணி', 'अगला फ़ॉलो-अप'], Project: ['திட்டம்', 'प्रोजेक्ट'], Source: ['மூலம்', 'स्रोत'], Save: ['சேமி', 'सहेजें'], Cancel: ['ரத்து', 'रद्द करें'], History: ['வரலாறு', 'इतिहास'], Requirements: ['தேவைகள்', 'ज़रूरतें'], Plots: ['மனைகள்', 'प्लॉट'], Apartments: ['அடுக்குமாடி', 'फ्लैट'], Villas: ['வில்லாக்கள்', 'विला'], Commercial: ['வணிகம்', 'कमर्शियल'],
};
/** English is the key. Anything not translated yet stays in English. */
export function useT() { const l = langStore.use(); return (s: string) => (l === 'en' ? s : D[s]?.[l === 'ta' ? 0 : 1] ?? s); }

export const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
export function short(n: number | null | undefined) {
  if (n == null) return '–';
  if (n >= 1e7) return `₹${+(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${+(n / 1e5).toFixed(1)} L`;
  return inr(n);
}
export const budget = (a?: number | null, b?: number | null) => (a && b ? `${short(a)} – ${short(b)}` : b ? `Up to ${short(b)}` : a ? `From ${short(a)}` : '–');
// Square feet in one of each unit. Bigha is left out on purpose: its size differs by state.
export const UNITS: Record<string, [name: string, sqft: number]> = { cent: ['cents', 435.6], ground: ['grounds', 2400], guntha: ['guntha', 1089], sqyd: ['sq yd', 9], sqm: ['sq m', 10.7639], acre: ['acres', 43560] };
export const area = (sqft: number, unit?: string) => { const u = unit && UNITS[unit]; return `${sqft.toLocaleString('en-IN')} sq ft${u ? ` (${+(sqft / u[1]).toFixed(2)} ${sqft === u[1] ? u[0].replace(/s$/, '') : u[0]})` : ''}`; };

const IST = { timeZone: 'Asia/Kolkata' } as const;
export const date = (d: string | Date) => new Intl.DateTimeFormat('en-IN', { ...IST, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d));
export const time = (d: string | Date) => new Intl.DateTimeFormat('en-IN', { ...IST, hour: 'numeric', minute: '2-digit' }).format(new Date(d));
const key = (d: Date) => new Intl.DateTimeFormat('en-CA', IST).format(d);
export function when(d: string | Date) {
  const x = new Date(d), k = key(x);
  const day = k === key(new Date()) ? 'Today' : k === key(new Date(Date.now() + 864e5)) ? 'Tomorrow' : k === key(new Date(Date.now() - 864e5)) ? 'Yesterday' : new Intl.DateTimeFormat('en-IN', { ...IST, day: 'numeric', month: 'short' }).format(x);
  return `${day}, ${time(x)}`;
}
export const today = () => key(new Date());
/** datetime-local values are always read as Indian time, even on a laptop set to another zone. */
export const fromLocal = (v: string) => new Date(`${v}:00+05:30`).toISOString();
export const toLocal = (d: Date) => new Date(+d + 330 * 60_000).toISOString().slice(0, 16);
export const nextSlot = (h = 11) => `${key(new Date(Date.now() + 864e5))}T${String(h).padStart(2, '0')}:00`;
export const phone = (p: string) => p.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');
export const label = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export const has3d = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
