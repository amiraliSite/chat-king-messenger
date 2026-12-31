export interface CloudUploadProgress {
  msgId: string;
  phase: 'uploading' | 'done' | 'error' | 'canceled';
  bytesDone: number;
  totalBytes: number;
  speedBps: number;
  etaSec?: number;
  downloadUrl?: string;
  error?: string;
}

interface GofileServerEntry {
  name: string;
  zone?: string;
}

interface GofileServersResponse {
  status: string;
  data?: {
    servers?: GofileServerEntry[];
    serversAllZone?: GofileServerEntry[];
  };
}

const activeXhrs = new Map<string, XMLHttpRequest>();
const canceledIds = new Set<string>();

const SERVER_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedServers: string[] = [];
let cachedServersAt = 0;
let warmInFlight: Promise<string[]> | null = null;

async function probeServerLatency(serverName: string, timeoutMs = 2200): Promise<{ name: string; rtt: number } | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    // Zero-byte CORS preflight probe doubles as TLS/connection warm-up
    const res = await fetch(`https://${serverName}.gofile.io/contents/uploadfile`, {
      method: 'OPTIONS',
      signal: controller.signal,
      cache: 'no-store',
    });
    if (res.ok || res.status === 204) {
      return { name: serverName, rtt: performance.now() - t0 };
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function resolveFastestServers(forceRefresh = false): Promise<string[]> {
  if (!forceRefresh && cachedServers.length > 0 && Date.now() - cachedServersAt < SERVER_CACHE_TTL_MS) {
    return cachedServers;
  }
  if (!forceRefresh && warmInFlight) return warmInFlight;

  const task = (async () => {
    const res = await fetch('https://api.gofile.io/servers', { cache: 'no-store' });
    if (!res.ok) throw new Error('server_list_failed');
    const json = (await res.json()) as GofileServersResponse;
    if (json.status !== 'ok') throw new Error('server_list_invalid');
    const list = json.data?.servers || json.data?.serversAllZone || [];
    if (!list.length) throw new Error('no_servers');

    // Race up to 4 candidates: prioritize EU servers + top recommended server
    const euNames = list.filter((s) => s.zone === 'eu').map((s) => s.name);
    const otherNames = list.filter((s) => s.zone !== 'eu').map((s) => s.name);
    const candidates = Array.from(new Set([...euNames.slice(0, 3), ...otherNames.slice(0, 1)])).slice(0, 4);
    const fallbackOrder = Array.from(new Set([...candidates, ...euNames, ...otherNames])).filter(Boolean);

    const results = await Promise.all(candidates.map((name) => probeServerLatency(name)));
    const healthy = results
      .filter((r): r is { name: string; rtt: number } => r !== null)
      .sort((a, b) => a.rtt - b.rtt)
      .map((r) => r.name);

    const ordered = healthy.length > 0
      ? Array.from(new Set([...healthy, ...fallbackOrder]))
      : fallbackOrder;

    cachedServers = ordered;
    cachedServersAt = Date.now();
    return ordered;
  })();

  warmInFlight = task;
  try {
    return await task;
  } finally {
    warmInFlight = null;
  }
}

/** Pre-fetch server list & warm up TCP/TLS to the lowest-latency upload server in background. */
export function warmCloudUpload() {
  if (typeof window === 'undefined') return;
  if (cachedServers.length > 0 && Date.now() - cachedServersAt < SERVER_CACHE_TTL_MS) return;
  void resolveFastestServers().catch(() => {
    // Silent background warm-up
  });
}

function uploadToServer(
  msgId: string,
  serverName: string,
  file: File,
  onProgress: (p: CloudUploadProgress) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    activeXhrs.set(msgId, xhr);
    const startedAt = Date.now();
    let lastEmitAt = 0;
    let lastSampleAt = startedAt;
    let lastSampleLoaded = 0;
    let smoothedSpeed = 0;

    xhr.open('POST', `https://${serverName}.gofile.io/contents/uploadfile`, true);
    xhr.timeout = 0; // Allow multi-GB uploads on mobile networks

    xhr.upload.onprogress = (ev) => {
      if (canceledIds.has(msgId)) return;
      if (!ev.lengthComputable) return;
      const now = Date.now();
      if (now - lastEmitAt < 160 && ev.loaded < ev.total) return;
      lastEmitAt = now;

      const dt = (now - lastSampleAt) / 1000;
      if (dt >= 0.2 && ev.loaded > lastSampleLoaded) {
        const instSpeed = (ev.loaded - lastSampleLoaded) / dt;
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.65 + instSpeed * 0.35 : instSpeed;
        lastSampleAt = now;
        lastSampleLoaded = ev.loaded;
      }
      const overallSpeed = ev.loaded / Math.max(0.25, (now - startedAt) / 1000);
      const speedBps = smoothedSpeed > 0 ? smoothedSpeed : overallSpeed;
      const remaining = Math.max(0, (ev.total || file.size) - ev.loaded);
      const etaSec = speedBps > 0 ? Math.ceil(remaining / speedBps) : undefined;

      onProgress({
        msgId,
        phase: 'uploading',
        bytesDone: ev.loaded,
        totalBytes: ev.total || file.size,
        speedBps,
        etaSec,
      });
    };

    xhr.onload = () => {
      activeXhrs.delete(msgId);
      if (canceledIds.has(msgId)) {
        reject(new Error('canceled'));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`http_${xhr.status}`));
        return;
      }
      try {
        const json = JSON.parse(xhr.responseText) as { status: string; data?: { downloadPage?: string } };
        const link = json.data?.downloadPage;
        if (json.status === 'ok' && link && link.startsWith('https://')) {
          resolve(link);
        } else {
          reject(new Error('invalid_response'));
        }
      } catch {
        reject(new Error('parse_error'));
      }
    };

    xhr.onerror = () => {
      activeXhrs.delete(msgId);
      reject(new Error('network_error'));
    };

    xhr.onabort = () => {
      activeXhrs.delete(msgId);
      reject(new Error('canceled'));
    };

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

