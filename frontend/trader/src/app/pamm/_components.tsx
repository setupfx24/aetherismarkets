'use client';

import { clsx } from 'clsx';
import { formatNumber as fmt } from '@/lib/formatters';

export function TypeBadge({ type }: { type: string }) {
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#E94E1B]/10 border border-[#E94E1B]/20 text-[#E94E1B] text-[10px] font-bold uppercase tracking-wide">
      {type}
    </span>
  );
}

export function PnlText({ value, suffix = '' }: { value: number; suffix?: string }) {
  return (
    <span className={value >= 0 ? 'text-[#E94E1B]' : 'text-red-400'}>
      {value >= 0 ? '+' : ''}{fmt(value)}{suffix}
    </span>
  );
}

export function Spinner() {
  return <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#E94E1B] border-t-transparent" />;
}

export function TradeRow({ t }: { t: { symbol: string; side: string; lots: number; open_price: number; close_price?: number; master_pnl: number; your_share: number; status: string; opened_at?: string; closed_at?: string } }) {
  const isBuy = t.side?.toLowerCase() === 'buy';
  const pnlColor = t.master_pnl >= 0 ? 'text-[#E94E1B]' : 'text-red-400';
  return (
    <div className="rounded-lg bg-bg-secondary border border-border-primary px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={clsx('text-[9px] font-bold uppercase px-1.5 py-0.5 rounded', isBuy ? 'bg-buy/15 text-buy' : 'bg-sell/15 text-sell')}>
            {t.side}
          </span>
          <span className="text-xs font-semibold text-text-primary">{t.symbol}</span>
          <span className="text-[10px] text-text-tertiary">{t.lots} lots</span>
          {t.status === 'open' && <span className="text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-warning/15 text-warning">Live</span>}
        </div>
        <span className={clsx('text-xs font-bold tabular-nums', pnlColor)}>
          {t.master_pnl >= 0 ? '+' : ''}${fmt(t.master_pnl)}
        </span>
      </div>
      <div className="flex items-center justify-between mt-1.5 text-[10px] text-text-tertiary">
        <span className="font-mono">
          {t.open_price.toFixed(5)}
          {t.close_price != null && ` → ${t.close_price.toFixed(5)}`}
        </span>
        <span>
          Your share: <span className={clsx('font-mono font-semibold', t.your_share >= 0 ? 'text-[#E94E1B]' : 'text-red-400')}>
            {t.your_share >= 0 ? '+' : ''}${fmt(t.your_share)}
          </span>
        </span>
      </div>
    </div>
  );
}
