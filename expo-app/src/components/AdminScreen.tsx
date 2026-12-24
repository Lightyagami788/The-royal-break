import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signOut,
} from 'firebase/auth';
import QRCode from 'react-native-qrcode-svg';
import {
  calculateBillFromSeconds,
  formatCurrency,
  formatDateTime,
  formatDuration,
  getElapsedSeconds,
  recalculateDrawer,
} from '../billing';
import {
  addDrawerAdjustment,
  addOfflineCashGame,
  addStation,
  approveCloseGame,
  approveGameStart,
  buildStationQrUrl,
  canPower,
  closeAsUnpaid,
  createStaffAccount,
  DEFAULT_CLUB_URL,
  deleteStationLocal,
  deleteUserAccount,
  flushSyncQueueToCloud,
  isPrivileged,
  recordPayment,
  rejectGameStart,
  requestOwnerAccount,
  resumeFromCloseRequest,
  reviewOwnerRequest,
  saveDatabase,
  setOpeningDrawerBalance,
  startWalkin,
  toggleUserActive,
  updateStaffPermissions,
  updateStationLocal,
} from '../engine';
import { auth, GOOGLE_WEB_CLIENT_ID } from '../firebaseConfig';
import { colors, stationStatusColor } from '../theme';
import {
  DEFAULT_STAFF_PERMISSIONS,
  PERMISSION_LABELS,
  type LocalDatabase,
  type StaffPermissions,
  type Station,
  type StationCategory,
  type StoredUser,
  type TableSubType,
} from '../types';

WebBrowser.maybeCompleteAuthSession();

type Tab = 'floor' | 'qrs' | 'drawer' | 'stations' | 'history' | 'staff' | 'sync';

interface Props {
  db: LocalDatabase;
  user: StoredUser;
  isOnline: boolean;
  onUpdateDb: (next: LocalDatabase) => void;
  onLogout: () => void;
  onBackToCustomer: () => void;
}

