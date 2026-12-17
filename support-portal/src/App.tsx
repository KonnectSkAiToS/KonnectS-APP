import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, Agent } from './lib';
import { Dashboard, Users, Tickets, Listings, AuditLog } from './views';
import { Verification } from './verification';

const TABS = ['Dashboard', 'Verification', 'Users', 'Tickets', 'Listings', 'Audit log'] as const;

export default function App() {
  const [agent, setAgent] = useState<Agent | null | undefined>(undefined);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Dashboard');
  const [err, setErr] = useState(''); const [em, setEm] = useState(''); const [pw, setPw] = useState('');

  useEffect(() => onAuthStateChanged(auth, async u => {
    if (!u) return setAgent(null);
    const [tok, a, s] = await Promise.all([u.getIdTokenResult(), getDoc(doc(db, 'admins', u.uid)), getDoc(doc(db, 'support_agents', u.uid))]);
    if (a.exists() || tok.claims.admin) setAgent({ uid: u.uid, email: u.email!, role: 'admin' });
    else if (s.exists()) setAgent({ uid: u.uid, email: u.email!, role: 'agent' });
    else { setErr('This account is not authorised for the support portal.'); signOut(auth); }
  }), []);

  if (agent === undefined) return <p className="p-10 text-slate-500">Loading…</p>;
  if (!agent) return (
    <div className="min-h-screen grid place-items-center p-4">
      <div className="w-full max-w-sm space-y-3 rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="font-display text-3xl italic text-brand">KonnectS <span className="font-sans text-sm font-semibold not-italic text-slate-500">Support</span></h1>
        <input placeholder="Staff email" value={em} onChange={e => setEm(e.target.value)} />
        <input type="password" placeholder="Password" value={pw} onChange={e => setPw(e.target.value)} />
        {err && <p className="text-sm text-rose-600">{err}</p>}
        <button className="w-full rounded-xl bg-brand py-2 font-semibold text-white" onClick={() => { setErr(''); signInWithEmailAndPassword(auth, em, pw).catch(() => setErr('Sign-in failed.')); }}>Sign in</button>
      </div>
    </div>);

  const tabs = TABS.filter(t => t !== 'Audit log' || agent.role === 'admin');
  return (
    <div className="min-h-screen md:flex">
      {/* Phones: a top bar with scrolling tabs. md and up: the sidebar. */}
      <aside className="sticky top-0 z-10 border-b border-slate-200 bg-white p-3 md:static md:w-56 md:shrink-0 md:space-y-1 md:border-b-0 md:border-r md:p-4">
        <div className="mb-2 flex items-center justify-between md:mb-4 md:block">
          <h1 className="font-display text-2xl italic text-brand">KonnectS</h1>
          <button className="text-xs text-slate-500 underline md:hidden" onClick={() => signOut(auth)}>Sign out</button>
        </div>
        <nav className="-mx-1 flex gap-1 overflow-x-auto md:mx-0 md:block md:space-y-1">
          {tabs.map(t => <button key={t} onClick={() => setTab(t)} className={`shrink-0 rounded-xl px-3 py-2 text-left text-sm font-semibold md:block md:w-full ${tab === t ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{t}</button>)}
        </nav>
        <div className="hidden pt-6 text-xs text-slate-500 md:block"><p className="truncate">{agent.email}</p><p className="font-semibold">{agent.role === 'admin' ? 'Super Admin' : 'Support Agent'}</p>
          <button className="mt-2 underline" onClick={() => signOut(auth)}>Sign out</button></div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        <h2 className="mb-4 text-xl font-bold">{tab}</h2>
        {tab === 'Dashboard' && <Dashboard agent={agent} />}
        {tab === 'Verification' && <Verification agent={agent} />}
        {tab === 'Users' && <Users agent={agent} />}
        {tab === 'Tickets' && <Tickets agent={agent} />}
        {tab === 'Listings' && <Listings agent={agent} />}
        {tab === 'Audit log' && <AuditLog />}
      </main>
    </div>);
}
