'use client';

import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import type { Dispatch, SetStateAction } from 'react';
import { useRouter } from 'next/navigation';
import { formatCurrency } from '@/lib/formatters';
import api, { getApiBase } from '@/lib/api/client';
import {
  Wallet as WalletIcon, CreditCard, ArrowUpFromLine, ArrowLeftRight,
  History as HistoryIcon, ChevronDown, RefreshCcw, CheckCircle2, Hourglass, FileText,
} from 'lucide-react';
import { downloadWalletStatementPdf } from '@/lib/pdf/walletStatementPdf';
import Pagination, { usePagination } from '@/components/ui/Pagination';
import {
  LiveAccountRow, WalletData, WalletListItem, ManualBankDetailsResponse,
  prettyMethod, fmtHistoryDate, WITHDRAW_NETWORK_OPTIONS, MAIN_WALLET_OPTION_ID,
} from './_shared';
import { FundsDropdown, ContinueButton, Stepper } from './_components';

interface TransferTabProps {
  wallet: WalletData | null;
  liveAccounts: LiveAccountRow[];
  transferSourceId: string;
  transferDestinationId: string;
  transferAmount: string;
  transferCanContinue: boolean;
  transferSubmitting: boolean;
  submitTransfer: () => void | Promise<void>;
  setTransferSourceId: Dispatch<SetStateAction<string>>;
  setTransferDestinationId: Dispatch<SetStateAction<string>>;
  setTransferAmount: Dispatch<SetStateAction<string>>;
}

export function TransferTab(p: TransferTabProps) {
  const {
    wallet,
    liveAccounts,
    transferSourceId,
    transferDestinationId,
    transferAmount,
    transferCanContinue,
    transferSubmitting,
    submitTransfer,
    setTransferSourceId,
    setTransferDestinationId,
    setTransferAmount,
  } = p;
    // Build the option list once — main wallet (or wallet account row, when
    // migrated) + every other live trading account.
    const sharedOptions = [
      ...(wallet?.wallet_account
        ? [] // wallet-bound users have their wallet listed as a normal row
        : [{
            id: MAIN_WALLET_OPTION_ID,
            label: 'Main Wallet',
            sublabel: formatCurrency(Number(wallet?.main_wallet_balance ?? 0), wallet?.currency || 'USD'),
          }]),
      ...liveAccounts.map((a) => ({
        id: a.id,
        label: `${a.account_group?.name || (a.is_wallet_account ? 'Wallet Account' : 'Standard')} · ${a.account_number || a.id.slice(0, 8)}`,
        sublabel: formatCurrency(Number(a.balance) || 0, a.currency || wallet?.currency || 'USD'),
      })),
    ];
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 lg:gap-12">
        <div className="lg:col-span-2 space-y-5">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-text-primary">From</label>
            <FundsDropdown
              value={transferSourceId}
              options={sharedOptions}
              placeholder="Select source account"
              onChange={setTransferSourceId}
              disabled={sharedOptions.length === 0}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-text-primary">To</label>
            <FundsDropdown
              value={transferDestinationId}
              options={sharedOptions.filter((o) => o.id !== transferSourceId)}
              placeholder="Select destination account"
              onChange={setTransferDestinationId}
              disabled={sharedOptions.length === 0}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-text-primary">Amount</label>
            <input
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              value={transferAmount}
              onChange={(e) => setTransferAmount(e.target.value)}
              placeholder="Enter an amount"
              className="w-full rounded-xl bg-bg-input px-4 py-3.5 text-sm text-text-primary placeholder:text-text-tertiary outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
            />
            <p className="text-xs text-text-tertiary leading-relaxed">
              Transfers between accounts are instant. Trading-account ↔ trading-account routes via your main wallet automatically.
            </p>
          </div>

          <ContinueButton
            disabled={!transferCanContinue}
            busy={transferSubmitting}
            onClick={() => void submitTransfer()}
            label="Continue"
          />
        </div>

        <Stepper
          steps={[
            {
              icon: <WalletIcon size={16} />,
              title: 'Pick Source Account',
              description: 'Choose the account you want to move funds from.',
              state: 'current',
            },
            {
              icon: <ArrowLeftRight size={16} />,
              title: 'Pick Destination Account',
              description: 'Select where the funds should land and confirm the transfer.',
              state: 'upcoming',
            },
          ]}
        />
      </div>
    );
}
