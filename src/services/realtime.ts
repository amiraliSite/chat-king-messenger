import mqtt, { type MqttClient } from 'mqtt';
import type {
  AuditEntry,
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

export interface RealtimeListeners {
  onConnectionChange?: (state: ConnectionState, endpoint: string) => void;
  onUserDirectoryUpdate?: (profile: UserProfile) => void;
  onPresenceUpdate?: (presence: PresenceInfo) => void;
  onInboxPacket?: (packet: InboxWirePacket) => void;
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
  private listeners: RealtimeListeners = {};
  private outboxQueue: Array<{ topic: string; payload: string; retain?: boolean }> = [];
  private disposed = false;
  private auditSubscribed = false;

  public setListeners(listeners: RealtimeListeners) {
    this.listeners = listeners;
  }

  public subscribeAuditFeed() {
    this.auditSubscribed = true;
    if (this.mqttClient && this.mqttClient.connected) {
      this.mqttClient.subscribe(`${NAMESPACE}/audit_v1/+`, { qos: 1 });
    }
  }

  public connect(userId: string, mode: RelayMode = 'cloud', customUrl = '', includeAudit = false) {
    this.disconnect();
    this.disposed = false;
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
      this.listeners.onConnectionChange?.('connected', brokerUrl);
      client.subscribe(`${NAMESPACE}/users/+`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/presence/+`, { qos: 0 });
      if (this.auditSubscribed) {
        client.subscribe(`${NAMESPACE}/audit_v1/+`, { qos: 1 });
      }
      if (this.currentUserId) {
        client.subscribe(`${NAMESPACE}/inbox/${this.currentUserId}`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/rtc/${this.currentUserId}`, { qos: 1 });
        this.publishPresence(true);
        this.startHeartbeat();
      }
      this.flushQueue();
    });

    client.on('reconnect', () => {
      this.listeners.onConnectionChange?.('reconnecting', brokerUrl);
    });

    client.on('offline', () => {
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
        if (!raw) return;
        const data = JSON.parse(raw);
        if (topic.startsWith(`${NAMESPACE}/users/`)) {
          if (data && data.id) this.listeners.onUserDirectoryUpdate?.(data as UserProfile);
        } else if (topic.startsWith(`${NAMESPACE}/presence/`)) {
          if (data && data.id) this.listeners.onPresenceUpdate?.(data as PresenceInfo);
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
        this.listeners.onConnectionChange?.('connected', wsUrl);
        ws.send(JSON.stringify({ channel: 'register', userId: this.currentUserId }));
        this.publishPresence(true);
        this.startHeartbeat();
        this.flushQueue();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.channel === 'user') this.listeners.onUserDirectoryUpdate?.(msg.payload);
          if (msg.channel === 'presence') this.listeners.onPresenceUpdate?.(msg.payload);
          if (msg.channel === 'audit') this.listeners.onAuditEntry?.(msg.payload);
          if (msg.channel === 'inbox') this.listeners.onInboxPacket?.(msg.payload);
          if (msg.channel === 'rtc') this.listeners.onRTCSignal?.(msg.payload);
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!this.disposed) {
          this.listeners.onConnectionChange?.('reconnecting', wsUrl);
          this.reconnectTimer = window.setTimeout(() => this.connectCustomWS(wsUrl), 3500);
        }
      };

      ws.onerror = () => {
        this.listeners.onConnectionChange?.('offline', wsUrl);
      };
    } catch {
      this.listeners.onConnectionChange?.('offline', wsUrl);
    }
  }

  private publish(topic: string, payloadObj: unknown, retain = false) {
    const payload = JSON.stringify(payloadObj);
    if (this.mode === 'nextjs' && this.wsClient) {
      if (this.wsClient.readyState === WebSocket.OPEN) {
        this.wsClient.send(JSON.stringify({ topic, payload: payloadObj, retain }));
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

  private flushQueue() {
    if (!this.outboxQueue.length) return;
    const queued = [...this.outboxQueue];
    this.outboxQueue = [];
    for (const item of queued) {
      if (this.mode === 'nextjs' && this.wsClient?.readyState === WebSocket.OPEN) {
        this.wsClient.send(JSON.stringify({ topic: item.topic, payload: JSON.parse(item.payload), retain: item.retain }));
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

  public sendInboxPacket(targetUserId: string, packet: InboxWirePacket) {
    this.publish(`${NAMESPACE}/inbox/${targetUserId}`, packet, false);
  }

  public sendRTCSignal(targetUserId: string, signal: RTCSignalPacket) {
    this.publish(`${NAMESPACE}/rtc/${targetUserId}`, signal, false);
  }

  public disconnect() {
    this.disposed = true;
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