export async function uploadLargeFileToCloud(
  msgId: string,
  file: File,
  onProgress: (p: CloudUploadProgress) => void
): Promise<string> {
  canceledIds.delete(msgId);
  onProgress({
    msgId,
    phase: 'uploading',
    bytesDone: 0,
    totalBytes: file.size,
    speedBps: 0,
  });

  let servers: string[];
  try {
    servers = await resolveFastestServers();
  } catch (err) {
    onProgress({
      msgId,
      phase: 'error',
      bytesDone: 0,
      totalBytes: file.size,
      speedBps: 0,
      error: err instanceof Error ? err.message : 'server_list_failed',
    });
    throw err instanceof Error ? err : new Error('server_list_failed');
  }
  const candidates = servers.slice(0, 3);
  let lastErr: unknown = null;

  for (const serverName of candidates) {
    if (canceledIds.has(msgId)) {
      canceledIds.delete(msgId);
      throw new Error('canceled');
    }
    try {
      const downloadUrl = await uploadToServer(msgId, serverName, file, onProgress);
      // Promote winning server to front of cache so next video uses it immediately
      cachedServers = [serverName, ...cachedServers.filter((s) => s !== serverName)];
      cachedServersAt = Date.now();
      onProgress({
        msgId,
        phase: 'done',
        bytesDone: file.size,
        totalBytes: file.size,
        speedBps: 0,
        downloadUrl,
      });
      return downloadUrl;
    } catch (err) {
      lastErr = err;
      if (err instanceof Error && err.message === 'canceled') {
        canceledIds.delete(msgId);
        onProgress({
          msgId,
          phase: 'canceled',
          bytesDone: 0,
          totalBytes: file.size,
          speedBps: 0,
        });
        throw err;
      }
      // Drop failed server from front of cache
      cachedServers = cachedServers.filter((s) => s !== serverName);
    }
  }

  onProgress({
    msgId,
    phase: 'error',
    bytesDone: 0,
    totalBytes: file.size,
    speedBps: 0,
    error: lastErr instanceof Error ? lastErr.message : 'upload_failed',
  });
  throw lastErr instanceof Error ? lastErr : new Error('upload_failed');
}

export function cancelCloudUpload(msgId: string) {
  canceledIds.add(msgId);
  const xhr = activeXhrs.get(msgId);
  if (xhr) {
    try { xhr.abort(); } catch {}
    activeXhrs.delete(msgId);
  }
}
