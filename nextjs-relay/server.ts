import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import next from 'next';
import { WebSocketServer, type WebSocket } from 'ws';

const dev = process.env.NODE_ENV !== 'production';
const port = Number(process.env.PORT || 3000);
const app = next({ dev });
const handle = app.getRequestHandler();

const DATA_FILE = path.join(process.cwd(), 'chatking-data.json');

const userSockets = new Map<string, Set<WebSocket>>();
const userDirectory = new Map<string, Record<string, unknown>>();
const presenceStore = new Map<string, unknown>();
const auditStore = new Map<string, unknown>();
const publicMessages = new Map<string, unknown>();
const publicReactions = new Map<string, unknown>();
const historyStore = new Map<string, Map<string, unknown>>();
const hreactStore = new Map<string, Map<string, unknown>>();

function loadDisk() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (raw.users) for (const [k, v] of Object.entries(raw.users)) userDirectory.set(k, v as Record<string, unknown>);
    if (raw.audit) for (const [k, v] of Object.entries(raw.audit)) auditStore.set(k, v);
    if (raw.publicMessages) for (const [k, v] of Object.entries(raw.publicMessages)) publicMessages.set(k, v);
    if (raw.publicReactions) for (const [k, v] of Object.entries(raw.publicReactions)) publicReactions.set(k, v);
    if (raw.history) {
      for (const [uid, mapObj] of Object.entries(raw.history)) {
        const m = new Map<string, unknown>();
        for (const [mid, mv] of Object.entries(mapObj as Record<string, unknown>)) m.set(mid, mv);
        historyStore.set(uid, m);
      }
    }
    if (raw.hreact) {
      for (const [uid, mapObj] of Object.entries(raw.hreact)) {
        const m = new Map<string, unknown>();
        for (const [rk, rv] of Object.entries(mapObj as Record<string, unknown>)) m.set(rk, rv);
        hreactStore.set(uid, m);
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

let saveTimer: NodeJS.Timeout | null = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const historyObj: Record<string, Record<string, unknown>> = {};
      for (const [uid, m] of historyStore.entries()) historyObj[uid] = Object.fromEntries(m.entries());
      const hreactObj: Record<string, Record<string, unknown>> = {};
      for (const [uid, m] of hreactStore.entries()) hreactObj[uid] = Object.fromEntries(m.entries());

      fs.writeFileSync(
        DATA_FILE,
        JSON.stringify({
          users: Object.fromEntries(userDirectory.entries()),
          audit: Object.fromEntries(auditStore.entries()),
          publicMessages: Object.fromEntries(publicMessages.entries()),
          publicReactions: Object.fromEntries(publicReactions.entries()),
          history: historyObj,
          hreact: hreactObj,
        })
      );
    } catch {
      // ignore disk errors
    }
  }, 600);
}

function broadcast(channel: string, payload: unknown, extra: Record<string, unknown> = {}) {
  const frame = JSON.stringify({ channel, payload, ...extra });
  for (const set of userSockets.values()) {
    for (const client of set) {
      if (client.readyState === 1) client.send(frame);
    }
  }
}

function sendToUser(uid: string, channel: string, payload: unknown, extra: Record<string, unknown> = {}) {
  const targets = userSockets.get(uid);
  if (!targets) return;
  const frame = JSON.stringify({ channel, payload, ...extra });
  for (const client of targets) {
    if (client.readyState === 1) client.send(frame);
  }
}

loadDisk();

