import { Check, Printer, Share2, X } from 'lucide-react';
import { useState } from 'react';
import { formatCurrency, formatDateTime, formatDurationReadable } from '../lib/billing';
import type { GameSession, PaymentRecord } from '../types';
import { paymentStatusTone } from './StatusText';

interface ReceiptModalProps {
  session: GameSession;
  payments?: PaymentRecord[];
  clubName?: string;
  clubAddress?: string;
  clubPhone?: string;
  onClose: () => void;
}

export function ReceiptModal({
  session,
  payments = [],
  clubName = 'The Royal Break',
  clubAddress = 'Main Lounge Floor, Snooker & Gaming Club',
  clubPhone = '',
  onClose,
}: ReceiptModalProps) {
  const [copied, setCopied] = useState(false);

  const shareText = [
    `${clubName} — Payment Receipt`,
    `Receipt: ${session.receiptId}`,
    `Session: ${session.id}`,
    `Station: ${session.stationName}${session.playerMode ? ` (${session.playerMode})` : ''}`,
    `Player: ${session.customerName}`,
    `Duration: ${formatDurationReadable(session.durationSeconds)}`,
    `Rate: ${formatCurrency(session.hourlyRate)}/hr (Min ${formatCurrency(session.minimumCharge)})`,
    `Final Bill: ${formatCurrency(session.finalBill)}`,
    `Paid: ${formatCurrency(session.amountPaid)} (${session.paymentMethod})`,
    `Status: ${session.paymentStatus}`,
    session.lastTransactionId ? `Txn ID: ${session.lastTransactionId}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const handleShare = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: `Receipt ${session.receiptId}`, text: shareText });
        return;
      }
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="print-card relative w-full max-w-md border border-[#D4AF37]/30 bg-[#071911] p-6 text-[#F4F1E8] shadow-2xl">
        <button
          onClick={onClose}
          className="no-print absolute top-4 right-4 flex h-10 w-10 items-center justify-center text-[#B7C4BC] hover:text-[#F4F1E8] transition-colors cursor-pointer"
          aria-label="Close receipt"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="border-b border-[#194A35] pb-4 text-center">
          <h2 className="font-display text-2xl font-semibold tracking-wide text-[#D4AF37]">
            {clubName}
          </h2>
          <p className="mt-1 text-xs text-[#B7C4BC]">{clubAddress}</p>
          {clubPhone && <p className="text-xs text-[#84968B]">{clubPhone}</p>}
          <p className="mt-3 font-mono text-xs tracking-wider text-[#F4F1E8]">
            RECEIPT {session.receiptId}
          </p>
        </div>

        <div className="mt-4 space-y-2.5 text-sm">
          <Row label="Session ID" value={session.id} mono />
          <Row
            label={session.category === 'PS5' ? 'PS5 Station' : 'Table'}
            value={`${session.stationName}${session.playerMode ? ` (${session.playerMode})` : ''}`}
          />
          <Row label="Category" value={`${session.category} · ${session.subType}`} />
          <Row label="Customer" value={session.customerName} />
          <Row label="Started" value={formatDateTime(session.startTime)} mono />
          <Row label="Ended" value={formatDateTime(session.endTime)} mono />
          <Row label="Duration" value={formatDurationReadable(session.durationSeconds)} mono />
          <Row label="Hourly Rate" value={formatCurrency(session.hourlyRate)} mono />
          <Row label="Minimum Charge" value={formatCurrency(session.minimumCharge)} mono />
          {session.approvedByName && (
            <Row label="Approved By" value={session.approvedByName} />
          )}
        </div>

        <div className="mt-4 border-t border-b border-[#194A35] py-3 space-y-2">
          <div className="flex items-center justify-between text-base font-semibold">
            <span>Final Bill</span>
            <span className="font-mono tabular-nums text-[#E2C056]">
              {formatCurrency(session.finalBill)}
            </span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-[#B7C4BC]">Amount Paid ({session.paymentMethod})</span>
            <span className="font-mono tabular-nums text-[#F4F1E8]">
              {formatCurrency(session.amountPaid)}
            </span>
          </div>
          {session.outstandingBalance > 0.01 && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-[#F5A66B]">Outstanding Balance</span>
              <span className="font-mono tabular-nums text-[#F5A66B]">
                {formatCurrency(session.outstandingBalance)}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between text-sm">
            <span className="text-[#B7C4BC]">Payment Status</span>
            <span className={`font-medium ${paymentStatusTone(session.paymentStatus)}`}>
              {session.paymentStatus}
            </span>
          </div>
          {session.lastTransactionId && (
            <Row label="Transaction ID" value={session.lastTransactionId} mono />
          )}
        </div>

        {payments.length > 0 && (
          <div className="mt-3 space-y-1.5">
            <p className="text-xs font-medium text-[#B7C4BC]">Payment Entries</p>
            {payments.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between text-xs text-[#D9D5C7]"
              >
                <span>
                  {p.method} · {p.collectedByName}
                  {p.status === 'Refunded' ? ' (Refunded)' : ''}
                </span>
                <span className="font-mono tabular-nums">{formatCurrency(p.amount)}</span>
              </div>
            ))}
          </div>
        )}

        <div className="no-print mt-6 flex items-center gap-3">
          <button
            onClick={() => window.print()}
            className="flex-1 flex items-center justify-center gap-2 bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] transition-colors cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            Print
          </button>
          <button
            onClick={handleShare}
            className="flex-1 flex items-center justify-center gap-2 border border-[#194A35] bg-[#0C261B] px-4 py-2.5 text-sm font-medium text-[#F4F1E8] hover:border-[#D4AF37]/60 transition-colors cursor-pointer"
          >
            {copied ? <Check className="h-4 w-4 text-[#7BE0A8]" /> : <Share2 className="h-4 w-4" />}
            {copied ? 'Copied' : 'Share'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-[#84968B] shrink-0">{label}</span>
      <span className={`text-right text-[#F4F1E8] break-all ${mono ? 'font-mono text-xs tabular-nums' : ''}`}>
        {value}
      </span>
    </div>
  );
}
