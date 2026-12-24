import {
  Check,
  CloudUpload,
  Edit3,
  Plus,
  Power,
  QrCode,
  ReceiptText,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatCurrency, formatDateTime, formatDurationReadable } from '../lib/billing';
import {
  listCloudBackups,
  saveCloudBackup,
  signInWithGoogleForBackup,
  signOutGoogle,
  subscribeFirebaseAuth,
  type CloudBackupRecord,
} from '../lib/firebase';
import {
  DEFAULT_STAFF_PERMISSIONS,
  FULL_PERMISSIONS,
  PERMISSION_LABELS,
  type AccountApprovalRequest,
  type ActivityLog,
  type AuthUser,
  type DrawerSummary,
  type GameSession,
  type PaymentRecord,
  type StaffAccountPublic,
  type StaffPermissions,
  type Station,
  type StationCategory,
  type TableSubType,
  type UserRole,
} from '../types';
import { QrCodeModal } from './QrCodeModal';
import { ReceiptModal } from './ReceiptModal';
import { paymentStatusTone, stationStatusTone } from './StatusText';

/* ==================================================
   TABLE & PS5 MANAGEMENT (Owner-only)
   ================================================== */
export function StationsManagementPanel({
  stations,
  clubName,
  canDelete = false,
  onRefresh,
}: {
  stations: Station[];
  clubName: string;
  canDelete?: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [catTab, setCatTab] = useState<'All' | StationCategory>('All');
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Station | null>(null);
  const [qrStation, setQrStation] = useState<Station | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Station | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Form state for add/edit
  const [category, setCategory] = useState<StationCategory>('Table');
  const [subType, setSubType] = useState<TableSubType | 'PS5'>('Pool');
  const [number, setNumber] = useState('3');
  const [name, setName] = useState('');
  const [hourlyRate, setHourlyRate] = useState('100');
  const [minimumCharge, setMinimumCharge] = useState('30');
  const [ps5TwoHr, setPs5TwoHr] = useState('120');
  const [ps5TwoMin, setPs5TwoMin] = useState('40');
  const [ps5FourHr, setPs5FourHr] = useState('200');
  const [ps5FourMin, setPs5FourMin] = useState('60');
  const [status, setStatus] = useState<'Available' | 'Out of service'>('Available');
  const [busy, setBusy] = useState(false);

  const openAdd = (cat: StationCategory) => {
    setEditing(null);
    setCategory(cat);
    setSubType(cat === 'PS5' ? 'PS5' : 'Pool');
    setNumber(String(stations.filter((s) => s.category === cat).length + 1));
    setName('');
    setHourlyRate(cat === 'PS5' ? '120' : '100');
    setMinimumCharge(cat === 'PS5' ? '40' : '30');
    setPs5TwoHr('120');
    setPs5TwoMin('40');
    setPs5FourHr('200');
    setPs5FourMin('60');
    setStatus('Available');
    setError('');
    setShowAdd(true);
  };

  const openEdit = (st: Station) => {
    setEditing(st);
    setCategory(st.category);
    setSubType(st.subType);
    setNumber(String(st.number));
    setName(st.name);
    setHourlyRate(String(st.hourlyRate));
    setMinimumCharge(String(st.minimumCharge));
    setPs5TwoHr(String(st.ps5TwoPlayerHourlyRate ?? st.hourlyRate));
    setPs5TwoMin(String(st.ps5TwoPlayerMinCharge ?? st.minimumCharge));
    setPs5FourHr(String(st.ps5FourPlayerHourlyRate ?? 200));
    setPs5FourMin(String(st.ps5FourPlayerMinCharge ?? 60));
    setStatus(st.status === 'Out of service' ? 'Out of service' : 'Available');
    setError('');
    setShowAdd(true);
  };

  const applySubTypeDefaults = (next: TableSubType | 'PS5') => {
    setSubType(next);
    if (next === 'Pool') {
      setHourlyRate('100');
      setMinimumCharge('30');
    } else if (next === 'Regent') {
      setHourlyRate('150');
      setMinimumCharge('50');
    } else if (next === 'Royal') {
      setHourlyRate('200');
      setMinimumCharge('75');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (editing) {
        await api.updateStation(editing.id, {
          name: name.trim() || undefined,
          number: Number(number),
          hourlyRate: category === 'Table' ? Number(hourlyRate) : Number(ps5TwoHr),
          minimumCharge: category === 'Table' ? Number(minimumCharge) : Number(ps5TwoMin),
          ...(category === 'PS5'
            ? {
                ps5TwoPlayerHourlyRate: Number(ps5TwoHr),
                ps5TwoPlayerMinCharge: Number(ps5TwoMin),
                ps5FourPlayerHourlyRate: Number(ps5FourHr),
                ps5FourPlayerMinCharge: Number(ps5FourMin),
              }
            : {}),
          ...(!editing.currentSessionId ? { status } : {}),
        });
      } else {
        await api.createStation({
          category,
          subType: category === 'PS5' ? 'PS5' : subType,
          number: Number(number),
          name: name.trim() || undefined,
          hourlyRate: category === 'Table' ? Number(hourlyRate) : Number(ps5TwoHr),
          minimumCharge: category === 'Table' ? Number(minimumCharge) : Number(ps5TwoMin),
          ...(category === 'PS5'
            ? {
                ps5TwoPlayerHourlyRate: Number(ps5TwoHr),
                ps5TwoPlayerMinCharge: Number(ps5TwoMin),
                ps5FourPlayerHourlyRate: Number(ps5FourHr),
                ps5FourPlayerMinCharge: Number(ps5FourMin),
              }
            : {}),
          status,
        });
      }
      setShowAdd(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (st: Station) => {
    setError('');
    setNotice('');
    try {
      await api.updateStation(st.id, { active: !st.active });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.deleteStation(deleteTarget.id);
      setDeleteTarget(null);
      setNotice(`Deleted "${res.name}". Past game history and receipts remain preserved.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const visible = stations.filter((s) => catTab === 'All' || s.category === catTab);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#194A35] pb-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
            Tables & PS5 Management
          </h2>
          <p className="mt-1 text-sm text-[#B7C4BC]">
            Configure rates, add new tables or PlayStation 5 stations, and print unique QR standees. Deactivating preserves full history.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => openAdd('Table')}
            className="inline-flex items-center gap-2 bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Add New Table
          </button>
          <button
            type="button"
            onClick={() => openAdd('PS5')}
            className="inline-flex items-center gap-2 border border-[#D4AF37]/60 bg-[#0C261B] px-4 py-2 text-xs font-semibold text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Add New PS5
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 border border-[#194A35] bg-[#050E0A] p-1 w-fit">
        {(['All', 'Table', 'PS5'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setCatTab(t)}
            className={`px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
              catTab === t ? 'bg-[#D4AF37] text-[#06140E] font-semibold' : 'text-[#B7C4BC] hover:text-[#F4F1E8]'
            }`}
          >
            {t === 'Table' ? 'Tables' : t}
          </button>
        ))}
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

      {showAdd && (
        <form onSubmit={handleSave} className="border border-[#D4AF37]/40 bg-[#091E15] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-semibold text-[#F4F1E8]">
              {editing ? `Edit ${editing.name}` : `Add New ${category}`}
            </h3>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="text-xs text-[#84968B] hover:text-[#F4F1E8] cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {!editing && (
              <div>
                <label className="block text-xs text-[#84968B]">Category</label>
                <select
                  value={category}
                  onChange={(e) => {
                    const next = e.target.value as StationCategory;
                    setCategory(next);
                    setSubType(next === 'PS5' ? 'PS5' : 'Pool');
                  }}
                  className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
                >
                  <option value="Table">Table</option>
                  <option value="PS5">PS5</option>
                </select>
              </div>
            )}

            {category === 'Table' && !editing && (
              <div>
                <label className="block text-xs text-[#84968B]">Table Type</label>
                <select
                  value={subType}
                  onChange={(e) => applySubTypeDefaults(e.target.value as TableSubType)}
                  className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
                >
                  <option value="Pool">Pool</option>
                  <option value="Regent">Regent</option>
                  <option value="Royal">Royal</option>
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs text-[#84968B]">Number</label>
              <input
                type="number"
                min="1"
                required
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
              />
            </div>

            <div>
              <label className="block text-xs text-[#84968B]">Display Name (optional)</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={category === 'PS5' ? `PS5 Station ${number}` : `${subType} Table ${number}`}
                className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
              />
            </div>

            {category === 'Table' ? (
              <>
                <div>
                  <label className="block text-xs text-[#84968B]">Hourly Rate (₹)</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(e.target.value)}
                    className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#84968B]">Minimum Charge (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={minimumCharge}
                    onChange={(e) => setMinimumCharge(e.target.value)}
                    className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs text-[#84968B]">2 Players Hourly (₹)</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={ps5TwoHr}
                    onChange={(e) => setPs5TwoHr(e.target.value)}
                    className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#84968B]">2 Players Minimum (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={ps5TwoMin}
                    onChange={(e) => setPs5TwoMin(e.target.value)}
                    className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#84968B]">4 Players Hourly (₹)</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={ps5FourHr}
                    onChange={(e) => setPs5FourHr(e.target.value)}
                    className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#84968B]">4 Players Minimum (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={ps5FourMin}
                    onChange={(e) => setPs5FourMin(e.target.value)}
                    className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs text-[#84968B]">Availability</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'Available' | 'Out of service')}
                disabled={Boolean(editing?.currentSessionId)}
                className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8] disabled:opacity-50"
              >
                <option value="Available">Available</option>
                <option value="Out of service">Out of service</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="border border-[#194A35] px-4 py-2 text-xs text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="bg-[#D4AF37] px-5 py-2 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Saving…' : editing ? 'Save Changes' : 'Create Station'}
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {visible.map((st) => (
          <div
            key={st.id}
            className={`border border-[#194A35] bg-[#091E15] p-5 flex flex-col gap-3 ${!st.active ? 'opacity-60' : ''}`}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-[#84968B]">
                  {st.category} · {st.subType} · <span className="font-mono">{st.id}</span>
                </p>
                <h3 className="mt-1 font-display text-xl font-semibold text-[#F4F1E8]">
                  {st.name}
                </h3>
              </div>
              <span className={`text-xs font-medium ${st.active ? stationStatusTone(st.status) : 'text-[#84968B]'}`}>
                {st.active ? st.status : 'Deactivated'}
              </span>
            </div>

            {st.category === 'PS5' ? (
              <div className="font-mono text-xs tabular-nums text-[#D9D5C7] space-y-0.5">
                <p>
                  2P: <span className="text-[#E2C056]">{formatCurrency(st.ps5TwoPlayerHourlyRate ?? st.hourlyRate)}/hr</span> · Min {formatCurrency(st.ps5TwoPlayerMinCharge ?? st.minimumCharge)}
                </p>
                <p>
                  4P: <span className="text-[#E2C056]">{formatCurrency(st.ps5FourPlayerHourlyRate ?? 200)}/hr</span> · Min {formatCurrency(st.ps5FourPlayerMinCharge ?? 60)}
                </p>
              </div>
            ) : (
              <p className="font-mono text-xs tabular-nums text-[#D9D5C7]">
                <span className="text-[#E2C056]">{formatCurrency(st.hourlyRate)}/hr</span> · Min{' '}
                {formatCurrency(st.minimumCharge)}
              </p>
            )}

            <div className="mt-auto pt-3 border-t border-[#194A35]/60 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setQrStation(st)}
                className="inline-flex items-center gap-1.5 border border-[#D4AF37]/40 bg-[#0C261B] px-3 py-1.5 text-xs font-medium text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] cursor-pointer"
              >
                <QrCode className="h-3.5 w-3.5" />
                QR Standee
              </button>
              <button
                type="button"
                onClick={() => openEdit(st)}
                className="inline-flex items-center gap-1.5 border border-[#194A35] bg-[#06140E] px-3 py-1.5 text-xs text-[#F4F1E8] hover:border-[#D4AF37]/60 cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit Rates
              </button>
              <button
                type="button"
                onClick={() => handleToggleActive(st)}
                className="inline-flex items-center gap-1.5 border border-[#194A35] bg-[#06140E] px-3 py-1.5 text-xs text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
              >
                <Power className="h-3.5 w-3.5" />
                {st.active ? 'Deactivate' : 'Reactivate'}
              </button>
              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setDeleteTarget(st);
                  }}
                  className="inline-flex items-center gap-1.5 border border-[#F28482]/40 bg-[#06140E] px-3 py-1.5 text-xs text-[#F28482] hover:bg-[#F28482]/15 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto border border-[#F28482]/50 bg-[#071911] p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-display text-xl font-semibold text-[#F4F1E8]">
                Delete {deleteTarget.name}?
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-[#84968B] hover:text-[#F4F1E8] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-[#B7C4BC]">
              This will permanently remove <span className="text-[#F4F1E8] font-medium">{deleteTarget.name}</span>{' '}
              (<span className="font-mono text-xs">{deleteTarget.id}</span>) and invalidate its QR code. Past game history, receipts, and cash drawer entries remain preserved.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDelete}
                className="flex-1 min-h-[42px] bg-[#F28482] px-4 text-xs font-semibold text-[#06140E] hover:bg-[#F59B99] disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Deleting…' : 'Delete Permanently'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[42px] border border-[#194A35] px-4 text-xs text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {qrStation && (
        <QrCodeModal
          station={qrStation}
          clubName={clubName}
          onRegenerate={async () => {
            const res = await api.regenerateQr(qrStation.id);
            setQrStation(res.station);
            await onRefresh();
          }}
          onClose={() => setQrStation(null)}
        />
      )}
    </div>
  );
}

/* ==================================================
   STAFF ACCOUNTS, POWERS & OWNER APPROVAL QUEUE
   ================================================== */
function roleDisplayLabel(role: UserRole): string {
  if (role === 'dev') return 'Dev';
  if (role === 'owner') return 'Owner / Admin';
  return 'Staff';
}

function roleTone(role: UserRole): string {
  if (role === 'dev') return 'text-[#E2C056]';
  if (role === 'owner') return 'text-[#7BE0A8]';
  return 'text-[#B7C4BC]';
}

function countEnabledPowers(p?: StaffPermissions): number {
  if (!p) return 0;
  return PERMISSION_LABELS.filter((item) => Boolean(p[item.key])).length;
}

function PermissionGrid({
  value,
  onChange,
  disabled,
}: {
  value: StaffPermissions;
  onChange: (next: StaffPermissions) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {PERMISSION_LABELS.map((item) => {
        const checked = Boolean(value[item.key]);
        return (
          <label
            key={item.key}
            className={`flex items-start gap-2.5 border p-2.5 text-xs cursor-pointer transition-colors ${
              checked
                ? 'border-[#D4AF37]/60 bg-[#0C261B] text-[#F4F1E8]'
                : 'border-[#194A35] bg-[#050E0A] text-[#B7C4BC] hover:border-[#2C6E51]'
            } ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(e) =>
                onChange({
                  ...value,
                  [item.key]: e.target.checked,
                })
              }
              className="mt-0.5 h-3.5 w-3.5 accent-[#D4AF37] shrink-0"
            />
            <span className="min-w-0">
              <span className="block font-medium">{item.label}</span>
              <span className="mt-0.5 block text-[11px] text-[#84968B] leading-snug">
                {item.desc}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function StaffManagementPanel({
  staff,
  accountRequests,
  currentUser,
  onRefresh,
}: {
  staff: StaffAccountPublic[];
  accountRequests: AccountApprovalRequest[];
  currentUser: AuthUser;
  onRefresh: () => Promise<void>;
}) {
  const isPrivileged = currentUser.role === 'dev' || currentUser.role === 'owner';

  // Create staff form
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [newPerms, setNewPerms] = useState<StaffPermissions>({ ...DEFAULT_STAFF_PERMISSIONS });

  // Edit existing staff powers
  const [editingPowersId, setEditingPowersId] = useState<string | null>(null);
  const [editingPerms, setEditingPerms] = useState<StaffPermissions>({ ...DEFAULT_STAFF_PERMISSIONS });

  // Reset password
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');

  // Owner / Admin request form (dev & owner only)
  const [ownerReqName, setOwnerReqName] = useState('');
  const [ownerReqUsername, setOwnerReqUsername] = useState('');
  const [ownerReqPassword, setOwnerReqPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const canManageTarget = (target: StaffAccountPublic): boolean => {
    if (target.id === currentUser.id) return false;
    if (target.role === 'dev') return false;
    if (target.role === 'owner') return isPrivileged;
    return isPrivileged || Boolean(currentUser.permissions?.canManageStaff);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.createStaff({
        username: username.trim(),
        displayName: displayName.trim(),
        password,
        permissions: newPerms,
      });
      setUsername('');
      setDisplayName('');
      setPassword('');
      setNewPerms({ ...DEFAULT_STAFF_PERMISSIONS });
      setNotice('Staff account created with the selected powers.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create staff.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePowers = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.updateStaff(id, { permissions: editingPerms });
      setEditingPowersId(null);
      setNotice('Account powers updated.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update powers.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (s: StaffAccountPublic) => {
    setError('');
    setNotice('');
    try {
      await api.updateStaff(s.id, { active: !s.active });
      setNotice(`${s.displayName} ${s.active ? 'deactivated' : 'reactivated'}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update account.');
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || newPassword.length < 6) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.updateStaff(resetTarget, { newPassword });
      setResetTarget(null);
      setNewPassword('');
      setNotice('Password reset successfully.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.requestOwnerAccount({
        displayName: ownerReqName.trim(),
        username: ownerReqUsername.trim(),
        password: ownerReqPassword,
      });
      setOwnerReqName('');
      setOwnerReqUsername('');
      setOwnerReqPassword('');
      setNotice('New Owner / Admin account request submitted for approval.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit owner request.');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveOwnerReq = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.approveAccountRequest(id);
      setNotice('Owner / Admin account approved and activated.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectOwnerReq = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.rejectAccountRequest(id, 'Declined during review');
      setNotice('Owner / Admin account request rejected.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setBusy(false);
    }
  };

  const sortedAccounts = [...staff].sort((a, b) => {
    const rank = { dev: 0, owner: 1, staff: 2 };
    return rank[a.role] - rank[b.role] || a.displayName.localeCompare(b.displayName);
  });

  const pendingOwnerReqs = accountRequests.filter((r) => r.status === 'pending');

  return (
    <div className="space-y-6">
      <div className="border-b border-[#194A35] pb-4">
        <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
          Staff Accounts & Powers
        </h2>
        <p className="mt-1 text-sm text-[#B7C4BC]">
          Create staff logins with exact custom powers. Only Dev and Owner accounts can request or approve new Owner / Admin accounts.
        </p>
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

      {/* Create Staff Form with Granular Powers */}
      <form onSubmit={handleCreate} className="border border-[#194A35] bg-[#091E15] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F1E8]">
            <UserPlus className="h-4 w-4 text-[#D4AF37]" />
            Create Staff Account
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={() => setNewPerms({ ...DEFAULT_STAFF_PERMISSIONS })}
              className="border border-[#194A35] bg-[#050E0A] px-2.5 py-1 text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
            >
              Standard Desk Powers
            </button>
            <button
              type="button"
              onClick={() => setNewPerms({ ...FULL_PERMISSIONS })}
              className="border border-[#D4AF37]/40 bg-[#0C261B] px-2.5 py-1 text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] cursor-pointer"
            >
              Grant All Staff Powers
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input
            type="text"
            required
            placeholder="Full Name (e.g. Rahul)"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
          />
          <input
            type="text"
            required
            placeholder="Username (e.g. rahul)"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
          />
          <input
            type="password"
            required
            minLength={6}
            placeholder="Password (6+ chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8] sm:col-span-2 lg:col-span-1"
          />
        </div>

        <div className="space-y-2 pt-1">
          <p className="text-xs font-medium text-[#B7C4BC]">
            Assign Powers ({countEnabledPowers(newPerms)} of {PERMISSION_LABELS.length} enabled)
          </p>
          <PermissionGrid value={newPerms} onChange={setNewPerms} />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] w-full sm:w-auto bg-[#D4AF37] px-6 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Creating…' : 'Create Staff Account'}
          </button>
        </div>
      </form>

      {/* Owner / Admin Account Creation & Approval Queue (DEV & OWNER ONLY) */}
      {isPrivileged && (
        <section className="border border-[#D4AF37]/40 bg-[#071911] p-4 sm:p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#194A35] pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#D4AF37]" />
              <div>
                <h3 className="font-display text-lg font-semibold text-[#F4F1E8]">
                  Owner / Admin Account Approvals
                </h3>
                <p className="text-xs text-[#B7C4BC]">
                  Only Dev and Owner accounts can propose or approve a new Owner / Admin account.
                </p>
              </div>
            </div>
            {pendingOwnerReqs.length > 0 && (
              <span className="font-mono text-xs text-[#F0D98B]">
                {pendingOwnerReqs.length} pending
              </span>
            )}
          </div>

          <form onSubmit={handleRequestOwner} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="text"
              required
              placeholder="New Owner Name"
              value={ownerReqName}
              onChange={(e) => setOwnerReqName(e.target.value)}
              className="min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
            <input
              type="text"
              required
              placeholder="Username"
              value={ownerReqUsername}
              onChange={(e) => setOwnerReqUsername(e.target.value)}
              className="min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password (6+ chars)"
              value={ownerReqPassword}
              onChange={(e) => setOwnerReqPassword(e.target.value)}
              className="min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[40px] border border-[#D4AF37]/70 bg-[#0C261B] px-4 text-xs font-semibold text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] disabled:opacity-50 cursor-pointer"
            >
              Request Owner Account
            </button>
          </form>

          <div className="space-y-2">
            {accountRequests.length === 0 ? (
              <p className="text-xs text-[#84968B]">
                No Owner / Admin account requests yet.
              </p>
            ) : (
              accountRequests.map((req) => (
                <div
                  key={req.id}
                  className="border border-[#194A35] bg-[#091E15] p-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F4F1E8]">
                      {req.displayName}{' '}
                      <span className="font-mono text-xs text-[#84968B]">@{req.username}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-[#B7C4BC]">
                      Requested by {req.requestedByName} ({roleDisplayLabel(req.requestedByRole)}) ·{' '}
                      {formatDateTime(req.createdAt)}
                    </p>
                    {req.reviewedByName && (
                      <p className="mt-0.5 text-[11px] text-[#84968B]">
                        {req.status === 'approved' ? 'Approved' : 'Rejected'} by {req.reviewedByName}
                        {req.reviewedAt ? ` · ${formatDateTime(req.reviewedAt)}` : ''}
                      </p>
                    )}
                  </div>

                  {req.status === 'pending' ? (
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleApproveOwnerReq(req.id)}
                        className="inline-flex items-center gap-1.5 bg-[#D4AF37] px-3.5 py-2 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve Owner
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRejectOwnerReq(req.id)}
                        className="inline-flex items-center gap-1.5 border border-[#F28482]/50 px-3 py-2 text-xs text-[#F28482] hover:bg-[#F28482]/10 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  ) : (
                    <span
                      className={`text-xs font-medium capitalize ${
                        req.status === 'approved' ? 'text-[#7BE0A8]' : 'text-[#F28482]'
                      }`}
                    >
                      {req.status}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* Existing Accounts List — Responsive Cards on < md, Table on md+ */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-[#F4F1E8]">
          All Accounts ({sortedAccounts.length})
        </h3>

        {/* Mobile / Narrow View (< md) */}
        <div className="space-y-3 md:hidden">
          {sortedAccounts.map((s) => {
            const manageable = canManageTarget(s);
            const isEditing = editingPowersId === s.id;
            return (
              <div key={s.id} className="border border-[#194A35] bg-[#091E15] p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[#F4F1E8] truncate">{s.displayName}</p>
                    <p className="font-mono text-xs text-[#84968B]">
                      @{s.username} · <span className={roleTone(s.role)}>{roleDisplayLabel(s.role)}</span>
                    </p>
                  </div>
                  <span className={`text-xs font-medium shrink-0 ${s.active ? 'text-[#7BE0A8]' : 'text-[#F28482]'}`}>
                    {s.active ? 'Active' : 'Deactivated'}
                  </span>
                </div>

                <div className="text-xs text-[#B7C4BC] flex flex-wrap gap-x-3 gap-y-1">
                  <span>
                    Powers:{' '}
                    {s.role === 'dev' || s.role === 'owner'
                      ? 'Full Access'
                      : `${countEnabledPowers(s.permissions)} / ${PERMISSION_LABELS.length}`}
                  </span>
                  <span className="text-[#84968B]">
                    Last login: {s.lastLoginAt ? formatDateTime(s.lastLoginAt) : 'Never'}
                  </span>
                </div>

                {manageable && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[#194A35]/60">
                    {s.role === 'staff' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            setEditingPowersId(null);
                          } else {
                            setEditingPowersId(s.id);
                            setEditingPerms({ ...DEFAULT_STAFF_PERMISSIONS, ...s.permissions });
                          }
                        }}
                        className="border border-[#D4AF37]/50 px-2.5 py-1.5 text-xs text-[#E2C056] cursor-pointer"
                      >
                        <Shield className="inline h-3 w-3 mr-1" />
                        {isEditing ? 'Close Powers' : 'Edit Powers'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(s.id);
                        setNewPassword('');
                      }}
                      className="border border-[#194A35] px-2.5 py-1.5 text-xs text-[#B7C4BC] cursor-pointer"
                    >
                      Reset Password
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggle(s)}
                      className="border border-[#194A35] px-2.5 py-1.5 text-xs text-[#E2C056] cursor-pointer"
                    >
                      {s.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </div>
                )}

                {isEditing && (
                  <div className="border-t border-[#D4AF37]/30 pt-3 space-y-3">
                    <PermissionGrid value={editingPerms} onChange={setEditingPerms} />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSavePowers(s.id)}
                        className="bg-[#D4AF37] px-4 py-1.5 text-xs font-semibold text-[#06140E] cursor-pointer"
                      >
                        Save Powers
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPowersId(null)}
                        className="border border-[#194A35] px-3 py-1.5 text-xs text-[#B7C4BC] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop Table (md+) */}
        <div className="hidden md:block border border-[#194A35] bg-[#091E15]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#194A35] bg-[#071911] text-[#84968B]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Account</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Powers</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Last Login</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#194A35]/60">
              {sortedAccounts.map((s) => {
                const manageable = canManageTarget(s);
                const isEditing = editingPowersId === s.id;
                return (
                  <FragmentRow key={s.id}>
                    <tr className="hover:bg-[#0C261B]/60">
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#F4F1E8]">{s.displayName}</p>
                        <p className="font-mono text-[11px] text-[#84968B]">@{s.username}</p>
                      </td>
                      <td className={`px-4 py-3 font-medium whitespace-nowrap ${roleTone(s.role)}`}>
                        {roleDisplayLabel(s.role)}
                      </td>
                      <td className="px-4 py-3 text-[#B7C4BC] whitespace-nowrap">
                        {s.role === 'dev' || s.role === 'owner'
                          ? 'Full Access'
                          : `${countEnabledPowers(s.permissions)} / ${PERMISSION_LABELS.length}`}
                      </td>
                      <td className={`px-4 py-3 font-medium whitespace-nowrap ${s.active ? 'text-[#7BE0A8]' : 'text-[#F28482]'}`}>
                        {s.active ? 'Active' : 'Deactivated'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#84968B] whitespace-nowrap">
                        {s.lastLoginAt ? formatDateTime(s.lastLoginAt) : 'Never'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {manageable ? (
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {s.role === 'staff' && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingPowersId(null);
                                  } else {
                                    setEditingPowersId(s.id);
                                    setEditingPerms({ ...DEFAULT_STAFF_PERMISSIONS, ...s.permissions });
                                  }
                                }}
                                className="border border-[#D4AF37]/50 px-2.5 py-1 text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] cursor-pointer"
                              >
                                Powers
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(s.id);
                                setNewPassword('');
                              }}
                              className="border border-[#194A35] px-2.5 py-1 text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
                            >
                              Password
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggle(s)}
                              className="border border-[#194A35] px-2.5 py-1 text-[#E2C056] hover:border-[#D4AF37] cursor-pointer"
                            >
                              {s.active ? 'Deactivate' : 'Reactivate'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#5B7065]">
                            {s.id === currentUser.id ? 'Current' : 'Protected'}
                          </span>
                        )}
                      </td>
                    </tr>
                    {isEditing && (
                      <tr className="bg-[#071911]">
                        <td colSpan={6} className="p-4 space-y-3">
                          <p className="text-xs font-medium text-[#E2C056]">
                            Edit Powers for {s.displayName} (@{s.username})
                          </p>
                          <PermissionGrid value={editingPerms} onChange={setEditingPerms} />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingPowersId(null)}
                              className="border border-[#194A35] px-3 py-1.5 text-xs text-[#B7C4BC] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSavePowers(s.id)}
                              className="bg-[#D4AF37] px-4 py-1.5 text-xs font-semibold text-[#06140E] cursor-pointer"
                            >
                              Save Powers
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </FragmentRow>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {resetTarget && (
        <form onSubmit={handleReset} className="border border-[#D4AF37]/40 bg-[#071911] p-4 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs text-[#B7C4BC]">New Password (min 6 chars)</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
          </div>
          <button type="submit" disabled={busy} className="min-h-[40px] bg-[#D4AF37] px-4 text-xs font-semibold text-[#06140E] cursor-pointer">
            Update Password
          </button>
          <button type="button" onClick={() => setResetTarget(null)} className="min-h-[40px] border border-[#194A35] px-4 text-xs text-[#B7C4BC] cursor-pointer">
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/* ==================================================
   GAME HISTORY, RECEIPTS & REFUNDS
   ================================================== */
export function HistoryPanel({
  sessions,
  payments,
  canCollectCash,
  canApproveRefunds,
  clubName,
  onCollectCash,
  onRefresh,
}: {
  sessions: GameSession[];
  payments: PaymentRecord[];
  canCollectCash: boolean;
  canApproveRefunds: boolean;
  clubName: string;
  onCollectCash: (session: GameSession) => void;
  onRefresh: () => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'All' | StationCategory>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Paid' | 'Unpaid' | 'Partially paid' | 'Pending' | 'Refunded'>('All');
  const [receiptSession, setReceiptSession] = useState<GameSession | null>(null);
  const [refundPaymentTarget, setRefundPaymentTarget] = useState<PaymentRecord | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<'Cash' | 'UPI'>('Cash');
  const [error, setError] = useState('');

  const filtered = sessions.filter((s) => {
    if (catFilter !== 'All' && s.category !== catFilter) return false;
    if (statusFilter !== 'All' && s.paymentStatus !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        s.id.toLowerCase().includes(q) ||
        s.receiptId.toLowerCase().includes(q) ||
        s.stationName.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundPaymentTarget) return;
    setError('');
    try {
      await api.refundPayment(refundPaymentTarget.id, {
        reason: refundReason.trim(),
        method: refundMethod,
      });
      setRefundPaymentTarget(null);
      setRefundReason('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refund failed.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-[#194A35] pb-4">
        <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
          Game History & Receipts
        </h2>
        <p className="mt-1 text-sm text-[#B7C4BC]">
          Complete searchable history of Table, PS5, and Offline Cash sessions, receipts, unpaid recovery, and refunds.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#84968B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt ID, session, table, or customer…"
            className="min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] pl-9 pr-3 text-sm text-[#F4F1E8] placeholder-[#5B7065] focus:border-[#D4AF37] focus:outline-none"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value as typeof catFilter)}
          className="min-h-[40px] border border-[#194A35] bg-[#050E0A] px-3 text-xs text-[#F4F1E8]"
        >
          <option value="All">All Categories</option>
          <option value="Table">Tables</option>
          <option value="PS5">PS5</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="min-h-[40px] border border-[#194A35] bg-[#050E0A] px-3 text-xs text-[#F4F1E8]"
        >
          <option value="All">All Payment Statuses</option>
          <option value="Paid">Paid</option>
          <option value="Partially paid">Partially paid</option>
          <option value="Pending">Pending</option>
          <option value="Unpaid">Unpaid</option>
          <option value="Refunded">Refunded</option>
        </select>
      </div>

      {error && <p className="text-sm text-[#F28482]">{error}</p>}

      {refundPaymentTarget && (
        <form onSubmit={handleRefundSubmit} className="border border-[#F5A66B]/50 bg-[#091E15] p-4 space-y-3">
          <p className="text-sm font-semibold text-[#F4F1E8]">
            Approve Refund for {refundPaymentTarget.receiptId} ({formatCurrency(refundPaymentTarget.amount)})
          </p>
          <div className="grid gap-3 md:grid-cols-3">
            <select
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value as 'Cash' | 'UPI')}
              className="min-h-[40px] border border-[#194A35] bg-[#050E0A] px-3 text-xs text-[#F4F1E8]"
            >
              <option value="Cash">Refund in Cash (deducts drawer)</option>
              <option value="UPI">Refund via UPI</option>
            </select>
            <input
              type="text"
              required
              minLength={2}
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Reason for refund"
              className="min-h-[40px] border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
            <div className="flex gap-2">
              <button type="submit" className="flex-1 bg-[#D4AF37] px-3 text-xs font-semibold text-[#06140E] cursor-pointer">
                Confirm Refund
              </button>
              <button type="button" onClick={() => setRefundPaymentTarget(null)} className="border border-[#194A35] px-3 text-xs text-[#B7C4BC] cursor-pointer">
                Cancel
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Mobile Cards (< lg) so no buttons clip */}
      <div className="space-y-3 lg:hidden">
        {filtered.length === 0 ? (
          <div className="border border-[#194A35] bg-[#091E15] px-4 py-8 text-center text-xs text-[#84968B]">
            No sessions match your filters.
          </div>
        ) : (
          filtered.map((s) => {
            const refundablePayment = canApproveRefunds
              ? payments.find((p) => p.sessionId === s.id && p.status === 'Paid')
              : undefined;
            return (
              <div key={s.id} className="border border-[#194A35] bg-[#091E15] p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-[#F4F1E8]">
                      {s.stationName}
                      {s.playerMode ? ` (${s.playerMode})` : ''}
                      {s.source === 'offline' ? ' · Offline' : ''}
                    </p>
                    <p className="font-mono text-[11px] text-[#84968B]">
                      {s.receiptId} · {s.customerName}
                    </p>
                  </div>
                  <span className={`font-medium shrink-0 ${paymentStatusTone(s.paymentStatus)}`}>
                    {s.paymentStatus}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-[#D9D5C7] border-t border-[#194A35]/60 pt-2">
                  <span>{formatDurationReadable(s.durationSeconds)}</span>
                  <span>
                    Bill <span className="text-[#E2C056]">{formatCurrency(s.finalBill)}</span> · Paid {formatCurrency(s.amountPaid)} ({s.paymentMethod})
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {canCollectCash && s.state === 'ended' && s.outstandingBalance > 0.01 && (
                    <button
                      type="button"
                      onClick={() => onCollectCash(s)}
                      className="border border-[#D4AF37]/50 px-3 py-1.5 text-[#E2C056] cursor-pointer"
                    >
                      Collect
                    </button>
                  )}
                  {refundablePayment && (
                    <button
                      type="button"
                      onClick={() => setRefundPaymentTarget(refundablePayment)}
                      className="border border-[#F5A66B]/40 px-2.5 py-1.5 text-[#F5A66B] cursor-pointer"
                    >
                      <RotateCcw className="inline h-3 w-3 mr-1" />
                      Refund
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setReceiptSession(s)}
                    className="border border-[#194A35] px-3 py-1.5 text-[#B7C4BC] cursor-pointer"
                  >
                    <ReceiptText className="inline h-3 w-3 mr-1" />
                    Receipt
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Table (lg+) */}
      <div className="hidden lg:block border border-[#194A35] bg-[#091E15] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#194A35] bg-[#071911] text-[#84968B]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Receipt / Session</th>
              <th className="px-4 py-2.5 font-medium">Station</th>
              <th className="px-4 py-2.5 font-medium">Customer</th>
              <th className="px-4 py-2.5 font-medium">Duration</th>
              <th className="px-4 py-2.5 text-right font-medium">Final Bill</th>
              <th className="px-4 py-2.5 text-right font-medium">Paid</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#194A35]/60">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-[#84968B]">
                  No sessions match your filters.
                </td>
              </tr>
            ) : (
              filtered.map((s) => {
                const refundablePayment = canApproveRefunds
                  ? payments.find((p) => p.sessionId === s.id && p.status === 'Paid')
                  : undefined;
                return (
                  <tr key={s.id} className="hover:bg-[#0C261B]/60">
                    <td className="px-4 py-3 font-mono whitespace-nowrap">
                      <p className="text-[#F4F1E8]">
                        {s.receiptId}
                        {s.source === 'offline' && (
                          <span className="ml-1.5 text-[10px] text-[#E2C056]">Offline</span>
                        )}
                      </p>
                      <p className="text-[10px] text-[#84968B]">{s.id}</p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <p className="text-[#F4F1E8]">
                        {s.stationName}
                        {s.playerMode ? ` (${s.playerMode})` : ''}
                      </p>
                      <p className="text-[10px] text-[#84968B]">
                        {s.category} · {s.approvedByName || '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-[#D9D5C7]">{s.customerName}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#B7C4BC] whitespace-nowrap">
                      {formatDurationReadable(s.durationSeconds)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#E2C056] whitespace-nowrap">
                      {formatCurrency(s.finalBill)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F4F1E8] whitespace-nowrap">
                      {formatCurrency(s.amountPaid)}
                      <span className="block text-[10px] text-[#84968B]">{s.paymentMethod}</span>
                    </td>
                    <td className={`px-4 py-3 font-medium whitespace-nowrap ${paymentStatusTone(s.paymentStatus)}`}>
                      {s.paymentStatus}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      {canCollectCash && s.state === 'ended' && s.outstandingBalance > 0.01 && (
                        <button
                          type="button"
                          onClick={() => onCollectCash(s)}
                          className="border border-[#D4AF37]/50 px-2.5 py-1 text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] cursor-pointer"
                        >
                          Collect
                        </button>
                      )}
                      {refundablePayment && (
                        <button
                          type="button"
                          onClick={() => setRefundPaymentTarget(refundablePayment)}
                          className="border border-[#F5A66B]/40 px-2 py-1 text-[#F5A66B] hover:bg-[#F5A66B]/15 cursor-pointer"
                          title="Approve refund"
                        >
                          <RotateCcw className="inline h-3 w-3 mr-1" />
                          Refund
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setReceiptSession(s)}
                        className="border border-[#194A35] px-2.5 py-1 text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
                      >
                        <ReceiptText className="inline h-3 w-3 mr-1" />
                        Receipt
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {receiptSession && (
        <ReceiptModal
          session={receiptSession}
          payments={payments.filter((p) => p.sessionId === receiptSession.id)}
          clubName={clubName}
          onClose={() => setReceiptSession(null)}
        />
      )}
    </div>
  );
}

/* ==================================================
   ACTIVITY LOGS PANEL (Dev / Owner only)
   ================================================== */
export function ActivityLogsPanel({ logs }: { logs: ActivityLog[] }) {
  return (
    <div className="space-y-5">
      <div className="border-b border-[#194A35] pb-4">
        <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
          Staff & System Activity Logs
        </h2>
        <p className="mt-1 text-sm text-[#B7C4BC]">
          Permanent audit trail of every game start/close approval, rejection, payment, offline game, refund, rate edit, and cash drawer action.
        </p>
      </div>

      {/* Mobile Cards (< md) */}
      <div className="space-y-2.5 md:hidden">
        {logs.map((log) => (
          <div key={log.id} className="border border-[#194A35] bg-[#091E15] p-3.5 text-xs space-y-1">
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium text-[#E2C056]">{log.action}</span>
              <span className="font-mono text-[10px] text-[#84968B] shrink-0">
                {formatDateTime(log.createdAt)}
              </span>
            </div>
            <p className="text-[#D9D5C7]">{log.details}</p>
            <p className="text-[11px] text-[#84968B]">
              {log.actorName} ({log.actorRole})
              {log.sessionId || log.stationName ? ` · ${log.sessionId || log.stationName}` : ''}
            </p>
          </div>
        ))}
      </div>

      {/* Desktop Table (md+) */}
      <div className="hidden md:block border border-[#194A35] bg-[#091E15] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#194A35] bg-[#071911] text-[#84968B]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Timestamp</th>
              <th className="px-4 py-2.5 font-medium">Account</th>
              <th className="px-4 py-2.5 font-medium">Action</th>
              <th className="px-4 py-2.5 font-medium">Details</th>
              <th className="px-4 py-2.5 font-medium">Session / Station</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#194A35]/60">
            {logs.map((log) => (
              <tr key={log.id} className="hover:bg-[#0C261B]/60">
                <td className="px-4 py-2.5 font-mono text-[#84968B] whitespace-nowrap">
                  {formatDateTime(log.createdAt)}
                </td>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <span className="text-[#F4F1E8]">{log.actorName}</span>
                  <span className="ml-1.5 text-[10px] text-[#84968B]">({log.actorRole})</span>
                </td>
                <td className="px-4 py-2.5 text-[#E2C056] whitespace-nowrap">{log.action}</td>
                <td className="px-4 py-2.5 text-[#D9D5C7]">{log.details}</td>
                <td className="px-4 py-2.5 font-mono text-[#84968B] whitespace-nowrap">
                  {log.sessionId || log.stationName || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ==================================================
   SETTINGS, SETUP GUIDE & FIREBASE CLOUD BACKUP (Dev / Owner)
   ================================================== */
export function SetupSettingsPanel({
  settings,
  stationsCount,
  sessionsCount,
  totalRevenue,
  drawer,
  onRefresh,
}: {
  settings: {
    clubName: string;
    upiVpa: string;
    address: string;
    phone: string;
    gatewayMode: 'live' | 'sandbox';
  };
  stationsCount: number;
  sessionsCount: number;
  totalRevenue: number;
  drawer: DrawerSummary | null;
  onRefresh: () => Promise<void>;
}) {
  const [clubName, setClubName] = useState(settings.clubName);
  const [upiVpa, setUpiVpa] = useState(settings.upiVpa);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const [fbUserEmail, setFbUserEmail] = useState<string | null>(null);
  const [backups, setBackups] = useState<CloudBackupRecord[]>([]);
  const [fbBusy, setFbBusy] = useState(false);
  const [fbMsg, setFbMsg] = useState('');
  const [fbErr, setFbErr] = useState('');

  useEffect(() => {
    return subscribeFirebaseAuth((u) => {
      setFbUserEmail(u?.email || null);
      setFbErr('');
      if (u) {
        listCloudBackups()
          .then((items) => {
            setBackups(items);
          })
          .catch((err) => {
            setBackups([]);
            const raw = err instanceof Error ? err.message : '';
            if (raw.includes('Missing or insufficient permissions')) {
              setFbErr(
                `Could not access cloud backups for ${u.email || 'this account'}. Make sure your Google email is verified and try signing in again.`,
              );
            } else {
              setFbErr('Could not load cloud backups. Please try again.');
            }
          });
      } else {
        setBackups([]);
      }
    });
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    try {
      await api.updateSettings({ clubName, upiVpa, address, phone });
      setMsg('Club settings saved.');
      await onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleBackupNow = async () => {
    setFbBusy(true);
    setFbErr('');
    setFbMsg('');
    try {
      await saveCloudBackup({
        clubName: settings.clubName,
        stationsCount,
        sessionsCount,
        totalRevenue,
        expectedCashBalance: drawer?.expectedCashBalance ?? 0,
        note: 'Owner snapshot from The Royal Break console',
      });
      setFbMsg('Cloud snapshot saved to Firebase Firestore.');
      const next = await listCloudBackups();
      setBackups(next);
    } catch (err) {
      setFbErr(err instanceof Error ? err.message : 'Could not save Firestore backup.');
    } finally {
      setFbBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#194A35] pb-4">
        <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
          Club Settings & Setup Guide
        </h2>
        <p className="mt-1 text-sm text-[#B7C4BC]">
          Configure club receipt details, UPI gateway status, and Firebase Firestore cloud backups.
        </p>
      </div>

      <form onSubmit={handleSaveSettings} className="border border-[#194A35] bg-[#091E15] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-[#F4F1E8]">Club Profile & Receipt Details</h3>
        {msg && <p className="text-xs text-[#7BE0A8]">{msg}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs text-[#84968B]">Club Name</label>
            <input
              type="text"
              value={clubName}
              onChange={(e) => setClubName(e.target.value)}
              className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#84968B]">Club UPI ID (VPA)</label>
            <input
              type="text"
              value={upiVpa}
              onChange={(e) => setUpiVpa(e.target.value)}
              className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-sm text-[#F4F1E8]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#84968B]">Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#84968B]">Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="bg-[#D4AF37] px-5 py-2 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
        >
          {saving ? 'Saving…' : 'Save Settings'}
        </button>
      </form>

      {/* Firebase Cloud Backup */}
      <div className="border border-[#194A35] bg-[#091E15] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-[#F4F1E8]">
              Firebase Firestore Cloud Backup
            </h3>
            <p className="mt-1 text-xs text-[#B7C4BC]">
              {fbUserEmail
                ? `Connected as ${fbUserEmail}`
                : 'Sign in with the owner Google account to archive revenue and drawer snapshots in Firestore.'}
            </p>
          </div>
          <div className="flex gap-2">
            {!fbUserEmail ? (
              <button
                type="button"
                onClick={() => signInWithGoogleForBackup().catch((e) => setFbErr(e.message))}
                className="inline-flex items-center gap-2 bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#06140E] cursor-pointer"
              >
                Connect Google Account
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={fbBusy}
                  onClick={handleBackupNow}
                  className="inline-flex items-center gap-2 bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#06140E] disabled:opacity-50 cursor-pointer"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  {fbBusy ? 'Saving…' : 'Save Cloud Snapshot'}
                </button>
                <button
                  type="button"
                  onClick={() => signOutGoogle()}
                  className="border border-[#194A35] px-3 py-2 text-xs text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
                >
                  Sign Out
                </button>
              </>
            )}
          </div>
        </div>
        {fbErr && <p className="text-xs text-[#F28482]">{fbErr}</p>}
        {fbMsg && <p className="text-xs text-[#7BE0A8]">{fbMsg}</p>}
        {backups.length > 0 && (
          <div className="border-t border-[#194A35] pt-3 space-y-2 text-xs">
            {backups.map((b) => (
              <div key={b.id} className="flex items-center justify-between font-mono tabular-nums text-[#D9D5C7]">
                <span>{b.createdAtMs ? formatDateTime(b.createdAtMs) : 'Just now'}</span>
                <span>
                  Rev {formatCurrency(b.totalRevenue)} · Drawer {formatCurrency(b.expectedCashBalance)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Deployment & Setup Checklist */}
      <div className="border border-[#194A35] bg-[#071911] p-5 space-y-3 text-xs text-[#B7C4BC]">
        <h3 className="text-sm font-semibold text-[#F4F1E8]">Club Go-Live Setup Checklist</h3>
        <p>1. Dev / Owner Account: Claimed on first run as the Dev account (or set via server secret <code className="font-mono text-[#E2C056]">OWNER_PASSWORD</code>).</p>
        <p>2. Staff & Owner Approvals: Create staff accounts with custom powers in the Staff tab. Only Dev and Owner accounts can approve new Owner / Admin accounts.</p>
        <p>3. UPI Gateway: Current mode is <span className="font-semibold text-[#E2C056] uppercase">{settings.gatewayMode}</span>. Add <code className="font-mono text-[#E2C056]">RAZORPAY_KEY_ID</code> and <code className="font-mono text-[#E2C056]">RAZORPAY_KEY_SECRET</code> in Secrets to enable live Razorpay UPI verification.</p>
        <p>4. Print QR Standees: Open QR Codes tab on the staff console to print permanent QR codes for each table and PS5 station.</p>
      </div>
    </div>
  );
}
