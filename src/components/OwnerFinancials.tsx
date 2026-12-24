import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, downloadReportCsv } from '../lib/api';
import { formatCurrency, formatDateTime } from '../lib/billing';
import type { DrawerSummary, FinancialReport } from '../types';

interface OwnerFinancialsProps {
  drawer: DrawerSummary | null;
  initialReport?: FinancialReport | null;
}

export function OwnerFinancials({ drawer, initialReport }: OwnerFinancialsProps) {
  const [period, setPeriod] = useState<'today' | 'week' | 'month' | 'custom' | 'all'>('month');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [report, setReport] = useState<FinancialReport | null>(initialReport || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (period === 'custom' && (!fromDate || !toDate)) return;
      setLoading(true);
      setError('');
      try {
        const res = await api.getReports(period, fromDate || undefined, toDate || undefined);
        if (!cancelled) setReport(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load report.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [period, fromDate, toDate]);

  const handleDownload = async () => {
    try {
      await downloadReportCsv(period);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between border-b border-[#194A35] pb-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
            Financial Dashboard
          </h2>
          <p className="mt-1 text-sm text-[#B7C4BC]">
            Collected revenue is strictly separated from outstanding unpaid bills.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 border border-[#194A35] bg-[#050E0A] p-1">
            {(['today', 'week', 'month', 'all', 'custom'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                  period === p
                    ? 'bg-[#D4AF37] text-[#06140E] font-semibold'
                    : 'text-[#B7C4BC] hover:text-[#F4F1E8]'
                }`}
              >
                {p === 'week' ? 'Weekly' : p === 'month' ? 'Monthly' : p === 'today' ? 'Daily' : p}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-2 border border-[#D4AF37]/50 bg-[#0C261B] px-3.5 py-2 text-xs font-medium text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {period === 'custom' && (
        <div className="flex flex-wrap items-end gap-3 border border-[#194A35] bg-[#071911] p-4">
          <div>
            <label className="block text-xs text-[#84968B]">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="mt-1 border border-[#194A35] bg-[#050E0A] px-3 py-2 text-xs text-[#F4F1E8]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#84968B]">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="mt-1 border border-[#194A35] bg-[#050E0A] px-3 py-2 text-xs text-[#F4F1E8]"
            />
          </div>
        </div>
      )}

      {error && (
        <div className="border border-[#F28482]/40 bg-[#F28482]/10 px-4 py-3 text-sm text-[#FAD2D1]">
          {error}
        </div>
      )}

      {loading && !report && (
        <div className="py-12 text-center text-sm text-[#84968B]">Loading financial report…</div>
      )}

      {report && (
        <>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#194A35] divide-y lg:divide-y-0 lg:divide-x divide-[#194A35] bg-[#091E15]">
            <div className="p-5">
              <p className="text-xs text-[#84968B]">Collected Revenue ({report.rangeLabel})</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#E2C056]">
                {formatCurrency(report.netCollectedRevenue)}
              </p>
              <p className="mt-1 text-xs text-[#B7C4BC] font-mono tabular-nums">
                Gross {formatCurrency(report.totalCollectedRevenue)}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#84968B]">Cash / UPI Split</p>
              <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-[#F4F1E8]">
                {formatCurrency(report.totalCashCollections)}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-[#7BE0A8]">
                UPI {formatCurrency(report.totalUpiCollections)}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#84968B]">Outstanding Unpaid Bills</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#F28482]">
                {formatCurrency(report.outstandingUnpaidBills)}
              </p>
              <p className="mt-1 text-xs text-[#B7C4BC]">
                {report.unpaidSessionCount} session(s) excluded from revenue
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#84968B]">Expected Cash Drawer</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#7BE0A8]">
                {formatCurrency(drawer?.expectedCashBalance ?? 0)}
              </p>
              <p className="mt-1 text-xs text-[#B7C4BC]">
                {report.completedGamesCount} completed · {report.activeGamesCount} active
              </p>
            </div>
          </div>

          {/* Category Breakdown + Charts */}
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7 border border-[#194A35] bg-[#091E15] p-5">
              <h3 className="text-sm font-semibold text-[#F4F1E8]">
                Revenue by Station (Table & PS5)
              </h3>
              <div className="mt-4 h-64 w-full">
                {report.revenueByStation.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={report.revenueByStation}>
                      <CartesianGrid stroke="#194A35" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="stationName"
                        tick={{ fill: '#B7C4BC', fontSize: 11 }}
                        axisLine={{ stroke: '#194A35' }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: '#84968B', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#06140E',
                          borderColor: '#D4AF37',
                          color: '#F4F1E8',
                          fontSize: '12px',
                        }}
                        formatter={(val: unknown) => formatCurrency(Number(val || 0))}
                      />
                      <Bar dataKey="collected" name="Collected" fill="#D4AF37" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="outstanding" name="Unpaid" fill="#F28482" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-[#84968B]">
                    No completed sessions in this date range.
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-5 border border-[#194A35] bg-[#091E15] p-5 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F1E8]">Revenue by Category</h3>
                <div className="mt-3 space-y-3">
                  <div>
                    <div className="flex justify-between text-xs">
                      <span className="text-[#B7C4BC]">Tables (Pool, Regent, Royal)</span>
                      <span className="font-mono tabular-nums text-[#E2C056]">
                        {formatCurrency(report.revenueByCategory.Table)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full bg-[#06140E]">
                      <div
                        className="h-full bg-[#D4AF37]"
                        style={{
                          width: `${
                            report.totalCollectedRevenue > 0
                              ? Math.min(100, (report.revenueByCategory.Table / Math.max(1, report.revenueByCategory.Table + report.revenueByCategory.PS5)) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs">
                      <span className="text-[#B7C4BC]">PlayStation 5 (2P & 4P)</span>
                      <span className="font-mono tabular-nums text-[#7BE0A8]">
                        {formatCurrency(report.revenueByCategory.PS5)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full bg-[#06140E]">
                      <div
                        className="h-full bg-[#7BE0A8]"
                        style={{
                          width: `${
                            report.totalCollectedRevenue > 0
                              ? Math.min(100, (report.revenueByCategory.PS5 / Math.max(1, report.revenueByCategory.Table + report.revenueByCategory.PS5)) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-t border-[#194A35] pt-4">
                <h3 className="text-sm font-semibold text-[#F4F1E8]">Staff-Wise Collection</h3>
                <div className="mt-3 space-y-2 text-xs">
                  {report.staffCollections.length === 0 ? (
                    <p className="text-[#84968B]">No collections recorded in this range.</p>
                  ) : (
                    report.staffCollections.map((sc) => (
                      <div key={sc.userId} className="flex items-center justify-between border-b border-[#194A35]/50 pb-2">
                        <div>
                          <p className="text-[#F4F1E8]">{sc.staffName}</p>
                          <p className="text-[#84968B]">{sc.count} payment(s)</p>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <p className="text-[#E2C056]">{formatCurrency(sc.total)}</p>
                          <p className="text-[#84968B]">
                            C: {formatCurrency(sc.cashCollected)} · U: {formatCurrency(sc.upiVerified)}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Refund History & Drawer Discrepancies */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="border border-[#194A35] bg-[#091E15] p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#F4F1E8]">Refund History</h3>
                <span className="font-mono text-xs tabular-nums text-[#F5A66B]">
                  Total {formatCurrency(report.totalRefunds)}
                </span>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {report.refunds.length === 0 ? (
                  <p className="text-[#84968B]">No refunds issued in this period.</p>
                ) : (
                  report.refunds.map((r) => (
                    <div key={r.id} className="flex justify-between border-b border-[#194A35]/50 pb-2">
                      <div>
                        <p className="text-[#F4F1E8]">
                          {r.receiptId} · {r.stationName}
                        </p>
                        <p className="text-[#84968B]">{r.refundReason || 'Approved refund'}</p>
                      </div>
                      <span className="font-mono tabular-nums text-[#F5A66B]">
                        -{formatCurrency(r.amount)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="border border-[#194A35] bg-[#091E15] p-5">
              <h3 className="text-sm font-semibold text-[#F4F1E8]">Cash Discrepancies</h3>
              <div className="mt-3 space-y-2 text-xs">
                {report.cashDrawerDiscrepancies.length === 0 ? (
                  <p className="text-[#84968B]">No cash drawer discrepancies recorded.</p>
                ) : (
                  report.cashDrawerDiscrepancies.map((d) => (
                    <div key={d.id} className="flex justify-between border-b border-[#194A35]/50 pb-2">
                      <div>
                        <p className="text-[#F4F1E8]">{d.reason}</p>
                        <p className="text-[#84968B]">{formatDateTime(d.createdAt)}</p>
                      </div>
                      <span className={`font-mono tabular-nums ${(d.discrepancy || 0) < 0 ? 'text-[#F28482]' : 'text-[#7BE0A8]'}`}>
                        {(d.discrepancy || 0) >= 0 ? '+' : ''}
                        {formatCurrency(d.discrepancy || 0)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
