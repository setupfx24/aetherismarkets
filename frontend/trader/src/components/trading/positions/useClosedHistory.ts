import { useState, useEffect, useCallback, useRef } from 'react';
import api from '@/lib/api/client';
import type { ClosedTrade, TabId } from './_shared';

/**
 * Closed-trade history read model for the positions panel. Owns the history
 * list + server total + loading flag, and keeps them fresh: load when the
 * History tab opens, poll every 4s while it's visible, react to `trade:closed`
 * events, clear + refetch on account switch, and reload when an open position
 * disappears (a close the event bus didn't cover, e.g. copy-trade closes).
 */
export function useClosedHistory({ activeAccountId, activeTab, openPositionsCount }: {
  activeAccountId: string | undefined;
  activeTab: TabId;
  openPositionsCount: number;
}) {
  const [historyTrades, setHistoryTrades] = useState<ClosedTrade[]>([]);
  const [historyTotal, setHistoryTotal] = useState<number | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const loadHistory = useCallback(async (opts: { silent?: boolean } = {}) => {
    if (!activeAccountId) {
      setHistoryTrades([]);
      return;
    }
    // Silent polls skip the loading toggle so the list doesn't
    // flicker into a "Loading history…" placeholder every 4 s.
    if (!opts.silent) setHistoryLoading(true);
    try {
      const res = await api.get<{ items?: ClosedTrade[]; total?: number } | ClosedTrade[]>('/portfolio/trades', {
        page: '1',
        per_page: '200',
        account_id: activeAccountId,
      });
      setHistoryTrades(
        (res && typeof res === 'object' && 'items' in res ? res.items : Array.isArray(res) ? res : []) || [],
      );
      setHistoryTotal(
        res && typeof res === 'object' && 'total' in res && Number.isFinite(Number(res.total))
          ? Number(res.total)
          : null,
      );
    } catch {
      // Silent polls swallow errors — last-known list stays put.
      if (!opts.silent) setHistoryTrades([]);
    }
    if (!opts.silent) setHistoryLoading(false);
  }, [activeAccountId]);

  useEffect(() => {
    if (activeTab === 'history') void loadHistory();
  }, [activeTab, loadHistory]);

  // Live refresh while the History tab is open. Without this, when a
  // trade closes via SL/TP (or admin action) the user has to manually
  // switch tabs to see it. Poll only when this tab is the visible one
  // and the browser tab itself isn't backgrounded.
  useEffect(() => {
    if (activeTab !== 'history') return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadHistory({ silent: true });
    }, 4000);
    return () => clearInterval(interval);
  }, [activeTab, loadHistory]);

  // Push refresh: the trading layout broadcasts `trade:closed` whenever
  // the SL/TP engine notifies us over WebSocket. Pull the new history row
  // immediately instead of waiting up to 4s for the next poll, so a fill
  // is visible the moment it happens — and works whether or not the
  // History tab is the active one.
  useEffect(() => {
    const onClosed = () => { void loadHistory({ silent: true }); };
    window.addEventListener('trade:closed', onClosed);
    return () => window.removeEventListener('trade:closed', onClosed);
  }, [loadHistory]);

  // Drop the previous account's rows the moment the account switches — the
  // silent refetch below would otherwise leave them visible until it lands.
  useEffect(() => {
    setHistoryTrades([]);
    setHistoryTotal(null);
  }, [activeAccountId]);

  // Load closed-trade history once on mount (and again on account switch,
  // since loadHistory is keyed on the account id) so the "Closed Positions"
  // count badge is accurate immediately — not 0 until the tab is opened.
  useEffect(() => {
    void loadHistory({ silent: true });
  }, [loadHistory]);

  // Reload history whenever an open position disappears (count drops) — a
  // close happened. This covers copy-trade closes on a follower account,
  // which close the position server-side via the copy engine but don't emit
  // a `trade:closed` event, so the History tab would otherwise stay stale.
  const prevOpenCountRef = useRef(openPositionsCount);
  useEffect(() => {
    if (openPositionsCount < prevOpenCountRef.current) {
      void loadHistory({ silent: true });
    }
    prevOpenCountRef.current = openPositionsCount;
  }, [openPositionsCount, loadHistory]);

  return { historyTrades, historyTotal, historyLoading, loadHistory };
}
