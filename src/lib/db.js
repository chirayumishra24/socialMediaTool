import fs from "fs";
import path from "path";
import { getApps, initializeApp, cert, getApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import {
  hashPassword,
  checkUserPassword,
  toPublicUser,
  LOGIN_POLICY,
  lockRemainingMs,
  nextFailureRecord,
  throttleKey,
} from "@/lib/auth/core";
import { PROTECTED_SUPER_ADMINS } from "@/lib/auth/roles";

const LOCAL_DB_PATH = "e:/skilizee/users-db.json";

// System super administrators that cannot be deleted or demoted from the admin panel.
const PROTECTED_ADMINS = PROTECTED_SUPER_ADMINS;

/** Protected administrators can't be deleted or demoted, so the tool can never lose all its admins. */
export function isProtectedAdmin(email) {
  return PROTECTED_ADMINS.includes(String(email || "").toLowerCase().trim());
}

/**
 * Optional bootstrap admin from BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD,
 * created only if that email is missing from the store (fresh Firestore, or
 * local dev). No credentials live in source; an existing user is never overwritten.
 */
function bootstrapUsers() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.toLowerCase().trim();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!email || !password) return [];
  return [
    {
      email,
      // Plaintext kept alongside the hash for the sibling tools — see checkUserPassword.
      password,
      passwordHash: hashPassword(password),
      roles: ["linkedin", "social_media", "podcast", "admin"],
      isAdmin: true,
      name: "Administrator",
    },
  ];
}

const DEFAULT_USERS = bootstrapUsers();

// Initialize Firestore
let firestoreDb = null;
const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY;

if (projectId && clientEmail && privateKey) {
  try {
    const appsList = getApps();
    let app;
    if (appsList.length === 0) {
      app = initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey: privateKey.replace(/\\n/g, "\n"),
        }),
      });
    } else {
      app = getApp();
    }
    firestoreDb = getFirestore(app);
    console.log("Firebase Admin SDK successfully initialized for db.js");
  } catch (error) {
    console.error("Firebase Admin SDK initialization failed in db.js, falling back to local file:", error);
  }
}

// Memory fallback if both firestore and fs fail
let memoryStore = [...DEFAULT_USERS];

// Helper to write to JSON file
function writeLocalDb(users) {
  try {
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(users, null, 2), "utf8");
  } catch (err) {
    console.error("Failed to write to local db file:", err);
  }
}

// Helper to read from JSON file
function readLocalDb() {
  try {
    if (!fs.existsSync(LOCAL_DB_PATH)) {
      writeLocalDb(DEFAULT_USERS);
      return [...DEFAULT_USERS];
    }
    const data = fs.readFileSync(LOCAL_DB_PATH, "utf8");
    let users = JSON.parse(data);
    if (!Array.isArray(users) || users.length === 0) {
      writeLocalDb(DEFAULT_USERS);
      return [...DEFAULT_USERS];
    }
    let updated = false;
    for (const defUser of DEFAULT_USERS) {
      if (!users.some(u => u.email.toLowerCase() === defUser.email.toLowerCase())) {
        users.push(defUser);
        updated = true;
      }
    }
    if (updated) {
      writeLocalDb(users);
    }
    return users;
  } catch (err) {
    console.error("Failed to read local db file, using memory:", err);
    return memoryStore;
  }
}

// Seed firestore if empty
async function seedFirestoreIfEmpty() {
  if (!firestoreDb) return;
  try {
    for (const user of DEFAULT_USERS) {
      const docRef = firestoreDb.collection("skilizee_users").doc(user.email);
      const doc = await docRef.get();
      if (!doc.exists) {
        console.log(`Seeding missing user ${user.email} to Firestore...`);
        await docRef.set({
          ...user,
          createdAt: new Date(),
          updatedAt: new Date()
        });
      }
    }
  } catch (err) {
    console.error("Error seeding Firestore:", err);
  }
}

// Run seeding asynchronously
if (firestoreDb) {
  seedFirestoreIfEmpty();
}

function normalizeProtectedRoles(user) {
  if (!user || !isProtectedAdmin(user.email)) return user;
  const roles = new Set(Array.isArray(user.roles) ? user.roles : []);
  roles.add("superadmin");
  roles.add("admin");
  return { ...user, isAdmin: true, roles: Array.from(roles) };
}

export async function getUsers() {
  if (firestoreDb) {
    try {
      const snapshot = await firestoreDb.collection("skilizee_users").get();
      const users = [];
      snapshot.forEach(doc => {
        users.push(normalizeProtectedRoles(doc.data()));
      });
      return users;
    } catch (err) {
      console.error("Firestore getUsers failed, falling back to local file:", err);
    }
  }
  return readLocalDb().map(normalizeProtectedRoles);
}

