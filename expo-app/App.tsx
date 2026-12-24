import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { StatusBar } from 'expo-status-bar';
import { onAuthStateChanged } from 'firebase/auth';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AdminScreen } from './src/components/AdminScreen';
import { AuthScreen } from './src/components/AuthScreen';
import { CustomerScreen } from './src/components/CustomerScreen';
import {
  flushSyncQueueToCloud,
  loadDatabase,
  mergeRemoteRequestsIntoDb,
  mergeRemoteStationsIntoDb,
  subscribeLiveRequests,
  subscribeLiveStations,
} from './src/engine';
import { auth } from './src/firebaseConfig';
import { colors } from './src/theme';
import type { LocalDatabase, StoredUser } from './src/types';

type ViewMode = 'customer' | 'auth' | 'console';

function MainApp() {
  const [db, setDb] = useState<LocalDatabase | null>(null);
  const [user, setUser] = useState<StoredUser | null>(null);
  const [view, setView] = useState<ViewMode>('customer');
  const [isOnline, setIsOnline] = useState(true);
  const [fbUid, setFbUid] = useState<string | null>(auth.currentUser?.uid || null);

  useEffect(() => {
    loadDatabase().then(setDb);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFbUid(fbUser?.uid || null);
    });
    return () => unsub();
  }, []);

  // Automatically detect connectivity and sync queued offline writes when online
  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      setIsOnline(online);
      if (online) {
        setDb((current) => {
          if (current && current.syncQueue.length > 0) {
            flushSyncQueueToCloud(current).then((res) => {
              if (res.synced) setDb(res.db);
            });
          }
          return current;
        });
      }
    });
    return () => unsub();
  }, []);

  // Live two-device sync with the web app console via Firestore
  useEffect(() => {
    if (!fbUid || !isOnline) return;
    const unsubReqs = subscribeLiveRequests((items) => {
      setDb((current) => (current ? mergeRemoteRequestsIntoDb(current, items) : current));
    });
    const unsubStations = subscribeLiveStations((items) => {
      setDb((current) => (current ? mergeRemoteStationsIntoDb(current, items) : current));
    });
    return () => {
      unsubReqs();
      unsubStations();
    };
  }, [fbUid, isOnline]);

  if (!db) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator color={colors.gold} size="large" />
        <Text style={styles.loadingText}>Opening local database…</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <StatusBar style="light" backgroundColor={colors.bgDeep} />

      <View style={styles.topBar}>
        <Pressable onPress={() => setView('customer')}>
          <Text style={styles.brand}>The Royal Break</Text>
        </Pressable>
        <Pressable
          style={styles.topAction}
          onPress={() => {
            if (view === 'console') setView('customer');
            else setView(user ? 'console' : 'auth');
          }}
        >
          <Text style={styles.topActionText}>
            {view === 'console' ? 'Player View' : user ? 'Console' : 'Staff Portal'}
          </Text>
        </Pressable>
      </View>

      {view === 'customer' && (
        <CustomerScreen
          db={db}
          onUpdateDb={setDb}
          onOpenStaffPortal={() => setView(user ? 'console' : 'auth')}
        />
      )}

      {view === 'auth' && (
        <AuthScreen
          db={db}
          onAuthenticated={(nextDb, authedUser) => {
            setDb(nextDb);
            setUser(authedUser);
            setView('console');
          }}
          onBack={() => setView('customer')}
        />
      )}

      {view === 'console' && user && (
        <AdminScreen
          db={db}
          user={user}
          isOnline={isOnline}
          onUpdateDb={setDb}
          onLogout={() => {
            setUser(null);
            setView('customer');
          }}
          onBackToCustomer={() => setView('customer')}
        />
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MainApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bgDeep },
  loadingWrap: {
    flex: 1,
    backgroundColor: colors.bg,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  loadingText: { color: colors.textMuted, fontSize: 13 },
  topBar: {
    height: 54,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.bgDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brand: { fontSize: 19, fontWeight: '700', color: colors.gold },
  topAction: {
    backgroundColor: colors.gold,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  topActionText: { color: colors.bg, fontSize: 12, fontWeight: '700' },
});
