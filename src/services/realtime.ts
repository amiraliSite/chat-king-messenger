import mqtt, { type MqttClient } from 'mqtt';
import type {
  AccountSyncState,
  AdminConfig,
  AuditEntry,
  ChatMessage,
  ConnectionState,
  InboxWirePacket,
  PresenceInfo,
  RelationWirePacket,
  RelayMode,
  RTCSignalPacket,
  UserProfile,
  WallpaperSyncState,
} from '../types/chat';

const NAMESPACE = 'chatking_amirali_v1';
const CLOUD_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
];
const MAX_RETAINED_BYTES = 420_000;
export const CHUNK_THRESHOLD_CHARS = 180_000;
export const MEDIA_CHUNK_SIZE = 110_000;
export const FAST_INLINE_MEDIA_BYTES = 2 * 1024 * 1024; // Above 2 MB use instant WebRTC direct when peer is online
export const MAX_SYNC_MEDIA_BYTES = 15 * 1024 * 1024; // Up to 15 MB inline MQTT offline delivery
export const DIRECT_MAX_BYTES = 100 * 1024 * 1024; // Up to 100 MB direct P2P when peer is online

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
  onMediaChunk?: (data: { msgId: string; index: number; total: number; data: string }) => void;
  onHistoryReaction?: (data: { messageId: string; fromId: string; emoji: string }) => void;
  onSeenCursor?: (data: { peerId: string; seenUpTo: number }) => void;
  onRelationUpdate?: (packet: RelationWirePacket) => void;
  onAccountState?: (state: AccountSyncState) => void;
  onWallpaperState?: (state: WallpaperSyncState) => void;
  onRTCSignal?: (signal: RTCSignalPacket) => void;
  onAuditEntry?: (entry: AuditEntry) => void;
  onAuditDelete?: (eventId: string) => void;
  onAdminConfig?: (config: AdminConfig) => void;
  onUserDirectoryDelete?: (userId: string) => void;
}

interface BrokerSlot {
  url: string;
  client: MqttClient | null;
  connected: boolean;
}

export class ChatKingRealtime {
  private brokers: BrokerSlot[] = CLOUD_BROKERS.map((url) => ({
    url,
    client: null,
    connected: false,
  }));
  private wsClient: WebSocket | null = null;
  private currentUserId = '';
  private currentProfile: UserProfile | null = null;
  private mode: RelayMode = 'cloud';
  private customUrl = '';
  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private syncTimer: number | null = null;
  private listeners: RealtimeListeners = {};
  private outboxQueue: Array<{ topic: string; payload: string; retain?: boolean }> = [];
  private pendingDurableRetains = new Map<string, string>();
  private disposed = false;
  private auditSubscribed = false;
  private syncWaiters: Array<() => void> = [];
  private lifecycleBound = false;

  private handleWake = () => {
    if (this.disposed) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (this.mode === 'cloud') {
      for (const slot of this.brokers) {
        if (slot.client && !slot.connected) {
          try {
            slot.client.reconnect();
          } catch {
            // ignore
          }
        }
      }
    }
    if (this.currentUserId && this.hasAnyConnection()) {
      this.publishPresence(true);
      this.flushQueue();
    }
  };

