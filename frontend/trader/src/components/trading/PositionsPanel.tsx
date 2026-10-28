'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTradingStore, type Position, type InstrumentInfo } from '@/stores/tradingStore';
import { clsx } from 'clsx';
import api from '@/lib/api/client';
import toast from 'react-hot-toast';
import { sounds, unlockAudio } from '@/lib/sounds';
import { grossPnl } from '@/lib/pnl';
import { closeReasonLabel, tradeTypeChip } from '@/lib/closeReason';
import {
  RefreshCw,
  Download,
  Pencil,
  Check,
  X,
  Plus,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  Layers,
  LayoutGrid,
  LayoutList,
  ArrowRight,
  Share2,
} from 'lucide-react';
import { ActiveAccountBadge } from '@/components/trading/ActiveAccountBadge';
import dynamic from 'next/dynamic';
import AnimatedPrice from '@/components/ui/AnimatedPrice';

// Lazy: ShareTradeModal pulls in html-to-image (~50KB) which is only needed
// when the user actually opens the share dialog — keep it out of the
// terminal's initial bundle.
const ShareTradeModal = dynamic(() => import('@/components/trading/ShareTradeModal'), { ssr: false });

import {
  ClosedTrade, CloseModal, SltpEdit, BulkCloseType, TabId, PositionsPanelProps,
  closeReasonBadge, downloadCsv, estimatePositionMargin,
  partitionCloneLots, snapLotsForCloseFraction, formatLotsInput,
} from './positions/_shared';
import { AiBadge, TerminalPositionStaticCard } from './positions/_components';
import { OpenPositionsTab } from './positions/OpenPositionsTab';
import { PendingOrdersTab } from './positions/PendingOrdersTab';
import { TradeHistoryTab } from './positions/TradeHistoryTab';