app.prepare().then(() => {
  const server = createServer((req, res) => handle(req, res));
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let registeredId = '';
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.channel === 'register' && typeof msg.userId === 'string') {
          registeredId = msg.userId;
          if (!userSockets.has(registeredId)) userSockets.set(registeredId, new Set());
          userSockets.get(registeredId)!.add(ws);

          for (const profile of userDirectory.values()) ws.send(JSON.stringify({ channel: 'user', payload: profile }));
          for (const aud of auditStore.values()) ws.send(JSON.stringify({ channel: 'audit', payload: aud }));
          for (const pres of presenceStore.values()) ws.send(JSON.stringify({ channel: 'presence', payload: pres }));
          for (const pmsg of publicMessages.values()) ws.send(JSON.stringify({ channel: 'public', payload: pmsg }));
          for (const preact of publicReactions.values()) ws.send(JSON.stringify({ channel: 'public_react', payload: preact }));

          if (registeredId) {
            const hm = historyStore.get(registeredId);
            if (hm) for (const hmsg of hm.values()) ws.send(JSON.stringify({ channel: 'history', payload: hmsg }));
            const hr = hreactStore.get(registeredId);
            if (hr) for (const r of hr.values()) ws.send(JSON.stringify({ channel: 'hreact', payload: r }));
          }
          return;
        }

        const topic: string = msg.topic || '';
        const payload = msg.payload;

        if (topic.includes('/users/')) {
          const uid = topic.split('/').pop()!;
          const existing = userDirectory.get(uid);
          // Protect existing usernames from takeover
          if (
            existing &&
            payload &&
            existing.passwordHash !== payload.passwordHash &&
            Number(existing.createdAt || 0) <= Number(payload.createdAt || Date.now())
          ) {
            return;
          }
          userDirectory.set(uid, payload);
          scheduleSave();
          broadcast('user', payload);
        } else if (topic.includes('/presence/')) {
          const uid = topic.split('/').pop()!;
          presenceStore.set(uid, payload);
          broadcast('presence', payload);
        } else if (topic.includes('/audit_v1/')) {
          const eid = topic.split('/').pop()!;
          auditStore.set(eid, payload);
          scheduleSave();
          broadcast('audit', payload);
        } else if (topic.includes('/public_v1/')) {
          const mid = topic.split('/').pop()!;
          if (!payload) {
            publicMessages.delete(mid);
            scheduleSave();
            broadcast('public', null, { deleted: true, id: mid });
          } else {
            publicMessages.set(mid, payload);
            scheduleSave();
            broadcast('public', payload);
          }
        } else if (topic.includes('/public_react_v1/')) {
          const rid = topic.split('/').pop()!;
          publicReactions.set(rid, payload);
          scheduleSave();
          broadcast('public_react', payload);
        } else if (topic.endsWith('/public_typing_v1')) {
          broadcast('public_typing', payload);
        } else if (topic.includes('/history/')) {
          const parts = topic.split('/history/')[1].split('/');
          const ownerId = parts[0];
          const mid = parts[1];
          if (!historyStore.has(ownerId)) historyStore.set(ownerId, new Map());
          if (!payload) {
            historyStore.get(ownerId)!.delete(mid);
            scheduleSave();
            sendToUser(ownerId, 'history', null, { deleted: true, id: mid });
          } else {
            historyStore.get(ownerId)!.set(mid, payload);
            scheduleSave();
            sendToUser(ownerId, 'history', payload);
          }
        } else if (topic.includes('/hreact/')) {
          const parts = topic.split('/hreact/')[1].split('/');
          const ownerId = parts[0];
          const rid = parts[1];
          if (!hreactStore.has(ownerId)) hreactStore.set(ownerId, new Map());
          hreactStore.get(ownerId)!.set(rid, payload);
          scheduleSave();
          sendToUser(ownerId, 'hreact', payload);
        } else if (topic.includes('/inbox/') || topic.includes('/rtc/')) {
          const targetId = topic.split('/').pop()!;
          const channel = topic.includes('/rtc/') ? 'rtc' : 'inbox';
          sendToUser(targetId, channel, payload);
        }
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      if (registeredId && userSockets.has(registeredId)) {
        userSockets.get(registeredId)!.delete(ws);
      }
    });
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`ChatKing Next.js Relay listening on http://0.0.0.0:${port}`);
  });
});
