import { Gamepad2, PlusCircle, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatCurrency, formatDateTime } from '../lib/billing';
import type { DrawerSummary, PublicStationView, Station, StationCategory } from '../types';

interface CashDrawerPanelProps {
  drawer: DrawerSummary;
  stations: (Station | PublicStationView)[];
  isPrivileged: boolean;
  onUpdated: (next: DrawerSummary) => void;
}

export function CashDrawerPanel({
  drawer,
  stations,
  isPrivileged,
  onUpdated,
}: CashDrawerPanelProps) {
  // Set initial cash balance state
  const [showOpeningEdit, setShowOpeningEdit] = useState(false);
  const [openingInput, setOpeningInput] = useState(String(drawer.openingBalance));
  const [openingReason, setOpeningReason] = useState('');

  // Offline game form state
  const [offlineStationId, setOfflineStationId] = useState(stations[0]?.id || 'CUSTOM');
  const [offlineCustomName, setOfflineCustomName] = useState('');
  const [offlineCategory, setOfflineCategory] = useState<StationCategory>('Table');
  const [offlineCustomer, setOfflineCustomer] = useState('');
  const [offlineDuration, setOfflineDuration] = useState('');
  const [offlineAmount, setOfflineAmount] = useState('');
  const [offlineNote, setOfflineNote] = useState('');

  // General drawer adjustment state
  const [txType, setTxType] = useState<'owner_add' | 'expense_withdrawal' | 'reconciliation'>('owner_add');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSetOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(openingInput);
    if (!Number.isFinite(num) || num < 0) {
      setError('Enter a valid non-negative initial cash balance.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.setOpeningBalance({
        amount: num,
        reason: openingReason.trim() || undefined,
      });
      onUpdated(res.drawer);
      setShowOpeningEdit(false);
      setOpeningReason('');
      setNotice(`Initial cash balance set to ${formatCurrency(num)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update initial balance.');
    } finally {
      setBusy(false);
    }
  };

  const handleOfflineGame = async (e: React.FormEvent) => {
    e.preventDefault();
    const cashVal = Number(offlineAmount);
    if (!Number.isFinite(cashVal) || cashVal <= 0) {
      setError('Enter a valid cash amount for the offline game.');
      return;
    }
    const matched = stations.find((s) => s.id === offlineStationId);
    const stationName = matched ? matched.name : offlineCustomName.trim();
    if (!stationName) {
      setError('Select a table/PS5 or enter a station name.');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.addOfflineGame({
        stationId: matched?.id,
        stationName,
        category: matched ? matched.category : offlineCategory,
        customerName: offlineCustomer.trim() || undefined,
        durationMinutes: offlineDuration ? Number(offlineDuration) : undefined,
        amount: cashVal,
        note: offlineNote.trim() || undefined,
      });
      onUpdated(res.drawer);
      setOfflineCustomer('');
      setOfflineDuration('');
      setOfflineAmount('');
      setOfflineNote('');
      setNotice(
        `Offline game cash (${formatCurrency(cashVal)}) added. New expected drawer balance: ${formatCurrency(res.drawer.expectedCashBalance)}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add offline game.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num < 0) {
      setError('Enter a valid amount.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.addDrawerTx({
        type: txType,
        amount: num,
        reason: reason.trim(),
      });
      onUpdated(res.drawer);
      setAmount('');
      setReason('');
      setNotice('Cash drawer entry recorded permanently.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save drawer entry.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#194A35] pb-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
            Cash Drawer Management
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[#B7C4BC]">
            Initial Balance + App Cash + Offline Games + Added − Withdrawals − Refunds = Expected Cash Balance.
          </p>
        </div>

        {isPrivileged && (
          <button
            type="button"
            onClick={() => {
              setOpeningInput(String(drawer.openingBalance));
              setShowOpeningEdit((v) => !v);
            }}
            className="inline-flex min-h-[40px] items-center gap-2 border border-[#D4AF37]/50 bg-[#0C261B] px-3.5 py-2 text-xs font-medium text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Set Initial Cash Balance
          </button>
        )}
      </div>

      {error && (
        <div className="border border-[#F28482]/40 bg-[#F28482]/10 px-4 py-2.5 text-sm text-[#FAD2D1]">
          {error}
        </div>
      )}
      {notice && (
        <div className="border border-[#7BE0A8]/40 bg-[#7BE0A8]/10 px-4 py-2.5 text-sm text-[#7BE0A8]">
          {notice}
        </div>
      )}

      {/* Set Initial Cash Balance Form */}
      {showOpeningEdit && isPrivileged && (
        <form onSubmit={handleSetOpening} className="border border-[#D4AF37]/50 bg-[#0C261B] p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-[#F0D98B]">
            Update Initial Cash Balance
          </h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-[#B7C4BC]">Initial Balance (₹)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={openingInput}
                onChange={(e) => setOpeningInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#B7C4BC]">Note (optional)</label>
              <input
                type="text"
                value={openingReason}
                onChange={(e) => setOpeningReason(e.target.value)}
                placeholder="e.g. Start fresh at ₹0.00"
                className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[42px] bg-[#D4AF37] px-4 text-xs font-semibold text-[#06140E] cursor-pointer"
              >
                Save Balance
              </button>
              <button
                type="button"
                onClick={() => setOpeningInput('0')}
                className="min-h-[42px] border border-[#194A35] px-3 text-xs text-[#E2C056] cursor-pointer"
              >
                Set ₹0
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Responsive Formula Breakdown Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-7 border border-[#194A35] bg-[#091E15]">
        <Metric label="Initial Balance" value={drawer.openingBalance} />
        <Metric label="+ App Cash" value={drawer.customerCashCollected} tone="text-[#7BE0A8]" />
        <Metric label="+ Offline Games" value={drawer.offlineGameCash} tone="text-[#7BE0A8]" />
        <Metric label="+ Cash Added" value={drawer.cashAdded} tone="text-[#7BE0A8]" />
        <Metric label="− Withdrawals" value={drawer.cashWithdrawals} tone="text-[#F5A66B]" />
        <Metric label="− Refunds" value={drawer.cashRefunds} tone="text-[#F28482]" />
        <Metric
          label="New Balance"
          value={drawer.expectedCashBalance}
          tone="text-[#E2C056]"
          highlight
        />
      </div>

      {drawer.lastReconciledAt && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[#194A35] bg-[#071911] px-4 py-3 text-xs sm:text-sm">
          <span className="text-[#B7C4BC]">
            Last Counted:{' '}
            <span className="font-mono text-[#F4F1E8]">
              {formatCurrency(drawer.lastActualCashBalance ?? 0)}
            </span>{' '}
            on {formatDateTime(drawer.lastReconciledAt)}
          </span>
          <span
            className={`font-mono font-semibold tabular-nums ${
              (drawer.lastDiscrepancy ?? 0) < 0 ? 'text-[#F28482]' : 'text-[#7BE0A8]'
            }`}
          >
            Difference: {(drawer.lastDiscrepancy ?? 0) >= 0 ? '+' : ''}
            {formatCurrency(drawer.lastDiscrepancy ?? 0)}
          </span>
        </div>
      )}

      {/* ADD OFFLINE GAME CASH ENTRY */}
      <form
        onSubmit={handleOfflineGame}
        className="border border-[#D4AF37]/40 bg-[#091E15] p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-[#E2C056]">
          <Gamepad2 className="h-4 w-4" />
          Add Offline Game (Not Played via App)
        </div>
        <p className="text-xs text-[#B7C4BC]">
          Log cash received from any walk-in or offline game played without scanning QR. The amount is added directly to the new drawer balance and saved to game history.
        </p>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="block text-xs text-[#84968B]">Table / PS5</label>
            <select
              value={offlineStationId}
              onChange={(e) => setOfflineStationId(e.target.value)}
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            >
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.category})
                </option>
              ))}
              <option value="CUSTOM">Other / Custom</option>
            </select>
          </div>

          {offlineStationId === 'CUSTOM' && (
            <>
              <div>
                <label className="block text-xs text-[#84968B]">Custom Name</label>
                <input
                  type="text"
                  required
                  value={offlineCustomName}
                  onChange={(e) => setOfflineCustomName(e.target.value)}
                  placeholder="e.g. Pool Table 3"
                  className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#84968B]">Category</label>
                <select
                  value={offlineCategory}
                  onChange={(e) => setOfflineCategory(e.target.value as StationCategory)}
                  className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
                >
                  <option value="Table">Table</option>
                  <option value="PS5">PS5</option>
                </select>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs text-[#84968B]">Cash Amount (₹)</label>
            <input
              type="number"
              step="0.01"
              min="1"
              required
              value={offlineAmount}
              onChange={(e) => setOfflineAmount(e.target.value)}
              placeholder="e.g. 150"
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
            />
          </div>

          <div>
            <label className="block text-xs text-[#84968B]">Player Name (opt.)</label>
            <input
              type="text"
              value={offlineCustomer}
              onChange={(e) => setOfflineCustomer(e.target.value)}
              placeholder="e.g. Rohan"
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
          </div>

          <div>
            <label className="block text-xs text-[#84968B]">Duration mins (opt.)</label>
            <input
              type="number"
              min="1"
              value={offlineDuration}
              onChange={(e) => setOfflineDuration(e.target.value)}
              placeholder="e.g. 45"
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-4">
            <label className="block text-xs text-[#84968B]">Cash / Game Details (opt.)</label>
            <input
              type="text"
              value={offlineNote}
              onChange={(e) => setOfflineNote(e.target.value)}
              placeholder="e.g. Paid ₹150 cash, played 2 frames before app check-in"
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
          </div>

          <div className="lg:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] w-full inline-flex items-center justify-center gap-2 bg-[#D4AF37] px-4 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] disabled:opacity-50 cursor-pointer"
            >
              <PlusCircle className="h-4 w-4" />
              {busy ? 'Adding…' : 'Add Offline Cash'}
            </button>
          </div>
        </div>
      </form>

      {/* Other Adjustments & Reconciliation */}
      <form onSubmit={handleSubmit} className="border border-[#194A35] bg-[#091E15] p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-semibold text-[#F4F1E8]">
          Record Other Adjustment or Cash Count
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-3">
            <label className="block text-xs text-[#84968B]">Transaction Type</label>
            <select
              value={txType}
              onChange={(e) => setTxType(e.target.value as typeof txType)}
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            >
              <option value="owner_add">Cash Added by Owner</option>
              <option value="expense_withdrawal">Shop Expense Withdrawal</option>
              <option value="reconciliation">Enter Actual Counted Cash</option>
            </select>
          </div>
          <div className="lg:col-span-3">
            <label className="block text-xs text-[#84968B]">
              {txType === 'reconciliation' ? 'Actual Cash in Drawer (₹)' : 'Amount (₹)'}
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 500"
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <label className="block text-xs text-[#84968B]">Reason / Description</label>
            <input
              type="text"
              required
              minLength={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Chalk & refreshments or evening count"
              className="mt-1 min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] w-full border border-[#D4AF37]/60 bg-[#0C261B] px-4 text-sm font-semibold text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] disabled:opacity-50 cursor-pointer"
            >
              Record
            </button>
          </div>
        </div>
      </form>

      {/* Immutable Ledger — Responsive Cards on Mobile, Table on Desktop */}
      <div className="border border-[#194A35] bg-[#091E15] overflow-hidden">
        <div className="border-b border-[#194A35] px-4 sm:px-5 py-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#F4F1E8]">Permanent Drawer Ledger</h3>
          <span className="text-xs text-[#84968B]">{drawer.transactions.length} records</span>
        </div>

        {/* Mobile / Narrow Cards */}
        <div className="divide-y divide-[#194A35]/60 md:hidden">
          {drawer.transactions.map((tx) => (
            <div key={tx.id} className="p-4 space-y-1.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium capitalize text-[#F4F1E8]">
                  {tx.type.replace(/_/g, ' ')}
                </span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    tx.type === 'reconciliation'
                      ? (tx.discrepancy ?? 0) < 0
                        ? 'text-[#F28482]'
                        : 'text-[#7BE0A8]'
                      : tx.amount < 0
                        ? 'text-[#F28482]'
                        : 'text-[#7BE0A8]'
                  }`}
                >
                  {tx.type === 'reconciliation'
                    ? `Counted ${formatCurrency(tx.actualCounted ?? 0)}`
                    : `${tx.amount >= 0 ? '+' : ''}${formatCurrency(tx.amount)}`}
                </span>
              </div>
              <p className="text-[#D9D5C7]">{tx.reason}</p>
              <div className="flex items-center justify-between text-[11px] text-[#84968B]">
                <span>{tx.actorName}</span>
                <span className="font-mono text-[#E2C056]">
                  Bal {formatCurrency(tx.expectedBalanceAfter)}
                </span>
              </div>
              <p className="font-mono text-[10px] text-[#84968B]">{formatDateTime(tx.createdAt)}</p>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#194A35] bg-[#071911] text-[#84968B]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Date & Time</th>
                <th className="px-4 py-2.5 font-medium">Type</th>
                <th className="px-4 py-2.5 font-medium">Description</th>
                <th className="px-4 py-2.5 font-medium">Account</th>
                <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                <th className="px-4 py-2.5 text-right font-medium">New Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#194A35]/60">
              {drawer.transactions.map((tx) => (
                <tr key={tx.id} className="hover:bg-[#0C261B]/60">
                  <td className="px-4 py-3 font-mono whitespace-nowrap text-[#B7C4BC]">
                    {formatDateTime(tx.createdAt)}
                  </td>
                  <td className="px-4 py-3 capitalize text-[#F4F1E8] whitespace-nowrap">
                    {tx.type.replace(/_/g, ' ')}
                  </td>
                  <td className="px-4 py-3 text-[#D9D5C7]">
                    {tx.reason}
                    {tx.relatedReceiptId && (
                      <span className="ml-1.5 font-mono text-[10px] text-[#84968B]">
                        ({tx.relatedReceiptId})
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[#B7C4BC] whitespace-nowrap">{tx.actorName}</td>
                  <td
                    className={`px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap ${
                      tx.type === 'reconciliation'
                        ? (tx.discrepancy ?? 0) < 0
                          ? 'text-[#F28482]'
                          : 'text-[#7BE0A8]'
                        : tx.amount < 0
                          ? 'text-[#F28482]'
                          : 'text-[#7BE0A8]'
                    }`}
                  >
                    {tx.type === 'reconciliation'
                      ? `Counted ${formatCurrency(tx.actualCounted ?? 0)}`
                      : `${tx.amount >= 0 ? '+' : ''}${formatCurrency(tx.amount)}`}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#E2C056] whitespace-nowrap">
                    {formatCurrency(tx.expectedBalanceAfter)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  tone = 'text-[#F4F1E8]',
  highlight,
}: {
  label: string;
  value: number;
  tone?: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`p-3.5 sm:p-4 border-b border-r border-[#194A35]/60 xl:border-b-0 ${
        highlight ? 'bg-[#0C261B]' : ''
      }`}
    >
      <p className="text-[11px] text-[#84968B]">{label}</p>
      <p className={`mt-1 font-mono text-base sm:text-lg font-semibold tabular-nums ${tone}`}>
        {formatCurrency(value)}
      </p>
    </div>
  );
}
