import { useState } from 'react';
import { decideSeller, fetchPendingSellers, getSellerIdProofUrl } from './adminService';
import { displayName } from './adminLogic';
import { ActionDialog, Badge, Btn, Card, EmptyState, ErrorState, RefreshButton, Spinner, type ActionDialogProps } from './ui';
import { formatDate, useLoader } from './uiHelpers';
import type { TabProps } from './types';

type Dialog = Omit<ActionDialogProps, 'onClose'>;
const ID_LABEL: Record<string, string> = {
  passport: 'Passport', driving_licence: 'UK driving licence', brp: 'BRP', other: 'Other photo ID',
};
const shareCode = (c = '') => c.replace(/^(.{3})(.{3})(.{3})$/, '$1 $2 $3');

/** Sellers asking to withdraw their balance: check the ID and the GOV.UK share code, then approve or reject. */
export function SellersTab({ toast }: TabProps) {
  const { data, error, loading, reload } = useLoader(fetchPendingSellers);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorState message={error ?? 'Could not load the queue.'} onRetry={reload} />;

  const openId = async (uid: string) => {
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    try {
      const url = await getSellerIdProofUrl(uid);
      if (win) win.location.href = url; else window.location.assign(url);
    } catch (e) {
      win?.close();
      toast.error((e as Error).message || 'Could not open the ID.');
    }
  };

  const decide = (uid: string, label: string, decision: 'approved' | 'rejected') => setDialog({
    title: decision === 'approved' ? `Approve ${label} for withdrawals?` : `Reject ${label}?`,
    description: decision === 'approved'
      ? 'Only approve after you opened the ID and checked the share code on GOV.UK. This marks both verified.'
      : 'The seller sees this reason and can fix it and submit again.',
    confirmLabel: decision === 'approved' ? 'Approve' : 'Reject',
    tone: decision === 'approved' ? 'primary' : 'danger',
    action: `seller_compliance_${decision}`,
    reasonLabel: decision === 'approved' ? 'Note (optional)' : 'Reason the seller will see',
    onConfirm: async (reason) => {
      await decideSeller({ id: uid, label }, decision, reason);
      toast.success(decision === 'approved' ? `${label} is approved for withdrawals.` : `${label} was sent back.`);
      reload();
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-slate-400">{data.length} waiting</p>
        <RefreshButton onClick={reload} />
      </div>
      {data.length === 0 ? <EmptyState>No sellers are waiting for review.</EmptyState> : (
        <div className="space-y-3">
          {data.map(({ uid, compliance: c, user }) => {
            const label = displayName(user) || uid;
            return (
              <Card key={uid}>
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-sm font-black text-slate-900">{label}</p>
                  <p className="truncate text-[11px] font-medium text-slate-400">{user?.email}{user?.mobileNumber ? ` · ${user.mobileNumber}` : ''}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Badge tone={c.stripeAccountLinked ? 'green' : 'amber'}>{c.stripeAccountLinked ? 'Bank linked' : 'Bank not linked'}</Badge>
                    <Badge>Submitted {formatDate(c.submittedAt)}</Badge>
                  </div>
                </div>
                <div className="mt-3 space-y-2 rounded-2xl bg-slate-50 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><b>ID:</b> {ID_LABEL[c.idProof?.documentType] ?? 'ID'}</span>
                    <Btn onClick={() => openId(uid)}>View ID</Btn>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><b>Right to work:</b> {c.rightToWork?.route === 'british_irish'
                      ? 'British or Irish citizen (check the passport is British or Irish)'
                      : <>share code <span className="font-mono">{shareCode(c.rightToWork?.shareCode)}</span></>} · born {c.rightToWork?.dateOfBirth}</span>
                    {c.rightToWork?.route !== 'british_irish' && <a href="https://www.gov.uk/view-right-to-work" target="_blank" rel="noreferrer noopener" className="text-[11px] font-bold text-indigo-600 underline">Check on GOV.UK</a>}
                  </div>
                  <p className="text-[10px] text-slate-400">Name and photo must match the account and the GOV.UK result. ID must be in date.</p>
                </div>
                <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
                  <Btn tone="danger" onClick={() => decide(uid, label, 'rejected')}>Reject</Btn>
                  <Btn tone="primary" onClick={() => decide(uid, label, 'approved')}>Approve</Btn>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {dialog && <ActionDialog {...dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
