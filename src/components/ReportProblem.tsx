import { useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db, auth } from '../lib/firebase';

// `kind` values must match the support_tickets rule in firestore.rules: bug | scam | dispute.
const KINDS = [
  { value: 'bug', label: 'Something is broken' },
  { value: 'scam', label: 'Report a scam' },
  { value: 'dispute', label: 'A dispute with another user' },
];

export default function ReportProblem({ onDone }: { onDone?: () => void }) {
  const [kind, setKind] = useState('bug');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const submit = async () => {
    const user = auth.currentUser;
    if (!user || !subject.trim() || !message.trim()) return;
    setState('sending');
    try {
      await addDoc(collection(db, 'support_tickets'), {
        userId: user.uid,
        kind,
        subject: subject.trim().slice(0, 120),
        message: message.trim().slice(0, 4000),
        status: 'Open',
        createdAt: serverTimestamp(),
      });
      setState('sent');
      onDone?.();
    } catch (e) {
      console.error(e);
      setState('error');
    }
  };

  if (state === 'sent') {
    return <p className="p-4">Thanks, your report has been sent. Our team will look at it soon.</p>;
  }

  return (
    <div className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">Report a problem</h2>
      <select className="w-full rounded border p-2" value={kind} onChange={(e) => setKind(e.target.value)}>
        {KINDS.map((k) => (
          <option key={k.value} value={k.value}>{k.label}</option>
        ))}
      </select>
      <input
        className="w-full rounded border p-2"
        placeholder="Subject"
        maxLength={120}
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
      />
      <textarea
        className="h-32 w-full rounded border p-2"
        placeholder="What happened?"
        maxLength={4000}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      {state === 'error' && <p className="text-red-600">Could not send. Please try again.</p>}
      <button
        className="rounded bg-black px-4 py-2 text-white disabled:opacity-50"
        disabled={state === 'sending' || !subject.trim() || !message.trim()}
        onClick={submit}
      >
        {state === 'sending' ? 'Sending…' : 'Send report'}
      </button>
    </div>
  );
}
