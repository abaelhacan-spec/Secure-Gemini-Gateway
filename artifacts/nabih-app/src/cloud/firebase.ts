/**
 * Firebase (Auth + Firestore) setup for the manual cloud backup.
 *
 * Nothing here runs at startup: Firebase is initialised lazily the first time
 * the user taps "Backup" or "Restore", so the app makes no network traffic and
 * pays no startup cost otherwise.
 *
 * The values below are public identifiers (not secrets). Access control is
 * enforced by Firestore security rules, not by hiding these. Provide them as
 * EXPO_PUBLIC_* variables (.env locally, or EAS environment variables).
 */

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, initializeFirestore, type Firestore } from 'firebase/firestore';

export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
};

export function isCloudConfigured(): boolean {
  return !!(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId && GOOGLE_WEB_CLIENT_ID);
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let firestore: Firestore | null = null;

export function getFirebase(): { auth: Auth; firestore: Firestore } {
  if (!app) app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  if (!auth) auth = getAuth(app);
  if (!firestore) {
    try {
      // Long-polling auto-detection avoids hanging requests on some React Native networks.
      firestore = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
    } catch {
      firestore = getFirestore(app); // already initialised (e.g. after a fast refresh)
    }
  }
  return { auth, firestore };
}
