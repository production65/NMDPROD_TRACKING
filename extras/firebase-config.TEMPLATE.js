// ─────────────────────────────────────────────────────────────────────────────
// Firebase web-app config.  Paste YOUR values here (Firebase console →
// Project settings → General → Your apps → Web app → SDK setup and configuration).
//
// These values are NOT secrets - they identify your project and are safe to commit.
// Access is controlled by firestore.rules, not by hiding this file.
//
// While `enabled` is false the app still works: it keeps data in this browser only
// (localStorage) so you can try uploads before Firebase is set up.
// ─────────────────────────────────────────────────────────────────────────────
export default {
  enabled: false, // ← set to true after pasting the config below
  firebase: {
    apiKey: 'PASTE_API_KEY',
    authDomain: 'PASTE_PROJECT_ID.firebaseapp.com',
    projectId: 'PASTE_PROJECT_ID',
    storageBucket: 'PASTE_PROJECT_ID.appspot.com',
    messagingSenderId: 'PASTE_SENDER_ID',
    appId: 'PASTE_APP_ID',
  },
};
