import mqtt, { type MqttClient } from 'mqtt';
import type {
  AuditEntry,
  ChatMessage,
  ConnectionState,
  InboxWirePacket,
  PresenceInfo,
  RelayMode,
  RTCSignalPacket,
  UserProfile,
} from '../types/chat';

const NAMESPACE = 'chatking_amirali_v1';
const CLOUD_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
// Keep retained payloads safely under public MQTT broker message limits
const MAX_RETAINED_BYTES = 420_000;

export interface RealtimeListeners {
  onConnectionChange?: (state: ConnectionState, endpoint: string) => void;
  onDirectorySynced?: () => void;
  onUserDirectoryUpdate?: (profile: UserProfile) => void;
  onPresenceUpdate?: (presence: PresenceInfo) => void;
  onInboxPacket?: (packet: InboxWirePacket) => void;
  onPublicMessage?: (msg: ChatMessage) => void;
  onPublicMessageDelete?: (msgId: string) => void;
  onPublicReaction?: (data: { messageId: string; fromId: string; emoji: string }) => void;
  onPublicTyping?: (data: { fromId: string; fromName: string; isTyping: boolean }) => void;
  onHistoryMessage?: (msg: ChatMessage) => void;
  onHistoryMessageDelete?: (msgId: string) => void;
  onHistoryReaction?: (data: { messageId: string; fromId: string; emoji: string }) => void;
  onRTCSignal?: (signal: RTCSignalPacket) => void;
  onAuditEntry?: (entry: AuditEntry) => void;
}

export class ChatKingRealtime {
  private mqttClient: MqttClient | null = null;
  private wsClient: WebSocket | null = null;
  private currentUserId = '';
  private brokerIndex = 0;
  private mode: RelayMode = 'cloud';
  private customUrl = '';
  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private syncTimer: number | null = null;
  private listeners: RealtimeListeners = {};
  private outboxQueue: Array<{ topic: string; payload: string; retain?: boolean }> = [];
  private disposed = false;
  private auditSubscribed = false;
  private isConnected = false;
  private syncWaiters: Array<() => void> = [];

  public setListeners(listeners: RealtimeListeners) {
    this.listeners = listeners;
  }

  public subscribeAuditFeed() {
    this.auditSubscribed = true;
    if (this.mqttClient && this.mqttClient.connected) {
      this.mqttClient.subscribe(`${NAMESPACE}/audit_v1/+`, { qos: 1 });
    }
  }

