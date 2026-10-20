'use client';

/**
 * Commission Plans manager — one page owns every IB commission knob
 * (rate structure + MLM distribution + CPA). This replaces the old
 * "MLM Configuration" global-setting page; MLM distribution is now part
 * of each plan, matching the industry pattern (XM / Exness / FBS /
 * cTrader partner panels).
 *
 * Migration 0084 copied the old SystemSetting("mlm_distribution") into
 * the default plan's own list, so nothing changes behaviorally — the
 * default plan is the "global" default for new IBs.
 */

import { useEffect, useState, useCallback } from 'react';
import { adminApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  Loader2, Plus, Trash2, Edit3, Save, X, AlertTriangle, Star,
  Receipt, Percent, DollarSign, GitBranch, Info,
} from 'lucide-react';
import toast from 'react-hot-toast';

interface CommissionPlan {
  id: string;
  name: string;
  is_default: boolean;
  commission_per_lot: number;
  commission_per_trade: number;
  spread_share_pct: number;
  cpa_per_deposit: number;
  mlm_levels: number;
  mlm_distribution: number[];
}

type Draft = Omit<CommissionPlan, 'id'> & { id: string | null };

const BLANK_PLAN: Draft = {
  id: null,
  name: '',
  is_default: false,
  commission_per_lot: 0,
  commission_per_trade: 0,
  spread_share_pct: 0,
  cpa_per_deposit: 0,
  mlm_levels: 5,
  mlm_distribution: [40, 25, 15, 10, 10],
};