export function AdminScreen({
  db,
  user,
  isOnline,
  onUpdateDb,
  onLogout,
  onBackToCustomer,
}: Props) {
  const priv = isPrivileged(user);
  const [tab, setTab] = useState<Tab>('floor');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Firebase Google Auth state for Cloud Sync
  const [fbEmail, setFbEmail] = useState<string | null>(auth.currentUser?.email || null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const [googleRequest, googleResponse, promptGoogleAsync] = Google.useIdTokenAuthRequest({
    clientId: GOOGLE_WEB_CLIENT_ID,
  });

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFbEmail(fbUser?.email || null);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!googleResponse) return;
    if (googleResponse.type === 'success') {
      const idToken = googleResponse.params?.id_token;
      if (!idToken) {
        setError('Google did not return an ID token. Please try again.');
        setGoogleBusy(false);
        return;
      }
      setGoogleBusy(true);
      const cred = GoogleAuthProvider.credential(idToken);
      signInWithCredential(auth, cred)
        .then(async (res) => {
          setFbEmail(res.user.email || null);
          const synced = await flushSyncQueueToCloud(db);
          onUpdateDb(synced.db);
          flash(
            `Connected Google account (${res.user.email || 'signed in'}). ${synced.message}`,
          );
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Google sign-in failed.');
        })
        .finally(() => setGoogleBusy(false));
    } else if (googleResponse.type === 'error') {
      setError('Google sign-in could not complete. Check the redirect URI in Google Cloud Console.');
      setGoogleBusy(false);
    } else {
      setGoogleBusy(false);
    }
  }, [googleResponse]);

  // Cash Drawer form
  const [openingInput, setOpeningInput] = useState('');
  const [offStation, setOffStation] = useState('Pool Table 1');
  const [offCategory, setOffCategory] = useState<StationCategory>('Table');
  const [offAmount, setOffAmount] = useState('');
  const [offCustomer, setOffCustomer] = useState('');
  const [offMinutes, setOffMinutes] = useState('');
  const [offNote, setOffNote] = useState('');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');

  // Add Station form
  const [newStCat, setNewStCat] = useState<StationCategory>('Table');
  const [newStSub, setNewStSub] = useState<TableSubType>('Pool');
  const [newStName, setNewStName] = useState('');
  const [newStRate, setNewStRate] = useState('100');
  const [newStMin, setNewStMin] = useState('30');

  // Edit Station form
  const [editingStationId, setEditingStationId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editRate, setEditRate] = useState('');
  const [editMin, setEditMin] = useState('');
  const [editPs5TwoHr, setEditPs5TwoHr] = useState('');
  const [editPs5TwoMin, setEditPs5TwoMin] = useState('');
  const [editPs5FourHr, setEditPs5FourHr] = useState('');
  const [editPs5FourMin, setEditPs5FourMin] = useState('');
  const [editStatus, setEditStatus] = useState<'Available' | 'Out of service'>('Available');

  // Create Staff form
  const [stName, setStName] = useState('');
  const [stUser, setStUser] = useState('');
  const [stPass, setStPass] = useState('');
  const [stPerms, setStPerms] = useState<StaffPermissions>({ ...DEFAULT_STAFF_PERMISSIONS });

  // Edit existing staff powers
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editingUserPerms, setEditingUserPerms] = useState<StaffPermissions>({
    ...DEFAULT_STAFF_PERMISSIONS,
  });

  // Owner request form
  const [ownName, setOwnName] = useState('');
  const [ownUser, setOwnUser] = useState('');
  const [ownPass, setOwnPass] = useState('');

  // Settings form
  const [clubName, setClubName] = useState(db.settings.clubName);
  const [upiVpa, setUpiVpa] = useState(db.settings.upiVpa);
  const [clubUrl, setClubUrl] = useState(db.settings.clubUrl || DEFAULT_CLUB_URL);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const flash = (msg: string) => {
    setError('');
    setNotice(msg);
    setTimeout(() => setNotice(''), 4000);
  };

  const run = async (fn: () => Promise<LocalDatabase>, successMsg: string) => {
    try {
      const next = await fn();
      onUpdateDb(next);
      flash(successMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const openEditStation = (st: Station) => {
    setEditingStationId(st.id);
    setEditName(st.name);
    setEditRate(String(st.hourlyRate));
    setEditMin(String(st.minimumCharge));
    setEditPs5TwoHr(String(st.ps5TwoPlayerHourlyRate ?? st.hourlyRate));
    setEditPs5TwoMin(String(st.ps5TwoPlayerMinCharge ?? st.minimumCharge));
    setEditPs5FourHr(String(st.ps5FourPlayerHourlyRate ?? 200));
    setEditPs5FourMin(String(st.ps5FourPlayerMinCharge ?? 60));
    setEditStatus(st.status === 'Out of service' ? 'Out of service' : 'Available');
  };

  const handleSaveStationEdit = async (st: Station) => {
    await run(
      () =>
        updateStationLocal(db, user, st.id, {
          name: editName.trim() || st.name,
          hourlyRate: st.category === 'Table' ? Number(editRate) : Number(editPs5TwoHr),
          minimumCharge: st.category === 'Table' ? Number(editMin) : Number(editPs5TwoMin),
          ...(st.category === 'PS5'
            ? {
                ps5TwoPlayerHourlyRate: Number(editPs5TwoHr),
                ps5TwoPlayerMinCharge: Number(editPs5TwoMin),
                ps5FourPlayerHourlyRate: Number(editPs5FourHr),
                ps5FourPlayerMinCharge: Number(editPs5FourMin),
              }
            : {}),
          ...(!st.currentSessionId ? { status: editStatus } : {}),
        }),
      `Updated ${editName.trim() || st.name}.`,
    );
    setEditingStationId(null);
  };

  const pendingStarts = db.sessions.filter((s) => s.state === 'waiting_approval');
  const pendingEnds = db.sessions.filter((s) => s.state === 'waiting_end_approval');
  const actives = db.sessions.filter((s) => s.state === 'active');
  const payPending = db.sessions.filter(
    (s) => s.state === 'ended' && !s.closedAsUnpaid && s.outstandingBalance > 0.01,
  );
  const drawer = recalculateDrawer(db.drawerTransactions);

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: 'floor', label: `Floor (${pendingStarts.length + pendingEnds.length})`, show: true },
    { id: 'qrs', label: 'QR Codes', show: canPower(user, 'canViewQr') },
    { id: 'drawer', label: 'Cash Drawer', show: canPower(user, 'canManageDrawer') },
    { id: 'stations', label: 'Tables & PS5', show: canPower(user, 'canManageTables') },
    { id: 'history', label: 'History', show: canPower(user, 'canViewHistory') },
    { id: 'staff', label: 'Staff & Powers', show: canPower(user, 'canManageStaff') || priv },
    { id: 'sync', label: 'Sync & Settings', show: true },
  ].filter((t) => t.show);

  const sortedUsers = [...db.users].sort((a, b) => {
    const rank = { dev: 0, owner: 1, staff: 2 };
    return rank[a.role] - rank[b.role] || a.displayName.localeCompare(b.displayName);
  });

  const canDeleteTargetUser = (target: StoredUser): boolean => {
    if (!priv) return false;
    if (target.id === user.id) return false;
    if (target.role === 'dev' && user.role !== 'dev') return false;
    return true;
  };

  const canToggleTargetUser = (target: StoredUser): boolean => {
    if (target.id === user.id) return false;
    if (target.role === 'dev') return false;
    if (target.role === 'owner') return priv;
    return priv || canPower(user, 'canManageStaff');
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      {/* Account header */}
      <View style={styles.headerCard}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>
            {user.role === 'dev' ? 'Dev Account' : user.role === 'owner' ? 'Owner / Admin' : 'Staff'}
            {' · '}
            {isOnline ? 'Online' : 'Offline Mode (Saving Locally)'}
          </Text>
          <Text style={styles.headerName}>{user.displayName}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable style={styles.miniBtn} onPress={onBackToCustomer}>
            <Text style={styles.miniBtnText}>Player</Text>
          </Pressable>
          <Pressable style={[styles.miniBtn, { borderColor: colors.red }]} onPress={onLogout}>
            <Text style={[styles.miniBtnText, { color: colors.red }]}>Sign Out</Text>
          </Pressable>
        </View>
      </View>

      {/* Wrapping Tab Grid — nothing hidden at any screen width */}
      <View style={styles.tabGrid}>
        {tabs.map((t) => (
          <Pressable
            key={t.id}
            style={[styles.tabBtn, tab === t.id && styles.tabBtnActive]}
            onPress={() => setTab(t.id)}
          >
            <Text style={[styles.tabBtnText, tab === t.id && { color: colors.bg, fontWeight: '700' }]}>
              {t.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}
      {notice ? <Text style={styles.noticeText}>{notice}</Text> : null}

      {/* ========== LIVE FLOOR ========== */}
      {tab === 'floor' && (
        <View style={styles.stack}>
          <View style={styles.kpiRow}>
            <View style={styles.kpiBox}>
              <Text style={styles.kicker}>Active Games</Text>
              <Text style={[styles.kpiVal, { color: colors.green }]}>{actives.length}</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={styles.kicker}>Cash Drawer</Text>
              <Text style={[styles.kpiVal, { color: colors.goldLight }]}>
                {formatCurrency(drawer.expectedCashBalance)}
              </Text>
            </View>
          </View>

          {pendingStarts.length > 0 && (
            <View style={styles.queueCard}>
              <Text style={styles.queueTitle}>Start Requests ({pendingStarts.length})</Text>
              {pendingStarts.map((r) => (
                <View key={r.id} style={styles.itemRow}>
                  <Text style={styles.itemTitle}>
                    {r.stationName} · {r.customerName}
                  </Text>
                  <View style={styles.btnRow}>
                    <Pressable
                      style={styles.primaryBtnSm}
                      onPress={() => run(() => approveGameStart(db, user, r.id), 'Game started.')}
                    >
                      <Text style={styles.primaryBtnSmText}>Approve Start</Text>
                    </Pressable>
                    <Pressable
                      style={styles.dangerBtnSm}
                      onPress={() => run(() => rejectGameStart(db, user, r.id), 'Declined.')}
                    >
                      <Text style={styles.dangerBtnSmText}>Reject</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}

          {pendingEnds.length > 0 && (
            <View style={[styles.queueCard, { borderColor: colors.amber }]}>
              <Text style={[styles.queueTitle, { color: colors.amber }]}>
                Close Approval Requests ({pendingEnds.length})
              </Text>
              {pendingEnds.map((r) => {
                const secs = getElapsedSeconds(r, nowMs);
                const bill = calculateBillFromSeconds(secs, r.hourlyRate, r.minimumCharge);
                return (
                  <View key={r.id} style={styles.itemRow}>
                    <Text style={styles.itemTitle}>
                      {r.stationName} · {formatDuration(secs)} · {formatCurrency(bill)}
                    </Text>
                    <View style={styles.btnRow}>
                      <Pressable
                        style={styles.primaryBtnSm}
                        onPress={() =>
                          run(() => approveCloseGame(db, user, r.id), 'Close approved & billed.')
                        }
                      >
                        <Text style={styles.primaryBtnSmText}>Approve Close</Text>
                      </Pressable>
                      <Pressable
                        style={styles.miniBtn}
                        onPress={() =>
                          run(() => resumeFromCloseRequest(db, user, r.id), 'Game resumed.')
                        }
                      >
                        <Text style={styles.miniBtnText}>Resume</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {payPending.length > 0 && (
            <View style={[styles.queueCard, { borderColor: colors.amber }]}>
              <Text style={[styles.queueTitle, { color: colors.amber }]}>
                Payment Pending ({payPending.length})
              </Text>
              {payPending.map((s) => (
                <View key={s.id} style={styles.itemRow}>
                  <Text style={styles.itemTitle}>
                    {s.stationName} ({s.receiptId}) · Due {formatCurrency(s.outstandingBalance)}
                  </Text>
                  <View style={styles.btnRow}>
                    {canPower(user, 'canCollectCash') && (
                      <Pressable
                        style={styles.primaryBtnSm}
                        onPress={() =>
                          run(
                            () => recordPayment(db, user, s.id, 'Cash', s.outstandingBalance),
                            'Cash payment recorded.',
                          )
                        }
                      >
                        <Text style={styles.primaryBtnSmText}>Collect Cash</Text>
                      </Pressable>
                    )}
                    {canPower(user, 'canCloseUnpaid') && (
                      <Pressable
                        style={styles.dangerBtnSm}
                        onPress={() =>
                          run(
                            () => closeAsUnpaid(db, user, s.id, 'Closed unpaid from mobile app'),
                            'Closed as unpaid.',
                          )
                        }
                      >
                        <Text style={styles.dangerBtnSmText}>Mark Unpaid</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              ))}
            </View>
          )}

          {db.stations
            .filter((s) => s.active)
            .map((st) => {
              const ses = db.sessions.find((s) => s.id === st.currentSessionId);
              const secs = ses ? getElapsedSeconds(ses, nowMs) : 0;
              const est = ses
                ? calculateBillFromSeconds(secs, ses.hourlyRate, ses.minimumCharge)
                : 0;
              return (
                <View key={st.id} style={styles.card}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>{st.name}</Text>
                    <Text style={[styles.statusText, { color: stationStatusColor(st.status) }]}>
                      {st.status}
                    </Text>
                  </View>
                  {ses && (ses.state === 'active' || ses.state === 'waiting_end_approval') ? (
                    <Text style={styles.monoGold}>
                      {formatDuration(secs)} · {formatCurrency(est)}
                    </Text>
                  ) : (
                    <Text style={styles.metaText}>
                      {formatCurrency(st.hourlyRate)}/hr · Min {formatCurrency(st.minimumCharge)}
                    </Text>
                  )}
                  <View style={styles.btnRow}>
                    {st.status === 'Available' && canPower(user, 'canApproveStart') && (
                      <Pressable
                        style={styles.primaryBtnSm}
                        onPress={() =>
                          run(
                            () => startWalkin(db, user, { stationId: st.id, customerName: 'Walk-in' }),
                            `Started ${st.name}.`,
                          )
                        }
                      >
                        <Text style={styles.primaryBtnSmText}>Start Walk-in</Text>
                      </Pressable>
                    )}
                    {ses?.state === 'active' && canPower(user, 'canApproveEnd') && (
                      <Pressable
                        style={styles.primaryBtnSm}
                        onPress={() => run(() => approveCloseGame(db, user, ses.id), 'Session ended.')}
                      >
                        <Text style={styles.primaryBtnSmText}>End & Bill</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })}
        </View>
      )}

      {/* ========== QR CODES (iOS & Android camera-compatible URLs) ========== */}
      {tab === 'qrs' && (
        <View style={styles.stack}>
          <Text style={styles.metaText}>
            Scannable directly by iPhone Camera, Android Camera, and the in-app scanner. Update the base URL under Sync & Settings when you publish.
          </Text>
          {db.stations
            .filter((s) => s.active)
            .map((st) => {
              const qrUrl = buildStationQrUrl(st, db.settings.clubUrl);
              return (
                <View key={st.id} style={[styles.card, { alignItems: 'center', gap: 10 }]}>
                  <Text style={styles.cardTitle}>{st.name}</Text>
                  <View style={{ backgroundColor: '#fff', padding: 12 }}>
                    <QRCode value={qrUrl} size={170} />
                  </View>
                  <Text style={styles.kicker}>
                    {st.id} · {formatCurrency(st.hourlyRate)}/hr · Min {formatCurrency(st.minimumCharge)}
                  </Text>
                  <Text style={[styles.kicker, { textAlign: 'center' }]} numberOfLines={2}>
                    {qrUrl}
                  </Text>
                </View>
              );
            })}
        </View>
      )}

      {/* ========== CASH DRAWER & OFFLINE GAMES ========== */}
      {tab === 'drawer' && (
        <View style={styles.stack}>
          <View style={styles.card}>
            <Text style={styles.kicker}>Drawer Formula</Text>
            <Text style={styles.bigGold}>{formatCurrency(drawer.expectedCashBalance)}</Text>
            <Text style={styles.metaText}>
              Initial {formatCurrency(drawer.openingBalance)} + App Cash{' '}
              {formatCurrency(drawer.customerCashCollected)} + Offline{' '}
              {formatCurrency(drawer.offlineGameCash)} + Added {formatCurrency(drawer.cashAdded)} −
              Withdrawals {formatCurrency(drawer.cashWithdrawals)}
            </Text>
          </View>

          {priv && (
            <View style={styles.card}>
              <Text style={styles.sectionSub}>Set Initial Cash Balance</Text>
              <View style={styles.btnRow}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="Initial amount (e.g. 0)"
                  placeholderTextColor={colors.textDim}
                  keyboardType="numeric"
                  value={openingInput}
                  onChangeText={setOpeningInput}
                />
                <Pressable
                  style={styles.primaryBtnSm}
                  onPress={() => {
                    const n = Number(openingInput || '0');
                    run(() => setOpeningDrawerBalance(db, user, n), 'Initial balance updated.');
                    setOpeningInput('');
                  }}
                >
                  <Text style={styles.primaryBtnSmText}>Set</Text>
                </Pressable>
                <Pressable
                  style={styles.miniBtn}
                  onPress={() => run(() => setOpeningDrawerBalance(db, user, 0), 'Reset to ₹0.00.')}
                >
                  <Text style={styles.miniBtnText}>₹0</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Add Offline Game */}
          <View style={[styles.card, { borderColor: colors.borderGold }]}>
            <Text style={styles.sectionSub}>Add Offline Game (Not Played via App)</Text>
            <TextInput
              style={styles.input}
              placeholder="Table / PS5 Name"
              placeholderTextColor={colors.textDim}
              value={offStation}
              onChangeText={setOffStation}
            />
            <View style={styles.btnRow}>
              {(['Table', 'PS5'] as StationCategory[]).map((cat) => (
                <Pressable
                  key={cat}
                  style={[styles.miniBtn, offCategory === cat && { backgroundColor: colors.gold }]}
                  onPress={() => setOffCategory(cat)}
                >
                  <Text style={[styles.miniBtnText, offCategory === cat && { color: colors.bg }]}>
                    {cat}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={styles.input}
              placeholder="Cash Amount (₹)"
              placeholderTextColor={colors.textDim}
              keyboardType="numeric"
              value={offAmount}
              onChangeText={setOffAmount}
            />
            <TextInput
              style={styles.input}
              placeholder="Player Name (optional)"
              placeholderTextColor={colors.textDim}
              value={offCustomer}
              onChangeText={setOffCustomer}
            />
            <TextInput
              style={styles.input}
              placeholder="Duration minutes (optional)"
              placeholderTextColor={colors.textDim}
              keyboardType="numeric"
              value={offMinutes}
              onChangeText={setOffMinutes}
            />
            <TextInput
              style={styles.input}
              placeholder="Cash / Game Notes (optional)"
              placeholderTextColor={colors.textDim}
              value={offNote}
              onChangeText={setOffNote}
            />
            <Pressable
              style={styles.primaryBtnSm}
              onPress={() => {
                run(
                  () =>
                    addOfflineCashGame(db, user, {
                      stationName: offStation,
                      category: offCategory,
                      amount: Number(offAmount),
                      customerName: offCustomer,
                      durationMinutes: offMinutes ? Number(offMinutes) : undefined,
                      note: offNote,
                    }),
                  'Offline game added to cash drawer.',
                );
                setOffAmount('');
                setOffCustomer('');
                setOffMinutes('');
                setOffNote('');
              }}
            >
              <Text style={styles.primaryBtnSmText}>Add Offline Game to Drawer</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionSub}>Add / Withdraw Cash</Text>
            <TextInput
              style={styles.input}
              placeholder="Amount (₹)"
              placeholderTextColor={colors.textDim}
              keyboardType="numeric"
              value={adjAmount}
              onChangeText={setAdjAmount}
            />
            <TextInput
              style={styles.input}
              placeholder="Reason"
              placeholderTextColor={colors.textDim}
              value={adjReason}
              onChangeText={setAdjReason}
            />
            <View style={styles.btnRow}>
              <Pressable
                style={styles.primaryBtnSm}
                onPress={() => {
                  run(
                    () => addDrawerAdjustment(db, user, 'owner_add', Number(adjAmount), adjReason),
                    'Cash added.',
                  );
                  setAdjAmount('');
                  setAdjReason('');
                }}
              >
                <Text style={styles.primaryBtnSmText}>+ Add Cash</Text>
              </Pressable>
              <Pressable
                style={styles.dangerBtnSm}
                onPress={() => {
                  run(
                    () =>
                      addDrawerAdjustment(
                        db,
                        user,
                        'expense_withdrawal',
                        Number(adjAmount),
                        adjReason,
                      ),
                    'Withdrawal recorded.',
                  );
                  setAdjAmount('');
                  setAdjReason('');
                }}
              >
                <Text style={styles.dangerBtnSmText}>− Withdraw</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionSub}>Drawer Ledger</Text>
            {drawer.transactions.slice(0, 20).map((t) => (
              <View key={t.id} style={styles.ledgerRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>
                    {t.type === 'offline_game' ? 'Offline Game · ' : ''}
                    {t.reason}
                  </Text>
                  <Text style={styles.kicker}>
                    {formatDateTime(t.createdAt)} · {t.actorName}
                  </Text>
                </View>
                <Text style={styles.monoGold}>
                  {t.amount >= 0 ? '+' : ''}
                  {formatCurrency(t.amount)}
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {/* ========== TABLES & PS5 (EDIT DETAILS, DEACTIVATE & DELETE) ========== */}
      {tab === 'stations' && (
        <View style={styles.stack}>
          <View style={styles.card}>
            <Text style={styles.sectionSub}>Add Table or PS5</Text>
            <View style={styles.btnRow}>
              {(['Table', 'PS5'] as StationCategory[]).map((cat) => (
                <Pressable
                  key={cat}
                  style={[styles.miniBtn, newStCat === cat && { backgroundColor: colors.gold }]}
                  onPress={() => setNewStCat(cat)}
                >
                  <Text style={[styles.miniBtnText, newStCat === cat && { color: colors.bg }]}>
                    {cat}
                  </Text>
                </Pressable>
              ))}
            </View>
            {newStCat === 'Table' && (
              <View style={styles.btnRow}>
                {(['Pool', 'Regent', 'Royal'] as TableSubType[]).map((s) => (
                  <Pressable
                    key={s}
                    style={[styles.miniBtn, newStSub === s && { backgroundColor: colors.gold }]}
                    onPress={() => {
                      setNewStSub(s);
                      setNewStRate(s === 'Pool' ? '100' : s === 'Regent' ? '150' : '200');
                      setNewStMin(s === 'Pool' ? '30' : s === 'Regent' ? '50' : '75');
                    }}
                  >
                    <Text style={[styles.miniBtnText, newStSub === s && { color: colors.bg }]}>
                      {s}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <TextInput
              style={styles.input}
              placeholder="Name (optional)"
              placeholderTextColor={colors.textDim}
              value={newStName}
              onChangeText={setNewStName}
            />
            <View style={styles.btnRow}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Hourly ₹"
                placeholderTextColor={colors.textDim}
                keyboardType="numeric"
                value={newStRate}
                onChangeText={setNewStRate}
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Min ₹"
                placeholderTextColor={colors.textDim}
                keyboardType="numeric"
                value={newStMin}
                onChangeText={setNewStMin}
              />
            </View>
            <Pressable
              style={styles.primaryBtnSm}
              onPress={() => {
                run(
                  () =>
                    addStation(db, user, {
                      category: newStCat,
                      subType: newStCat === 'PS5' ? 'PS5' : newStSub,
                      name: newStName,
                      hourlyRate: Number(newStRate),
                      minimumCharge: Number(newStMin),
                    }),
                  'Station added.',
                );
                setNewStName('');
              }}
            >
              <Text style={styles.primaryBtnSmText}>Create Station</Text>
            </Pressable>
          </View>

          {db.stations.map((st) => {
            const isEditing = editingStationId === st.id;
            return (
              <View
                key={st.id}
                style={[styles.card, !st.active && { opacity: 0.65 }]}
              >
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.kicker}>
                      {st.category} · {st.subType} · {st.id}
                    </Text>
                    <Text style={styles.cardTitle}>{st.name}</Text>
                  </View>
                  <Text
                    style={[
                      styles.statusText,
                      { color: st.active ? stationStatusColor(st.status) : colors.textDim },
                    ]}
                  >
                    {st.active ? st.status : 'Deactivated'}
                  </Text>
                </View>

                {st.category === 'PS5' ? (
                  <Text style={styles.metaText}>
                    2P: {formatCurrency(st.ps5TwoPlayerHourlyRate ?? st.hourlyRate)}/hr (Min{' '}
                    {formatCurrency(st.ps5TwoPlayerMinCharge ?? st.minimumCharge)}) · 4P:{' '}
                    {formatCurrency(st.ps5FourPlayerHourlyRate ?? 200)}/hr (Min{' '}
                    {formatCurrency(st.ps5FourPlayerMinCharge ?? 60)})
                  </Text>
                ) : (
                  <Text style={styles.metaText}>
                    {formatCurrency(st.hourlyRate)}/hr · Min {formatCurrency(st.minimumCharge)}
                  </Text>
                )}

                {isEditing && (
                  <View style={styles.editSubBox}>
                    <Text style={styles.sectionSub}>Edit {st.name}</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Station Name"
                      placeholderTextColor={colors.textDim}
                      value={editName}
                      onChangeText={setEditName}
                    />
                    {st.category === 'PS5' ? (
                      <>
                        <Text style={styles.kicker}>2 Players (Hourly ₹ / Min ₹)</Text>
                        <View style={styles.btnRow}>
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            value={editPs5TwoHr}
                            onChangeText={setEditPs5TwoHr}
                          />
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            value={editPs5TwoMin}
                            onChangeText={setEditPs5TwoMin}
                          />
                        </View>
                        <Text style={styles.kicker}>4 Players (Hourly ₹ / Min ₹)</Text>
                        <View style={styles.btnRow}>
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            value={editPs5FourHr}
                            onChangeText={setEditPs5FourHr}
                          />
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            value={editPs5FourMin}
                            onChangeText={setEditPs5FourMin}
                          />
                        </View>
                      </>
                    ) : (
                      <View style={styles.btnRow}>
                        <TextInput
                          style={[styles.input, { flex: 1 }]}
                          placeholder="Hourly ₹"
                          placeholderTextColor={colors.textDim}
                          keyboardType="numeric"
                          value={editRate}
                          onChangeText={setEditRate}
                        />
                        <TextInput
                          style={[styles.input, { flex: 1 }]}
                          placeholder="Min ₹"
                          placeholderTextColor={colors.textDim}
                          keyboardType="numeric"
                          value={editMin}
                          onChangeText={setEditMin}
                        />
                      </View>
                    )}
                    {!st.currentSessionId && (
                      <View style={styles.btnRow}>
                        {(['Available', 'Out of service'] as const).map((opt) => (
                          <Pressable
                            key={opt}
                            style={[
                              styles.miniBtn,
                              editStatus === opt && { backgroundColor: colors.gold },
                            ]}
                            onPress={() => setEditStatus(opt)}
                          >
                            <Text
                              style={[
                                styles.miniBtnText,
                                editStatus === opt && { color: colors.bg },
                              ]}
                            >
                              {opt}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                    <View style={styles.btnRow}>
                      <Pressable
                        style={styles.primaryBtnSm}
                        onPress={() => handleSaveStationEdit(st)}
                      >
                        <Text style={styles.primaryBtnSmText}>Save Changes</Text>
                      </Pressable>
                      <Pressable
                        style={styles.miniBtn}
                        onPress={() => setEditingStationId(null)}
                      >
                        <Text style={styles.miniBtnText}>Cancel</Text>
                      </Pressable>
                    </View>
                  </View>
                )}

                <View style={styles.btnRow}>
                  <Pressable
                    style={styles.miniBtn}
                    onPress={() =>
                      isEditing ? setEditingStationId(null) : openEditStation(st)
                    }
                  >
                    <Text style={styles.miniBtnText}>
                      {isEditing ? 'Close Edit' : 'Edit Details'}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.miniBtn}
                    onPress={() =>
                      run(
                        () => updateStationLocal(db, user, st.id, { active: !st.active }),
                        `${st.name} ${st.active ? 'deactivated' : 'reactivated'}.`,
                      )
                    }
                  >
                    <Text style={[styles.miniBtnText, { color: colors.goldLight }]}>
                      {st.active ? 'Deactivate' : 'Reactivate'}
                    </Text>
                  </Pressable>
                  {priv && (
                    <Pressable
                      style={styles.dangerBtnSm}
                      onPress={() =>
                        Alert.alert(
                          `Delete ${st.name}?`,
                          'Past game history and receipts will be kept safe.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Delete',
                              style: 'destructive',
                              onPress: () =>
                                run(
                                  () => deleteStationLocal(db, user, st.id),
                                  `Deleted ${st.name}.`,
                                ),
                            },
                          ],
                        )
                      }
                    >
                      <Text style={styles.dangerBtnSmText}>Delete</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* ========== HISTORY ========== */}
      {tab === 'history' && (
        <View style={styles.stack}>
          {db.sessions.length === 0 ? (
            <Text style={styles.metaText}>No sessions recorded yet.</Text>
          ) : (
            db.sessions.slice(0, 40).map((s) => (
              <View key={s.id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.itemTitle}>
                    {s.stationName}
                    {s.source === 'offline' ? ' · Offline' : ''}
                  </Text>
                  <Text style={styles.monoGold}>{formatCurrency(s.finalBill)}</Text>
                </View>
                <Text style={styles.kicker}>
                  {s.receiptId} · {s.customerName} · {s.paymentStatus} ·{' '}
                  {formatDateTime(s.requestedAt)}
                </Text>
              </View>
            ))
          )}
        </View>
      )}

      {/* ========== STAFF & POWERS, ALL ACCOUNTS (WITH DELETE) & OWNER APPROVALS ========== */}
      {tab === 'staff' && (
        <View style={styles.stack}>
          {/* Existing Accounts List — Dev / Owner can delete all other accounts */}
          <View style={styles.card}>
            <Text style={styles.sectionSub}>All Accounts ({sortedUsers.length})</Text>
            {sortedUsers.map((acct) => {
              const isEditingPerms = editingUserId === acct.id;
              const enabledCount = PERMISSION_LABELS.filter((p) =>
                Boolean(acct.permissions?.[p.key]),
              ).length;
              return (
                <View key={acct.id} style={styles.itemRow}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemTitle}>
                        {acct.displayName}{' '}
                        <Text style={styles.kicker}>@{acct.username}</Text>
                      </Text>
                      <Text style={styles.kicker}>
                        {acct.role === 'dev'
                          ? 'Dev'
                          : acct.role === 'owner'
                            ? 'Owner / Admin'
                            : 'Staff'}{' '}
                        ·{' '}
                        {acct.role === 'staff'
                          ? `${enabledCount}/${PERMISSION_LABELS.length} powers`
                          : 'Full Access'}{' '}
                        · {acct.active ? 'Active' : 'Deactivated'}
                        {acct.id === user.id ? ' · Current' : ''}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.btnRow}>
                    {acct.role === 'staff' && (priv || canPower(user, 'canManageStaff')) && (
                      <Pressable
                        style={styles.miniBtn}
                        onPress={() => {
                          if (isEditingPerms) {
                            setEditingUserId(null);
                          } else {
                            setEditingUserId(acct.id);
                            setEditingUserPerms({
                              ...DEFAULT_STAFF_PERMISSIONS,
                              ...acct.permissions,
                            });
                          }
                        }}
                      >
                        <Text style={[styles.miniBtnText, { color: colors.goldLight }]}>
                          {isEditingPerms ? 'Close Powers' : 'Edit Powers'}
                        </Text>
                      </Pressable>
                    )}
                    {canToggleTargetUser(acct) && (
                      <Pressable
                        style={styles.miniBtn}
                        onPress={() =>
                          run(
                            () => toggleUserActive(db, user, acct.id),
                            `${acct.displayName} ${acct.active ? 'deactivated' : 'reactivated'}.`,
                          )
                        }
                      >
                        <Text style={styles.miniBtnText}>
                          {acct.active ? 'Deactivate' : 'Reactivate'}
                        </Text>
                      </Pressable>
                    )}
                    {canDeleteTargetUser(acct) && (
                      <Pressable
                        style={styles.dangerBtnSm}
                        onPress={() =>
                          Alert.alert(
                            `Delete ${acct.displayName}?`,
                            `Permanently remove @${acct.username} (${acct.role})?`,
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Delete Account',
                                style: 'destructive',
                                onPress: () =>
                                  run(
                                    () => deleteUserAccount(db, user, acct.id),
                                    `Deleted @${acct.username}.`,
                                  ),
                              },
                            ],
                          )
                        }
                      >
                        <Text style={styles.dangerBtnSmText}>Delete</Text>
                      </Pressable>
                    )}
                  </View>

                  {isEditingPerms && (
                    <View style={styles.editSubBox}>
                      {PERMISSION_LABELS.map((item) => (
                        <View key={item.key} style={styles.rowBetween}>
                          <Text style={styles.metaText}>{item.label}</Text>
                          <Switch
                            value={Boolean(editingUserPerms[item.key])}
                            onValueChange={(val) =>
                              setEditingUserPerms({ ...editingUserPerms, [item.key]: val })
                            }
                            trackColor={{ true: colors.gold, false: colors.border }}
                          />
                        </View>
                      ))}
                      <Pressable
                        style={styles.primaryBtnSm}
                        onPress={async () => {
                          await run(
                            () => updateStaffPermissions(db, user, acct.id, editingUserPerms),
                            `Updated powers for ${acct.displayName}.`,
                          );
                          setEditingUserId(null);
                        }}
                      >
                        <Text style={styles.primaryBtnSmText}>Save Powers</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionSub}>Create Staff Account with Powers</Text>
            <TextInput
              style={styles.input}
              placeholder="Full Name"
              placeholderTextColor={colors.textDim}
              value={stName}
              onChangeText={setStName}
            />
            <TextInput
              style={styles.input}
              placeholder="Username"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              value={stUser}
              onChangeText={setStUser}
            />
            <TextInput
              style={styles.input}
              placeholder="Password (6+ chars)"
              placeholderTextColor={colors.textDim}
              secureTextEntry
              value={stPass}
              onChangeText={setStPass}
            />
            {PERMISSION_LABELS.map((item) => (
              <View key={item.key} style={styles.rowBetween}>
                <Text style={styles.metaText}>{item.label}</Text>
                <Switch
                  value={Boolean(stPerms[item.key])}
                  onValueChange={(val) => setStPerms({ ...stPerms, [item.key]: val })}
                  trackColor={{ true: colors.gold, false: colors.border }}
                />
              </View>
            ))}
            <Pressable
              style={styles.primaryBtnSm}
              onPress={() => {
                run(
                  () =>
                    createStaffAccount(db, user, {
                      displayName: stName,
                      username: stUser,
                      password: stPass,
                      permissions: stPerms,
                    }),
                  'Staff account created.',
                );
                setStName('');
                setStUser('');
                setStPass('');
              }}
            >
              <Text style={styles.primaryBtnSmText}>Create Staff</Text>
            </Pressable>
          </View>

          {priv && (
            <View style={[styles.card, { borderColor: colors.borderGold }]}>
              <Text style={styles.sectionSub}>Owner / Admin Account Approvals</Text>
              <TextInput
                style={styles.input}
                placeholder="New Owner Name"
                placeholderTextColor={colors.textDim}
                value={ownName}
                onChangeText={setOwnName}
              />
              <TextInput
                style={styles.input}
                placeholder="Username"
                placeholderTextColor={colors.textDim}
                autoCapitalize="none"
                value={ownUser}
                onChangeText={setOwnUser}
              />
              <TextInput
                style={styles.input}
                placeholder="Password (6+ chars)"
                placeholderTextColor={colors.textDim}
                secureTextEntry
                value={ownPass}
                onChangeText={setOwnPass}
              />
              <Pressable
                style={styles.primaryBtnSm}
                onPress={() => {
                  run(
                    () =>
                      requestOwnerAccount(db, user, {
                        displayName: ownName,
                        username: ownUser,
                        password: ownPass,
                      }),
                    'Owner request added to approval queue.',
                  );
                  setOwnName('');
                  setOwnUser('');
                  setOwnPass('');
                }}
              >
                <Text style={styles.primaryBtnSmText}>Request Owner Account</Text>
              </Pressable>

              {db.accountRequests.map((req) => (
                <View key={req.id} style={styles.ledgerRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle}>
                      {req.displayName} (@{req.username})
                    </Text>
                    <Text style={styles.kicker}>Status: {req.status}</Text>
                  </View>
                  {req.status === 'pending' && (
                    <View style={styles.btnRow}>
                      <Pressable
                        style={styles.primaryBtnSm}
                        onPress={() =>
                          run(() => reviewOwnerRequest(db, user, req.id, true), 'Owner approved.')
                        }
                      >
                        <Text style={styles.primaryBtnSmText}>Approve</Text>
                      </Pressable>
                      <Pressable
                        style={styles.dangerBtnSm}
                        onPress={() =>
                          run(() => reviewOwnerRequest(db, user, req.id, false), 'Rejected.')
                        }
                      >
                        <Text style={styles.dangerBtnSmText}>Reject</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      {/* ========== OFFLINE / ONLINE SYNC, GOOGLE CONNECT & SETTINGS ========== */}
      {tab === 'sync' && (
        <View style={styles.stack}>
          {/* Google Account Cloud Connection */}
          <View style={[styles.card, { borderColor: fbEmail ? colors.green : colors.borderGold }]}>
            <Text style={styles.sectionSub}>Google Cloud Sync Account</Text>
            {fbEmail ? (
              <>
                <Text style={[styles.metaText, { color: colors.green }]}>
                  Connected as {fbEmail}
                </Text>
                <Pressable
                  style={styles.dangerBtnSm}
                  onPress={async () => {
                    await signOut(auth);
                    setFbEmail(null);
                    flash('Google account disconnected.');
                  }}
                >
                  <Text style={styles.dangerBtnSmText}>Disconnect Google Account</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.metaText}>
                  Connect any verified Google account to sync live requests and offline changes with the web app and Firestore. No manual approval is required.
                </Text>
                <Pressable
                  style={styles.primaryBtnSm}
                  disabled={!googleRequest || googleBusy}
                  onPress={() => {
                    setError('');
                    setGoogleBusy(true);
                    promptGoogleAsync();
                  }}
                >
                  <Text style={styles.primaryBtnSmText}>
                    {googleBusy ? 'Opening Google Sign-In…' : 'Connect Google Account'}
                  </Text>
                </Pressable>
                {googleRequest?.redirectUri ? (
                  <Text style={styles.kicker}>
                    OAuth redirect URI: {googleRequest.redirectUri}
                  </Text>
                ) : null}
              </>
            )}
          </View>

          <View style={[styles.card, { borderColor: isOnline ? colors.green : colors.amber }]}>
            <Text style={styles.sectionSub}>
              {isOnline ? 'Device Online' : 'Device Offline — Saving Locally'}
            </Text>
            <Text style={styles.metaText}>
              Pending changes waiting to sync: {db.syncQueue.length}
            </Text>
            <Text style={styles.kicker}>
              Last cloud sync: {formatDateTime(db.lastSyncedAt)}
            </Text>
            <Pressable
              style={styles.primaryBtnSm}
              onPress={async () => {
                const res = await flushSyncQueueToCloud(db);
                onUpdateDb(res.db);
                flash(res.message);
              }}
            >
              <Text style={styles.primaryBtnSmText}>Sync to Cloud Now</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionSub}>Club Profile & QR Link</Text>
            <TextInput
              style={styles.input}
              placeholder="Club Name"
              placeholderTextColor={colors.textDim}
              value={clubName}
              onChangeText={setClubName}
            />
            <TextInput
              style={styles.input}
              placeholder="Club UPI ID"
              placeholderTextColor={colors.textDim}
              value={upiVpa}
              onChangeText={setUpiVpa}
            />
            <Text style={styles.kicker}>Web App URL (encoded in table QR codes for iOS & Android)</Text>
            <TextInput
              style={styles.input}
              placeholder={DEFAULT_CLUB_URL}
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              value={clubUrl}
              onChangeText={setClubUrl}
            />
            <Pressable
              style={styles.primaryBtnSm}
              onPress={() =>
                run(async () => {
                  const next = {
                    ...db,
                    settings: {
                      ...db.settings,
                      clubName,
                      upiVpa,
                      clubUrl: clubUrl.trim() || DEFAULT_CLUB_URL,
                    },
                  };
                  await saveDatabase(next);
                  return next;
                }, 'Club settings & QR URL saved locally.')
              }
            >
              <Text style={styles.primaryBtnSmText}>Save Settings</Text>
            </Pressable>
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  container: { padding: 14, paddingBottom: 40, gap: 12 },
  stack: { gap: 12 },
  headerCard: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceHeader,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerName: { fontSize: 17, fontWeight: '700', color: colors.ivory },
  kicker: { fontSize: 11, color: colors.textDim },
  tabGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tabBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  tabBtnActive: { backgroundColor: colors.gold, borderColor: colors.gold },
  tabBtnText: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  kpiRow: { flexDirection: 'row', gap: 10 },
  kpiBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 14,
  },
  kpiVal: { fontSize: 22, fontWeight: '700', marginTop: 4, fontVariant: ['tabular-nums'] },
  queueCard: {
    borderWidth: 1,
    borderColor: colors.borderGold,
    backgroundColor: colors.surfaceRaised,
    padding: 14,
    gap: 10,
  },
  queueTitle: { fontSize: 15, fontWeight: '700', color: colors.goldSoft },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 10,
  },
  editSubBox: {
    borderTopWidth: 1,
    borderTopColor: colors.borderGold,
    paddingTop: 10,
    gap: 8,
  },
  sectionSub: { fontSize: 14, fontWeight: '700', color: colors.ivory },
  cardTitle: { fontSize: 17, fontWeight: '700', color: colors.ivory },
  itemRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 10,
    gap: 8,
  },
  ledgerRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemTitle: { fontSize: 13, fontWeight: '600', color: colors.ivory },
  metaText: { fontSize: 12, color: colors.textMuted },
  statusText: { fontSize: 12, fontWeight: '600' },
  monoGold: { fontSize: 15, fontWeight: '700', color: colors.goldLight, fontVariant: ['tabular-nums'] },
  bigGold: { fontSize: 26, fontWeight: '700', color: colors.goldLight, fontVariant: ['tabular-nums'] },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.ivory,
    paddingHorizontal: 11,
    paddingVertical: 10,
    fontSize: 13,
  },
  primaryBtnSm: {
    backgroundColor: colors.gold,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryBtnSmText: { color: colors.bg, fontWeight: '700', fontSize: 12 },
  dangerBtnSm: {
    borderWidth: 1,
    borderColor: colors.red,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: 'center',
  },
  dangerBtnSmText: { color: colors.red, fontWeight: '600', fontSize: 12 },
  miniBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  miniBtnText: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  errorText: { color: colors.red, fontSize: 13 },
  noticeText: { color: colors.green, fontSize: 13 },
});
