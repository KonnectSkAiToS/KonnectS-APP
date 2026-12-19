import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { collection, doc, getDoc, limit, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { fulfilmentOf, money, parseQr, qrPayload, randomCode, stepIndex, STEPS, type OrderDoc } from './model';

const cancelLeft = (o: OrderDoc) => { const s = (o.createdAt as any)?.seconds; return s ? s * 1000 + 86400000 - Date.now() : 0; };
const nameOf = (p: any) => (p?.fullName || p?.username || 'KonnectS user').slice(0, 80);
const sortNew = (a: OrderDoc, b: OrderDoc) => ((b.createdAt as any)?.seconds ?? 0) - ((a.createdAt as any)?.seconds ?? 0);

function useOrders(field: string, value: string | undefined, extra?: [string, string]) {
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  useEffect(() => {
    if (!value) return;
    const clauses = [where(field, '==', value), ...(extra ? [where(extra[0], '==', extra[1])] : []), limit(50)];
    return onSnapshot(query(collection(db, 'orders'), ...clauses),
      s => setOrders(s.docs.map(d => ({ id: d.id, ...d.data() } as OrderDoc)).sort(sortNew)),
      () => setOrders([]));
  }, [field, value, extra?.[0], extra?.[1]]);
  return orders;
}

async function ensureCode(order: OrderDoc, side: 'pickup' | 'delivery', uid: string) {
  const ref = doc(db, 'order_codes', `${order.id}_${side}`);
  const snap = await getDoc(ref);
  if (snap.exists()) return snap.data().code as string;
  const code = randomCode();
  await setDoc(ref, { orderId: order.id, side, ownerUid: uid, code, createdAt: serverTimestamp() });
  return code;
}

function Timeline({ order }: { order: OrderDoc }) {
  const idx = stepIndex(order);
  const collect = order.fulfilmentMethod === 'collection';
  return <ol className="space-y-1 text-xs">{STEPS.map((s, i) => (
    <li key={s.key} className={i <= idx ? 'font-bold text-emerald-700' : 'text-slate-400'}>
      {i <= idx ? '●' : '○'} {collect && s.key === 'out_for_delivery' ? 'Ready to collect' : collect && s.key === 'delivered' ? 'Collected' : s.label}
      {s.key === 'accepted' && order.acceptedName ? ` — ${order.acceptedName}` : ''}
      {s.key === 'out_for_delivery' && order.deliveryName ? ` — ${order.deliveryName}` : ''}
    </li>))}</ol>;
}

function QrShow({ order, side, uid, label }: { order: OrderDoc; side: 'pickup' | 'delivery'; uid: string; label: string }) {
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState('');
  return <div className="space-y-2">
    {!code && <button className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white" onClick={() => ensureCode(order, side, uid).then(setCode).catch(() => setErr('Could not load QR. Try again.'))}>{label}</button>}
    {code && <div className="inline-block rounded-2xl bg-white p-3"><QRCodeSVG value={qrPayload(side, order.id, code)} size={180} /></div>}
    {err && <p className="text-xs text-rose-600">{err}</p>}
  </div>;
}

function QrScan({ expectSide, orderId, onCode }: { expectSide: 'pickup' | 'delivery'; orderId: string; onCode: (code: string) => Promise<void> }) {
  const [manual, setManual] = useState(''); const [err, setErr] = useState(''); const [scanning, setScanning] = useState(false);
  const scannerRef = useRef<any>(null); const elId = `qr-${orderId}-${expectSide}`;
  const submit = async (text: string) => {
    const p = parseQr(text);
    if (!p || p.side !== expectSide || p.orderId !== orderId) { setErr('That QR is not for this order.'); return; }
    try { await onCode(p.code); } catch { setErr('Scan rejected — wrong code or order state changed.'); }
  };
  const start = async () => {
    setErr(''); setScanning(true);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const s = new Html5Qrcode(elId); scannerRef.current = s;
      await s.start({ facingMode: 'environment' }, { fps: 10, qrbox: 220 },
        async (text: string) => { await s.stop().catch(() => {}); setScanning(false); void submit(text); }, () => {});
    } catch { setScanning(false); setErr('Camera unavailable — paste the code below.'); }
  };
  useEffect(() => () => { scannerRef.current?.stop?.().catch(() => {}); }, []);
  return <div className="space-y-2">
    <div id={elId} className="max-w-xs overflow-hidden rounded-2xl" />
    {!scanning && <button className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white" onClick={start}>Scan QR with camera</button>}
    <div className="flex gap-2"><input value={manual} onChange={e => setManual(e.target.value)} placeholder="Or paste QR text" className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-xs" />
    <button className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white" onClick={() => submit(manual)}>Confirm</button></div>
    {err && <p className="text-xs text-rose-600">{err}</p>}
  </div>;
}

function Card({ order, children }: { order: OrderDoc; children?: React.ReactNode }) {
  return <article className="space-y-3 rounded-3xl border border-slate-100 bg-white p-4 shadow-sm">
    <div className="flex justify-between text-sm"><b>Order {order.id.slice(-8)}</b><span>{money(order.grossAmount ?? order.amountPence)}</span></div>
    <p className="text-xs text-slate-500">{order.fulfilmentMethod === 'collection' ? 'Collect from seller · paid in app' : 'Delivery'} · {fulfilmentOf(order).replaceAll('_', ' ')}</p>
    <Timeline order={order} />{children}
  </article>;
}

export function BuyerOrdersPanel() {
  const { profile } = useAuth(); const orders = useOrders('buyerId', profile?.uid);
  const [msg, setMsg] = useState('');
  if (!profile?.uid || !orders.length) return null;
  const cancel = async (o: OrderDoc) => {
    if (!window.confirm('Cancel this order and refund to your card? Only possible before seller accepts.')) return;
    try { await httpsCallable(functions, 'cancelOrderRefund')({ orderId: o.id }); setMsg('Cancelled — refund sent to your card.'); }
    catch (e: any) { setMsg(e?.message || 'Cancel failed.'); }
  };
  return <section className="mx-auto mt-6 max-w-3xl space-y-3 text-left"><h2 className="text-lg font-black">My orders · tracking</h2>
    {msg && <p className="text-sm">{msg}</p>}
    {orders.map(o => <Card key={o.id} order={o}>
      {fulfilmentOf(o) === 'paid' && o.status === 'paid' && cancelLeft(o) > 0 && <><p className="text-xs text-slate-500">Cancel & refund available for {Math.floor(cancelLeft(o)/3600000)}h {Math.floor(cancelLeft(o)%3600000/60000)}m more (24h window, before seller accepts).</p><button className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white" onClick={() => cancel(o)}>Cancel order & refund</button></>}
      {o.fulfilmentMethod === 'collection' && fulfilmentOf(o) === 'accepted' &&
        <QrShow order={o} side="delivery" uid={profile.uid} label="Show collection QR to seller" />}
      {o.fulfilmentMethod !== 'collection' && fulfilmentOf(o) === 'out_for_delivery' &&
        <QrShow order={o} side="delivery" uid={profile.uid} label="Show delivery QR to driver" />}
    </Card>)}
  </section>;
}

export function WorkerOrdersPanel() {
  const { profile } = useAuth(); const uid = profile?.uid;
  const mine = useOrders('sellerId', uid);
  const available = useOrders('fulfilmentStatus', 'accepted');
  const delivering = useOrders('deliveryBy', uid);
  const [msg, setMsg] = useState('');
  if (!uid) return null;
  const act = (fn: () => Promise<unknown>) => fn().catch(() => setMsg('Action rejected — refresh and try again.'));
  const board = available.filter(o => o.fulfilmentMethod !== 'collection' && !o.deliveryBy && o.buyerId !== uid && o.sellerId !== uid);
  return <section className="mb-10 space-y-6 text-left">
    <h3 className="text-lg font-bold">Orders & delivery</h3>{msg && <p className="text-sm text-rose-600">{msg}</p>}
    <div className="space-y-3"><h4 className="text-sm font-black uppercase">Sold by you</h4>
      {mine.length === 0 && <p className="text-xs text-slate-400">No paid orders yet.</p>}
      {mine.map(o => <Card key={o.id} order={o}>
        {fulfilmentOf(o) === 'paid' && o.status === 'paid' && <button className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
          onClick={() => act(async () => { await ensureCode(o, 'pickup', uid); await updateDoc(doc(db, 'orders', o.id), { fulfilmentStatus: 'accepted', acceptedBy: uid, acceptedName: nameOf(profile), acceptedAt: serverTimestamp() }); })}>Accept order</button>}
        {o.fulfilmentMethod !== 'collection' && fulfilmentOf(o) === 'accepted' && <QrShow order={o} side="pickup" uid={uid} label="Show pickup QR to delivery person" />}
        {o.fulfilmentMethod === 'collection' && fulfilmentOf(o) === 'accepted' &&
          <QrScan expectSide="delivery" orderId={o.id} onCode={async code => { await updateDoc(doc(db, 'orders', o.id), { fulfilmentStatus: 'delivered', deliveredAt: serverTimestamp(), deliveryCodeProof: code }); }} />}
      </Card>)}
    </div>
    <div className="space-y-3"><h4 className="text-sm font-black uppercase">Deliveries available</h4>
      {board.length === 0 && <p className="text-xs text-slate-400">No accepted orders waiting for a delivery person.</p>}
      {board.map(o => <Card key={o.id} order={o}>
        <button className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white"
          onClick={() => act(() => updateDoc(doc(db, 'orders', o.id), { deliveryBy: uid, deliveryName: nameOf(profile), deliveryClaimedAt: serverTimestamp() }))}>I will deliver this</button>
      </Card>)}
    </div>
    <div className="space-y-3"><h4 className="text-sm font-black uppercase">Your deliveries</h4>
      {delivering.map(o => <Card key={o.id} order={o}>
        {fulfilmentOf(o) === 'accepted' && <><p className="text-xs">Scan seller pickup QR:</p>
          <QrScan expectSide="pickup" orderId={o.id} onCode={async code => { await updateDoc(doc(db, 'orders', o.id), { fulfilmentStatus: 'out_for_delivery', pickedUpAt: serverTimestamp(), pickupCodeProof: code }); }} /></>}
        {fulfilmentOf(o) === 'out_for_delivery' && <><p className="text-xs">Scan buyer delivery QR:</p>
          <QrScan expectSide="delivery" orderId={o.id} onCode={async code => { await updateDoc(doc(db, 'orders', o.id), { fulfilmentStatus: 'delivered', deliveredAt: serverTimestamp(), deliveryCodeProof: code }); }} /></>}
      </Card>)}
    </div>
  </section>;
}
