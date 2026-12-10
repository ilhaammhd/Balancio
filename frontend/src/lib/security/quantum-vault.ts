/**
 * Balancio Quantum-Shield Security Engine
 *
 * Implements CNSA 2.0 / NIST post-quantum-resilient symmetric cryptography
 * using hardware-accelerated WebCrypto (`window.crypto.subtle`) with zero
 * external dependencies:
 * - Cipher: AES-256-GCM (128-bit post-quantum security margin against Grover's algorithm)
 * - KDF: PBKDF2-HMAC-SHA-512 (210,000 iterations, 256-bit CSPRNG salt)
 * - Subkey Expansion: Domain-separated HKDF-SHA-512 (independent Encryption + MAC keys)
 * - Outer Integrity: Encrypt-then-MAC with constant-time HMAC-SHA-512 verification
 * - Device Secret Wrapping: Non-extractable (`extractable: false`) AES-256-GCM CryptoKey in IndexedDB
 * - App Lock: Constant-time PBKDF2-SHA-512 PIN verifier + brute-force lockout + WebAuthn platform biometrics
 */

const KEYSTORE_DB_NAME = "balancio_security_keystore_v1";
const KEYSTORE_STORE_NAME = "crypto_keys";
const DEVICE_WRAP_KEY_ID = "device_aes256_non_extractable_v1";
const SEAL_PREFIX = "qshield:v1:";

const APP_LOCK_STORAGE_KEY = "balancio_app_lock_config_v1";
const LOCK_ATTEMPTS_STORAGE_KEY = "balancio_app_lock_attempts_v1";

export const PQC_PBKDF2_ITERATIONS = 210_000;

export interface QuantumEncryptedEnvelope {
  balancio_quantum_shield: true;
  envelope_version: 1;
  suite: "AES-256-GCM+HKDF-SHA-512+HMAC-SHA-512";
  kdf: "PBKDF2-HMAC-SHA-512";
  iterations: number;
  created_at: string;
  salt_b64: string;
  iv_b64: string;
  ciphertext_b64: string;
  hmac_sha512_b64: string;
}

export interface AppLockConfig {
  enabled: boolean;
  salt_b64: string;
  verifier_b64: string;
  iterations: number;
  auto_lock_minutes: number; // 0 = immediate on background, 1, 5, 15
  privacy_blur_enabled: boolean;
  biometric_enabled: boolean;
  biometric_cred_id_b64: string | null;
  updated_at: string;
}

interface LockoutState {
  failedAttempts: number;
  lockedUntilMs: number;
}

export interface CryptoSelfTestResult {
  passed: boolean;
  tamperRejected: boolean;
  nonExtractableKeyReady: boolean;
  biometricSupported: boolean;
  durationMs: number;
  ledgerDigestHex: string;
  suite: string;
}

function assertWebCrypto(): Crypto {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    throw new Error("Hardware WebCrypto engine is unavailable in this environment.");
  }
  return window.crypto;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.byteLength, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    merged.set(a, offset);
    offset += a.byteLength;
  }
  return merged;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function sha512Hex(input: string): Promise<string> {
  const cryptoObj = assertWebCrypto();
  const digest = await cryptoObj.subtle.digest(
    "SHA-512",
    toArrayBuffer(utf8Bytes(input)),
  );
  const arr = new Uint8Array(digest);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Derives independent AES-256-GCM and HMAC-SHA-512 keys via
 * PBKDF2-HMAC-SHA-512 -> domain-separated HKDF-SHA-512.
 */
async function deriveEnvelopeSubkeys(
  passphrase: string,
  salt: Uint8Array,
  iterations = PQC_PBKDF2_ITERATIONS,
): Promise<{ encKey: CryptoKey; macKey: CryptoKey }> {
  const cryptoObj = assertWebCrypto();
  const baseKey = await cryptoObj.subtle.importKey(
    "raw",
    toArrayBuffer(utf8Bytes(passphrase)),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const masterBits = await cryptoObj.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-512",
    },
    baseKey,
    512,
  );

  const hkdfKey = await cryptoObj.subtle.importKey(
    "raw",
    masterBits,
    "HKDF",
    false,
    ["deriveKey"],
  );

  const hkdfSalt = toArrayBuffer(salt);

  const [encKey, macKey] = await Promise.all([
    cryptoObj.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-512",
        salt: hkdfSalt,
        info: toArrayBuffer(utf8Bytes("balancio-pqc-aes256gcm-v1")),
      },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    ),
    cryptoObj.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-512",
        salt: hkdfSalt,
        info: toArrayBuffer(utf8Bytes("balancio-pqc-hmac512-seal-v1")),
      },
      hkdfKey,
      { name: "HMAC", hash: "SHA-512", length: 512 },
      false,
      ["sign", "verify"],
    ),
  ]);

  return { encKey, macKey };
}

