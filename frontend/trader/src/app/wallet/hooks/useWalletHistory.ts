import { useState, useEffect, useCallback } from 'react';
import api from '@/lib/api/client';
import { usePagination } from '@/components/ui/Pagination';
import type { WalletListItem, FundsTab } from '../_shared';

/**
 * Transaction-history read layer. Merges settled deposits, withdrawals and
 * internal transfer legs into one reverse-chronological list, paginated at
 * 10/page, and (re)loads it whenever the History tab is active.
 */
export function useWalletHistory(tab: FundsTab) {
  const [historyItems, setHistoryItems] = useState<WalletListItem[]>([]);
  const historyPager = usePagination(historyItems, 10);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Lazy-load history items when the user lands on the History tab.
  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const [dep, wd, txn] = await Promise.allSettled([
        api.get<{ items?: WalletListItem[] }>('/wallet/deposits'),
        api.get<{ items?: WalletListItem[] }>('/wallet/withdrawals'),
        api.get<{ items?: (WalletListItem & { description?: string })[] }>('/wallet/transactions'),
      ]);
      const depItems = dep.status === 'fulfilled' ? dep.value?.items || [] : [];
      const wdItems = wd.status === 'fulfilled' ? wd.value?.items || [] : [];
      const txnItems = txn.status === 'fulfilled' ? txn.value?.items || [] : [];
      // Transaction History should only surface SETTLED activity. A
      // Razorpay popup that was opened and closed without paying, or
      // an LB request still awaiting admin review, are in-progress
      // states — they belong in the Deposit tab's "Your requests"
      // panel, not here.
      const SETTLED_STATUSES = new Set([
        'approved', 'auto_approved', 'completed', 'paid',
        'rejected', 'failed', 'cancelled',
      ]);
      const settledDeposits = depItems.filter((d) =>
        SETTLED_STATUSES.has(String(d.status || '').toLowerCase()),
      );
      const settledWithdrawals = wdItems.filter((w) =>
        SETTLED_STATUSES.has(String(w.status || '').toLowerCase()),
      );
      // Internal transfer legs (trading ↔ main wallet). Deposits/withdrawals
      // are already fetched above, so we pull only the 'transfer' rows here to
      // avoid double-listing. Each transfer surfaces both legs (out of one
      // bucket, into the other) with its own descriptive label.
      const transferItems: WalletListItem[] = txnItems
        .filter((t) => (t.type || '').toLowerCase() === 'transfer')
        .map((t) => ({ ...t, method: t.description || t.method }));
      const merged = [...settledDeposits, ...settledWithdrawals, ...transferItems].sort((a, b) => {
        const ad = a.created_at ? Date.parse(a.created_at) : 0;
        const bd = b.created_at ? Date.parse(b.created_at) : 0;
        return bd - ad;
      });
      setHistoryItems(merged);
    } catch {
      setHistoryItems([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== 'history') return;
    void loadHistory();
  }, [tab, loadHistory]);

  return { historyItems, historyLoading, historyPager };
}
