import { useState, useEffect } from 'react';
import { useTradingStore } from '@/stores/tradingStore';
import api from '@/lib/api/client';
import toast from 'react-hot-toast';
import { sounds, unlockAudio } from '@/lib/sounds';
import type { CloseModal, SltpEdit, BulkCloseType } from './_shared';

/**
 * Trade-action domain for the positions panel: the close dialog, partial /
 * bulk close and SL/TP edit — their state, the escape-to-dismiss handler, and
 * the three async submit handlers. Reads the imperative store actions it needs
 * directly; takes `loadHistory` so a close refreshes the closed-trade list.
 */
export function usePositionActions({ loadHistory }: {
  loadHistory: () => void | Promise<void>;
}) {
  const removePosition = useTradingStore((s) => s.removePosition);
  const updatePosition = useTradingStore((s) => s.updatePosition);
  const refreshPositions = useTradingStore((s) => s.refreshPositions);
  const refreshAccount = useTradingStore((s) => s.refreshAccount);
  const resolvePositionId = useTradingStore((s) => s.resolvePositionId);

  const [closeModal, setCloseModal] = useState<CloseModal>(null);
  const [closeSubmitting, setCloseSubmitting] = useState(false);
  const [sltpEdit, setSltpEdit] = useState<SltpEdit>(null);
  const [sltpSaving, setSltpSaving] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<BulkCloseType | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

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

  return {
    closeModal, setCloseModal, closeSubmitting, setCloseSubmitting,
    sltpEdit, setSltpEdit, sltpSaving, setSltpSaving,
    bulkConfirm, setBulkConfirm, bulkBusy, setBulkBusy,
    closePosition, executeBulkClose, saveSltpEdit,
  };
}