export function isEncryptedVaultEnvelope(
  rawJson: string,
): QuantumEncryptedEnvelope | null {
  try {
    const parsed = JSON.parse(rawJson) as Partial<QuantumEncryptedEnvelope>;
    if (
      parsed &&
      parsed.balancio_quantum_shield === true &&
      typeof parsed.salt_b64 === "string" &&
      typeof parsed.iv_b64 === "string" &&
      typeof parsed.ciphertext_b64 === "string" &&
      typeof parsed.hmac_sha512_b64 === "string"
    ) {
      return parsed as QuantumEncryptedEnvelope;
    }
    return null;
  } catch {
    return null;
  }
}

export async function encryptVaultPayload(
  plaintextJson: string,
  passphrase: string,
  iterations = PQC_PBKDF2_ITERATIONS,
): Promise<string> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error("Choose a passphrase of at least 4 characters.");
  }
  const cryptoObj = assertWebCrypto();
  const salt = cryptoObj.getRandomValues(new Uint8Array(32)); // 256-bit salt
  const iv = cryptoObj.getRandomValues(new Uint8Array(12)); // 96-bit GCM nonce
  const createdAt = new Date().toISOString();

  const { encKey, macKey } = await deriveEnvelopeSubkeys(
    passphrase,
    salt,
    iterations,
  );

  const aadBytes = utf8Bytes(
    `balancio-quantum-v1|${iterations}|${createdAt}`,
  );

  const cipherBuf = await cryptoObj.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aadBytes),
      tagLength: 128,
    },
    encKey,
    toArrayBuffer(utf8Bytes(plaintextJson)),
  );
  const cipherBytes = new Uint8Array(cipherBuf);

  const transcript = concatBytes(aadBytes, salt, iv, cipherBytes);
  const macBuf = await cryptoObj.subtle.sign(
    "HMAC",
    macKey,
    toArrayBuffer(transcript),
  );

  const envelope: QuantumEncryptedEnvelope = {
    balancio_quantum_shield: true,
    envelope_version: 1,
    suite: "AES-256-GCM+HKDF-SHA-512+HMAC-SHA-512",
    kdf: "PBKDF2-HMAC-SHA-512",
    iterations,
    created_at: createdAt,
    salt_b64: bytesToBase64(salt),
    iv_b64: bytesToBase64(iv),
    ciphertext_b64: bytesToBase64(cipherBytes),
    hmac_sha512_b64: bytesToBase64(new Uint8Array(macBuf)),
  };

  return JSON.stringify(envelope, null, 2);
}

