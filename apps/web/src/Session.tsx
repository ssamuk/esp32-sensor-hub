import { useEffect, useState } from 'react';
export function Session() {
  const [session, setSession] = useState<{ enabled: boolean; username?: string; csrfToken?: string }>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const result = await fetch('/api/v1/auth/session', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) });
        if (result.status === 401) { window.location.replace('/login.html'); return; }
        if (!result.ok) throw new Error('session');
        const value = await result.json();
        if (!controller.signal.aborted) setSession(value);
        if (!value.enabled) return;
      } catch { /* Retry without exposing session details. */ }
      if (!controller.signal.aborted) timer = setTimeout(() => { void check(); }, 15000);
    }
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  if (!session?.enabled) return null;
  async function logout() {
    setBusy(true); setError(false);
    try {
      const result = await fetch('/api/v1/auth/logout', { method: 'POST',
        headers: { 'x-csrf-token': session!.csrfToken! }, signal: AbortSignal.timeout(5000) });
      if (!result.ok) throw new Error('logout');
      window.location.replace('/login.html');
    } catch { setError(true); setBusy(false); }
  }
  return <div className="session"><span>{session.username}</span><button disabled={busy} onClick={() => { void logout(); }}>{busy ? 'Kirjaudutaan ulos…' : 'Kirjaudu ulos'}</button>{error && <span role="alert">Uloskirjautuminen ei onnistunut. Yritä uudelleen.</span>}</div>;
}
