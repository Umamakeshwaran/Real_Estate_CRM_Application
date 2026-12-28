import { createContext, useContext } from 'react';
export interface Meta {
  me: { id: number; name: string; email: string; role: 'admin' | 'manager' | 'agent'; branch_id: number | null };
  stages: { key: string; name: string; kind: string; position: number; active: boolean }[]; sources: { key: string; name: string; active: boolean; has_key: boolean; branch_id: number | null }[];
  branches: { id: number; name: string; city: string; state: string }[]; projects: { id: number; name: string; kind: string; city: string; branch_id: number; rera_status: string }[]; users: { id: number; name: string; role: string; branch_id: number | null }[];
  max_upload_mb: number | null; company: { name: string; tagline: string }; voice: { mode: string; ai: boolean; languages: { key: string; name: string; scripted: boolean }[] };
}
export const MetaCtx = createContext<Meta>(null!);
export const useMeta = () => useContext(MetaCtx);
export const useStage = () => { const m = useMeta(); return (k: string) => m.stages.find((s) => s.key === k); };