  public async waitForInitialSync(timeoutMs = 1800): Promise<void> {
    if (this.isConnected) {
      await new Promise((r) => setTimeout(r, 250));
      return;
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.syncWaiters.push(done);
    });
  }

  private resolveSyncWaiters() {
    this.listeners.onDirectorySynced?.();
    const pending = [...this.syncWaiters];
    this.syncWaiters = [];
    for (const fn of pending) fn();
  }

  public connect(userId: string, mode: RelayMode = 'cloud', customUrl = '', includeAudit = false) {
    this.disconnect();
    this.disposed = false;
    this.isConnected = false;
    this.currentUserId = userId;
    this.mode = mode;
    this.customUrl = customUrl.trim();
    if (includeAudit) this.auditSubscribed = true;
    if (mode === 'nextjs' && this.customUrl) {
      this.connectCustomWS(this.customUrl);
    } else {
      this.connectMqttBroker();
    }
  }

  private connectMqttBroker() {
    if (this.disposed) return;
    const brokerUrl = CLOUD_BROKERS[this.brokerIndex % CLOUD_BROKERS.length];
    this.listeners.onConnectionChange?.('connecting', brokerUrl);

    const clientId = `ck_${this.currentUserId || 'guest'}_${Math.random().toString(36).slice(2, 8)}`;
    const willTopic = `${NAMESPACE}/presence/${this.currentUserId || 'guest'}`;
    const willPayload = JSON.stringify({
      id: this.currentUserId,
      online: false,
      lastSeen: Date.now(),
    });

    const client = mqtt.connect(brokerUrl, {
      clientId,
      clean: true,
      connectTimeout: 8000,
      reconnectPeriod: 4000,
      keepalive: 25,
      will: this.currentUserId
        ? {
            topic: willTopic,
            payload: willPayload,
            qos: 1,
            retain: true,
          }
        : undefined,
    });
    this.mqttClient = client;

    client.on('connect', () => {
      this.isConnected = true;
      this.listeners.onConnectionChange?.('connected', brokerUrl);

      // Always subscribe to global persistent user directory & presence
      client.subscribe(`${NAMESPACE}/users/+`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/presence/+`, { qos: 0 });

      // Global persistent Public Room
      client.subscribe(`${NAMESPACE}/public_v1/+`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/public_react_v1/+`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/public_typing_v1`, { qos: 0 });

      if (this.auditSubscribed) {
        client.subscribe(`${NAMESPACE}/audit_v1/+`, { qos: 1 });
      }
      if (this.currentUserId) {
        client.subscribe(`${NAMESPACE}/inbox/${this.currentUserId}`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/rtc/${this.currentUserId}`, { qos: 1 });
        // Persistent per-user DM + Saved Messages history sync
        client.subscribe(`${NAMESPACE}/history/${this.currentUserId}/+`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/hreact/${this.currentUserId}/+`, { qos: 1 });
        this.publishPresence(true);
        this.startHeartbeat();
      }
      this.flushQueue();

      if (this.syncTimer) window.clearTimeout(this.syncTimer);
      this.syncTimer = window.setTimeout(() => this.resolveSyncWaiters(), 700);
    });

    client.on('reconnect', () => {
      this.listeners.onConnectionChange?.('reconnecting', brokerUrl);
    });

    client.on('offline', () => {
      this.isConnected = false;
      this.listeners.onConnectionChange?.('offline', brokerUrl);
    });

    client.on('error', () => {
      if (this.brokerIndex < CLOUD_BROKERS.length - 1) {
        this.brokerIndex++;
        client.end(true);
        this.connectMqttBroker();
      }
    });

    client.on('message', (topic, messageBuf) => {
      try {
        const raw = messageBuf.toString('utf8');
        if (topic.startsWith(`${NAMESPACE}/public_v1/`)) {
          const msgId = topic.slice(`${NAMESPACE}/public_v1/`.length);
          if (!raw) {
            if (msgId) this.listeners.onPublicMessageDelete?.(msgId);
            return;
          }
          const data = JSON.parse(raw) as ChatMessage;
          if (data && data.id) this.listeners.onPublicMessage?.(data);
          return;
        }
        if (topic.startsWith(`${NAMESPACE}/history/${this.currentUserId}/`)) {
          const msgId = topic.slice(`${NAMESPACE}/history/${this.currentUserId}/`.length);
          if (!raw) {
            if (msgId) this.listeners.onHistoryMessageDelete?.(msgId);
            return;
          }
          const data = JSON.parse(raw) as ChatMessage;
          if (data && data.id) this.listeners.onHistoryMessage?.(data);
          return;
        }

        if (!raw) return;
        const data = JSON.parse(raw);

        if (topic.startsWith(`${NAMESPACE}/users/`)) {
          if (data && data.id) this.listeners.onUserDirectoryUpdate?.(data as UserProfile);
        } else if (topic.startsWith(`${NAMESPACE}/presence/`)) {
          if (data && data.id) this.listeners.onPresenceUpdate?.(data as PresenceInfo);
        } else if (topic.startsWith(`${NAMESPACE}/public_react_v1/`)) {
          if (data && data.messageId && data.fromId && data.emoji) {
            this.listeners.onPublicReaction?.(data);
          }
        } else if (topic === `${NAMESPACE}/public_typing_v1`) {
          if (data && data.fromId && data.fromId !== this.currentUserId) {
            this.listeners.onPublicTyping?.(data);
          }
        } else if (topic.startsWith(`${NAMESPACE}/hreact/${this.currentUserId}/`)) {
          if (data && data.messageId && data.fromId && data.emoji) {
            this.listeners.onHistoryReaction?.(data);
          }
        } else if (topic.startsWith(`${NAMESPACE}/audit_v1/`)) {
          if (data && data.eventId) this.listeners.onAuditEntry?.(data as AuditEntry);
        } else if (topic === `${NAMESPACE}/inbox/${this.currentUserId}`) {
          this.listeners.onInboxPacket?.(data as InboxWirePacket);
        } else if (topic === `${NAMESPACE}/rtc/${this.currentUserId}`) {
          this.listeners.onRTCSignal?.(data as RTCSignalPacket);
        }
      } catch {
        // Ignore malformed external frames
      }
    });
  }

  private connectCustomWS(wsUrl: string) {
    if (this.disposed) return;
    this.listeners.onConnectionChange?.('connecting', wsUrl);
    try {
      const ws = new WebSocket(wsUrl);
      this.wsClient = ws;
      ws.onopen = () => {
        this.isConnected = true;
        this.listeners.onConnectionChange?.('connected', wsUrl);
        ws.send(JSON.stringify({ channel: 'register', userId: this.currentUserId }));
        if (this.currentUserId) {
          this.publishPresence(true);
          this.startHeartbeat();
        }
        this.flushQueue();
        if (this.syncTimer) window.clearTimeout(this.syncTimer);
        this.syncTimer = window.setTimeout(() => this.resolveSyncWaiters(), 400);
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.channel === 'user') this.listeners.onUserDirectoryUpdate?.(msg.payload);
          if (msg.channel === 'presence') this.listeners.onPresenceUpdate?.(msg.payload);
          if (msg.channel === 'audit') this.listeners.onAuditEntry?.(msg.payload);
          if (msg.channel === 'inbox') this.listeners.onInboxPacket?.(msg.payload);
          if (msg.channel === 'rtc') this.listeners.onRTCSignal?.(msg.payload);
          if (msg.channel === 'public') {
            if (msg.deleted && msg.id) this.listeners.onPublicMessageDelete?.(msg.id);
            else if (msg.payload) this.listeners.onPublicMessage?.(msg.payload);
          }
          if (msg.channel === 'public_react') this.listeners.onPublicReaction?.(msg.payload);
          if (msg.channel === 'public_typing') {
            if (msg.payload?.fromId !== this.currentUserId) {
              this.listeners.onPublicTyping?.(msg.payload);
            }
          }
          if (msg.channel === 'history') {
            if (msg.deleted && msg.id) this.listeners.onHistoryMessageDelete?.(msg.id);
            else if (msg.payload) this.listeners.onHistoryMessage?.(msg.payload);
          }
          if (msg.channel === 'hreact') this.listeners.onHistoryReaction?.(msg.payload);
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        this.isConnected = false;
        if (!this.disposed) {
          this.listeners.onConnectionChange?.('reconnecting', wsUrl);
          this.reconnectTimer = window.setTimeout(() => this.connectCustomWS(wsUrl), 3500);
        }
      };
      ws.onerror = () => {
        this.isConnected = false;
        this.listeners.onConnectionChange?.('offline', wsUrl);
      };
    } catch {
      this.listeners.onConnectionChange?.('offline', wsUrl);
    }
  }

  private publishRaw(topic: string, payload: string, retain = false) {
    if (retain && payload.length > MAX_RETAINED_BYTES) {
      // Skip oversized retained payload to avoid broker disconnect; local IndexedDB still keeps it
      return;
    }
    if (this.mode === 'nextjs' && this.wsClient) {
      if (this.wsClient.readyState === WebSocket.OPEN) {
        this.wsClient.send(
          JSON.stringify({ topic, payload: payload ? JSON.parse(payload) : null, retain })
        );
      } else {
        this.outboxQueue.push({ topic, payload, retain });
      }
      return;
    }
    if (this.mqttClient && this.mqttClient.connected) {
      this.mqttClient.publish(topic, payload, { qos: 1, retain });
    } else {
      this.outboxQueue.push({ topic, payload, retain });
    }
  }

  private publish(topic: string, payloadObj: unknown, retain = false) {
    const payload = JSON.stringify(payloadObj);
    this.publishRaw(topic, payload, retain);
  }

  private flushQueue() {
    if (!this.outboxQueue.length) return;
    const queued = [...this.outboxQueue];
    this.outboxQueue = [];
    for (const item of queued) {
      if (this.mode === 'nextjs' && this.wsClient?.readyState === WebSocket.OPEN) {
        this.wsClient.send(
          JSON.stringify({
            topic: item.topic,
            payload: item.payload ? JSON.parse(item.payload) : null,
            retain: item.retain,
          })
        );
      } else if (this.mqttClient?.connected) {
        this.mqttClient.publish(item.topic, item.payload, { qos: 1, retain: !!item.retain });
      }
    }
  }

  private startHeartbeat() {
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = window.setInterval(() => {
      if (this.currentUserId) {
        this.publishPresence(true);
      }
    }, 15000);
  }

  public publishUserProfile(profile: UserProfile) {
    this.publish(`${NAMESPACE}/users/${profile.id}`, profile, true);
  }

  public publishPresence(online: boolean) {
    if (!this.currentUserId) return;
    this.publish(
      `${NAMESPACE}/presence/${this.currentUserId}`,
      { id: this.currentUserId, online, lastSeen: Date.now() },
      true
    );
  }

  public publishAuditEntry(entry: AuditEntry) {
    this.publish(`${NAMESPACE}/audit_v1/${entry.eventId}`, entry, true);
  }

  public publishPublicMessage(msg: ChatMessage) {
    this.publish(`${NAMESPACE}/public_v1/${msg.id}`, msg, true);
  }

  public deletePublicMessage(msgId: string) {
    this.publishRaw(`${NAMESPACE}/public_v1/${msgId}`, '', true);
  }

  public publishPublicReaction(messageId: string, fromId: string, emoji: string) {
    this.publish(
      `${NAMESPACE}/public_react_v1/${messageId}_${fromId}`,
      { messageId, fromId, emoji },
      true
    );
  }

  public publishPublicTyping(fromId: string, fromName: string, isTyping: boolean) {
    this.publish(`${NAMESPACE}/public_typing_v1`, { fromId, fromName, isTyping }, false);
  }

  public publishHistoryMessage(ownerUserId: string, msg: ChatMessage) {
    this.publish(`${NAMESPACE}/history/${ownerUserId}/${msg.id}`, msg, true);
  }

  public deleteHistoryMessage(ownerUserId: string, msgId: string) {
    this.publishRaw(`${NAMESPACE}/history/${ownerUserId}/${msgId}`, '', true);
  }

  public publishHistoryReaction(ownerUserId: string, messageId: string, fromId: string, emoji: string) {
    this.publish(
      `${NAMESPACE}/hreact/${ownerUserId}/${messageId}_${fromId}`,
      { messageId, fromId, emoji },
      true
    );
  }

  public sendInboxPacket(targetUserId: string, packet: InboxWirePacket) {
    this.publish(`${NAMESPACE}/inbox/${targetUserId}`, packet, false);
  }

  public sendRTCSignal(targetUserId: string, signal: RTCSignalPacket) {
    this.publish(`${NAMESPACE}/rtc/${targetUserId}`, signal, false);
  }

  public disconnect() {
    this.disposed = true;
    this.isConnected = false;
    if (this.syncTimer) {
      window.clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.heartbeatTimer) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.mqttClient) {
      if (this.currentUserId && this.mqttClient.connected) {
        this.publishPresence(false);
      }
      this.mqttClient.end(true);
      this.mqttClient = null;
    }
    if (this.wsClient) {
      this.wsClient.close();
      this.wsClient = null;
    }
  }
}
