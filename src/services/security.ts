// Cryptographic verifiers only — plaintext route & password are NEVER stored in source control.
const SECRET_ROUTE_SHA256 = '3b2a199e610a641c7b5f038a18dbebc77d2b12d82dbfd7debecbe3faa01fdcac';
const ADMIN_SALT = 'ck_vault_salt_amir97_v1_8842a';
const ADMIN_PBKDF2_HEX = '18d3ffa679f0a17731dd57edd2cf8b8528058bc3a7f2fa784ba1df4e5f3f76bc';
const LOCK_STORAGE_KEY = 'ck_vault_lock_until_v1';

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return '';
}

export async function isSecretAdminHash(hash: string): Promise<boolean> {
  const normalized = hash.trim().split('?')[0].replace(/\/+$/, '');
  if (!normalized.startsWith('#/')) return false;
  const digest = await sha256Hex(normalized);
  return timingSafeEqualHex(digest, SECRET_ROUTE_SHA256);
}

export async function deriveAdminKeyHex(password: string, salt = ADMIN_SALT): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return '';
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(salt),
      iterations: 120000,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyAdminPassword(candidate: string): Promise<boolean> {
  if (!candidate) return false;
  const derived = await deriveAdminKeyHex(candidate);
  return timingSafeEqualHex(derived, ADMIN_PBKDF2_HEX);
}

export function isVaultLockedOut(): boolean {
  try {
    const raw = localStorage.getItem(LOCK_STORAGE_KEY) || sessionStorage.getItem(LOCK_STORAGE_KEY);
    if (!raw) return false;
    const until = Number(raw);
    if (Number.isFinite(until) && until > Date.now()) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function triggerSingleStrikeLockout(hours = 24) {
  const until = String(Date.now() + hours * 60 * 60 * 1000);
  try {
    localStorage.setItem(LOCK_STORAGE_KEY, until);
    sessionStorage.setItem(LOCK_STORAGE_KEY, until);
  } catch {
    // ignore storage limits
  }
}

export function ejectToPublicRoot() {
  try {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    window.location.hash = '';
  }
}

export function detectDeviceSummary(): string {
  const ua = navigator.userAgent || '';
  let os = 'Web';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/edg/i.test(ua)) browser = 'Edge';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/safari/i.test(ua)) browser = 'Safari';
  else if (/firefox/i.test(ua)) browser = 'Firefox';

  return `${os} · ${browser}`;
}