  private bindLifecycle() {
    if (this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = true;
    document.addEventListener('visibilitychange', this.handleWake);
    window.addEventListener('focus', this.handleWake);
    window.addEventListener('online', this.handleWake);
  }

  private unbindLifecycle() {
    if (!this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = false;
    document.removeEventListener('visibilitychange', this.handleWake);
    window.removeEventListener('focus', this.handleWake);
    window.removeEventListener('online', this.handleWake);
  }

  public setListeners(listeners: RealtimeListeners) {
    this.listeners = listeners;
  }

  public setCurrentProfile(profile: UserProfile | null) {
    this.currentProfile = profile;
  }

  public hasAnyConnection(): boolean {
    if (this.mode === 'nextjs') {
      return this.wsClient?.readyState === WebSocket.OPEN;
    }
    return this.brokers.some((b) => b.connected && b.client?.connected);
  }

  private emitAggregateConnection() {
    if (this.mode === 'nextjs') return;
    const connectedSlots = this.brokers.filter((b) => b.connected);
    if (connectedSlots.length > 0) {
      this.listeners.onConnectionChange?.(
        'connected',
        `${connectedSlots.length}/${this.brokers.length} Cloud Relays`
      );
    } else {
      this.listeners.onConnectionChange?.('reconnecting', CLOUD_BROKERS[0]);
    }
  }

  public subscribeAuditFeed() {
    this.auditSubscribed = true;
    for (const slot of this.brokers) {
      if (slot.client && slot.connected) {
        slot.client.subscribe(`${NAMESPACE}/audit_v1/+`, { qos: 1 });
      }
    }
  }

  public async waitForInitialSync(timeoutMs = 1800): Promise<void> {
    if (this.hasAnyConnection()) {
      await new Promise((r) => setTimeout(r, 300));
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
    const userChanged = this.currentUserId !== userId;
    this.disconnect();
    if (userChanged) this.pendingDurableRetains.clear();
    this.disposed = false;
    this.currentUserId = userId;
    this.mode = mode;
    this.customUrl = customUrl.trim();
    if (includeAudit) this.auditSubscribed = true;
    this.bindLifecycle();

    if (mode === 'nextjs' && this.customUrl) {
      this.connectCustomWS(this.customUrl);
    } else {
      this.connectDualMqttMesh();
    }
  }

  // Active-Active Dual-Broker Mesh: connects to EMQX + HiveMQ simultaneously so two phones
  // can NEVER end up split-brained on separate brokers!
  private connectDualMqttMesh() {
    if (this.disposed) return;
    this.listeners.onConnectionChange?.('connecting', 'Dual Cloud Mesh');

    this.brokers = CLOUD_BROKERS.map((url) => ({ url, client: null, connected: false }));

    for (const slot of this.brokers) {
      this.openBrokerSlot(slot);
    }
  }

  private openBrokerSlot(slot: BrokerSlot) {
    const shortTag = slot.url.includes('emqx') ? 'em' : 'hv';
    const clientId = `ck_${shortTag}_${this.currentUserId || 'g'}_${Math.random().toString(36).slice(2, 8)}`;
    const willTopic = `${NAMESPACE}/presence/${this.currentUserId || 'guest'}`;
    const willPayload = JSON.stringify({
      id: this.currentUserId,
      online: false,
      lastSeen: Date.now(),
    });

    const client = mqtt.connect(slot.url, {
      clientId,
      clean: true,
      connectTimeout: 6000,
      reconnectPeriod: 1500,
      keepalive: 20,
      will: this.currentUserId
        ? {
            topic: willTopic,
            payload: willPayload,
            qos: 1,
            retain: true,
          }
        : undefined,
    });
    slot.client = client;

    client.on('connect', () => {
      slot.connected = true;
      this.emitAggregateConnection();

      // Always subscribe to global persistent directory & presence on EVERY broker
      client.subscribe(`${NAMESPACE}/users/+`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/admin_config_v1`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/presence/+`, { qos: 0 });
      client.subscribe(`${NAMESPACE}/public_v1/+`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/public_react_v1/+`, { qos: 1 });
      client.subscribe(`${NAMESPACE}/public_typing_v1`, { qos: 0 });

      if (this.auditSubscribed) {
        client.subscribe(`${NAMESPACE}/audit_v1/+`, { qos: 1 });
      }
      if (this.currentUserId) {
        client.subscribe(`${NAMESPACE}/inbox/${this.currentUserId}`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/rtc/${this.currentUserId}`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/history/${this.currentUserId}/+`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/mchunk/${this.currentUserId}/+/+`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/hreact/${this.currentUserId}/+`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/seen/${this.currentUserId}/+`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/rel/${this.currentUserId}/+`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/acct_state/${this.currentUserId}`, { qos: 1 });
        client.subscribe(`${NAMESPACE}/acct_wp/${this.currentUserId}`, { qos: 1 });

        // Immediately sync own profile & live presence onto this broker so all peers match
        if (this.currentProfile) {
          client.publish(
            `${NAMESPACE}/users/${this.currentProfile.id}`,
            JSON.stringify(this.currentProfile),
            { qos: 1, retain: true }
          );
        }
        client.publish(
          `${NAMESPACE}/presence/${this.currentUserId}`,
          JSON.stringify({ id: this.currentUserId, online: true, lastSeen: Date.now() }),
          { qos: 1, retain: true }
        );
        this.startHeartbeat();
      }

      this.flushQueueToSlot(slot);
      if (slot.url.includes('hivemq')) {
        this.flushDurableRetainsToSlot(slot);
      }

      if (this.syncTimer) window.clearTimeout(this.syncTimer);
      this.syncTimer = window.setTimeout(() => this.resolveSyncWaiters(), 700);
    });

    client.on('reconnect', () => {
      slot.connected = false;
      this.emitAggregateConnection();
    });

    client.on('close', () => {
      slot.connected = false;
      this.emitAggregateConnection();
    });

    client.on('offline', () => {
      slot.connected = false;
      this.emitAggregateConnection();
    });

    client.on('error', () => {
      // Do NOT tear down or abandon this broker! MQTT.js auto-reconnects it while sibling broker carries traffic.
      slot.connected = false;
      this.emitAggregateConnection();
    });

    client.on('message', (topic, messageBuf) => {
      this.handleMqttMessage(topic, messageBuf);
    });
  }

  private handleMqttMessage(topic: string, messageBuf: Uint8Array) {
    try {
      const raw = new TextDecoder('utf-8').decode(messageBuf);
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
      if (topic.startsWith(`${NAMESPACE}/mchunk/${this.currentUserId}/`)) {
        if (!raw) return;
        const rest = topic.slice(`${NAMESPACE}/mchunk/${this.currentUserId}/`.length);
        const slashIdx = rest.lastIndexOf('/');
        if (slashIdx <= 0) return;
        const msgId = rest.slice(0, slashIdx);
        const parsed = JSON.parse(raw) as { index: number; total: number; data: string };
        if (
          msgId &&
          parsed &&
          typeof parsed.index === 'number' &&
          typeof parsed.total === 'number' &&
          typeof parsed.data === 'string'
        ) {
          this.listeners.onMediaChunk?.({
            msgId,
            index: parsed.index,
            total: parsed.total,
            data: parsed.data,
          });
        }
        return;
      }

      if (topic.startsWith(`${NAMESPACE}/users/`) && !raw) {
        const uid = topic.slice(`${NAMESPACE}/users/`.length);
        if (uid) this.listeners.onUserDirectoryDelete?.(uid);
        return;
      }
      if (topic.startsWith(`${NAMESPACE}/audit_v1/`) && !raw) {
        const eid = topic.slice(`${NAMESPACE}/audit_v1/`.length);
        if (eid) this.listeners.onAuditDelete?.(eid);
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
      } else if (topic.startsWith(`${NAMESPACE}/seen/${this.currentUserId}/`)) {
        if (data && data.peerId && typeof data.seenUpTo === 'number') {
          this.listeners.onSeenCursor?.({ peerId: data.peerId, seenUpTo: data.seenUpTo });
        }
      } else if (topic.startsWith(`${NAMESPACE}/rel/${this.currentUserId}/`)) {
        if (data && data.fromId && data.status) {
          this.listeners.onRelationUpdate?.(data as RelationWirePacket);
        }
      } else if (topic === `${NAMESPACE}/acct_state/${this.currentUserId}`) {
        if (data && data.userId === this.currentUserId) {
          this.listeners.onAccountState?.(data as AccountSyncState);
        }
      } else if (topic === `${NAMESPACE}/acct_wp/${this.currentUserId}`) {
        if (data && data.userId === this.currentUserId) {
          this.listeners.onWallpaperState?.(data as WallpaperSyncState);
        }
      } else if (topic === `${NAMESPACE}/admin_config_v1`) {
        if (data && typeof data === 'object') this.listeners.onAdminConfig?.(data as AdminConfig);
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
          if (msg.channel === 'seen' && msg.payload?.peerId) this.listeners.onSeenCursor?.(msg.payload);
          if (msg.channel === 'rel' && msg.payload?.fromId) this.listeners.onRelationUpdate?.(msg.payload);
          if (msg.channel === 'acct_wp' && msg.payload?.userId === this.currentUserId) {
            this.listeners.onWallpaperState?.(msg.payload as WallpaperSyncState);
          }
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

  private publishRaw(topic: string, payload: string, retain = false, qos: 0 | 1 = 1) {
    if (retain && payload.length > MAX_RETAINED_BYTES) {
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

    const isCloud = this.mode === 'cloud';
    const hiveSlot = isCloud ? this.brokers.find((b) => b.url.includes('hivemq')) : undefined;
    const hiveConnected = !!(hiveSlot && hiveSlot.connected && hiveSlot.client?.connected);

    // EMQX public broker drops retained messages; always buffer retained writes until HiveMQ connects
    if (isCloud && retain && !hiveConnected) {
      if (this.pendingDurableRetains.size >= 300 && !this.pendingDurableRetains.has(topic)) {
        const oldestKey = this.pendingDurableRetains.keys().next().value;
        if (oldestKey) this.pendingDurableRetains.delete(oldestKey);
      }
      this.pendingDurableRetains.set(topic, payload);
    }

    let sentToAny = false;
    for (const slot of this.brokers) {
      if (slot.connected && slot.client?.connected) {
        const isHive = slot.url.includes('hivemq');
        try {
          slot.client.publish(topic, payload, { qos, retain }, (err) => {
            if (err && !this.disposed) {
              if (retain && isHive) {
                this.pendingDurableRetains.set(topic, payload);
              }
              // Retry failed publish on the next tick via any healthy sibling broker
              const alt = this.brokers.find((b) => b !== slot && b.connected && b.client?.connected);
              if (alt?.client) {
                try { alt.client.publish(topic, payload, { qos, retain }); } catch {}
              }
            }
          });
          sentToAny = true;
        } catch {
          if (retain && isHive) {
            this.pendingDurableRetains.set(topic, payload);
          }
          // try sibling broker
        }
      }
    }
    if (!sentToAny && !(isCloud && retain)) {
      this.outboxQueue.push({ topic, payload, retain });
    }
  }

  private flushDurableRetainsToSlot(slot: BrokerSlot) {
    if (!this.pendingDurableRetains.size || !slot.client?.connected) return;
    const entries = Array.from(this.pendingDurableRetains.entries());
    for (const [topic, payload] of entries) {
      try {
        slot.client.publish(topic, payload, { qos: 1, retain: true }, (err) => {
          if (!err && this.pendingDurableRetains.get(topic) === payload) {
            this.pendingDurableRetains.delete(topic);
          }
        });
      } catch {
        // leave in pendingDurableRetains for next reconnect
      }
    }
  }

  public refreshDirectoryAndRelations() {
    if (this.mode !== 'cloud') return;
    for (const slot of this.brokers) {
      if (!slot.connected || !slot.client?.connected) continue;
      try {
        slot.client.subscribe(`${NAMESPACE}/users/+`, { qos: 1 });
        slot.client.subscribe(`${NAMESPACE}/presence/+`, { qos: 0 });
        if (this.currentUserId) {
          slot.client.subscribe(`${NAMESPACE}/rel/${this.currentUserId}/+`, { qos: 1 });
          slot.client.subscribe(`${NAMESPACE}/acct_state/${this.currentUserId}`, { qos: 1 });
          slot.client.subscribe(`${NAMESPACE}/history/${this.currentUserId}/+`, { qos: 1 });
        }
      } catch {
        // ignore
      }
    }
  }

  private publish(topic: string, payloadObj: unknown, retain = false, qos: 0 | 1 = 1) {
    this.publishRaw(topic, JSON.stringify(payloadObj), retain, qos);
  }

  private flushQueueToSlot(slot: BrokerSlot) {
    if (!this.outboxQueue.length || !slot.client?.connected) return;
    const queued = [...this.outboxQueue];
    this.outboxQueue = [];
    for (const item of queued) {
      // Publish flushed messages to ALL currently connected brokers
      let delivered = false;
      for (const s of this.brokers) {
        if (s.connected && s.client?.connected) {
          s.client.publish(item.topic, item.payload, { qos: 1, retain: !!item.retain });
          delivered = true;
        }
      }
      if (!delivered) {
        slot.client.publish(item.topic, item.payload, { qos: 1, retain: !!item.retain });
      }
    }
  }

  private flushQueue() {
    if (!this.outboxQueue.length) return;
    if (this.mode === 'nextjs' && this.wsClient?.readyState === WebSocket.OPEN) {
      const queued = [...this.outboxQueue];
      this.outboxQueue = [];
      for (const item of queued) {
        this.wsClient.send(
          JSON.stringify({
            topic: item.topic,
            payload: item.payload ? JSON.parse(item.payload) : null,
            retain: item.retain,
          })
        );
      }
      return;
    }
    const slot = this.brokers.find((b) => b.connected && b.client?.connected);
    if (slot) this.flushQueueToSlot(slot);
  }

  private startHeartbeat() {
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = window.setInterval(() => {
      if (this.currentUserId && this.hasAnyConnection()) {
        this.publishPresence(true);
      }
    }, 10000);
  }

  public publishUserProfile(profile: UserProfile) {
    this.currentProfile = profile;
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

  public publishAdminConfig(config: AdminConfig) {
    this.publish(`${NAMESPACE}/admin_config_v1`, config, true);
  }

  public deleteAuditEntry(eventId: string) {
    if (!eventId) return;
    this.publishRaw(`${NAMESPACE}/audit_v1/${eventId}`, '', true);
  }

  public deleteUserProfile(userId: string) {
    if (!userId) return;
    this.publishRaw(`${NAMESPACE}/users/${userId}`, '', true);
    this.publishRaw(`${NAMESPACE}/presence/${userId}`, '', true);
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
    this.publish(`${NAMESPACE}/public_typing_v1`, { fromId, fromName, isTyping }, false, 0);
  }

  public publishHistoryMessage(ownerUserId: string, msg: ChatMessage) {
    this.publish(`${NAMESPACE}/history/${ownerUserId}/${msg.id}`, msg, true, 1);
  }

  private publishRawWithAck(topic: string, payload: string, retain = false, timeoutMs = 2500): Promise<void> {
    if (retain && payload.length > MAX_RETAINED_BYTES) {
      return Promise.resolve();
    }
    if (this.mode === 'nextjs' && this.wsClient) {
      this.publishRaw(topic, payload, retain);
      return Promise.resolve();
    }
    const connected = this.brokers.filter((b) => b.connected && b.client?.connected);
    if (!connected.length) {
      this.outboxQueue.push({ topic, payload, retain });
      return Promise.resolve();
    }
    const hiveSlot = connected.find((b) => b.url.includes('hivemq'));
    // HiveMQ reliably retains 100KB+ chunks; skip redundant >64KB chunk upload to EMQX when HiveMQ is up (2x less upload bandwidth)
    const targets = hiveSlot && retain && payload.length > 64_000 ? [hiveSlot] : connected;
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      let acked = 0;
      const targetAcks = hiveSlot ? 1 : targets.length;
      for (const slot of targets) {
        try {
          slot.client!.publish(topic, payload, { qos: 1, retain }, (err) => {
            if (!err) {
              // Prioritize HiveMQ ack when present so retained chunks are durably committed
              if (slot.url.includes('hivemq')) {
                finish();
                return;
              }
              acked++;
              if (acked >= targetAcks) finish();
            }
          });
        } catch {
          // ignore
        }
      }
    });
  }

  public async publishMediaChunks(
    ownerUserIds: string[],
    msgId: string,
    dataUrl: string,
    onProgress?: (pct: number) => void
  ): Promise<number> {
    const uniqueOwners = Array.from(new Set(ownerUserIds.filter(Boolean)));
    const total = Math.ceil(dataUrl.length / MEDIA_CHUNK_SIZE);
    if (!uniqueOwners.length || total === 0) return 0;

    // Sliding window of 18 concurrent 110KB chunks: fast offline-capable inline delivery
    const WINDOW = 18;
    let nextIdx = 0;
    let completed = 0;

    const sendOne = async (i: number) => {
      if (this.disposed) return;
      const chunk = dataUrl.slice(i * MEDIA_CHUNK_SIZE, (i + 1) * MEDIA_CHUNK_SIZE);
      const payload = JSON.stringify({ index: i, total, data: chunk });
      await Promise.all(
        uniqueOwners.map((ownerId) =>
          this.publishRawWithAck(`${NAMESPACE}/mchunk/${ownerId}/${msgId}/${i}`, payload, true)
        )
      );
      completed++;
      onProgress?.(Math.round((completed / total) * 100));
    };

    const workers: Promise<void>[] = [];
    const concurrency = Math.min(WINDOW, total);
    for (let w = 0; w < concurrency; w++) {
      workers.push(
        (async () => {
          while (!this.disposed) {
            const idx = nextIdx++;
            if (idx >= total) break;
            await sendOne(idx);
          }
        })()
      );
    }
    await Promise.all(workers);
    return total;
  }

  public deleteMediaChunks(ownerUserId: string, msgId: string, chunkCount: number) {
    if (!ownerUserId || !msgId || chunkCount <= 0) return;
    for (let i = 0; i < chunkCount; i++) {
      this.publishRaw(`${NAMESPACE}/mchunk/${ownerUserId}/${msgId}/${i}`, '', true);
    }
  }

  public deleteHistoryMessage(ownerUserId: string, msgId: string, chunkCount = 0) {
    this.publishRaw(`${NAMESPACE}/history/${ownerUserId}/${msgId}`, '', true);
    if (chunkCount > 0) {
      for (let i = 0; i < chunkCount; i++) {
        this.publishRaw(`${NAMESPACE}/mchunk/${ownerUserId}/${msgId}/${i}`, '', true);
      }
    }
  }

  public publishHistoryReaction(ownerUserId: string, messageId: string, fromId: string, emoji: string) {
    this.publish(
      `${NAMESPACE}/hreact/${ownerUserId}/${messageId}_${fromId}`,
      { messageId, fromId, emoji },
      true
    );
  }

  public publishSeenCursor(targetUserId: string, seenUpTo: number) {
    if (!this.currentUserId || !targetUserId || !seenUpTo) return;
    this.publish(
      `${NAMESPACE}/seen/${targetUserId}/${this.currentUserId}`,
      { peerId: this.currentUserId, seenUpTo },
      true
    );
  }

  public publishRelation(targetUserId: string, packet: RelationWirePacket, retainedOnly = false) {
    if (!this.currentUserId || !targetUserId) return;
    this.publish(`${NAMESPACE}/rel/${targetUserId}/${this.currentUserId}`, packet, true, 1);
    if (!retainedOnly) {
      // Deliver relation requests/accepts/blocks at QoS 1 so online peers never drop them
      this.publish(`${NAMESPACE}/inbox/${targetUserId}`, { type: 'relation', payload: packet }, false, 1);
    }
  }

  public publishAccountState(ownerUserId: string, state: AccountSyncState) {
    if (!ownerUserId) return;
    this.publish(`${NAMESPACE}/acct_state/${ownerUserId}`, state, true);
  }

  public publishWallpaperState(ownerUserId: string, state: WallpaperSyncState) {
    if (!ownerUserId) return;
    this.publish(`${NAMESPACE}/acct_wp/${ownerUserId}`, state, true);
  }

  public sendInboxPacket(targetUserId: string, packet: InboxWirePacket) {
    // Ephemeral live path at QoS 0 for instant zero-ACK latency; durable backup uses publishHistoryMessage (QoS 1 retained)
    this.publish(`${NAMESPACE}/inbox/${targetUserId}`, packet, false, 0);
  }

  public sendRTCSignal(targetUserId: string, signal: RTCSignalPacket) {
    this.publish(`${NAMESPACE}/rtc/${targetUserId}`, signal, false, 0);
  }

  public disconnect() {
    this.disposed = true;
    this.unbindLifecycle();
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
    for (const slot of this.brokers) {
      if (slot.client) {
        if (this.currentUserId && slot.connected && slot.client.connected) {
          slot.client.publish(
            `${NAMESPACE}/presence/${this.currentUserId}`,
            JSON.stringify({ id: this.currentUserId, online: false, lastSeen: Date.now() }),
            { qos: 1, retain: true }
          );
        }
        slot.client.end(true);
        slot.client = null;
        slot.connected = false;
      }
    }
    if (this.wsClient) {
      this.wsClient.close();
      this.wsClient = null;
    }
  }
}