export async function decryptVaultPayload(
  rawEnvelopeJson: string,
  passphrase: string,
): Promise<string> {
  const env = isEncryptedVaultEnvelope(rawEnvelopeJson);
  if (!env) {
    throw new Error("Not a valid Quantum-Shield encrypted backup.");
  }
  if (!passphrase) {
    throw new Error("Passphrase is required to decrypt this backup.");
  }

  const cryptoObj = assertWebCrypto();
  const iterations = Math.min(
    1_000_000,
    Math.max(50_000, Number(env.iterations) || PQC_PBKDF2_ITERATIONS),
  );
  const salt = base64ToBytes(env.salt_b64);
  const iv = base64ToBytes(env.iv_b64);
  const cipherBytes = base64ToBytes(env.ciphertext_b64);
  const macBytes = base64ToBytes(env.hmac_sha512_b64);

  const { encKey, macKey } = await deriveEnvelopeSubkeys(
    passphrase,
    salt,
    iterations,
  );

  const aadBytes = utf8Bytes(
    `balancio-quantum-v1|${env.iterations}|${env.created_at}`,
  );
  const transcript = concatBytes(aadBytes, salt, iv, cipherBytes);

  const macValid = await cryptoObj.subtle.verify(
    "HMAC",
    macKey,
    toArrayBuffer(macBytes),
    toArrayBuffer(transcript),
  );

  if (!macValid) {
    throw new Error(
      "Decryption blocked: wrong passphrase or tampered backup seal (HMAC-SHA-512 mismatch).",
    );
  }

  try {
    const plainBuf = await cryptoObj.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aadBytes),
        tagLength: 128,
      },
      encKey,
      toArrayBuffer(cipherBytes),
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error("AES-256-GCM authentication failed — wrong passphrase.");
  }
}

// ============================================================================
// Non-Extractable Device Hardware/IndexedDB AES-256-GCM Keystore
// ============================================================================

let deviceKeyPromise: Promise<CryptoKey | null> | null = null;

function openKeystoreDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(KEYSTORE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KEYSTORE_STORE_NAME)) {
          db.createObjectStore(KEYSTORE_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Loads or generates a 256-bit AES-GCM CryptoKey with `extractable: false`
 * inside IndexedDB so raw key bytes can never be exported by scripts.
 */
export function getNonExtractableDeviceKey(): Promise<CryptoKey | null> {
  if (deviceKeyPromise) return deviceKeyPromise;
  deviceKeyPromise = (async () => {
    if (typeof window === "undefined" || !window.crypto?.subtle) return null;
    const db = await openKeystoreDb();
    if (!db) return null;

    const existing = await new Promise<CryptoKey | null>((resolve) => {
      try {
        const tx = db.transaction(KEYSTORE_STORE_NAME, "readonly");
        const req = tx.objectStore(KEYSTORE_STORE_NAME).get(DEVICE_WRAP_KEY_ID);
        req.onsuccess = () => {
          const res = req.result;
          resolve(res && typeof res === "object" && "type" in res ? (res as CryptoKey) : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    if (existing) return existing;

    try {
      const generated = await window.crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false, // NON-EXTRACTABLE: raw bytes cannot be exported
        ["encrypt", "decrypt"],
      );
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(KEYSTORE_STORE_NAME, "readwrite");
          tx.objectStore(KEYSTORE_STORE_NAME).put(generated, DEVICE_WRAP_KEY_ID);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
      return generated;
    } catch {
      return null;
    }
  })();
  return deviceKeyPromise;
}

export function isDeviceSealedSecret(raw: string): boolean {
  return raw.startsWith(SEAL_PREFIX);
}

export async function sealSecretForDevice(plaintext: string): Promise<string> {
  if (!plaintext) return "";
  const key = await getNonExtractableDeviceKey();
  if (!key || typeof window === "undefined") return plaintext;

  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const aad = utf8Bytes("balancio-device-secret-v1");
  const ct = await window.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128,
    },
    key,
    toArrayBuffer(utf8Bytes(plaintext)),
  );
  return `${SEAL_PREFIX}${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(ct))}`;
}

export async function unsealSecretForDevice(stored: string): Promise<string> {
  if (!stored) return "";
  if (!isDeviceSealedSecret(stored)) return stored;
  const key = await getNonExtractableDeviceKey();
  if (!key || typeof window === "undefined") return "";

  const rest = stored.slice(SEAL_PREFIX.length);
  const sepIdx = rest.indexOf(":");
  if (sepIdx <= 0) return "";
  try {
    const iv = base64ToBytes(rest.slice(0, sepIdx));
    const ct = base64ToBytes(rest.slice(sepIdx + 1));
    const aad = utf8Bytes("balancio-device-secret-v1");
    const pt = await window.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aad),
        tagLength: 128,
      },
      key,
      toArrayBuffer(ct),
    );
    return new TextDecoder().decode(pt);
  } catch {
    return "";
  }
}

// ============================================================================
// App Lock (PBKDF2-HMAC-SHA-512 PIN + Anti-Brute-Force + WebAuthn Biometrics)
// ============================================================================

export function getAppLockConfig(): AppLockConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(APP_LOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppLockConfig;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.salt_b64 === "string" &&
      typeof parsed.verifier_b64 === "string"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveAppLockConfig(cfg: AppLockConfig | null): void {
  if (typeof window === "undefined") return;
  if (!cfg) {
    window.localStorage.removeItem(APP_LOCK_STORAGE_KEY);
    window.localStorage.removeItem(LOCK_ATTEMPTS_STORAGE_KEY);
  } else {
    window.localStorage.setItem(APP_LOCK_STORAGE_KEY, JSON.stringify(cfg));
  }
  window.dispatchEvent(new Event("balancio:security-updated"));
}

async function derivePinVerifierBytes(
  pin: string,
  salt: Uint8Array,
  iterations = PQC_PBKDF2_ITERATIONS,
): Promise<Uint8Array> {
  const cryptoObj = assertWebCrypto();
  const baseKey = await cryptoObj.subtle.importKey(
    "raw",
    toArrayBuffer(utf8Bytes(`balancio-pin-v1:${pin}`)),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await cryptoObj.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-512",
    },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

export async function setupAppLockPin(params: {
  pin: string;
  autoLockMinutes?: number;
  privacyBlurEnabled?: boolean;
}): Promise<AppLockConfig> {
  const cleanPin = params.pin.trim();
  if (!/^\d{4,8}$/.test(cleanPin)) {
    throw new Error("PIN must be 4 to 8 digits.");
  }
  const cryptoObj = assertWebCrypto();
  const prev = getAppLockConfig();
  const salt = cryptoObj.getRandomValues(new Uint8Array(32));
  const verifier = await derivePinVerifierBytes(
    cleanPin,
    salt,
    PQC_PBKDF2_ITERATIONS,
  );

  const cfg: AppLockConfig = {
    enabled: true,
    salt_b64: bytesToBase64(salt),
    verifier_b64: bytesToBase64(verifier),
    iterations: PQC_PBKDF2_ITERATIONS,
    auto_lock_minutes: params.autoLockMinutes ?? prev?.auto_lock_minutes ?? 1,
    privacy_blur_enabled:
      params.privacyBlurEnabled ?? prev?.privacy_blur_enabled ?? true,
    biometric_enabled: prev?.biometric_enabled ?? false,
    biometric_cred_id_b64: prev?.biometric_cred_id_b64 ?? null,
    updated_at: new Date().toISOString(),
  };
  saveAppLockConfig(cfg);
  resetLockoutAttempts();
  return cfg;
}

export function updateAppLockPreferences(
  patch: Partial<
    Pick<
      AppLockConfig,
      "auto_lock_minutes" | "privacy_blur_enabled" | "biometric_enabled"
    >
  >,
): AppLockConfig | null {
  const cur = getAppLockConfig();
  if (!cur) return null;
  const next: AppLockConfig = {
    ...cur,
    ...patch,
    updated_at: new Date().toISOString(),
  };
  saveAppLockConfig(next);
  return next;
}

export function disableAppLock(): void {
  saveAppLockConfig(null);
}

function getLockoutState(): LockoutState {
  if (typeof window === "undefined") {
    return { failedAttempts: 0, lockedUntilMs: 0 };
  }
  try {
    const raw = window.localStorage.getItem(LOCK_ATTEMPTS_STORAGE_KEY);
    if (!raw) return { failedAttempts: 0, lockedUntilMs: 0 };
    const p = JSON.parse(raw) as Partial<LockoutState>;
    return {
      failedAttempts: Number(p.failedAttempts) || 0,
      lockedUntilMs: Number(p.lockedUntilMs) || 0,
    };
  } catch {
    return { failedAttempts: 0, lockedUntilMs: 0 };
  }
}

function resetLockoutAttempts(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(LOCK_ATTEMPTS_STORAGE_KEY);
}

export function getRemainingLockoutSeconds(): number {
  const st = getLockoutState();
  const rem = Math.ceil((st.lockedUntilMs - Date.now()) / 1000);
  return rem > 0 ? rem : 0;
}

export async function verifyAppLockPin(pin: string): Promise<{
  valid: boolean;
  lockoutSeconds: number;
  remainingTriesBeforeCooldown: number;
}> {
  const cfg = getAppLockConfig();
  if (!cfg || !cfg.enabled) {
    return { valid: true, lockoutSeconds: 0, remainingTriesBeforeCooldown: 5 };
  }

  const waitSec = getRemainingLockoutSeconds();
  if (waitSec > 0) {
    return {
      valid: false,
      lockoutSeconds: waitSec,
      remainingTriesBeforeCooldown: 0,
    };
  }

  const salt = base64ToBytes(cfg.salt_b64);
  const expected = base64ToBytes(cfg.verifier_b64);
  const actual = await derivePinVerifierBytes(
    pin.trim(),
    salt,
    cfg.iterations || PQC_PBKDF2_ITERATIONS,
  );

  if (constantTimeEqual(actual, expected)) {
    resetLockoutAttempts();
    return { valid: true, lockoutSeconds: 0, remainingTriesBeforeCooldown: 5 };
  }

  const st = getLockoutState();
  const failed = st.failedAttempts + 1;
  let cooldownMs = 0;
  if (failed >= 5) {
    const tier = Math.min(4, failed - 4);
    cooldownMs = tier * 30_000; // 30s, 60s, 90s, 120s
  }
  const nextState: LockoutState = {
    failedAttempts: failed,
    lockedUntilMs: cooldownMs > 0 ? Date.now() + cooldownMs : 0,
  };
  if (typeof window !== "undefined") {
    window.localStorage.setItem(
      LOCK_ATTEMPTS_STORAGE_KEY,
      JSON.stringify(nextState),
    );
  }

  return {
    valid: false,
    lockoutSeconds: Math.ceil(cooldownMs / 1000),
    remainingTriesBeforeCooldown: Math.max(0, 5 - failed),
  };
}

// ============================================================================
// Hardware Biometrics (WebAuthn Platform Authenticator — Fingerprint / Face / Touch ID)
// ============================================================================

export async function isBiometricSupported(): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    typeof window.PublicKeyCredential === "undefined" ||
    !navigator.credentials
  ) {
    return false;
  }
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function enrollBiometricUnlock(): Promise<boolean> {
  const supported = await isBiometricSupported();
  if (!supported) {
    throw new Error(
      "Hardware biometric authenticator is not available on this device/origin.",
    );
  }
  const cfg = getAppLockConfig();
  if (!cfg || !cfg.enabled) {
    throw new Error("Set a 4–8 digit PIN first before enabling biometric unlock.");
  }

  const cryptoObj = assertWebCrypto();
  const challenge = cryptoObj.getRandomValues(new Uint8Array(32));
  const userId = cryptoObj.getRandomValues(new Uint8Array(16));

  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: toArrayBuffer(challenge),
      rp: { name: "Balancio Quantum Vault" },
      user: {
        id: toArrayBuffer(userId),
        name: "balancio-owner",
        displayName: "Balancio Vault Owner",
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 }, // ES256 (P-256 hardware enclave)
        { type: "public-key", alg: -257 }, // RS256 fallback
      ],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        userVerification: "required",
        residentKey: "preferred",
      },
      timeout: 30_000,
    },
  })) as PublicKeyCredential | null;

  if (!cred) return false;

  const rawIdBytes = new Uint8Array(cred.rawId);
  saveAppLockConfig({
    ...cfg,
    biometric_enabled: true,
    biometric_cred_id_b64: bytesToBase64(rawIdBytes),
    updated_at: new Date().toISOString(),
  });
  return true;
}

