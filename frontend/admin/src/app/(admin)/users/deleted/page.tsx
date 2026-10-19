'use client';

/**
 * Deleted Users admin page.
 *
 * Lists every row where users.deleted_at IS NOT NULL (migration 0083).
 * Operator can either Restore (clear deleted_at — user is active again) or
 * Permanently Delete (nuclear purge: wipes the user row plus every related
 * trade / deposit / withdrawal / KYC / IB record forever).
 *
 * Two-step design: a user must be soft-deleted on /users first; the
 * permanent-delete endpoint refuses rows that aren't already soft-deleted.
 * That protects an operator from a single-click "oops, wrong row".
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { ArrowLeft, Loader2, RotateCcw, Search, Trash2, Users as UsersIcon, X } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { cn } from '@/lib/utils';


// Same inline Modal shape used by /users/page.tsx so the two pages feel
// identical. (Both would benefit from being lifted into
// components/ui/Modal.tsx in a later housekeeping pass.)
function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center animate-fade-in">
      <div className="absolute inset-0 bg-bg-base/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-bg-secondary border border-border-primary rounded-t-xl sm:rounded-xl shadow-modal w-full sm:max-w-lg sm:mx-4 p-6 animate-slide-down">
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-base font-bold text-text-primary">{title}</h3>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-bg-hover transition-fast text-text-tertiary hover:text-text-primary">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

interface DeletedUser {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: string;
  deleted_at: string | null;
  created_at: string | null;
}

export default function DeletedUsersPage() {
  const [items, setItems] = useState<DeletedUser[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [perPage] = useState(20);

  const [restoreModal, setRestoreModal] = useState<DeletedUser | null>(null);
  const [purgeModal, setPurgeModal] = useState<DeletedUser | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
      if (search.trim()) params.set('search', search.trim());
      const res = await adminApi.get<{ items: DeletedUser[]; total: number }>(
        `/users/deleted/?${params.toString()}`,
      );
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load deleted users');
    } finally {
      setLoading(false);
    }
  }, [page, perPage, search]);

  useEffect(() => { load(); }, [load]);

  const submitRestore = async () => {
    if (!restoreModal) return;
    setSubmitting(true);
    try {
      await adminApi.post(`/users/${restoreModal.id}/restore`, {});
      toast.success(`${restoreModal.email} restored`);
      setRestoreModal(null);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Restore failed');
    } finally {
      setSubmitting(false);
    }
  };

  const submitPurge = async () => {
    if (!purgeModal) return;
    setSubmitting(true);
    try {
      await adminApi.delete(`/users/${purgeModal.id}/permanent`);
      toast.success(`${purgeModal.email} permanently deleted`);
      setPurgeModal(null);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Permanent delete failed');
    } finally {
      setSubmitting(false);
    }
  };

  const fmtDate = (iso: string | null) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString(); } catch { return iso; }
  };

  const pages = Math.max(1, Math.ceil(total / perPage));

  return (
    <>
      <div className="p-6 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2 text-xs text-text-tertiary mb-1">
              <Link href="/users" className="inline-flex items-center gap-1 hover:text-text-primary transition-fast">
                <ArrowLeft size={12} /> Users
              </Link>
            </div>
            <h1 className="text-lg font-semibold text-text-primary">Deleted Users</h1>
            <p className="text-xxs text-text-tertiary mt-0.5">
              Soft-deleted rows kept for audit + restore. Permanent delete is a second step from here.
            </p>
          </div>
          <div className="text-xs text-text-tertiary">
            {loading ? 'Loading…' : `${total} deleted user${total === 1 ? '' : 's'}`}
          </div>
        </div>

        <div className="bg-bg-secondary border border-border-primary rounded-md">
          <div className="p-3 border-b border-border-primary">
            <div className="relative max-w-sm">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-tertiary" />
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search by email / name / phone…"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-bg-input border border-border-primary rounded-md focus:outline-none focus:border-accent"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            {loading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 size={20} className="animate-spin text-text-tertiary" />
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-text-tertiary">
                <UsersIcon size={28} className="mb-2 opacity-40" />
                <p className="text-sm">No deleted users</p>
                <p className="text-xs mt-0.5">Rows show up here after an admin presses Delete on <Link href="/users" className="text-accent hover:underline">Users</Link>.</p>
              </div>
            ) : (
              <table className="w-full min-w-[760px]">
                <thead>
                  <tr className="border-b border-border-primary bg-bg-tertiary/40">
                    {['Name', 'Email', 'Role', 'Deleted', 'Member Since', 'Actions'].map((h) => (
                      <th key={h} className={cn(
                        'px-4 py-2.5 text-left text-xxs font-medium text-text-tertiary uppercase tracking-wide',
                        h === 'Actions' && 'text-right',
                      )}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((u) => (
                    <tr key={u.id} className="border-b border-border-primary/50 hover:bg-bg-hover transition-fast">
                      <td className="px-4 py-2.5 text-xs text-text-primary">{u.name}</td>
                      <td className="px-4 py-2.5 text-xs text-text-secondary">{u.email}</td>
                      <td className="px-4 py-2.5 text-xs text-text-tertiary">{u.role}</td>
                      <td className="px-4 py-2.5 text-xs text-text-tertiary tabular-nums">{fmtDate(u.deleted_at)}</td>
                      <td className="px-4 py-2.5 text-xs text-text-tertiary tabular-nums">{fmtDate(u.created_at)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setRestoreModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xxs font-medium bg-success/15 text-success border border-success/30 hover:bg-success/25 transition-fast"
                          >
                            <RotateCcw size={11} /> Restore
                          </button>
                          <button
                            type="button"
                            onClick={() => setPurgeModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xxs font-medium bg-danger/15 text-danger border border-danger/30 hover:bg-danger/25 transition-fast"
                          >
                            <Trash2 size={11} /> Permanent
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {!loading && items.length > 0 && pages > 1 && (
            <div className="flex items-center justify-end gap-2 px-3 py-2 border-t border-border-primary">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded text-xs text-text-secondary border border-border-primary disabled:opacity-50 hover:bg-bg-hover transition-fast"
              >Prev</button>
              <span className="text-xxs text-text-tertiary tabular-nums">Page {page} of {pages}</span>
              <button
                type="button"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
                className="px-2.5 py-1 rounded text-xs text-text-secondary border border-border-primary disabled:opacity-50 hover:bg-bg-hover transition-fast"
              >Next</button>
            </div>
          )}
        </div>
      </div>

      {/* Restore modal */}
      <Modal open={!!restoreModal} onClose={() => setRestoreModal(null)} title={`Restore ${restoreModal?.name}?`}>
        <div className="space-y-4">
          <div className="p-4 rounded-lg bg-success/10 border border-success/20">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-success/20 border border-success/30 flex items-center justify-center shrink-0">
                <RotateCcw size={18} className="text-success" />
              </div>
              <div>
                <p className="text-sm font-semibold text-success">User will be active again</p>
                <p className="text-xs text-text-secondary mt-1">{restoreModal?.email}</p>
              </div>
            </div>
          </div>
          <p className="text-xs text-text-secondary">
            They will be able to sign in again. All their original data — trades, deposits, KYC, IB history — is unchanged.
          </p>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setRestoreModal(null)} className="px-5 py-2.5 rounded-lg text-sm font-medium text-text-secondary border border-border-primary hover:bg-bg-hover transition-fast">Cancel</button>
            <button type="button" onClick={submitRestore} disabled={submitting} className="px-5 py-2.5 rounded-lg text-sm font-medium bg-success text-white hover:opacity-90 disabled:opacity-50 transition-fast inline-flex items-center gap-2">
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
              Restore User
            </button>
          </div>
        </div>
      </Modal>

      {/* Permanent delete modal */}
      <Modal open={!!purgeModal} onClose={() => setPurgeModal(null)} title={`Permanently delete ${purgeModal?.name}?`}>
        <div className="space-y-4">
          <div className="p-4 rounded-lg bg-danger/10 border border-danger/20">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-danger/20 border border-danger/30 flex items-center justify-center shrink-0">
                <Trash2 size={18} className="text-danger" />
              </div>
              <div>
                <p className="text-sm font-semibold text-danger">⚠ Permanent — cannot be undone</p>
                <p className="text-xs text-text-secondary mt-1">{purgeModal?.email}</p>
              </div>
            </div>
          </div>
          <div className="p-3 rounded-lg bg-bg-tertiary border border-border-primary text-xs text-text-secondary space-y-1.5">
            <p className="font-semibold text-text-primary">This permanently deletes:</p>
            <ul className="list-disc pl-5 space-y-0.5">
              <li>All trading accounts &amp; their history (trades, orders, positions)</li>
              <li>Wallet balances, deposits, withdrawals, transactions</li>
              <li>Copy-trade allocations, master accounts, IB profile &amp; commissions</li>
              <li>KYC documents, support tickets, sessions, notifications</li>
              <li>The user row itself</li>
            </ul>
            <p className="pt-1 text-text-tertiary">Audit log keeps the admin action + the email string, but every other row is gone.</p>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setPurgeModal(null)} className="px-5 py-2.5 rounded-lg text-sm font-medium text-text-secondary border border-border-primary hover:bg-bg-hover transition-fast">Cancel</button>
            <button type="button" onClick={submitPurge} disabled={submitting} className="px-5 py-2.5 rounded-lg text-sm font-medium bg-danger text-white hover:bg-sell-light disabled:opacity-50 transition-fast inline-flex items-center gap-2">
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
              Permanently Delete
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
