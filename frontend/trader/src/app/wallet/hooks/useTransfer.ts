import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import api from '@/lib/api/client';
import { DEMO_FUNDING_MSG, MAIN_WALLET_OPTION_ID } from '../_shared';
import type { WalletData, LiveAccountRow } from '../_shared';

/**
 * Transfer-between-accounts domain: source/destination/amount form, the
 * default-picker effect (deep-link aware), the main↔trading submit, and the
 * can-continue validation. Takes the shared wallet context so it can refresh
 * balances after a successful transfer.
 */
export function useTransfer({
  wallet, liveAccounts, accountFromUrl, demoFundingBlocked, fetchData,
}: {
  wallet: WalletData | null;
  liveAccounts: LiveAccountRow[];
  accountFromUrl: string | null;
  demoFundingBlocked: boolean;
  fetchData: (isRefresh?: boolean) => Promise<void>;
}) {
  const [transferSourceId, setTransferSourceId] = useState<string>('');
  const [transferDestinationId, setTransferDestinationId] = useState<string>('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferSubmitting, setTransferSubmitting] = useState(false);

  // Default transfer pickers: source = main wallet (or wallet account if
  // migrated), destination = first non-source trading account.
  useEffect(() => {
    if (liveAccounts.length === 0) return;
    setTransferSourceId((cur) => {
      if (cur) return cur;
      return wallet?.wallet_account?.id ?? MAIN_WALLET_OPTION_ID;
    });
    setTransferDestinationId((cur) => {
      if (cur) return cur;
      // Deep-link from a trading account's Deposit/Transfer button
      // (?tab=transfer&account=X): preselect that account as the destination
      // so the user lands on main wallet → X and only has to type an amount.
      if (accountFromUrl && liveAccounts.some((a) => a.id === accountFromUrl)) {
        return accountFromUrl;
      }
      const first = liveAccounts.find((a) => a.id !== wallet?.wallet_account?.id);
      return first?.id ?? '';
    });
  }, [liveAccounts, wallet?.wallet_account?.id, accountFromUrl]);

  /**
   * Submit a transfer between two accounts. The backend only exposes
   * main↔trading transfers, so this resolves the picked source/destination
   * pair into one of those two endpoints. trading↔trading transfers aren't
   * supported on the backend yet — surfaced as an inline toast.
   */
  const submitTransfer = async () => {
    if (demoFundingBlocked) {
      toast.error(DEMO_FUNDING_MSG);
      return;
    }
    if (!transferSourceId || !transferDestinationId) {
      toast.error('Pick a source and destination account');
      return;
    }
    if (transferSourceId === transferDestinationId) {
      toast.error('Source and destination must be different');
      return;
    }
    const amt = parseFloat(transferAmount);
    if (!amt || amt <= 0) {
      toast.error('Enter a valid amount');
      return;
    }

    const srcIsMain = transferSourceId === MAIN_WALLET_OPTION_ID;
    const destIsMain = transferDestinationId === MAIN_WALLET_OPTION_ID;

    if (!srcIsMain && !destIsMain) {
      toast.error('Transfers between two trading accounts are not yet supported — route via main wallet.');
      return;
    }

    setTransferSubmitting(true);
    try {
      if (srcIsMain) {
        await api.post('/wallet/transfer-main-to-trading', {
          to_account_id: transferDestinationId,
          amount: amt,
        });
        const num = liveAccounts.find((a) => a.id === transferDestinationId)?.account_number ?? '';
        toast.success(`$${amt.toLocaleString()} sent to ${num || 'trading account'}`);
      } else {
        await api.post('/wallet/transfer-trading-to-main', {
          from_account_id: transferSourceId,
          amount: amt,
        });
        toast.success(`$${amt.toLocaleString()} moved to main wallet`);
      }
      setTransferAmount('');
      void fetchData(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Transfer failed');
    } finally {
      setTransferSubmitting(false);
    }
  };

  const transferAmountNumber = parseFloat(transferAmount);
  const transferAmountValid = !Number.isNaN(transferAmountNumber) && transferAmountNumber > 0;
  const transferCanContinue =
    !demoFundingBlocked &&
    !transferSubmitting &&
    !!transferSourceId &&
    !!transferDestinationId &&
    transferSourceId !== transferDestinationId &&
    transferAmountValid;

  return {
    transferSourceId, setTransferSourceId, transferDestinationId, setTransferDestinationId,
    transferAmount, setTransferAmount, transferSubmitting, submitTransfer, transferCanContinue,
  };
}
