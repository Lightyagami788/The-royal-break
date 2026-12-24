import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { claimDevAccount, loginLocal } from '../engine';
import { colors } from '../theme';
import type { LocalDatabase, StoredUser } from '../types';

interface Props {
  db: LocalDatabase;
  onAuthenticated: (nextDb: LocalDatabase, user: StoredUser) => void;
  onBack: () => void;
}

export function AuthScreen({ db, onAuthenticated, onBack }: Props) {
  const needsSetup = db.users.length === 0;
  const [username, setUsername] = useState(needsSetup ? 'dev' : '');
  const [displayName, setDisplayName] = useState(needsSetup ? 'Dev Account' : '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    setError('');
    if (!username.trim() || password.length < (needsSetup ? 6 : 1)) {
      setError(needsSetup ? 'Enter a username and password (6+ chars).' : 'Enter username and password.');
      return;
    }
    setBusy(true);
    try {
      const res = needsSetup
        ? await claimDevAccount(db, username, displayName, password)
        : await loginLocal(db, username, password);
      onAuthenticated(res.db, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>
          {needsSetup ? 'Claim Dev Account' : 'Dev, Owner & Staff Sign In'}
        </Text>
        <Text style={styles.subtitle}>
          {needsSetup
            ? 'First-run setup on this device. All accounts and club data work offline and sync when online.'
            : 'Sign in with your local Dev, Owner, or Staff credentials.'}
        </Text>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        {needsSetup && (
          <TextInput
            style={styles.input}
            placeholder="Display Name"
            placeholderTextColor={colors.textDim}
            value={displayName}
            onChangeText={setDisplayName}
          />
        )}
        <TextInput
          style={styles.input}
          placeholder="Username"
          placeholderTextColor={colors.textDim}
          autoCapitalize="none"
          value={username}
          onChangeText={setUsername}
        />
        <TextInput
          style={styles.input}
          placeholder={needsSetup ? 'Password (min 6 chars)' : 'Password'}
          placeholderTextColor={colors.textDim}
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />

        <Pressable style={styles.primaryBtn} disabled={busy} onPress={handleSubmit}>
          <Text style={styles.primaryBtnText}>
            {busy ? 'Checking…' : needsSetup ? 'Create Dev Account' : 'Sign In'}
          </Text>
        </Pressable>

        <Pressable style={styles.secondaryBtn} onPress={onBack}>
          <Text style={styles.secondaryBtnText}>Back to Customer View</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  container: { flexGrow: 1, justifyContent: 'center', padding: 16 },
  card: {
    borderWidth: 1,
    borderColor: colors.borderGold,
    backgroundColor: colors.surface,
    padding: 20,
    gap: 12,
  },
  title: { fontSize: 22, fontWeight: '700', color: colors.ivory },
  subtitle: { fontSize: 13, color: colors.textMuted, lineHeight: 19 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.ivory,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 14,
  },
  primaryBtn: { backgroundColor: colors.gold, paddingVertical: 13, alignItems: 'center' },
  primaryBtnText: { color: colors.bg, fontWeight: '700', fontSize: 14 },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 11,
    alignItems: 'center',
  },
  secondaryBtnText: { color: colors.textMuted, fontSize: 13 },
  errorText: { color: colors.red, fontSize: 13 },
});
