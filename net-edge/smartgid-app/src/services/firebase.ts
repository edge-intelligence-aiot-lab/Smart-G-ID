// smartgid-app/src/services/firebase.ts
import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  initializeAuth,
  getAuth,
  Auth,
  Persistence,
} from 'firebase/auth';
import * as FirebaseAuthModule from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  Firestore,
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
};

if (__DEV__ && (!firebaseConfig.apiKey || firebaseConfig.apiKey === 'YOUR_API_KEY')) {
  console.warn(
    '[Firebase] Missing real credentials in smartgid-app/.env. Add EXPO_PUBLIC_FIREBASE_* values and run `npx expo start -c`.'
  );
}

const isNewApp = getApps().length === 0;
const app: FirebaseApp = isNewApp ? initializeApp(firebaseConfig) : getApp();

type RNAuthModule = typeof FirebaseAuthModule & {
  getReactNativePersistence?: (storage: typeof AsyncStorage) => Persistence;
};

const getReactNativePersistence = (
  FirebaseAuthModule as RNAuthModule
).getReactNativePersistence;

let auth: Auth;
try {
  if (isNewApp && typeof getReactNativePersistence === 'function') {
    auth = initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } else {
    auth = getAuth(app);
  }
} catch {
  // Fast Refresh fallback when auth was already initialized on this app instance
  auth = getAuth(app);
}

let db: Firestore;
try {
  db = isNewApp
    ? initializeFirestore(app, { experimentalForceLongPolling: true })
    : getFirestore(app);
} catch {
  db = getFirestore(app);
}

const storage: FirebaseStorage = getStorage(app);

export { app, auth, db, storage };
export default app;