type FirebaseAdmin = typeof import("firebase-admin");
type FirebaseApp = import("firebase-admin").app.App;
import * as fs from "fs";
import * as path from "path";

/**
 * Firebase Admin (project lambrk-b5a90) – used to verify Firebase ID tokens
 * sent by the Android app after Google Sign-In.
 *
 * Key file lookup order:
 *   1. FIREBASE_SERVICE_ACCOUNT_PATH (absolute, or relative to the repo root)
 *   2. <repo root>/lambrk-b5a90-firebase-adminsdk-fbsvc-bd82da85db.json
 * The key file is git-ignored – never commit it.
 */
const DEFAULT_KEY_FILE = "lambrk-b5a90-firebase-adminsdk-fbsvc-bd82da85db.json";
const REPO_ROOT = path.resolve(__dirname, "../../../.."); // src|dist/config -> repo root

function resolveServiceAccountPath(): string {
  const fromEnv = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const candidates = [
    fromEnv
      ? path.isAbsolute(fromEnv)
        ? fromEnv
        : path.resolve(REPO_ROOT, fromEnv)
      : undefined,
    path.resolve(REPO_ROOT, DEFAULT_KEY_FILE),
    path.resolve(process.cwd(), DEFAULT_KEY_FILE),
  ].filter((p): p is string => !!p);

  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(
      `Firebase service account key not found. Set FIREBASE_SERVICE_ACCOUNT_PATH. Looked in: ${candidates.join(", ")}`,
    );
  }
  return found;
}

let app: FirebaseApp | null = null;

/** Lazily initialises Firebase Admin so the service still boots if the key is missing. */
export function getFirebaseAdmin(): FirebaseApp {
  if (app) return app;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const admin = require("firebase-admin") as FirebaseAdmin;
  if (admin.apps.length) {
    app = admin.app();
    return app;
  }
  const serviceAccount = JSON.parse(
    fs.readFileSync(resolveServiceAccountPath(), "utf8"),
  );
  app = admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
  console.log(
    `Firebase Admin initialised for project ${serviceAccount.project_id}`,
  );
  return app;
}

export default getFirebaseAdmin;