export default function CommissionPlansPage() {
  const [plans, setPlans] = useState<CommissionPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get<{ items: CommissionPlan[] }>('/business/ib/commission-plans');
      setPlans(res.items || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openNew = () => setEditor({ ...BLANK_PLAN });
  const openEdit = (p: CommissionPlan) => setEditor({ ...p });

  const totalPct = (editor?.mlm_distribution || []).reduce((s, v) => s + (Number(v) || 0), 0);
  const overLimit = totalPct > 100;

  const updateLevel = (idx: number, pct: number) => {
    if (!editor) return;
    const next = [...editor.mlm_distribution];
    next[idx] = pct;
    setEditor({ ...editor, mlm_distribution: next });
  };
  const addLevel = () => {
    if (!editor || editor.mlm_distribution.length >= 20) return;
    setEditor({ ...editor, mlm_distribution: [...editor.mlm_distribution, 0] });
  };
  const removeLevel = (idx: number) => {
    if (!editor || editor.mlm_distribution.length <= 1) return;
    setEditor({
      ...editor,
      mlm_distribution: editor.mlm_distribution.filter((_, i) => i !== idx),
    });
  };

  const save = async () => {
    if (!editor) return;
    if (!editor.name.trim()) { toast.error('Name is required'); return; }
    if (overLimit) { toast.error('MLM distribution exceeds 100%'); return; }
    setSaving(true);
    try {
      const body = {
        name: editor.name.trim(),
        is_default: editor.is_default,
        commission_per_lot: Number(editor.commission_per_lot) || 0,
        commission_per_trade: Number(editor.commission_per_trade) || 0,
        spread_share_pct: Number(editor.spread_share_pct) || 0,
        cpa_per_deposit: Number(editor.cpa_per_deposit) || 0,
        mlm_levels: editor.mlm_distribution.length,
        mlm_distribution: editor.mlm_distribution.map(n => Number(n) || 0),
      };
      if (editor.id) {
        await adminApi.put(`/business/ib/commission-plans/${editor.id}`, body);
        toast.success(`"${body.name}" updated`);
      } else {
        await adminApi.post('/business/ib/commission-plans', body);
        toast.success(`"${body.name}" created`);
      }
      setEditor(null);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const removePlan = async (p: CommissionPlan) => {
    if (p.is_default) { toast.error('Can\'t delete the default plan — mark another as default first.'); return; }
    if (!window.confirm(`Delete "${p.name}"? IBs on this plan will fall back to the default.`)) return;
    setDeletingId(p.id);
    try {
      await adminApi.delete(`/business/ib/commission-plans/${p.id}`);
      toast.success('Deleted');
      load();
    } catch (e: any) {
      toast.error(e.message || 'Delete failed');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <>
      <div className="p-6 space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-lg font-semibold text-text-primary">Commission Plans</h1>
            <p className="text-xxs text-text-tertiary mt-0.5">
              Each plan owns its own rates + MLM distribution. The <b>default</b> plan is assigned to new IBs
              and acts as the fallback for everyone without a custom plan.
            </p>
          </div>
          <button
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-buy/15 text-buy border border-buy/30 hover:bg-buy/25 transition-fast"
          >
            <Plus size={14} /> New Plan
          </button>
        </div>

        {/* Help card — one-time read for anyone wondering how plans work */}
        <div className="flex items-start gap-2 px-4 py-3 rounded-md bg-accent/5 border border-accent/20 text-xxs text-text-secondary">
          <Info size={14} className="text-accent shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p>
              <b>Three rate types ADD up</b> per filled trade:
              <code className="mx-1 px-1 rounded bg-bg-tertiary text-accent">per_lot × lots + per_trade + spread_share</code>
            </p>
            <p>
              The result is sliced by <b>MLM distribution</b> across the IB's upline (L1 = direct IB).
              An IB's own <code className="px-1 rounded bg-bg-tertiary">custom_commission_per_lot</code> (set on the IB detail page)
              overrides the plan's per-lot rate.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={20} className="animate-spin text-text-tertiary" />
          </div>
        ) : plans.length === 0 ? (
          <div className="bg-bg-secondary border border-border-primary rounded-md py-16 text-center text-xs text-text-tertiary">
            No commission plans yet. Click <b>New Plan</b> to create one.
          </div>
        ) : (
          <div className="bg-bg-secondary border border-border-primary rounded-md overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-bg-tertiary/40 border-b border-border-primary text-xxs text-text-tertiary uppercase tracking-wide">
                  <th className="text-left px-4 py-2.5 font-medium">Name</th>
                  <th className="text-right px-4 py-2.5 font-medium">Per Lot</th>
                  <th className="text-right px-4 py-2.5 font-medium">Per Trade</th>
                  <th className="text-right px-4 py-2.5 font-medium">Spread %</th>
                  <th className="text-right px-4 py-2.5 font-medium">CPA</th>
                  <th className="text-left px-4 py-2.5 font-medium">MLM Levels</th>
                  <th className="px-4 py-2.5 font-medium">Default</th>
                  <th className="text-right px-4 py-2.5 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {plans.map(p => (
                  <tr
                    key={p.id}
                    onClick={() => openEdit(p)}
                    className="border-b border-border-primary/50 hover:bg-bg-hover transition-fast cursor-pointer"
                  >
                    <td className="px-4 py-2.5 text-text-primary font-medium">{p.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">${p.commission_per_lot.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">${p.commission_per_trade.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{p.spread_share_pct.toFixed(1)}%</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">${p.cpa_per_deposit.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-text-secondary font-mono text-xxs">
                      {p.mlm_distribution?.length || 0}L → [{(p.mlm_distribution || []).join(', ')}]%
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      {p.is_default && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-xxs font-semibold bg-warning/15 text-warning">
                          <Star size={10} /> Default
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => openEdit(p)}
                          className="p-1.5 rounded-md text-text-tertiary hover:text-text-primary hover:bg-bg-hover"
                          title="Edit"
                        ><Edit3 size={12} /></button>
                        <button
                          onClick={() => removePlan(p)}
                          disabled={p.is_default || deletingId === p.id}
                          className="p-1.5 rounded-md text-danger hover:bg-danger/10 disabled:opacity-30 disabled:cursor-not-allowed"
                          title={p.is_default ? 'Default plan cannot be deleted' : 'Delete plan'}
                        >
                          {deletingId === p.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editor && (
        <div
          className="fixed inset-0 z-[1000] bg-bg-base/75 flex items-center justify-center p-4"
          onClick={() => !saving && setEditor(null)}
        >
          <div
            className="bg-bg-secondary border border-border-primary rounded-md shadow-modal w-full max-w-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-bg-secondary px-5 py-4 border-b border-border-primary flex items-start justify-between">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-accent/15 border border-accent/30 flex items-center justify-center shrink-0">
                  <Receipt size={16} className="text-accent" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    {editor.id ? 'Edit Plan' : 'New Plan'}
                  </h3>
                  <p className="text-xxs text-text-tertiary mt-0.5">
                    All three rate types add up. MLM distribution slices the sum across the upline.
                  </p>
                </div>
              </div>
              <button onClick={() => !saving && setEditor(null)} className="text-text-tertiary hover:text-text-primary">
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-4">
              <div>
                <label className="block text-xxs font-medium text-text-tertiary mb-1">Plan name</label>
                <input
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  placeholder="e.g. Standard, Pro Plan, VIP"
                  className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md text-text-primary"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xxs font-medium text-text-tertiary mb-1 flex items-center gap-1"><DollarSign size={10}/> Commission per lot</label>
                  <input
                    type="number" min={0} step={0.01}
                    value={editor.commission_per_lot}
                    onChange={(e) => setEditor({ ...editor, commission_per_lot: parseFloat(e.target.value) || 0 })}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md font-mono"
                  />
                  <p className="text-xxs text-text-tertiary mt-1">USD × lots on every filled trade.</p>
                </div>
                <div>
                  <label className="text-xxs font-medium text-text-tertiary mb-1 flex items-center gap-1"><DollarSign size={10}/> Commission per trade</label>
                  <input
                    type="number" min={0} step={0.01}
                    value={editor.commission_per_trade}
                    onChange={(e) => setEditor({ ...editor, commission_per_trade: parseFloat(e.target.value) || 0 })}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md font-mono"
                  />
                  <p className="text-xxs text-text-tertiary mt-1">Flat USD per fill, regardless of lot size.</p>
                </div>
                <div>
                  <label className="text-xxs font-medium text-text-tertiary mb-1 flex items-center gap-1"><Percent size={10}/> Spread share %</label>
                  <input
                    type="number" min={0} max={100} step={0.1}
                    value={editor.spread_share_pct}
                    onChange={(e) => setEditor({ ...editor, spread_share_pct: parseFloat(e.target.value) || 0 })}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md font-mono"
                  />
                  <p className="text-xxs text-text-tertiary mt-1">% of the spread markup the broker captured.</p>
                </div>
                <div>
                  <label className="text-xxs font-medium text-text-tertiary mb-1 flex items-center gap-1"><DollarSign size={10}/> CPA per deposit</label>
                  <input
                    type="number" min={0} step={0.01}
                    value={editor.cpa_per_deposit}
                    onChange={(e) => setEditor({ ...editor, cpa_per_deposit: parseFloat(e.target.value) || 0 })}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md font-mono"
                  />
                  <p className="text-xxs text-text-tertiary mt-1">One-time bonus when the referred user deposits.</p>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xxs font-medium text-text-tertiary flex items-center gap-1"><GitBranch size={11}/> MLM distribution (per level)</label>
                  <span className={cn('text-xxs font-mono', overLimit ? 'text-danger' : 'text-text-tertiary')}>
                    Total: {totalPct.toFixed(1)}% {overLimit && '· over 100%!'}
                  </span>
                </div>
                <div className="space-y-1.5 rounded-md border border-border-primary p-3 bg-bg-tertiary/20">
                  {editor.mlm_distribution.map((pct, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full text-xxs font-semibold bg-buy/15 text-buy shrink-0">
                        L{idx + 1}
                      </span>
                      <input
                        type="number" min={0} max={100} step={0.1}
                        value={pct}
                        onChange={(e) => updateLevel(idx, parseFloat(e.target.value) || 0)}
                        className="w-24 text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md font-mono text-right"
                      />
                      <span className="text-xxs text-text-tertiary">%</span>
                      <div className="flex-1 h-2 bg-bg-tertiary rounded-full overflow-hidden">
                        <div
                          className="h-full bg-buy rounded-full transition-all duration-200"
                          style={{ width: `${Math.min(pct, 100)}%` }}
                        />
                      </div>
                      <button
                        onClick={() => removeLevel(idx)}
                        disabled={editor.mlm_distribution.length <= 1}
                        className="p-1 rounded text-danger hover:bg-danger/10 disabled:opacity-30 disabled:cursor-not-allowed"
                        title="Remove this level"
                      ><Trash2 size={11}/></button>
                    </div>
                  ))}
                  <button
                    onClick={addLevel}
                    disabled={editor.mlm_distribution.length >= 20}
                    className="mt-1 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-md text-xxs font-medium bg-buy/10 text-buy border border-buy/25 hover:bg-buy/20 transition-fast disabled:opacity-50"
                  >
                    <Plus size={11} /> Add Level
                  </button>
                </div>
                {overLimit && (
                  <div className="mt-2 flex items-center gap-1.5 text-xxs text-danger">
                    <AlertTriangle size={11} /> Total exceeds 100% — reduce one or more levels.
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editor.is_default}
                  onChange={(e) => setEditor({ ...editor, is_default: e.target.checked })}
                  className="h-3.5 w-3.5"
                />
                <span className="text-xs text-text-secondary">
                  Mark as <b>default plan</b> — assigned to new IBs; used as fallback for anyone without a custom plan.
                </span>
              </label>
            </div>

            <div className="sticky bottom-0 bg-bg-secondary px-5 py-3 border-t border-border-primary flex justify-end gap-2">
              <button
                onClick={() => setEditor(null)}
                disabled={saving}
                className="px-3 py-1.5 rounded-md text-xs text-text-secondary border border-border-primary hover:bg-bg-hover disabled:opacity-50"
              >Cancel</button>
              <button
                onClick={save}
                disabled={saving || overLimit}
                className="px-3 py-1.5 rounded-md text-xs font-medium bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                {saving ? 'Saving…' : (editor.id ? 'Save changes' : 'Create plan')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
