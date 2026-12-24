import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? 'http://localhost';

// Open the API connection while the tenant route modules are booting.
if (typeof document !== 'undefined' && /^https?:\/\//.test(supabaseUrl)) {
  const origin = new URL(supabaseUrl).origin;
  if (!document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)) {
    const hint = document.createElement('link');
    hint.rel = 'preconnect';
    hint.href = origin;
    hint.crossOrigin = 'anonymous';
    document.head.appendChild(hint);
  }
}

// Ссылка из письма (установка/восстановление пароля) приходит с токеном в #hash. supabase-js разбирает и стирает hash
// при создании клиента, поэтому запоминаем, что это была ссылка восстановления, ДО createClient.
const initialHash = typeof window !== 'undefined' ? window.location.hash : '';
export const recoveryLink = {
  active: /[#&]type=recovery(&|$)/.test(initialHash) && /access_token=/.test(initialHash),
  failed: /[#&](error|error_code)=/.test(initialHash) && !/access_token=/.test(initialHash),
};

const storageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
export const supabase = createClient(supabaseUrl, import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'anon', {
  auth: { storageKey },
});

// The migrated cookie uses the same server session. Signing out would revoke it.
export function clearLegacySupabaseSession() {
  supabase.auth.stopAutoRefresh();
  if (typeof localStorage !== 'undefined') {
    for (const key of [storageKey, `${storageKey}-code-verifier`, `${storageKey}-user`]) {
      localStorage.removeItem(key);
    }
  }
}
