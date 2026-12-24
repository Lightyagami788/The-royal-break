import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Wired to the existing The Royal Break Firebase project & database.
export const firebaseConfig = {
  projectId: 'gen-lang-client-0264291776',
  appId: '1:661710775337:web:ff2229545cf57550ece838',
  apiKey: 'AIzaSyDgKGPGMZaiiKXBb3V6BtIUNfS5EokPjXA',
  authDomain: 'gen-lang-client-0264291776.firebaseapp.com',
  storageBucket: 'gen-lang-client-0264291776.firebasestorage.app',
  messagingSenderId: '661710775337',
};

export const CLUB_ID = 'the-royal-break';
export const FIRESTORE_DATABASE_ID = 'ai-studio-02ee7bc8-5358-4519-8104-3ee6e28c5ff4';
export const GOOGLE_WEB_CLIENT_ID =
  '661710775337-9i5lt464nh5urovvtik5lerccavknjgp.apps.googleusercontent.com';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, FIRESTORE_DATABASE_ID);

// Persist Firebase Auth sessions across Expo Go restarts via AsyncStorage.
const getReactNativePersistenceFn = (
  FirebaseAuth as unknown as {
    getReactNativePersistence?: (storage: typeof AsyncStorage) => FirebaseAuth.Persistence;
  }
).getReactNativePersistence;

let authInstance: FirebaseAuth.Auth;
try {
  authInstance = getReactNativePersistenceFn
    ? FirebaseAuth.initializeAuth(app, {
        persistence: getReactNativePersistenceFn(AsyncStorage),
      })
    : FirebaseAuth.getAuth(app);
} catch {
  // Fast Refresh or already-initialized auth instance
  authInstance = FirebaseAuth.getAuth(app);
}

export const auth = authInstance;