export async function verifyBiometricUnlock(): Promise<boolean> {
  const cfg = getAppLockConfig();
  if (!cfg?.biometric_enabled || !cfg.biometric_cred_id_b64) return false;
  const supported = await isBiometricSupported();
  if (!supported) return false;

  try {
    const cryptoObj = assertWebCrypto();
    const challenge = cryptoObj.getRandomValues(new Uint8Array(32));
    const credId = base64ToBytes(cfg.biometric_cred_id_b64);

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: toArrayBuffer(challenge),
        allowCredentials: [
          {
            type: "public-key",
            id: toArrayBuffer(credId),
            transports: ["internal"],
          },
        ],
        userVerification: "required",
        timeout: 30_000,
      },
    });

    if (assertion) {
      resetLockoutAttempts();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function triggerManualAppLock(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("balancio:lock-now"));
}

// ============================================================================
// Live On-Phone Quantum-Shield Cryptographic Self-Test
// ============================================================================

export async function runQuantumCryptoSelfTest(
  ledgerSampleJson: string,
): Promise<CryptoSelfTestResult> {
  const t0 = performance.now();
  const testProbe = JSON.stringify({
    probe: "balancio-quantum-shield-selftest",
    ts: Date.now(),
  });
  // Use 60k iterations for snappy interactive UI self-test while exercising full SHA-512 + HKDF + AES-256-GCM pipeline
  const encrypted = await encryptVaultPayload(
    testProbe,
    "selftest-quantum-key",
    60_000,
  );

  // 1. Verify tamper detection by flipping 1 character in ciphertext
  const parsed = JSON.parse(encrypted) as QuantumEncryptedEnvelope;
  const flippedChar = parsed.ciphertext_b64[0] === "A" ? "B" : "A";
  const tamperedJson = JSON.stringify({
    ...parsed,
    ciphertext_b64: `${flippedChar}${parsed.ciphertext_b64.slice(1)}`,
  });
  let tamperRejected = false;
  try {
    await decryptVaultPayload(tamperedJson, "selftest-quantum-key");
  } catch {
    tamperRejected = true;
  }

  // 2. Verify authentic decryption matches exact plaintext
  const decrypted = await decryptVaultPayload(encrypted, "selftest-quantum-key");
  const roundTripOk = decrypted === testProbe;

  // 3. Check non-extractable hardware/IDB CryptoKey & biometric availability
  const [devKey, bioSupported, fullHash] = await Promise.all([
    getNonExtractableDeviceKey(),
    isBiometricSupported(),
    sha512Hex(ledgerSampleJson || "{}"),
  ]);

  const durationMs = Math.max(1, Math.round(performance.now() - t0));

  return {
    passed: roundTripOk && tamperRejected,
    tamperRejected,
    nonExtractableKeyReady: Boolean(devKey && devKey.extractable === false),
    biometricSupported: bioSupported,
    durationMs,
    ledgerDigestHex: fullHash.slice(0, 24),
    suite: "AES-256-GCM + PBKDF2/HKDF-SHA-512",
  };
}
