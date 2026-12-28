import { createClient } from '@supabase/supabase-js';

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '';

/** True when the build has Supabase settings (set as build env vars). */
export const hasSupabase = Boolean(url && anonKey);

export const supabase = createClient(url || 'https://placeholder.supabase.co', anonKey || 'public-anon-key-placeholder', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});
