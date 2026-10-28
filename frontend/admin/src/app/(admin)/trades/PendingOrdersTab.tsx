'use client';

import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { cn } from '@/lib/utils';
import { closeReasonInfo, CLOSE_REASON_CLASS } from '@/lib/closeReason';
import { Edit3, Loader2, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Position, PendingOrder, ClosedTrade, Tick, formatMoney, formatDate,
} from './_shared';
import { TableSkeleton, Pagination } from './_components';

interface PendingOrdersTabProps {
  orders: PendingOrder[];
  ordersLoading: boolean;
  searchFilter: string;
  sideFilter: 'all' | 'buy' | 'sell';
  symbolFilter: string;
}

export function PendingOrdersTab(p: PendingOrdersTabProps) {
  const {
    orders,
    ordersLoading,
    searchFilter,
    sideFilter,
    symbolFilter,
  } = p;
  return (
            <div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px]">
                  <thead>
                    <tr className="border-b border-border-primary bg-bg-tertiary/40">
                      {['ID', 'User', 'Symbol', 'Side', 'Type', 'Lots', 'Price', 'Trigger', 'Status', 'Created'].map(c => (
                        <th key={c} className={cn('text-left px-4 py-2.5 text-xxs font-medium text-text-tertiary uppercase tracking-wide', ['Lots', 'Price', 'Trigger'].includes(c) && 'text-right')}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {!ordersLoading && orders
                      .filter(o => {
                        if (searchFilter && !`${o.user_email || ''} ${o.account_number || ''}`.toLowerCase().includes(searchFilter.toLowerCase())) return false;
                        if (symbolFilter && !o.instrument_symbol?.toLowerCase().includes(symbolFilter.toLowerCase())) return false;
                        if (sideFilter !== 'all' && (o.side || '').toLowerCase() !== sideFilter) return false;
                        return true;
                      })
                      .map(o => (
                      <tr key={o.id} className="border-b border-border-primary/50 transition-fast hover:bg-bg-hover">
                        <td className="px-4 py-2.5 text-xxs text-text-tertiary font-mono tabular-nums">{o.id.slice(0, 8)}</td>
                        <td className="px-4 py-2.5 text-xs text-text-primary">{o.user_email || o.account_number || '—'}</td>
                        <td className="px-4 py-2.5 text-xs text-text-primary font-medium">{o.instrument_symbol}</td>
                        <td className="px-4 py-2.5"><span className={cn('text-xs font-medium', o.side?.toLowerCase() === 'buy' ? 'text-buy' : 'text-sell')}>{o.side?.toUpperCase()}</span></td>
                        <td className="px-4 py-2.5 text-xs text-text-secondary capitalize">{o.order_type?.replace('_', ' ')}</td>
                        <td className="px-4 py-2.5 text-xs text-text-primary text-right font-mono tabular-nums">{o.lots}</td>
                        <td className="px-4 py-2.5 text-xs text-text-secondary text-right font-mono tabular-nums">{o.price || '—'}</td>
                        <td className="px-4 py-2.5 text-xs text-text-secondary text-right font-mono tabular-nums">{o.filled_price || '—'}</td>
                        <td className="px-4 py-2.5"><span className={cn('inline-flex px-1.5 py-0.5 rounded-sm text-xxs font-medium bg-warning/15 text-warning')}>{o.status}</span></td>
                        <td className="px-4 py-2.5 text-xxs text-text-tertiary font-mono tabular-nums">{formatDate(o.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {ordersLoading && <TableSkeleton cols={10} />}
              {!ordersLoading && orders.length === 0 && (
                <div className="px-4 py-12 text-center text-xs text-text-tertiary">No pending orders</div>
              )}
            </div>
  );
}
