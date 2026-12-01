import { createServer } from 'node:http';
import next from 'next';
import { WebSocketServer, type WebSocket } from 'ws';

const dev = process.env.NODE_ENV !== 'production';
const port = Number(process.env.PORT || 3000);
const app = next({ dev });
const handle = app.getRequestHandler();

const userSockets = new Map<string, Set<WebSocket>>();
const userDirectory = new Map<string, unknown>();
const presenceStore = new Map<string, unknown>();
const auditStore = new Map<string, unknown>();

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

          for (const profile of userDirectory.values()) {
            ws.send(JSON.stringify({ channel: 'user', payload: profile }));
          }
          for (const aud of auditStore.values()) {
            ws.send(JSON.stringify({ channel: 'audit', payload: aud }));
          }
          for (const pres of presenceStore.values()) {
            ws.send(JSON.stringify({ channel: 'presence', payload: pres }));
          }
          return;
        }

        const topic: string = msg.topic || '';
        const payload = msg.payload;
        if (topic.includes('/users/')) {
          const uid = topic.split('/').pop()!;
          userDirectory.set(uid, payload);
          for (const set of userSockets.values()) {
            for (const client of set) {
              if (client.readyState === 1) client.send(JSON.stringify({ channel: 'user', payload }));
            }
          }
        } else if (topic.includes('/presence/')) {
          const uid = topic.split('/').pop()!;
          presenceStore.set(uid, payload);
          for (const set of userSockets.values()) {
            for (const client of set) {
              if (client.readyState === 1) client.send(JSON.stringify({ channel: 'presence', payload }));
            }
          }
        } else if (topic.includes('/audit_v1/')) {
          const eid = topic.split('/').pop()!;
          auditStore.set(eid, payload);
          for (const set of userSockets.values()) {
            for (const client of set) {
              if (client.readyState === 1) client.send(JSON.stringify({ channel: 'audit', payload }));
            }
          }
        } else if (topic.includes('/inbox/') || topic.includes('/rtc/')) {
          const targetId = topic.split('/').pop()!;
          const channel = topic.includes('/rtc/') ? 'rtc' : 'inbox';
          const targets = userSockets.get(targetId);
          if (targets) {
            for (const client of targets) {
              if (client.readyState === 1) client.send(JSON.stringify({ channel, payload }));
            }
          }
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
