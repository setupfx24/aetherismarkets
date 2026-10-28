'use client';

import { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import api from '@/lib/api/client';
import { getErrorMessage } from '@/lib/errors';
import { useAuthStore } from '@/stores/authStore';
import MasterEligibilityBanner from '@/components/social/MasterEligibilityBanner';
import {
  DollarSign, TrendingUp, ArrowDownToLine, Users, Clock,
  GraduationCap, ShieldCheck, BarChart2, Search, ArrowRight,
} from 'lucide-react';
import {
  TabId, SortBy, Provider, ProviderDetail, CopySubscription, CopyTradeRow,
  CopyTradesResponse, PaginatedResponse,
  CopyHistoryRow, CopyHistoryAccount, CopyHistoryResponse,
  MasterTxnFollower, MasterTxn, MasterTxnResponse, TXN_FILTERS,
  Spinner, EmptyState, ErrorBanner, MonthlyChart, StrategyInfoCard,
  TABS, VALID_TAB_IDS, tabFromQuery, SORT_OPTIONS,
} from './_shared';

export function BecomeProviderTab() {
  const [loading, setLoading] = useState(false);
  const [existing, setExisting] = useState<any>(null);
  // Trade Master section — applies as signal_provider (the master_type that
  // drives copy/mirror trading). PAMM applications live on /pamm.
  const masterType = 'signal_provider';
  const [perfFee, setPerfFee] = useState('20');
  const [minInvest, setMinInvest] = useState('100');
  const [maxInvestors, setMaxInvestors] = useState('100');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Master trading account selection — "new" (admin auto-creates a dedicated
  // CT pool account on approval) vs "existing" (reuse one of the user's
  // live accounts).
  const [accountMode, setAccountMode] = useState<'new' | 'existing'>('new');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [accounts, setAccounts] = useState<Array<{ id: string; account_number: string; balance: number; is_demo: boolean }>>([]);

  // Strategy Info fields
  const [strategyName, setStrategyName] = useState('');
  const [market, setMarket] = useState('');
  const [riskProfile, setRiskProfile] = useState('Moderate');
  const [maxDrawdown, setMaxDrawdown] = useState('');
  const [recommendedCapital, setRecommendedCapital] = useState('');
  const [avgTrades, setAvgTrades] = useState('');
  const [expectedReturns, setExpectedReturns] = useState('');
  const [strategyDescription, setStrategyDescription] = useState('');

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        let provRes = null;
        try { provRes = await api.get<any>('/social/my-provider?master_type=signal_provider'); } catch {}
        if (provRes) setExisting(provRes);
        try {
          const accRes = await api.get<any>('/accounts');
          const items: any[] = Array.isArray(accRes) ? accRes : (accRes?.items ?? []);
          // Only live accounts are eligible — demo accounts can't host
          // master strategies (no real fee chain).
          setAccounts(items.filter((a) => !a.is_demo).map((a) => ({
            id: a.id,
            account_number: a.account_number,
            balance: Number(a.balance) || 0,
            is_demo: !!a.is_demo,
          })));
        } catch {}
      } catch {} finally { setLoading(false); }
    })();
  }, []);

  const handleSubmit = async () => {
    if (accountMode === 'existing' && !selectedAccountId) {
      toast.error('Pick a trading account or switch to "Create new"');
      return;
    }
    setSubmitting(true);
    try {
      const strategyInfo: Record<string, string> = {};
      if (strategyName) strategyInfo.strategy_name = strategyName;
      if (market) strategyInfo.market = market;
      if (riskProfile) strategyInfo.risk_profile = riskProfile;
      if (maxDrawdown) strategyInfo.max_drawdown = maxDrawdown;
      if (recommendedCapital) strategyInfo.recommended_capital = recommendedCapital;
      if (avgTrades) strategyInfo.avg_trades = avgTrades;
      if (expectedReturns) strategyInfo.expected_returns = expectedReturns;
      if (strategyDescription) strategyInfo.description = strategyDescription;

      const params = new URLSearchParams({
        master_type: masterType,
        performance_fee_pct: perfFee,
        min_investment: minInvest,
        max_investors: maxInvestors,
        ...(description ? { description } : {}),
        ...(accountMode === 'existing' && selectedAccountId ? { account_id: selectedAccountId } : {}),
      });
      const res = await api.post<{ account_number?: string }>(
        `/social/become-provider?${params.toString()}`,
        Object.keys(strategyInfo).length > 0 ? strategyInfo : null,
      );
      toast.success(
        res?.account_number
          ? `Application submitted! Master trading account ${res.account_number} created.`
          : 'Application submitted! Admin will review.',
      );
      let refreshed = null;
      try { refreshed = await api.get<any>('/social/my-provider?master_type=signal_provider'); } catch {}
      if (refreshed) setExisting(refreshed);
    } catch (e: unknown) { toast.error(getErrorMessage(e, 'Failed')); } finally { setSubmitting(false); }
  };

  // Re-apply after a rejection. The backend allows a fresh submission once
  // the prior application is 'rejected' (it only blocks pending/approved/
  // active), so we pre-fill the form from the rejected row and drop back to
  // the application form by clearing `existing`.
  const handleReapply = () => {
    if (existing) {
      if (existing.performance_fee_pct != null) setPerfFee(String(existing.performance_fee_pct));
      if (existing.min_investment != null) setMinInvest(String(existing.min_investment));
      if (existing.max_investors != null) setMaxInvestors(String(existing.max_investors));
      if (existing.description) setDescription(existing.description);
      const si = existing.strategy_info || {};
      if (si.strategy_name) setStrategyName(si.strategy_name);
      if (si.market) setMarket(si.market);
      if (si.risk_profile) setRiskProfile(si.risk_profile);
      if (si.max_drawdown) setMaxDrawdown(si.max_drawdown);
      if (si.recommended_capital) setRecommendedCapital(si.recommended_capital);
      if (si.avg_trades) setAvgTrades(si.avg_trades);
      if (si.expected_returns) setExpectedReturns(si.expected_returns);
      if (si.description) setStrategyDescription(si.description);
    }
    setExisting(null);
  };

  if (loading) return <div className="flex justify-center py-16"><div className="w-6 h-6 border-2 border-buy border-t-transparent rounded-full animate-spin" /></div>;

  if (existing) {
    const statusColor = existing.status === 'approved' ? 'text-success bg-success/15' : existing.status === 'pending' ? 'text-warning bg-warning/15' : 'text-danger bg-danger/15';
    return (
      <div className="max-w-lg mx-auto space-y-4">
        <div className="glass-card rounded-xl p-5 noise-texture">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-text-primary">Your Provider Application</h3>
            <span className={clsx('px-2 py-0.5 rounded text-xxs font-semibold capitalize', statusColor)}>{existing.status}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div><p className="text-text-tertiary">Type</p><p className="text-text-primary capitalize">{existing.master_type?.replace('_', ' ')}</p></div>
            <div><p className="text-text-tertiary">Performance Fee</p><p className="text-text-primary">{existing.performance_fee_pct}%</p></div>
            <div><p className="text-text-tertiary">Min Investment</p><p className="text-text-primary font-mono">${existing.min_investment}</p></div>
            <div><p className="text-text-tertiary">Max Investors</p><p className="text-text-primary">{existing.max_investors}</p></div>
            <div><p className="text-text-tertiary">Followers</p><p className="text-text-primary">{existing.followers_count || 0}</p></div>
            <div><p className="text-text-tertiary">Total Trades</p><p className="text-text-primary">{existing.total_trades || 0}</p></div>
          </div>
          {existing.strategy_info && <div className="mt-4"><StrategyInfoCard info={existing.strategy_info} /></div>}
          {existing.status === 'pending' && <p className="text-xxs text-warning mt-3">Your application is under review by the admin team.</p>}
          {existing.status === 'rejected' && (
            <div className="mt-3 space-y-2">
              <p className="text-xxs text-danger">Your application was rejected. You can update your details and re-apply.</p>
              <button
                type="button"
                onClick={handleReapply}
                className="w-full py-2.5 rounded-xl text-xs font-semibold text-white bg-accent hover:bg-accent/90 active:scale-[0.98] transition-all shadow-lg shadow-accent/25"
              >
                Re-apply
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto space-y-4">
      <MasterEligibilityBanner />
      <div className="glass-card rounded-xl p-5 noise-texture space-y-4">
        <h3 className="text-sm font-semibold text-text-primary">Apply to Become a Trade Master</h3>
        <p className="text-xxs text-text-tertiary">Choose your provider type, set your fees, and start earning from followers.</p>

        {/* Provider Type */}
        <div className="p-3 rounded-xl border border-buy/30 bg-buy/5">
          <p className="text-xs font-semibold text-buy">Trade Master</p>
          <p className="text-xxs text-text-tertiary mt-0.5">Individual accounts — your followers automatically mirror your trades in real time (proportional lot size per investor)</p>
        </div>

        <div className="p-3 rounded-xl border border-border-glass bg-bg-secondary text-xxs text-text-tertiary flex items-center justify-between gap-3">
          <span>Want to run a pooled PAMM fund instead?</span>
          <a href="/pamm" className="text-buy underline underline-offset-2 whitespace-nowrap">Apply on PAMM page →</a>
        </div>

        {/* Zero-accounts warning. Followers literally can't mirror anything
            if the applicant has no live account, so block the submission
            with a clear call-to-action instead of silently allowing a
            broken application through. */}
        {accounts.length === 0 && (
          <div className="p-3 rounded-xl border border-warning/40 bg-warning/10 text-xxs text-text-primary">
            <p className="font-semibold text-warning mb-1">No live trading account yet</p>
            <p className="text-text-secondary leading-snug">
              You need at least one live (non-demo) trading account before applying — it&apos;s the account your followers will mirror.
            </p>
            <a href="/accounts" className="inline-block mt-2 text-accent font-semibold hover:underline">
              Open a live account →
            </a>
          </div>
        )}

        {/* Master trading account picker */}
        <div className="p-3 rounded-xl border border-accent/30 bg-accent/5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-accent">Master Trading Account</p>
            <p className="text-xxs text-text-secondary mt-0.5">
              Which account will your followers mirror? Pick a fresh dedicated one, or reuse a live account you already trade well.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label
              className={clsx(
                'cursor-pointer rounded-lg border p-3 text-xxs transition-colors',
                accountMode === 'new'
                  ? 'border-accent/60 bg-accent/10'
                  : 'border-border-glass bg-bg-secondary hover:border-accent/30',
              )}
            >
              <input
                type="radio"
                name="acct-mode"
                value="new"
                checked={accountMode === 'new'}
                onChange={() => {
                  setAccountMode('new');
                  setSelectedAccountId('');
                }}
                className="sr-only"
              />
              <p className="font-semibold text-text-primary">Create new dedicated account</p>
              <p className="text-text-tertiary mt-0.5 leading-snug">
                A fresh CT account is opened on approval. Keeps your personal trading separate.
              </p>
            </label>
            <label
              className={clsx(
                'cursor-pointer rounded-lg border p-3 text-xxs transition-colors',
                accountMode === 'existing'
                  ? 'border-accent/60 bg-accent/10'
                  : 'border-border-glass bg-bg-secondary hover:border-accent/30',
                accounts.length === 0 && 'opacity-60 cursor-not-allowed',
              )}
            >
              <input
                type="radio"
                name="acct-mode"
                value="existing"
                checked={accountMode === 'existing'}
                disabled={accounts.length === 0}
                onChange={() => setAccountMode('existing')}
                className="sr-only"
              />
              <p className="font-semibold text-text-primary">Use an existing account</p>
              <p className="text-text-tertiary mt-0.5 leading-snug">
                {accounts.length === 0
                  ? 'No live accounts available — open one first.'
                  : 'Make one of your live accounts the master. Followers mirror it from day one.'}
              </p>
            </label>
          </div>
          {accountMode === 'existing' && accounts.length > 0 && (
            <div>
              <label className="text-xxs text-text-secondary block mb-1">Pick the account</label>
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="skeu-input w-full text-text-primary rounded-xl py-2.5 px-4 text-xs font-mono"
              >
                <option value="">— Select —</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.account_number} · ${a.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-warning mt-1.5 leading-snug">
                Note: every trade you place on this account will be mirrored to followers once approved.
              </p>
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xxs text-text-secondary block mb-1">Performance Fee %</label>
            <input type="number" min="0" max="50" value={perfFee} onChange={e => setPerfFee(e.target.value)} className="skeu-input w-full text-text-primary rounded-xl py-2.5 px-4 text-xs font-mono" />
          </div>
          <div>
            <label className="text-xxs text-text-secondary block mb-1">Min Investment ($)</label>
            <input type="number" min="1" value={minInvest} onChange={e => setMinInvest(e.target.value)} className="skeu-input w-full text-text-primary rounded-xl py-2.5 px-4 text-xs font-mono" />
          </div>
        </div>
        <div>
          <label className="text-xxs text-text-secondary block mb-1">Max Investors</label>
          <input type="number" min="1" max="1000" value={maxInvestors} onChange={e => setMaxInvestors(e.target.value)} className="skeu-input w-full text-text-primary rounded-xl py-2.5 px-4 text-xs font-mono" />
        </div>
        <div>
          <label className="text-xxs text-text-secondary block mb-1">Description / Strategy</label>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} placeholder="Describe your trading strategy..." className="skeu-input w-full text-text-primary rounded-xl py-2.5 px-4 text-xs resize-none" />
        </div>

        <button
          onClick={handleSubmit}
          disabled={submitting || accounts.length === 0}
          className={clsx(
            'w-full py-3 rounded-xl text-sm font-semibold text-white transition-all shadow-lg shadow-accent/25',
            submitting || accounts.length === 0
              ? 'bg-accent/50 cursor-not-allowed shadow-none'
              : 'bg-accent hover:bg-accent/90 active:scale-[0.98]',
          )}
        >
          {accounts.length === 0
            ? 'Open a live account first'
            : submitting
              ? 'Submitting...'
              : 'Submit Application'}
        </button>
      </div>
    </div>
  );
}