export default function PositionsPanel({ variant = 'default' }: PositionsPanelProps) {
  const isTerminal = variant === 'terminal';
  // Narrow selectors: this panel re-renders on position/account updates but no
  // longer on unrelated slices (action references are stable in zustand).
  const positions = useTradingStore((s) => s.positions);
  const pendingOrders = useTradingStore((s) => s.pendingOrders);
  const activeAccount = useTradingStore((s) => s.activeAccount);
  const accounts = useTradingStore((s) => s.accounts);
  const removePosition = useTradingStore((s) => s.removePosition);
  const updatePosition = useTradingStore((s) => s.updatePosition);
  const refreshPositions = useTradingStore((s) => s.refreshPositions);
  const refreshAccount = useTradingStore((s) => s.refreshAccount);
  const resolvePositionId = useTradingStore((s) => s.resolvePositionId);
  const instruments = useTradingStore((s) => s.instruments);
  const [activeTab, setActiveTab] = useState<TabId>('open');
  const [historyTrades, setHistoryTrades] = useState<ClosedTrade[]>([]);
  // Server-reported TOTAL closed trades — the list holds only the latest page
  // (200), so counts must come from here, not items.length.
  const [historyTotal, setHistoryTotal] = useState<number | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [closeModal, setCloseModal] = useState<CloseModal>(null);
  const [closeSubmitting, setCloseSubmitting] = useState(false);
  const [toolbarBusy, setToolbarBusy] = useState(false);
  const [sltpEdit, setSltpEdit] = useState<SltpEdit>(null);
  const [sltpSaving, setSltpSaving] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<BulkCloseType | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  /** Terminal open tab: static trade cards vs compact table. */
  const [terminalOpenCardView, setTerminalOpenCardView] = useState(false);
  const [sharePosition, setSharePosition] = useState<Position | null>(null);
  // Portfolio-wide share opened from the toolbar — no single position is
  // involved, so it is tracked separately from `sharePosition`.
  const [shareScope, setShareScope] = useState<'open' | 'history' | null>(null);

  // Position ids opened by AI strategy instances — used only to render the
  // small "AI" badge next to the symbol. Fails silently (empty set) so a
  // missing/erroring endpoint can never break the terminal.
  const [aiPositionIds, setAiPositionIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await api.get<{ position_ids?: string[] }>('/ai-strategies/position-ids');
        if (!cancelled) setAiPositionIds(new Set(res?.position_ids ?? []));
      } catch {
        /* cosmetic — keep last known set */
      }
    };
    void load();
    const t = setInterval(() => { void load(); }, 30_000);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

  // GROSS floating P&L — used for Equity / Free Margin AND shown as the
  // account "Floating PL". Commission was already deducted from balance at
  // open, and swap when charged, so everything uses gross; commission and swap
  // are surfaced per-position as their own columns, never folded into P&L.
  const totalPnl = positions.reduce((s, p) => s + (p.profit || 0), 0);

  const profitPositions = positions.filter((p) => (p.profit || 0) > 0);
  const lossPositions = positions.filter((p) => (p.profit || 0) < 0);

  useEffect(() => {
    if (!closeModal && !bulkConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (bulkConfirm) setBulkConfirm(null);
      else setCloseModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeModal, bulkConfirm]);

  const getDigits = (symbol: string) => {
    const inst = instruments.find((i) => i.symbol === symbol);
    return inst?.digits ?? 5;
  };

  const accountLabel = (accountId: string) => {
    const a = accounts.find((x) => x.id === accountId);
    return a?.account_number ?? accountId.slice(0, 8);
  };

  // History is scoped to the ACTIVE account — without account_id the endpoint
  // returns every account's trades, so switching accounts showed the same
  // (mixed) history everywhere. Keyed on the account id so the callback
  // identity changes on switch and every effect below refetches.
  const activeAccountId = activeAccount?.id;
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
  const prevOpenCountRef = useRef(positions.length);
  useEffect(() => {
    if (positions.length < prevOpenCountRef.current) {
      void loadHistory({ silent: true });
    }
    prevOpenCountRef.current = positions.length;
  }, [positions.length, loadHistory]);

  const closePosition = (id: string, lots?: number) => {
    unlockAudio();
    // Close modal instantly — don't wait for API
    setCloseModal(null);
    setCloseSubmitting(false);

    // The server usually confirms a fresh trade's real id within a poll tick
    // or two of it opening (resolvePositionId), well before the store
    // actually swaps this row's DISPLAYED id over (kept stable for ~5s to
    // avoid a remount — see tradingStore.refreshPositions). Resolve first so
    // Close doesn't sit blocked for the full 5s over a purely cosmetic delay.
    const realId = resolvePositionId(id);
    if (realId.startsWith('optim-')) {
      toast('Trade still settling — try again in a moment', { icon: '⏳' });
      refreshPositions().catch(() => {});
      return;
    }

    const body: Record<string, unknown> = {};
    if (lots) body.lots = lots;

    // Optimistic: remove from UI immediately for full close. `id` (the
    // DISPLAYED id), not `realId` — that's the row's actual key in the store.
    if (!lots) removePosition(id);

    void (async () => {
      try {
        const res = await api.post<{ profit?: number; close_price?: number; remaining_lots?: number }>(
          `/positions/${realId}/close`,
          body,
          { timeoutMs: 8_000 },
        );
        const pnl = res.profit ?? 0;
        const sign = pnl >= 0 ? '+' : '';
        pnl >= 0 ? sounds.profit() : sounds.loss();

        if (res.remaining_lots && res.remaining_lots > 0) {
          toast.success(`Partial @ ${res.close_price} | P&L: ${sign}$${pnl.toFixed(2)} | ${res.remaining_lots} lots left`);
        } else {
          toast.success(`Closed @ ${res.close_price} | P&L: ${sign}$${pnl.toFixed(2)}`);
        }
        Promise.all([refreshPositions(), refreshAccount(), loadHistory()]).catch(() => {});
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Close failed');
        // Restore position if close failed
        refreshPositions().catch(() => {});
      }
    })();
  };

  const executeBulkClose = async (type: BulkCloseType) => {
    setBulkConfirm(null);
    setBulkBusy(true);

    // Reconcile any optimistic rows (id prefix "optim-") into real server
    // UUIDs before sending the close batch. Calling /positions/optim-xxx/
    // close trips Pydantic's UUID validator. We force-refresh and poll the
    // store for up to ~3s; almost always the next refresh swaps the id.
    const pickTargets = () => {
      const fresh = useTradingStore.getState().positions;
      const filtered =
        type === 'profit'
          ? fresh.filter((p) => (p.profit || 0) > 0)
          : type === 'loss'
            ? fresh.filter((p) => (p.profit || 0) < 0)
            : fresh;
      return filtered;
    };

    let candidates = pickTargets();
    if (candidates.some((p) => p.id.startsWith('optim-'))) {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline && candidates.some((p) => p.id.startsWith('optim-'))) {
        try {
          await refreshPositions();
        } catch {}
        candidates = pickTargets();
        if (candidates.every((p) => !p.id.startsWith('optim-'))) break;
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    const targets = candidates.filter((p) => !p.id.startsWith('optim-'));
    const stillUnsettled = candidates.length - targets.length;
    if (targets.length === 0) {
      toast(
        stillUnsettled > 0
          ? `${stillUnsettled} trade${stillUnsettled > 1 ? 's' : ''} still settling — try again in a moment`
          : type === 'profit'
            ? 'No profitable positions to close'
            : type === 'loss'
              ? 'No losing positions to close'
              : 'No open positions',
        { icon: 'ℹ️' },
      );
      setBulkBusy(false);
      return;
    }
    if (stillUnsettled > 0) {
      // We waited up to 3s for the server to acknowledge these and it
      // still hasn't — skip them this round so the rest can close.
      toast(`${stillUnsettled} trade${stillUnsettled > 1 ? 's' : ''} not yet acknowledged by the server — skipping`, { icon: '⏳' });
    }
    // Parallel close — each /positions/{id}/close acquires its own row lock,
    // so they can race safely. Sequential awaits were both slow AND let stale
    // store updates between calls drop trades that should have been closed.
    // Promise.allSettled keeps going on individual failures so one bad close
    // doesn't abandon the rest.
    const results = await Promise.allSettled(
      targets.map((pos) =>
        api
          .post<{ profit?: number; close_price?: number }>(`/positions/${pos.id}/close`, {})
          .then((res) => ({ id: pos.id, profit: res.profit ?? 0 })),
      ),
    );

    let closed = 0;
    let netProfit = 0;
    const errors: string[] = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        closed++;
        netProfit += r.value.profit;
        removePosition(r.value.id);
      } else {
        const msg = r.reason instanceof Error ? r.reason.message : String(r.reason);
        const sym = targets[i]?.symbol ?? 'position';
        errors.push(`${sym}: ${msg}`);
      }
    });
    if (closed > 0) (netProfit >= 0 ? sounds.profit() : sounds.loss());

    if (closed > 0) {
      toast.success(`${closed} position${closed > 1 ? 's' : ''} closed`);
    }
    if (errors.length > 0) {
      // Show one toast per distinct error message so the user actually sees
      // the backend's reason instead of an opaque "N failed" count.
      const unique = Array.from(new Set(errors));
      unique.slice(0, 3).forEach((m) => toast.error(m));
      if (unique.length > 3) toast.error(`+${unique.length - 3} more failures (see console)`);
      console.error('[bulk-close]', errors);
    }
    refreshPositions();
    refreshAccount();
    void loadHistory();
    setBulkBusy(false);
  };

  const saveSltpEdit = async () => {
    if (!sltpEdit) return;
    const positionId = sltpEdit.positionId;
    setSltpSaving(true);
    try {
      // An empty field means "remove this bracket" → send null so the backend
      // clears it (and the chart line disappears). A filled field sets it.
      const slVal = sltpEdit.sl.trim();
      const tpVal = sltpEdit.tp.trim();
      const body: Record<string, unknown> = {
        stop_loss: slVal === '' || slVal === '—' ? null : parseFloat(slVal),
        take_profit: tpVal === '' || tpVal === '—' ? null : parseFloat(tpVal),
      };
      // Optimistically patch the store so the chart SL/TP line moves / appears
      // / disappears the instant Save is pressed, before the PUT round-trips.
      // The chart draws its lines from these same position fields.
      // Store Position uses number|undefined; a removed bracket becomes
      // undefined (the chart's `!= null` check hides the line either way).
      updatePosition(positionId, {
        stop_loss: body.stop_loss == null ? undefined : (body.stop_loss as number),
        take_profit: body.take_profit == null ? undefined : (body.take_profit as number),
      });
      await api.put(`/positions/${positionId}`, body);
      toast.success('SL/TP updated');
      setSltpEdit(null);
      await refreshPositions();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to update SL/TP');
      // Rejected (e.g. level on wrong side) — reload so the optimistic line
      // snaps back to the server's truth.
      refreshPositions().catch(() => {});
    } finally {
      setSltpSaving(false);
    }
  };

  const handleRefresh = async () => {
    setToolbarBusy(true);
    try {
      if (activeTab === 'history') {
        await loadHistory();
        toast.success('History updated');
      } else {
        await refreshPositions();
        await refreshAccount();
        toast.success('Updated');
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setToolbarBusy(false);
    }
  };

  const exportOpenCsv = () => {
    const rows: (string | number)[][] = [
      [
        'Account',
        'Symbol',
        'Side',
        'Qty',
        'Open Price',
        'Current',
        'P&L (gross)',
        'Commission',
        'Swap',
        'SL',
        'TP',
      ],
    ];
    for (const pos of positions) {
      const d = getDigits(pos.symbol);
      const comm = pos.commission || 0;
      const swap = pos.swap || 0;
      const gross = pos.profit || 0;
      rows.push([
        accountLabel(pos.account_id),
        pos.symbol,
        pos.side,
        pos.lots,
        pos.open_price.toFixed(d),
        (pos.current_price ?? '').toString() ? Number(pos.current_price).toFixed(d) : '',
        gross.toFixed(2),
        comm.toFixed(2),
        swap.toFixed(2),
        pos.stop_loss != null ? pos.stop_loss : '',
        pos.take_profit != null ? pos.take_profit : '',
      ]);
    }
    downloadCsv(`open-positions-${Date.now()}.csv`, rows);
    toast.success('CSV downloaded');
  };

  const exportPendingCsv = () => {
    const rows: (string | number)[][] = [
      ['Account', 'Symbol', 'Side', 'Type', 'Qty', 'Price', 'SL', 'TP'],
    ];
    for (const o of pendingOrders) {
      const d = getDigits(o.symbol);
      rows.push([
        accountLabel(o.account_id),
        o.symbol,
        o.side,
        o.order_type,
        o.lots,
        o.price.toFixed(d),
        o.stop_loss != null ? o.stop_loss : '',
        o.take_profit != null ? o.take_profit : '',
      ]);
    }
    downloadCsv(`pending-orders-${Date.now()}.csv`, rows);
    toast.success('CSV downloaded');
  };

  const exportHistoryCsv = () => {
    const rows: (string | number)[][] = [
      [
        'Symbol',
        'Side',
        'Qty',
        'Open Price',
        'Close Price',
        'P&L (gross)',
        'Commission',
        'Swap',
        'Close reason',
        'Closed At',
      ],
    ];
    for (const t of historyTrades) {
      const d = getDigits(t.symbol);
      const comm = t.commission || 0;
      const swap = t.swap || 0;
      const gross = t.pnl || 0;
      rows.push([
        t.symbol,
        t.side,
        t.lots,
        t.open_price.toFixed(d),
        t.close_price.toFixed(d),
        gross.toFixed(2),
        comm.toFixed(2),
        swap.toFixed(2),
        closeReasonBadge(t.close_reason, t.close_price, d).label,
        t.close_time,
      ]);
    }
    downloadCsv(`trade-history-${Date.now()}.csv`, rows);
    toast.success('CSV downloaded');
  };

  const tabs: { id: TabId; label: string; count: number }[] = [
    { id: 'open', label: 'Open', count: positions.length },
    { id: 'pending', label: 'Pending', count: pendingOrders.length },
    { id: 'history', label: 'History', count: historyTotal ?? historyTrades.length },
  ];

  const exportCurrentCsv = () => {
    if (activeTab === 'open') exportOpenCsv();
    else if (activeTab === 'pending') exportPendingCsv();
    else exportHistoryCsv();
  };

  const accountMetrics = activeAccount
    ? [
        { label: 'Balance', value: activeAccount.balance as number },
        { label: 'Credit', value: activeAccount.credit || 0 },
        { label: 'Equity', value: activeAccount.balance + (activeAccount.credit || 0) + totalPnl },
        { label: 'Used Margin', value: activeAccount.margin_used },
        {
          label: 'Free Margin',
          value: activeAccount.balance + (activeAccount.credit || 0) + totalPnl - activeAccount.margin_used,
          color: 'text-info' as const,
        },
        {
          label: 'Floating PL',
          value: totalPnl,
          color: totalPnl >= 0 ? 'text-buy' : 'text-sell',
          signed: true as const,
        },
      ]
    : [];

  const th = 'text-left text-[10px] font-bold uppercase tracking-wider text-text-tertiary px-3 py-2.5 whitespace-nowrap';
  const td = 'px-3 py-2.5 text-[11px] sm:text-xs text-text-primary tabular-nums align-middle';
  // Right-aligned variants for numeric columns (qty / prices / P&L) so values line up.
  const thNum = clsx(th, '!text-right');
  const tdNum = clsx(td, 'text-right');
  const theadRowClass = 'border-b border-border-primary/60 bg-bg-secondary/40';
  const tbodyRowClass = 'border-b border-border-primary/25 hover:bg-bg-hover/40 transition-colors';

  const tabTitle = (id: TabId) =>
    id === 'open' ? 'Positions' : id === 'history' ? 'Closed Positions' : 'Pending';


  return (
    <div className={clsx('h-full w-full min-w-0 flex flex-col min-h-0', isTerminal ? 'bg-bg-base' : 'bg-bg-primary')}>
      {!isTerminal && activeAccount && (
        <div className="px-2 py-2 shrink-0 space-y-2 border-b border-border-glass bg-bg-secondary/30">
          <ActiveAccountBadge account={activeAccount} variant="compact" />
          <div className="flex flex-wrap gap-x-4 gap-y-1 items-center justify-between sm:justify-start text-[10px] sm:text-xs">
            {accountMetrics.map((item) => (
              <div key={item.label} className="flex items-baseline gap-1.5 shrink-0">
                <span className="text-text-tertiary font-medium whitespace-nowrap">{item.label}</span>
                <span
                  className={clsx(
                    'font-bold tabular-nums font-mono whitespace-nowrap',
                    'color' in item && item.color ? item.color : 'text-text-primary',
                  )}
                >
                  {'signed' in item && item.signed && item.value >= 0 ? '+' : ''}
                  {item.value.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className={clsx('flex-1 flex flex-col min-h-0 w-full min-w-0', isTerminal ? 'p-0' : 'p-1.5 sm:p-2')}>
        <div
          className={clsx(
            'flex flex-col flex-1 min-h-0 overflow-hidden w-full min-w-0',
            isTerminal
              ? 'rounded-none border-0 bg-transparent shadow-none'
              : 'rounded-xl border border-border-glass bg-bg-secondary/25 shadow-sm',
          )}
        >
          {isTerminal ? (
            <div className="flex shrink-0 items-end justify-between gap-2 sm:gap-4 min-w-0 px-2 sm:px-3 py-2 border-b border-border-primary">
              <div className="flex items-end gap-0 sm:gap-1 min-w-0 overflow-x-auto scrollbar-none no-scrollbar">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={clsx(
                      'shrink-0 px-2 sm:px-2.5 pb-1 text-left transition-colors border-b-2 -mb-px',
                      activeTab === tab.id
                        ? 'text-text-primary border-accent font-semibold text-xs sm:text-sm'
                        : 'text-text-tertiary border-transparent font-medium text-xs sm:text-sm hover:text-text-secondary',
                    )}
                  >
                    <span className="whitespace-nowrap">
                      {tabTitle(tab.id)}
                      <span className="tabular-nums opacity-75 font-normal"> ({tab.count})</span>
                    </span>
                  </button>
                ))}
                <ChevronRight
                  className="w-4 h-4 text-text-tertiary shrink-0 mb-0.5 ml-0.5 opacity-80"
                  aria-hidden
                />
              </div>
              <div className="flex items-end gap-3 sm:gap-4 md:gap-5 shrink-0 min-w-0 overflow-x-auto scrollbar-none no-scrollbar">
                {isTerminal && activeTab === 'open' && (
                  <div className="flex items-center gap-1 shrink-0 pb-0.5">
                    <button
                      type="button"
                      onClick={() => setTerminalOpenCardView((v) => !v)}
                      className={clsx(
                        'p-1.5 rounded-md transition-colors border',
                        terminalOpenCardView
                          ? 'text-accent bg-accent/15 border-accent/35'
                          : 'text-text-secondary hover:text-text-primary hover:bg-bg-hover border-transparent hover:border-border-primary',
                      )}
                      title={terminalOpenCardView ? 'Table view' : 'Card view'}
                      aria-pressed={terminalOpenCardView}
                    >
                      {terminalOpenCardView ? (
                        <LayoutList className="w-4 h-4" strokeWidth={1.75} />
                      ) : (
                        <LayoutGrid className="w-4 h-4" strokeWidth={1.75} />
                      )}
                    </button>
                  </div>
                )}
                <div className="flex items-center gap-0.5 shrink-0 pb-0.5 ml-1 pl-1">
                  <button
                    type="button"
                    onClick={() => void handleRefresh()}
                    disabled={toolbarBusy || (activeTab === 'history' && historyLoading)}
                    className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-bg-hover disabled:opacity-40 transition-colors"
                    title="Refresh"
                  >
                    <RefreshCw className={clsx('w-4 h-4', toolbarBusy && 'animate-spin')} />
                  </button>
                  <button
                    type="button"
                    onClick={exportCurrentCsv}
                    className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors"
                    title="Download CSV"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                  {activeAccountId && activeTab !== 'pending' && (
                    <button
                      type="button"
                      onClick={() => { setSharePosition(null); setShareScope(activeTab === 'history' ? 'history' : 'open'); }}
                      className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors"
                      title={activeTab === 'history' ? 'Share trade history' : 'Share all open positions'}
                    >
                      <Share2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className={clsx('flex shrink-0 border-b border-border-glass', isTerminal ? 'bg-bg-secondary' : 'bg-bg-primary/40')}>
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={clsx(
                      'flex-1 min-w-0 py-2.5 px-1 sm:px-2 text-[10px] sm:text-xs font-bold transition-colors border-b-2 -mb-px',
                      activeTab === tab.id
                        ? clsx('text-text-primary border-[#6366F1]', 'bg-bg-secondary/70')
                        : clsx(
                            'text-text-tertiary border-transparent hover:text-text-secondary',
                            'hover:bg-bg-hover/40',
                          ),
                    )}
                  >
                    <span className="block truncate text-center">{tab.label}</span>
                    <span className="block text-center tabular-nums opacity-90">({tab.count})</span>
                  </button>
                ))}
              </div>

              <div className={clsx('flex items-center justify-between gap-2 px-2 py-1.5 shrink-0 border-b border-border-glass/60', isTerminal ? 'bg-bg-secondary' : 'bg-bg-primary/20')}>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleRefresh()}
                    disabled={toolbarBusy || (activeTab === 'history' && historyLoading)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] sm:text-xs font-semibold text-text-secondary bg-bg-secondary/80 border border-border-glass hover:bg-bg-hover hover:text-text-primary disabled:opacity-50"
                  >
                    <RefreshCw className={clsx('w-3.5 h-3.5', toolbarBusy && 'animate-spin')} />
                    Refresh
                  </button>
                </div>
                <button
                  type="button"
                  onClick={exportCurrentCsv}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] sm:text-xs font-semibold text-text-secondary bg-bg-secondary/80 border border-border-glass hover:bg-bg-hover hover:text-text-primary"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV
                </button>
                {activeAccountId && activeTab !== 'pending' && (
                  <button
                    type="button"
                    onClick={() => { setSharePosition(null); setShareScope(activeTab === 'history' ? 'history' : 'open'); }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] sm:text-xs font-semibold text-text-secondary bg-bg-secondary/80 border border-border-glass hover:bg-bg-hover hover:text-text-primary"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    {activeTab === 'history' ? 'Share history' : 'Share all'}
                  </button>
                )}
              </div>
            </>
          )}

          <div
            className={clsx(
              'flex-1 overflow-auto min-h-0 flex flex-col w-full min-w-0',
              isTerminal ? 'bg-transparent' : 'bg-bg-primary/30',
            )}
          >
            {activeTab === 'open' && (
              <OpenPositionsTab
                accountLabel={accountLabel}
                activeAccount={activeAccount}
                aiPositionIds={aiPositionIds}
                getDigits={getDigits}
                instruments={instruments}
                isTerminal={isTerminal}
                positions={positions}
                saveSltpEdit={saveSltpEdit}
                setCloseModal={setCloseModal}
                setSharePosition={setSharePosition}
                setShareScope={setShareScope}
                setSltpEdit={setSltpEdit}
                sltpEdit={sltpEdit}
                sltpSaving={sltpSaving}
                tbodyRowClass={tbodyRowClass}
                td={td}
                tdNum={tdNum}
                terminalOpenCardView={terminalOpenCardView}
                th={th}
                thNum={thNum}
                theadRowClass={theadRowClass}
              />
            )}

            {activeTab === 'pending' && (
              <PendingOrdersTab
                accountLabel={accountLabel}
                getDigits={getDigits}
                pendingOrders={pendingOrders}
                refreshPositions={refreshPositions}
                tbodyRowClass={tbodyRowClass}
                td={td}
                th={th}
                theadRowClass={theadRowClass}
              />
            )}

            {activeTab === 'history' && (
              <TradeHistoryTab
                getDigits={getDigits}
                historyLoading={historyLoading}
                historyTrades={historyTrades}
                positions={positions}
                setSharePosition={setSharePosition}
                setShareScope={setShareScope}
                tbodyRowClass={tbodyRowClass}
                td={td}
                th={th}
                theadRowClass={theadRowClass}
              />
            )}
          </div>
        </div>
      </div>

      {bulkConfirm &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const countMap = { all: positions.length, profit: profitPositions.length, loss: lossPositions.length };
            const labelMap = {
              all: 'Close All Positions',
              profit: 'Close Profitable Positions',
              loss: 'Close Losing Positions',
            };
            const descMap = {
              all: `Close all ${positions.length} open position${positions.length !== 1 ? 's' : ''} at market price.`,
              profit: `Close ${profitPositions.length} profitable position${profitPositions.length !== 1 ? 's' : ''} at market price.`,
              loss: `Close ${lossPositions.length} losing position${lossPositions.length !== 1 ? 's' : ''} at market price.`,
            };
            const count = countMap[bulkConfirm];
            const shell = clsx(
              'relative w-full max-w-[280px] rounded-xl border p-3.5 shadow-2xl overflow-hidden pointer-events-auto',
              'bg-card border-border-primary',
            );
            const titleCls = clsx('text-sm font-bold pr-2 text-text-primary');
            const bodyCls = clsx('text-xs text-text-secondary');
            return (
              <div className="fixed inset-0 p-0" style={{ zIndex: 2147483646, isolation: 'isolate' }}>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="Dismiss"
                  className="absolute inset-0 z-0 m-0 h-full w-full cursor-default border-0 bg-bg-base/70 p-0 backdrop-blur-sm"
                  onClick={() => setBulkConfirm(null)}
                />
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
                  <div
                    role="dialog"
                    aria-modal="true"
                    className={shell}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <h3 id="bulk-close-title" className={titleCls}>
                      {labelMap[bulkConfirm]}
                    </h3>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setBulkConfirm(null);
                      }}
                      className={clsx(
                        'shrink-0 w-7 h-7 flex items-center justify-center rounded-lg transition-colors',
                        'bg-bg-hover text-text-tertiary hover:text-text-primary',
                      )}
                      aria-label="Close"
                    >
                      <X className="w-4 h-4" strokeWidth={2.5} />
                    </button>
                  </div>
                  <p className={clsx(bodyCls, 'mb-2')}>{descMap[bulkConfirm]}</p>
                  {count === 0 ? (
                    <>
                      <p className={clsx('text-[11px] mb-3 text-text-tertiary')}>
                        No matching positions found.
                      </p>
                      <button
                        type="button"
                        onClick={() => setBulkConfirm(null)}
                        className={clsx(
                          'w-full py-2.5 font-bold rounded-lg text-sm',
                          'bg-bg-hover text-text-primary',
                        )}
                      >
                        OK
                      </button>
                    </>
                  ) : (
                    <>
                      <p className={clsx('text-[11px] mb-4 text-text-tertiary')}>
                        This action cannot be undone.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setBulkConfirm(null)}
                          className={clsx(
                            'flex-1 py-2.5 font-bold rounded-lg text-sm active:scale-[0.98] transition-all',
                            'bg-bg-hover text-text-primary',
                          )}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void executeBulkClose(bulkConfirm)}
                          disabled={bulkBusy}
                          className="flex-1 py-2.5 bg-sell text-white font-bold rounded-lg shadow-lg shadow-sell/20 active:scale-[0.98] transition-all disabled:opacity-50 text-sm"
                        >
                          {bulkBusy ? 'Closing…' : 'Confirm'}
                        </button>
                      </div>
                    </>
                  )}
                  </div>
                </div>
              </div>
            );
          })(),
          document.body,
        )}

      {closeModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 p-0" style={{ zIndex: 2147483646, isolation: 'isolate' }}>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Dismiss"
              className="absolute inset-0 z-0 m-0 h-full w-full cursor-default border-0 bg-bg-base/70 p-0 backdrop-blur-sm"
              onClick={() => { if (!closeSubmitting) setCloseModal(null); }}
            />
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="close-position-title"
                className="pointer-events-auto relative w-full max-w-[420px] rounded-xl border border-border-primary p-3.5 shadow-2xl overflow-hidden"
                style={{ background: 'var(--bg-card)' }}
                onMouseDown={(e) => e.stopPropagation()}
              >
              <div className="flex items-start justify-between gap-2 mb-3">
                <h3 id="close-position-title" className="text-sm font-bold text-text-primary">
                  Close Position
                </h3>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCloseModal(null);
                  }}
                  className={clsx(
                    'shrink-0 w-7 h-7 flex items-center justify-center rounded-lg transition-colors',
                    'bg-bg-hover text-text-tertiary hover:text-text-primary',
                  )}
                  aria-label="Close dialog"
                >
                  <X className="w-4 h-4" strokeWidth={2.5} />
                </button>
              </div>

              <div className="space-y-3">
                <div
                  className={clsx(
                    'rounded-lg p-3 space-y-1.5 border',
                    'bg-bg-secondary border-border-primary',
                  )}
                >
                  <div className="flex justify-between text-[11px] font-medium">
                    <span className="text-text-secondary">Symbol</span>
                    <span className="font-mono text-text-primary">{closeModal.symbol}</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-medium">
                    <span className="text-text-secondary">Side</span>
                    <span className={clsx('font-bold', closeModal.side === 'buy' ? 'text-buy' : 'text-sell')}>
                      {closeModal.side.toUpperCase()}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] font-medium">
                    <span className="text-text-secondary">Open lots</span>
                    <span className="font-mono text-text-primary">{closeModal.lots}</span>
                  </div>
                  {(() => {
                    // Live P/L for the position being closed. Looked up by id
                    // every render so the row tracks the same price feed the
                    // positions list does — closing a trade should never show
                    // a stale number to the user about to commit.
                    const pos = positions.find((p) => p.id === closeModal.id);
                    const gross = pos?.profit ?? 0;
                    const charges = pos?.commission ?? 0;
                    const swap = pos?.swap ?? 0;
                    return (
                      <>
                        <div className="flex justify-between text-[11px] font-medium pt-1.5 mt-1.5 border-t border-border-primary/50">
                          <span className="text-text-secondary">P&amp;L (gross)</span>
                          <span
                            className="font-mono font-bold tabular-nums"
                            style={{ color: gross >= 0 ? '#2962FF' : '#FF2440' }}
                          >
                            {gross >= 0 ? '+' : ''}${gross.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between text-[11px] font-medium">
                          <span className="text-text-secondary">Commission</span>
                          <span className="font-mono text-text-primary tabular-nums">-${Math.abs(charges).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-[11px] font-medium">
                          <span className="text-text-secondary">Swap</span>
                          <span className="font-mono text-text-primary tabular-nums">{swap >= 0 ? '+' : '-'}${Math.abs(swap).toFixed(2)}</span>
                        </div>
                      </>
                    );
                  })()}
                </div>

                <div>
                  <label
                    className={clsx(
                      'text-[9px] font-bold uppercase tracking-wider block mb-1.5',
                      'text-text-tertiary',
                    )}
                  >
                    Lots to close
                  </label>
                  {(() => {
                    // Per-percentage chips. We always let the user click any
                    // chip and always show the corresponding partial P&L —
                    // even for a 0.01-lot trade where the broker can't
                    // physically split the lot, the trader can still see
                    // what 25%/50%/75% of the current P&L *would* be. If the
                    // lot snap forces a full close we surface that as a note
                    // below the input so the trader knows what'll actually
                    // happen when they hit Close.
                    return (
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {([25, 50, 75] as const).map((pct) => {
                          const v = snapLotsForCloseFraction(closeModal.lots, closeModal.symbol, instruments, pct / 100);
                          const active = closeModal.selectedPct === pct;
                          return (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                setCloseModal((m) =>
                                  m ? { ...m, closeLots: formatLotsInput(v), selectedPct: pct } : m,
                                );
                              }}
                              className={clsx(
                                'cursor-pointer px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide border transition-colors',
                                active
                                  ? 'bg-accent/10 border-accent/40 text-accent'
                                  : 'bg-bg-secondary border-border-primary text-text-primary hover:bg-bg-hover',
                              )}
                            >
                              {pct}%
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => {
                            setCloseModal((m) =>
                              m ? { ...m, closeLots: formatLotsInput(m.lots), selectedPct: 100 } : m,
                            );
                          }}
                          className={clsx(
                            'cursor-pointer px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide border transition-colors',
                            closeModal.selectedPct === 100
                              ? 'bg-accent/15 border-accent/50 text-accent'
                              : 'bg-accent/5 border-accent/20 text-accent hover:bg-accent/10',
                          )}
                        >
                          Full
                        </button>
                      </div>
                    );
                  })()}
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={closeModal.lots}
                    value={closeModal.closeLots}
                    onChange={(e) => setCloseModal({ ...closeModal, closeLots: e.target.value, selectedPct: null })}
                    className={clsx(
                      'w-full px-3 py-2 rounded-lg font-mono text-sm outline-none transition-all border',
                      'bg-bg-secondary border-border-primary text-text-primary focus:border-sell',
                    )}
                  />
                  {(() => {
                    // Estimated P&L for the chosen close size. When a chip is
                    // selected we honor the *requested* percentage (so the
                    // trader sees 25% of P/L when they clicked 25%, even if
                    // the actual broker-side close has to round up to the
                    // minimum lot). When no chip is selected we fall back to
                    // closeLots/openLots from the manual input.
                    const pos = positions.find((p) => p.id === closeModal.id);
                    if (!pos) return null;
                    const closeLotsNum = parseFloat(closeModal.closeLots);
                    let frac: number;
                    if (closeModal.selectedPct != null) {
                      frac = closeModal.selectedPct / 100;
                    } else if (Number.isFinite(closeLotsNum) && closeLotsNum > 0 && closeModal.lots > 0) {
                      frac = Math.min(1, closeLotsNum / closeModal.lots);
                    } else {
                      return null;
                    }
                    const partGross = (pos.profit ?? 0) * frac;
                    const partCharges = (pos.commission ?? 0) * frac;
                    const partSwap = (pos.swap ?? 0) * frac;
                    const pct = Math.round(frac * 100);
                    // Will the broker actually close less than the full lot?
                    const willClose = Number.isFinite(closeLotsNum) && closeLotsNum > 0
                      ? Math.min(closeLotsNum, closeModal.lots)
                      : closeModal.lots;
                    const forcedFull = pct < 100 && willClose >= closeModal.lots - 1e-9;
                    return (
                      <>
                        <div className="mt-2 flex items-center justify-between px-3 py-2 rounded-lg bg-bg-secondary border border-border-primary">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">
                            Est. P&amp;L (gross) {pct < 100 ? `(${pct}%)` : ''}
                          </span>
                          <span
                            className="font-mono text-sm font-bold tabular-nums"
                            style={{ color: partGross >= 0 ? '#2962FF' : '#FF2440' }}
                          >
                            {partGross >= 0 ? '+' : ''}${partGross.toFixed(2)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between px-3 text-[10px] text-text-tertiary">
                          <span>Commission {pct < 100 ? `(${pct}%)` : ''}</span>
                          <span className="font-mono tabular-nums">-${Math.abs(partCharges).toFixed(2)}</span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between px-3 text-[10px] text-text-tertiary">
                          <span>Swap {pct < 100 ? `(${pct}%)` : ''}</span>
                          <span className="font-mono tabular-nums">{partSwap >= 0 ? '+' : '-'}${Math.abs(partSwap).toFixed(2)}</span>
                        </div>
                        {forcedFull && (
                          <p className="mt-1.5 text-[10px] text-text-tertiary leading-tight">
                            Lot size too small to partial-close — Close will exit the full position.
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCloseModal(null)}
                    className={clsx(
                      'flex-1 py-2.5 font-bold rounded-lg text-sm active:scale-[0.98] transition-all',
                      'bg-bg-hover text-text-primary',
                    )}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={closeSubmitting}
                    onClick={() => {
                      const cl = parseFloat(closeModal.closeLots);
                      if (Number.isNaN(cl) || cl <= 0) {
                        toast.error('Invalid lots');
                        return;
                      }
                      if (cl > closeModal.lots + 1e-9) {
                        toast.error(`Cannot exceed ${closeModal.lots} lots`);
                        return;
                      }
                      closePosition(closeModal.id, cl < closeModal.lots - 1e-9 ? cl : undefined);
                    }}
                    className="flex-1 py-2.5 bg-sell text-white font-bold rounded-lg shadow-lg shadow-sell/20 active:scale-[0.98] transition-all text-sm flex items-center justify-center gap-2 disabled:opacity-70 disabled:pointer-events-none"
                  >
                    {closeSubmitting ? (
                      <>
                        <span className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        Closing…
                      </>
                    ) : 'Close'}
                  </button>
                </div>

                <div className={clsx('pt-3 mt-1 border-t border-border-primary')}>
                  <p
                    className={clsx(
                      'text-[9px] font-semibold uppercase tracking-wider text-center mb-2',
                      'text-text-tertiary',
                    )}
                  >
                    Bulk close
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCloseModal(null);
                        setBulkConfirm('all');
                      }}
                      disabled={bulkBusy || positions.length === 0}
                      className={clsx(
                        'flex flex-col items-center gap-0.5 py-2 px-0.5 rounded-lg border active:scale-[0.98] transition-all disabled:opacity-40',
                        'bg-bg-secondary border-border-primary hover:bg-bg-hover',
                      )}
                    >
                      <Layers className="w-3.5 h-3.5 text-text-secondary" />
                      <span className="text-[9px] font-bold text-text-primary">All</span>
                      <span className="text-[9px] tabular-nums text-text-tertiary">
                        ({positions.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCloseModal(null);
                        setBulkConfirm('profit');
                      }}
                      disabled={bulkBusy || profitPositions.length === 0}
                      className={clsx(
                        'flex flex-col items-center gap-0.5 py-2 px-0.5 rounded-lg border active:scale-[0.98] transition-all disabled:opacity-40',
                        'bg-accent/5 border-accent/20 hover:bg-accent/10',
                      )}
                    >
                      <TrendingUp className="w-3.5 h-3.5 text-accent" />
                      <span className="text-[9px] font-bold text-accent">
                        Profit
                      </span>
                      <span className="text-[9px] tabular-nums text-text-tertiary">
                        ({profitPositions.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCloseModal(null);
                        setBulkConfirm('loss');
                      }}
                      disabled={bulkBusy || lossPositions.length === 0}
                      className={clsx(
                        'flex flex-col items-center gap-0.5 py-2 px-0.5 rounded-lg border active:scale-[0.98] transition-all disabled:opacity-40',
                        'bg-sell/5 border-sell/20 hover:bg-sell/10',
                      )}
                    >
                      <TrendingDown className="w-3.5 h-3.5 text-sell" />
                      <span className="text-[9px] font-bold text-sell">
                        Loss
                      </span>
                      <span className="text-[9px] tabular-nums text-text-tertiary">
                        ({lossPositions.length})
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
          </div>,
          document.body,
        )}

      {sharePosition && (
        <ShareTradeModal
          open={!!sharePosition}
          onClose={() => setSharePosition(null)}
          position={sharePosition}
          leverage={Number(activeAccount?.leverage) || 100}
          accountId={activeAccountId ?? null}
        />
      )}

      {shareScope && (
        <ShareTradeModal
          open={!!shareScope}
          onClose={() => setShareScope(null)}
          position={null}
          leverage={Number(activeAccount?.leverage) || 100}
          accountId={activeAccountId ?? null}
          initialScope={shareScope}
        />
      )}
    </div>
  );
}
