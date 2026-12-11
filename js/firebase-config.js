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
    apiKey: "AIzaSyAW3LI_sRamTsBrVG2wrFFghAOtZh-l_6w",
    authDomain: "production-tracking-67b2e.firebaseapp.com",
    projectId: "production-tracking-67b2e",
    storageBucket: "production-tracking-67b2e.firebasestorage.app",
    messagingSenderId: "829673928800",
    appId: "1:829673928800:web:845430c1c63e97b3ffab05",
    measurementId: "G-2HGVJ948GK"
  },
};
