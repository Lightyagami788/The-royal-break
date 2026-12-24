import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { CheckCircle2, QrCode, X } from 'lucide-react-native';
import {
  calculateBillFromSeconds,
  formatCurrency,
  formatDuration,
  getElapsedSeconds,
} from '../billing';
import {
  pushLiveEndRequest,
  pushLiveStartRequest,
  recordPayment,
  requestCloseGame,
  requestGameStart,
} from '../engine';
import { colors, stationStatusColor } from '../theme';
import type { LocalDatabase, PS5PlayerMode, Station } from '../types';

interface Props {
  db: LocalDatabase;
  onUpdateDb: (next: LocalDatabase) => void;
  onOpenStaffPortal: () => void;
}

export function CustomerScreen({ db, onUpdateDb, onOpenStaffPortal }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selectedStation, setSelectedStation] = useState<Station | null>(null);
  const [playerMode, setPlayerMode] = useState<PS5PlayerMode>('2P');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState('');
  const [syncNote, setSyncNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const currentSession = activeSessionId
    ? db.sessions.find((s) => s.id === activeSessionId) || null
    : null;

  const activeStations = db.stations.filter((s) => s.active);

  const handleOpenScanner = async () => {
    setError('');
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setError('Camera permission is needed to scan a table QR code.');
        return;
      }
    }
    setScannerOpen(true);
  };

  const handleBarcode = ({ data }: { data: string }) => {
    setScannerOpen(false);
    // Support both URL format (?station=TBL-P01&token=...) and JSON/raw station ID
    let stationId = data.trim();
    try {
      if (data.includes('station=')) {
        const url = new URL(data);
        stationId = url.searchParams.get('station') || stationId;
      } else if (data.startsWith('{')) {
        const parsed = JSON.parse(data);
        if (parsed.stationId) stationId = String(parsed.stationId);
      }
    } catch {
      // keep raw
    }
    const found = activeStations.find((s) => s.id === stationId || s.qrToken === stationId);
    if (!found) {
      setError('QR code not recognized for this club.');
      return;
    }
    if (found.currentSessionId) {
      setActiveSessionId(found.currentSessionId);
      return;
    }
    setSelectedStation(found);
    setPlayerMode('2P');
  };

  const handleRequestGame = async () => {
    if (!selectedStation) return;
    setBusy(true);
    setError('');
    setSyncNote('');
    try {
      const localNext = await requestGameStart(db, {
        stationId: selectedStation.id,
        playerMode: selectedStation.category === 'PS5' ? playerMode : undefined,
        customerName,
        customerPhone,
      });
      const createdId = localNext.sessions[0]?.id || null;
      onUpdateDb(localNext);
      setActiveSessionId(createdId);
      setSelectedStation(null);
      setCustomerName('');
      setCustomerPhone('');
      if (createdId) {
        const remote = await pushLiveStartRequest(localNext, createdId);
        if (remote.pushed) {
          onUpdateDb(remote.db);
          setSyncNote('Sent live to the club web console.');
        } else if (remote.reason) {
          setSyncNote(remote.reason);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request game.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestClose = async () => {
    if (!currentSession) return;
    setBusy(true);
    setError('');
    setSyncNote('');
    try {
      const next = await requestCloseGame(db, currentSession.id);
      onUpdateDb(next);
      const remote = await pushLiveEndRequest(next, currentSession.id);
      if (remote.pushed) {
        setSyncNote('Close request sent live to the club web console.');
      } else if (remote.reason) {
        setSyncNote(remote.reason);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request close.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpiConfirm = async () => {
    if (!currentSession) return;
    setBusy(true);
    setError('');
    try {
      const next = await recordPayment(
        db,
        null,
        currentSession.id,
        'UPI',
        currentSession.outstandingBalance,
        `UPI (${db.settings.upiVpa})`,
      );
      onUpdateDb(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record UPI payment.');
    } finally {
      setBusy(false);
    }
  };

  // Active / Waiting / Billing Session Screen
  if (currentSession) {
    const elapsed = getElapsedSeconds(currentSession, nowMs);
    const estBill =
      currentSession.state === 'ended'
        ? currentSession.finalBill
        : calculateBillFromSeconds(elapsed, currentSession.hourlyRate, currentSession.minimumCharge);

    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
        <View style={styles.cardGold}>
          <Text style={styles.kicker}>
            {currentSession.category} · {currentSession.receiptId}
          </Text>
          <Text style={styles.title}>{currentSession.stationName}</Text>

          {currentSession.state === 'waiting_approval' && (
            <View style={styles.sectionGap}>
              <Text style={[styles.statusHeading, { color: colors.goldSoft }]}>
                Waiting for Staff Approval
              </Text>
              <Text style={styles.bodyText}>
                Your timer has not started yet. Ask the desk staff to approve your game.
              </Text>
              {syncNote ? <Text style={styles.kicker}>{syncNote}</Text> : null}
            </View>
          )}

          {currentSession.state === 'rejected' && (
            <View style={styles.sectionGap}>
              <Text style={[styles.statusHeading, { color: colors.red }]}>Request Declined</Text>
              <Pressable style={styles.secondaryBtn} onPress={() => setActiveSessionId(null)}>
                <Text style={styles.secondaryBtnText}>Back to Tables</Text>
              </Pressable>
            </View>
          )}

          {(currentSession.state === 'active' || currentSession.state === 'waiting_end_approval') && (
            <View style={styles.sectionGap}>
              <Text style={styles.timer}>{formatDuration(elapsed)}</Text>
              <Text style={styles.billAmount}>{formatCurrency(estBill)}</Text>
              <Text style={styles.metaText}>
                {formatCurrency(currentSession.hourlyRate)}/hr · Min{' '}
                {formatCurrency(currentSession.minimumCharge)}
              </Text>

              {currentSession.state === 'active' ? (
                <Pressable
                  style={styles.primaryBtn}
                  disabled={busy}
                  onPress={handleRequestClose}
                >
                  <Text style={styles.primaryBtnText}>Request to End Game</Text>
                </Pressable>
              ) : (
                <View style={styles.noticeBox}>
                  <Text style={[styles.statusHeading, { color: colors.amber }]}>
                    Waiting for Close Approval
                  </Text>
                  <Text style={styles.bodyText}>
                    Timer is paused at {formatDuration(elapsed)}. Staff or owner must approve closing your game before billing.
                  </Text>
                </View>
              )}
            </View>
          )}

          {currentSession.state === 'ended' && (
            <View style={styles.sectionGap}>
              <View style={styles.rowBetween}>
                <Text style={styles.metaText}>Final Duration</Text>
                <Text style={styles.monoValue}>{formatDuration(currentSession.durationSeconds)}</Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.metaText}>Final Bill</Text>
                <Text style={styles.billAmount}>{formatCurrency(currentSession.finalBill)}</Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.metaText}>Status</Text>
                <Text
                  style={[
                    styles.monoValue,
                    { color: currentSession.paymentStatus === 'Paid' ? colors.green : colors.amber },
                  ]}
                >
                  {currentSession.paymentStatus}
                </Text>
              </View>

              {currentSession.outstandingBalance > 0.01 ? (
                <View style={{ gap: 10, marginTop: 10 }}>
                  <Text style={styles.bodyText}>
                    Pay {formatCurrency(currentSession.outstandingBalance)} by Cash at the desk or via UPI ({db.settings.upiVpa}).
                  </Text>
                  <Pressable style={styles.primaryBtn} disabled={busy} onPress={handleUpiConfirm}>
                    <Text style={styles.primaryBtnText}>Mark Paid via UPI</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.paidBox}>
                  <CheckCircle2 color={colors.green} size={22} />
                  <Text style={[styles.bodyText, { color: colors.green }]}>
                    Payment Complete · Receipt {currentSession.receiptId}
                  </Text>
                </View>
              )}

              <Pressable style={styles.secondaryBtn} onPress={() => setActiveSessionId(null)}>
                <Text style={styles.secondaryBtnText}>Done / Back to Floor</Text>
              </Pressable>
            </View>
          )}
        </View>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <Pressable style={styles.ghostLink} onPress={onOpenStaffPortal}>
          <Text style={styles.ghostLinkText}>Open Staff / Dev Console</Text>
        </Pressable>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.heroBlock}>
        <Text style={styles.heroTitle}>{db.settings.clubName}</Text>
        <View style={styles.heroActions}>
          <Pressable style={styles.primaryBtn} onPress={handleOpenScanner}>
            <QrCode color={colors.bg} size={18} />
            <Text style={styles.primaryBtnText}>Scan Table QR</Text>
          </Pressable>
        </View>
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <Text style={styles.sectionHeading}>Tables & PS5</Text>
      <View style={styles.grid}>
        {activeStations.map((st) => (
          <Pressable
            key={st.id}
            style={styles.card}
            onPress={() => {
              if (st.currentSessionId) {
                setActiveSessionId(st.currentSessionId);
              } else if (st.status === 'Available') {
                setSelectedStation(st);
                setPlayerMode('2P');
              }
            }}
          >
            <View style={styles.rowBetween}>
              <Text style={styles.kicker}>
                {st.category} · {st.subType}
              </Text>
              <Text style={[styles.statusText, { color: stationStatusColor(st.status) }]}>
                {st.status}
              </Text>
            </View>
            <Text style={styles.cardTitle}>{st.name}</Text>
            <Text style={styles.metaText}>
              {st.category === 'PS5'
                ? `2P: ${formatCurrency(st.ps5TwoPlayerHourlyRate ?? st.hourlyRate)}/hr · 4P: ${formatCurrency(st.ps5FourPlayerHourlyRate ?? 200)}/hr`
                : `${formatCurrency(st.hourlyRate)}/hr · Min ${formatCurrency(st.minimumCharge)}`}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Request Game Modal */}
      <Modal visible={Boolean(selectedStation)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{selectedStation?.name}</Text>
              <Pressable onPress={() => setSelectedStation(null)}>
                <X color={colors.textDim} size={20} />
              </Pressable>
            </View>
            {selectedStation && (
              <Text style={styles.metaText}>
                {selectedStation.category === 'PS5' && playerMode === '4P'
                  ? `${formatCurrency(selectedStation.ps5FourPlayerHourlyRate ?? 200)}/hr · Min ${formatCurrency(selectedStation.ps5FourPlayerMinCharge ?? 60)}`
                  : `${formatCurrency(selectedStation.hourlyRate)}/hr · Min ${formatCurrency(selectedStation.minimumCharge)}`}
              </Text>
            )}
            {selectedStation?.category === 'PS5' && (
              <View style={styles.modeRow}>
                {(['2P', '4P'] as PS5PlayerMode[]).map((m) => (
                  <Pressable
                    key={m}
                    style={[styles.modeBtn, playerMode === m && styles.modeBtnActive]}
                    onPress={() => setPlayerMode(m)}
                  >
                    <Text
                      style={[
                        styles.modeBtnText,
                        playerMode === m && { color: colors.bg, fontWeight: '700' },
                      ]}
                    >
                      {m === '2P' ? '2 Players' : '4 Players'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <TextInput
              style={styles.input}
              placeholder="Your name (optional)"
              placeholderTextColor={colors.textDim}
              value={customerName}
              onChangeText={setCustomerName}
            />
            <TextInput
              style={styles.input}
              placeholder="Phone number (optional)"
              placeholderTextColor={colors.textDim}
              keyboardType="phone-pad"
              value={customerPhone}
              onChangeText={setCustomerPhone}
            />
            <Pressable style={styles.primaryBtn} disabled={busy} onPress={handleRequestGame}>
              <Text style={styles.primaryBtnText}>
                {busy ? 'Sending…' : 'Request to Start Game'}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Expo Camera QR Scanner Modal */}
      <Modal visible={scannerOpen} animationType="slide">
        <View style={styles.scannerWrap}>
          <CameraView
            style={StyleSheet.absoluteFillObject}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={handleBarcode}
          />
          <View style={styles.scannerOverlay}>
            <Text style={styles.scannerTitle}>Scan Table or PS5 QR Code</Text>
            <Pressable style={styles.secondaryBtn} onPress={() => setScannerOpen(false)}>
              <Text style={styles.secondaryBtnText}>Close Scanner</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  container: { padding: 16, paddingBottom: 40, gap: 16 },
  heroBlock: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 20,
    gap: 14,
  },
  heroTitle: { fontSize: 28, fontWeight: '700', color: colors.gold },
  heroActions: { flexDirection: 'row', gap: 10 },
  sectionHeading: { fontSize: 18, fontWeight: '600', color: colors.ivory },
  grid: { gap: 12 },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 16,
    gap: 6,
  },
  cardGold: {
    borderWidth: 1,
    borderColor: colors.borderGold,
    backgroundColor: colors.surface,
    padding: 20,
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  kicker: { fontSize: 11, color: colors.textDim },
  title: { fontSize: 24, fontWeight: '700', color: colors.ivory },
  cardTitle: { fontSize: 18, fontWeight: '600', color: colors.ivory },
  statusText: { fontSize: 12, fontWeight: '600' },
  statusHeading: { fontSize: 17, fontWeight: '700' },
  metaText: { fontSize: 13, color: colors.textMuted },
  bodyText: { fontSize: 13, color: colors.textMuted, lineHeight: 19 },
  monoValue: { fontSize: 14, fontWeight: '600', color: colors.ivory },
  timer: { fontSize: 40, fontWeight: '700', color: colors.ivory, fontVariant: ['tabular-nums'] },
  billAmount: { fontSize: 24, fontWeight: '700', color: colors.goldLight, fontVariant: ['tabular-nums'] },
  sectionGap: { gap: 10, marginTop: 8 },
  noticeBox: {
    borderWidth: 1,
    borderColor: colors.amber,
    backgroundColor: colors.surfaceRaised,
    padding: 14,
    gap: 6,
  },
  paidBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.gold,
    paddingVertical: 13,
    paddingHorizontal: 18,
  },
  primaryBtnText: { color: colors.bg, fontWeight: '700', fontSize: 14 },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  secondaryBtnText: { color: colors.ivory, fontSize: 13, fontWeight: '600' },
  ghostLink: { alignItems: 'center', paddingVertical: 10 },
  ghostLinkText: { color: colors.goldLight, fontSize: 13 },
  errorText: { color: colors.red, fontSize: 13 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    padding: 16,
  },
  modalBox: {
    borderWidth: 1,
    borderColor: colors.borderGold,
    backgroundColor: colors.surfaceHeader,
    padding: 20,
    gap: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.ivory,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
  },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: colors.bgDeep,
  },
  modeBtnActive: { backgroundColor: colors.gold, borderColor: colors.gold },
  modeBtnText: { color: colors.textMuted, fontSize: 13 },
  scannerWrap: { flex: 1, backgroundColor: '#000' },
  scannerOverlay: {
    position: 'absolute',
    bottom: 40,
    left: 20,
    right: 20,
    gap: 12,
    alignItems: 'center',
  },
  scannerTitle: { color: colors.ivory, fontSize: 16, fontWeight: '700' },
});