export async function saveUser(user) {
  if (!user.email) throw new Error("Email is required");
  const normalizedEmail = user.email.toLowerCase().trim();
  const updatedUser = {
    ...user,
    email: normalizedEmail,
    updatedAt: new Date().toISOString()
  };
  // A new password always gets a fresh hash. The plaintext field is still
  // written because the LinkedIn and Podcast tools read it.
  if (typeof user.password === "string" && user.password) {
    updatedUser.passwordHash = hashPassword(user.password);
  }

  if (firestoreDb) {
    try {
      await firestoreDb.collection("skilizee_users").doc(normalizedEmail).set(updatedUser, { merge: true });
      return updatedUser;
    } catch (err) {
      console.error("Firestore saveUser failed, falling back to local file:", err);
    }
  }

  // Fallback local file update
  const users = readLocalDb();
  const index = users.findIndex(u => u.email.toLowerCase() === normalizedEmail);
  if (index >= 0) {
    users[index] = { ...users[index], ...updatedUser };
  } else {
    updatedUser.createdAt = new Date().toISOString();
    users.push(updatedUser);
  }
  writeLocalDb(users);
  memoryStore = users;
  return updatedUser;
}

export async function deleteUser(email) {
  if (!email) throw new Error("Email is required");
  const normalizedEmail = email.toLowerCase().trim();

  // Prevent deleting the main admin
  if (PROTECTED_ADMINS.includes(normalizedEmail)) {
    throw new Error("Cannot delete system administrator");
  }

  if (firestoreDb) {
    try {
      await firestoreDb.collection("skilizee_users").doc(normalizedEmail).delete();
      return true;
    } catch (err) {
      console.error("Firestore deleteUser failed, falling back to local file:", err);
    }
  }

  // Fallback local file update
  const users = readLocalDb();
  const filtered = users.filter(u => u.email.toLowerCase() !== normalizedEmail);
  writeLocalDb(filtered);
  memoryStore = filtered;
  return true;
}

/** Full user record (including credential fields) — server-side use only. */
export async function getUserByEmail(email) {
  if (!email || typeof email !== "string") return null;
  const normalizedEmail = email.toLowerCase().trim();
  const users = await getUsers();
  return users.find(u => u.email?.toLowerCase() === normalizedEmail) || null;
}

/** @returns the public user record (no credential fields), or null. */
export async function authenticate(email, password) {
  if (!email || !password) return null;

  const user = await getUserByEmail(email);
  const { ok, refreshHash } = checkUserPassword(user, password);
  if (!ok) return null;

  if (refreshHash) {
    // Backfill or re-sync the hash; the plaintext field is left untouched.
    await saveUser({ email: user.email, passwordHash: hashPassword(password) }).catch((err) =>
      console.error("[Auth] passwordHash backfill failed:", err.message)
    );
  }

  return toPublicUser(user);
}

// ─── Login throttling ────────────────────────────────────────────────────────
// Persisted in Firestore so the count survives serverless instance recycling;
// in-memory fallback for local dev. Read-modify-write is not transactional, so
// a burst of parallel guesses can undercount slightly — acceptable for a lockout.

const LOGIN_ATTEMPTS_COLLECTION = "login_attempts";
const memoryAttempts = new Map();

async function readAttempt(id) {
  if (firestoreDb) {
    try {
      const doc = await firestoreDb.collection(LOGIN_ATTEMPTS_COLLECTION).doc(id).get();
      return doc.exists ? doc.data() : null;
    } catch (err) {
      console.error("[Auth] Firestore read failed for login attempts:", err.message);
    }
  }
  return memoryAttempts.get(id) || null;
}

async function writeAttempt(id, record) {
  memoryAttempts.set(id, record);
  if (!firestoreDb) return;
  try {
    await firestoreDb.collection(LOGIN_ATTEMPTS_COLLECTION).doc(id).set(record);
  } catch (err) {
    console.error("[Auth] Firestore save failed for login attempts:", err.message);
  }
}

async function clearAttempt(id) {
  memoryAttempts.delete(id);
  if (!firestoreDb) return;
  try {
    await firestoreDb.collection(LOGIN_ATTEMPTS_COLLECTION).doc(id).delete();
  } catch (err) {
    console.error("[Auth] Firestore delete failed for login attempts:", err.message);
  }
}

function attemptKeys(email, ip) {
  const keys = [{ id: throttleKey("email", email), max: LOGIN_POLICY.maxPerEmail }];
  if (ip) keys.push({ id: throttleKey("ip", ip), max: LOGIN_POLICY.maxPerIp });
  return keys;
}

/** Milliseconds until this email/IP may try again (0 = allowed). */
export async function getLoginLockMs(email, ip) {
  const records = await Promise.all(attemptKeys(email, ip).map((k) => readAttempt(k.id)));
  return Math.max(0, ...records.map((r) => lockRemainingMs(r)));
}

export async function recordLoginFailure(email, ip) {
  await Promise.all(
    attemptKeys(email, ip).map(async (k) => writeAttempt(k.id, nextFailureRecord(await readAttempt(k.id), k.max)))
  );
}

/** On success, forget this email's failures. The IP count expires on its own. */
export async function clearLoginFailures(email) {
  await clearAttempt(throttleKey("email", email));
}
