export interface CloudUploadProgress {
  msgId: string;
  phase: 'uploading' | 'done' | 'error' | 'canceled';
  bytesDone: number;
  totalBytes: number;
  speedBps: number;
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

interface GofileUploadResponse {
  status: string;
  data?: {
    downloadPage?: string;
  };
}

const activeXhrs = new Map<string, XMLHttpRequest>();
const canceledIds = new Set<string>();

async function fetchGofileServers(): Promise<string[]> {
  const res = await fetch('https://api.gofile.io/servers');
  if (!res.ok) throw new Error('server_list_failed');
  const json = (await res.json()) as GofileServersResponse;
  if (json.status !== 'ok') throw new Error('server_list_invalid');
  const list = json.data?.servers || json.data?.serversAllZone || [];
  // Prefer EU servers first (lower latency from Middle East / Europe)
  const sorted = [...list].sort((a, b) => {
    const aEu = a.zone === 'eu' ? 0 : 1;
    const bEu = b.zone === 'eu' ? 0 : 1;
    return aEu - bEu;
  });
  const names = sorted.map((s) => s.name).filter(Boolean);
  if (!names.length) throw new Error('no_servers');
  return names;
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

    xhr.open('POST', `https://${serverName}.gofile.io/contents/uploadfile`, true);
    xhr.timeout = 0; // Allow multi-GB uploads on slower mobile networks

    xhr.upload.onprogress = (ev) => {
      if (canceledIds.has(msgId)) return;
      if (!ev.lengthComputable) return;
      const now = Date.now();
      if (now - lastEmitAt < 180 && ev.loaded < ev.total) return;
      lastEmitAt = now;
      const elapsedSec = Math.max(0.25, (now - startedAt) / 1000);
      onProgress({
        msgId,
        phase: 'uploading',
        bytesDone: ev.loaded,
        totalBytes: ev.total || file.size,
        speedBps: ev.loaded / elapsedSec,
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
        const json = JSON.parse(xhr.responseText) as GofileUploadResponse;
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

  const servers = await fetchGofileServers();
  const candidates = servers.slice(0, 2);
  let lastErr: unknown = null;

  for (const serverName of candidates) {
    if (canceledIds.has(msgId)) {
      canceledIds.delete(msgId);
      throw new Error('canceled');
    }
    try {
      const downloadUrl = await uploadToServer(msgId, serverName, file, onProgress);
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
