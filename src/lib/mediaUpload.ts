import { authFetch } from './firebase.ts';
import type { MediaAttachmentDTO } from '../shared/types.ts';

const blobUrlCache = new Map<string, string>();

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDurationMs(ms: number | null | undefined): string {
  const totalSec = Math.max(0, Math.round((ms ?? 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export async function compressImageIfNeeded(file: File): Promise<{
  blob: Blob;
  fileName: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  savedBytes: number;
}> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return {
      blob: file,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      width: null,
      height: null,
      savedBytes: 0,
    };
  }

  return new Promise((resolve) => {
    const img = new Image();
    const tempUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(tempUrl);
      const maxDim = 1600;
      let width = img.naturalWidth;
      let height = img.naturalHeight;

      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({
          blob: file,
          fileName: file.name,
          mimeType: file.type,
          width,
          height,
          savedBytes: 0,
        });
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const targetMime = file.type === 'image/png' && file.size < 350_000 ? 'image/png' : 'image/jpeg';
      canvas.toBlob(
        (compressed) => {
          if (!compressed || compressed.size >= file.size) {
            resolve({
              blob: file,
              fileName: file.name,
              mimeType: file.type,
              width,
              height,
              savedBytes: 0,
            });
          } else {
            const nextName =
              targetMime === 'image/jpeg'
                ? file.name.replace(/\.[^.]+$/, '.jpg')
                : file.name;
            resolve({
              blob: compressed,
              fileName: nextName,
              mimeType: targetMime,
              width,
              height,
              savedBytes: file.size - compressed.size,
            });
          }
        },
        targetMime,
        0.82,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      resolve({
        blob: file,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        width: null,
        height: null,
        savedBytes: 0,
      });
    };
    img.src = tempUrl;
  });
}

export async function uploadMediaResumable(input: {
  blob: Blob;
  fileName: string;
  mimeType: string;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  onProgress?: (percent: number) => void;
}): Promise<MediaAttachmentDTO> {
  const initRes = await authFetch('/api/media/init', {
    method: 'POST',
    body: JSON.stringify({
      fileName: input.fileName,
      mimeType: input.mimeType || 'application/octet-stream',
      byteSize: input.blob.size,
      width: input.width ?? null,
      height: input.height ?? null,
      durationMs: input.durationMs ?? null,
    }),
  });

  const initData = await initRes.json();
  if (!initRes.ok) {
    throw new Error(initData.error ?? 'Could not start upload.');
  }

  const uploadId: string = initData.uploadId;
  const chunkSize: number = initData.chunkSize || 262144;
  let offset = 0;

  while (offset < input.blob.size) {
    const slice = input.blob.slice(offset, Math.min(offset + chunkSize, input.blob.size));
    const buffer = await slice.arrayBuffer();

    let chunkOk = false;
    let attempts = 0;
    while (!chunkOk && attempts < 3) {
      attempts += 1;
      const chunkRes = await authFetch(`/api/media/${uploadId}/chunk`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Chunk-Offset': String(offset),
        },
        body: buffer,
      });

      if (chunkRes.ok) {
        const progressData = await chunkRes.json();
        offset = progressData.uploadedBytes;
        input.onProgress?.(Math.min(99, Math.round((offset / input.blob.size) * 100)));
        chunkOk = true;
      } else if (attempts < 3) {
        // Query server for resumable byte offset before retrying
        const statusRes = await authFetch(`/api/media/${uploadId}/status`);
        if (statusRes.ok) {
          const st = await statusRes.json();
          if (typeof st.uploadedBytes === 'number') {
            offset = st.uploadedBytes;
          }
        }
      } else {
        const err = await chunkRes.json().catch(() => ({}));
        throw new Error(err.error ?? 'Upload interrupted. Please try again.');
      }
    }
  }

  const completeRes = await authFetch(`/api/media/${uploadId}/complete`, {
    method: 'POST',
  });
  const completeData = await completeRes.json();
  if (!completeRes.ok) {
    throw new Error(completeData.error ?? 'Could not finalize upload.');
  }
  input.onProgress?.(100);
  return completeData.attachment;
}

export async function fetchAuthenticatedMediaUrl(apiUrl: string): Promise<string> {
  const cached = blobUrlCache.get(apiUrl);
  if (cached) return cached;

  const res = await authFetch(apiUrl);
  if (!res.ok) {
    throw new Error('Could not load media.');
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  blobUrlCache.set(apiUrl, objectUrl);
  return objectUrl;
}
