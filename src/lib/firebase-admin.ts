import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import bundledFirebaseConfig from '../../firebase-applet-config.json';

function initFirebaseAdmin() {
  if (getApps().length > 0) return getApp();

  const rawServiceAccount = process.env['FIREBASE_SERVICE_ACCOUNT_JSON']?.trim();
  if (rawServiceAccount) {
    try {
      const parsed = JSON.parse(rawServiceAccount) as ServiceAccount;
      return initializeApp({
        credential: cert(parsed),
        projectId: process.env['FIREBASE_PROJECT_ID']?.trim() || parsed.projectId,
      });
    } catch (error) {
      console.error('Invalid FIREBASE_SERVICE_ACCOUNT_JSON environment variable:', error);
    }
  }

  return initializeApp({
    projectId: process.env['FIREBASE_PROJECT_ID']?.trim() || bundledFirebaseConfig.projectId,
  });
}

const adminApp = initFirebaseAdmin();
export const adminAuth = getAuth(adminApp);
