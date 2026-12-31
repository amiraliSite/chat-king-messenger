import type { AdminConfig, AuditEntry, CallRecord, ChatMessage, RelationRecord, UserProfile } from '../types/chat';

const DB_NAME = 'chatking_persistent_v1';
const DB_VERSION = 2;

const STORE_KV = 'kv';
const STORE_PROFILES = 'profiles';
const STORE_MEDIA_BLOBS = 'media_blobs';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
        if (!db.objectStoreNames.contains(STORE_PROFILES)) {
          db.createObjectStore(STORE_PROFILES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA_BLOBS)) {
          db.createObjectStore(STORE_MEDIA_BLOBS);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveProfilePersistent(profile: UserProfile): Promise<void> {
  try {
    localStorage.setItem(`ck_profile_${profile.id}`, JSON.stringify(profile));
  } catch {
    // ignore localStorage quota
  }
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROFILES, 'readwrite');
      tx.objectStore(STORE_PROFILES).put(JSON.parse(JSON.stringify(profile)));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadAllProfilesPersistent(): Promise<Record<string, UserProfile>> {
  const result: Record<string, UserProfile> = {};

  // 1. Load legacy localStorage cached profiles first
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('ck_profile_')) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as UserProfile;
          if (parsed && parsed.id) result[parsed.id] = parsed;
        }
      }
    }
  } catch {
    // ignore malformed entries
  }

  // 2. Overlay IndexedDB persistent profiles
  const db = await openDb();
  if (db) {
    const idbProfiles = await new Promise<UserProfile[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILES, 'readonly');
        const req = tx.objectStore(STORE_PROFILES).getAll();
        req.onsuccess = () => resolve((req.result as UserProfile[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const p of idbProfiles) {
      if (!p || !p.id) continue;
      const prev = result[p.id];
      if (!prev || p.updatedAt >= prev.updatedAt) {
        result[p.id] = p;
      }
    }
  }

  return result;
}

export async function loadChatsPersistent(userId: string): Promise<Record<string, ChatMessage[]>> {
  const idbData = await kvGet<Record<string, ChatMessage[]>>(`chats_${userId}`);
  if (idbData && typeof idbData === 'object') return idbData;

  try {
    const raw = localStorage.getItem(`ck_acc_${userId}_chats`);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, ChatMessage[]>;
      await kvSet(`chats_${userId}`, parsed);
      return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

function cloneChatsShallow(chats: Record<string, ChatMessage[]>): Record<string, ChatMessage[]> {
  const out: Record<string, ChatMessage[]> = {};
  for (const [peerId, list] of Object.entries(chats)) {
    if (!Array.isArray(list)) continue;
    out[peerId] = list.map((m) => ({
      ...m,
      reactions: m.reactions ? { ...m.reactions } : undefined,
      gameData: m.gameData ? { ...m.gameData, board: [...m.gameData.board] } : undefined,
    }));
  }
  return out;
}

function hasLargeMedia(chats: Record<string, ChatMessage[]>): boolean {
  for (const list of Object.values(chats)) {
    if (!Array.isArray(list)) continue;
    for (const m of list) {
      if (m && m.mediaDataUrl && m.mediaDataUrl.length > 64_000) return true;
    }
  }
  return false;
}

export async function saveChatsPersistent(userId: string, chats: Record<string, ChatMessage[]>): Promise<void> {
  const plain = cloneChatsShallow(chats);
  await kvSet(`chats_${userId}`, plain);
  if (hasLargeMedia(plain)) return;
  try {
    // Mirror lightweight fallback to localStorage only when there is no heavy media
    const json = JSON.stringify(plain);
    if (json.length < 1_500_000) {
      localStorage.setItem(`ck_acc_${userId}_chats`, json);
    }
  } catch {
    // IndexedDB holds the full history permanently
  }
}

export async function loadPublicMessagesPersistent(): Promise<ChatMessage[]> {
  const data = await kvGet<ChatMessage[]>('public_room_messages_v1');
  return Array.isArray(data) ? data : [];
}

export async function savePublicMessagesPersistent(messages: ChatMessage[]): Promise<void> {
  await kvSet('public_room_messages_v1', JSON.parse(JSON.stringify(messages)));
}

export async function loadUnreadPersistent(userId: string): Promise<Record<string, number>> {
  const data = await kvGet<Record<string, number>>(`unread_${userId}`);
  if (data && typeof data === 'object') return data;
  try {
    const raw = localStorage.getItem(`ck_acc_${userId}_unread`);
    if (raw) return JSON.parse(raw) as Record<string, number>;
  } catch {
    // ignore
  }
  return {};
}

export async function saveUnreadPersistent(userId: string, unread: Record<string, number>): Promise<void> {
  const plain = JSON.parse(JSON.stringify(unread));
  await kvSet(`unread_${userId}`, plain);
  try {
    localStorage.setItem(`ck_acc_${userId}_unread`, JSON.stringify(plain));
  } catch {
    // ignore
  }
}

export async function loadCallsPersistent(userId: string): Promise<CallRecord[]> {
  const data = await kvGet<CallRecord[]>(`calls_${userId}`);
  if (Array.isArray(data)) return data;
  try {
    const raw = localStorage.getItem(`ck_acc_${userId}_calls`);
    if (raw) return JSON.parse(raw) as CallRecord[];
  } catch {
    // ignore
  }
  return [];
}

export async function saveCallsPersistent(userId: string, calls: CallRecord[]): Promise<void> {
  const plain = JSON.parse(JSON.stringify(calls));
  await kvSet(`calls_${userId}`, plain);
  try {
    localStorage.setItem(`ck_acc_${userId}_calls`, JSON.stringify(plain));
  } catch {
    // ignore
  }
}

export async function loadAuditPersistent(): Promise<AuditEntry[]> {
  const data = await kvGet<AuditEntry[]>('audit_log_v1');
  if (Array.isArray(data) && data.length > 0) return data;
  try {
    const raw = localStorage.getItem('ck_audit_log_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as AuditEntry[];
      if (Array.isArray(parsed)) {
        await kvSet('audit_log_v1', parsed);
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

export async function saveAuditPersistent(entries: AuditEntry[]): Promise<void> {
  const plain = JSON.parse(JSON.stringify(entries.slice(0, 800)));
  await kvSet('audit_log_v1', plain);
  try {
    localStorage.setItem('ck_audit_log_v1', JSON.stringify(plain.slice(0, 500)));
  } catch {
    // ignore
  }
}

export async function loadWallpaperPersistent(userId?: string): Promise<string> {
  if (userId) {
    const scoped = await kvGet<string>(`chat_wallpaper_${userId}`);
    if (typeof scoped === 'string') return scoped;
  }
  const saved = await kvGet<string>('chat_wallpaper_v1');
  if (typeof saved === 'string') return saved;
  return '';
}

export async function saveWallpaperPersistent(dataUrl: string, userId?: string): Promise<void> {
  const clean = dataUrl || '';
  if (userId) {
    await kvSet(`chat_wallpaper_${userId}`, clean);
  }
  await kvSet('chat_wallpaper_v1', clean);
}

export async function loadRelationshipsPersistent(
  userId: string
): Promise<Record<string, RelationRecord>> {
  const saved = await kvGet<Record<string, RelationRecord>>(`rels_${userId}`);
  if (saved && typeof saved === 'object') return saved;
  return {};
}

export async function saveRelationshipsPersistent(
  userId: string,
  rels: Record<string, RelationRecord>
): Promise<void> {
  await kvSet(`rels_${userId}`, JSON.parse(JSON.stringify(rels)));
}

export async function loadPinnedChatsPersistent(userId: string): Promise<string[]> {
  const saved = await kvGet<string[]>(`pinned_chats_${userId}`);
  if (Array.isArray(saved)) return saved;
  return [];
}

export async function savePinnedChatsPersistent(userId: string, ids: string[]): Promise<void> {
  await kvSet(`pinned_chats_${userId}`, JSON.parse(JSON.stringify(ids)));
}

export async function loadChatTimersPersistent(userId: string): Promise<Record<string, number>> {
  const saved = await kvGet<Record<string, number>>(`chat_timers_${userId}`);
  if (saved && typeof saved === 'object') return saved;
  return {};
}

export async function saveChatTimersPersistent(userId: string, map: Record<string, number>): Promise<void> {
  await kvSet(`chat_timers_${userId}`, JSON.parse(JSON.stringify(map)));
}

export async function loadAdminConfigPersistent(): Promise<AdminConfig | null> {
  const saved = await kvGet<AdminConfig>('admin_config_v1');
  if (saved && typeof saved === 'object') return saved;
  try {
    const raw = localStorage.getItem('ck_admin_config_v1');
    if (raw) return JSON.parse(raw) as AdminConfig;
  } catch {
    // ignore
  }
  return null;
}

export async function saveAdminConfigPersistent(cfg: AdminConfig): Promise<void> {
  const plain = JSON.parse(JSON.stringify(cfg));
  await kvSet('admin_config_v1', plain);
  try {
    localStorage.setItem('ck_admin_config_v1', JSON.stringify(plain));
  } catch {
    // ignore
  }
}

export async function deleteProfilePersistent(userId: string): Promise<void> {
  try {
    localStorage.removeItem(`ck_profile_${userId}`);
  } catch {
    // ignore
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROFILES, 'readwrite');
      tx.objectStore(STORE_PROFILES).delete(userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveMediaBlobPersistent(
  msgId: string,
  blob: Blob,
  meta?: { name?: string; mime?: string }
): Promise<void> {
  if (!msgId || !blob) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA_BLOBS, 'readwrite');
      tx.objectStore(STORE_MEDIA_BLOBS).put(
        {
          blob,
          name: meta?.name || (blob instanceof File ? blob.name : 'file'),
          mime: meta?.mime || blob.type || 'application/octet-stream',
          savedAt: Date.now(),
        },
        msgId
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadMediaBlobPersistent(
  msgId: string
): Promise<{ blob: Blob; name: string; mime: string } | null> {
  if (!msgId) return null;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_MEDIA_BLOBS).get(msgId);
      req.onsuccess = () => {
        const res = req.result as { blob?: Blob; name?: string; mime?: string } | Blob | undefined;
        if (!res) {
          resolve(null);
          return;
        }
        if (res instanceof Blob) {
          resolve({ blob: res, name: res instanceof File ? res.name : 'file', mime: res.type || 'application/octet-stream' });
          return;
        }
        if (res.blob instanceof Blob) {
          resolve({
            blob: res.blob,
            name: res.name || 'file',
            mime: res.mime || res.blob.type || 'application/octet-stream',
          });
          return;
        }
        resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteMediaBlobPersistent(msgId: string): Promise<void> {
  if (!msgId) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA_BLOBS, 'readwrite');
      tx.objectStore(STORE_MEDIA_BLOBS).delete(msgId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
