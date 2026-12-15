import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { and, eq, gt } from 'drizzle-orm';
import { db } from './index.ts';
import { channelPosts, mediaAttachments, messages, statusStories } from './schema.ts';
import { isConversationMember } from './queries.ts';
import type { MediaAttachmentDTO } from '../shared/types.ts';

export const UPLOAD_ROOT = path.resolve(
  process.env['UPLOAD_DIR']?.trim() || path.join(process.cwd(), '.pulse-uploads'),
);
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB max per attachment
export const CHUNK_SIZE_BYTES = 256 * 1024; // 256 KB resumable chunks

const ALLOWED_MIME_PREFIXES = ['image/', 'video/', 'audio/'];
const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/zip',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/octet-stream',
]);

export function isAllowedMimeType(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().split(';')[0].trim();
  if (ALLOWED_MIME_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return normalized !== 'image/svg+xml'; // Block raw SVG uploads to avoid active content risks
  }
  return ALLOWED_DOCUMENT_MIMES.has(normalized);
}

function resolveConfinedPath(storageKey: string): string {
  // Strictly allow only safe hex/uuid storage filenames inside UPLOAD_ROOT
  const cleanKey = path.basename(storageKey);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(cleanKey)) {
    throw new Error('Invalid storage key.');
  }
  const resolved = path.resolve(UPLOAD_ROOT, cleanKey);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new Error('Path traversal blocked.');
  }
  return resolved;
}

async function ensureUploadDir(): Promise<void> {
  await fsp.mkdir(UPLOAD_ROOT, { recursive: true });
}

export function mapAttachmentRow(row: typeof mediaAttachments.$inferSelect): MediaAttachmentDTO {
  return {
    id: row.id,
    uploadId: row.uploadId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    width: row.width ?? null,
    height: row.height ?? null,
    durationMs: row.durationMs ?? null,
    status: row.status,
    url: `/api/media/${row.uploadId}/content`,
  };
}

export async function initResumableUpload(input: {
  uploaderId: number;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
}): Promise<{ uploadId: string; chunkSize: number; attachment: MediaAttachmentDTO }> {
  try {
    if (!isAllowedMimeType(input.mimeType)) {
      throw new Error('Unsupported file type.');
    }
    if (input.byteSize <= 0 || input.byteSize > MAX_MEDIA_BYTES) {
      throw new Error('File must be between 1 byte and 25 MB.');
    }

    await ensureUploadDir();
    const uploadId = crypto.randomUUID();
    const storageKey = crypto.randomUUID().replace(/-/g, '');
    const safeFileName = input.fileName.replace(/[^\w.\-\s()]/g, '_').slice(0, 120) || 'attachment';

    const filePath = resolveConfinedPath(storageKey);
    await fsp.writeFile(filePath, Buffer.alloc(0));

    const [row] = await db
      .insert(mediaAttachments)
      .values({
        uploadId,
        uploaderId: input.uploaderId,
        fileName: safeFileName,
        mimeType: input.mimeType.split(';')[0].trim().toLowerCase(),
        byteSize: input.byteSize,
        uploadedBytes: 0,
        width: input.width ?? null,
        height: input.height ?? null,
        durationMs: input.durationMs ?? null,
        storageKey,
        status: 'uploading',
      })
      .returning();

    return {
      uploadId,
      chunkSize: CHUNK_SIZE_BYTES,
      attachment: mapAttachmentRow(row),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Unsupported') || error.message.includes('25 MB'))
    ) {
      throw error;
    }
    console.error('Failed to initialize resumable upload:', error);
    throw new Error('Could not initialize media upload.', { cause: error });
  }
}

export async function getUploadStatus(uploadId: string, uploaderId: number) {
  try {
    const rows = await db
      .select()
      .from(mediaAttachments)
      .where(
        and(eq(mediaAttachments.uploadId, uploadId), eq(mediaAttachments.uploaderId, uploaderId)),
      )
      .limit(1);
    if (rows.length === 0) return null;
    const row = rows[0];
    return {
      uploadId: row.uploadId,
      uploadedBytes: row.uploadedBytes,
      byteSize: row.byteSize,
      status: row.status,
      attachment: mapAttachmentRow(row),
    };
  } catch (error) {
    console.error('Failed to read upload status:', error);
    throw new Error('Could not check upload progress.', { cause: error });
  }
}

export async function writeUploadChunk(input: {
  uploadId: string;
  uploaderId: number;
  offset: number;
  chunk: Buffer;
}): Promise<{ uploadedBytes: number; byteSize: number }> {
  try {
    const rows = await db
      .select()
      .from(mediaAttachments)
      .where(
        and(
          eq(mediaAttachments.uploadId, input.uploadId),
          eq(mediaAttachments.uploaderId, input.uploaderId),
        ),
      )
      .limit(1);

    if (rows.length === 0) throw new Error('Upload session not found.');
    const row = rows[0];
    if (row.status === 'ready') {
      return { uploadedBytes: row.byteSize, byteSize: row.byteSize };
    }
    if (input.offset < 0 || input.offset + input.chunk.length > row.byteSize) {
      throw new Error('Chunk exceeds declared file size.');
    }

    await ensureUploadDir();
    const filePath = resolveConfinedPath(row.storageKey);
    const handle = await fsp.open(filePath, 'r+').catch(async () => fsp.open(filePath, 'w+'));
    try {
      await handle.write(input.chunk, 0, input.chunk.length, input.offset);
    } finally {
      await handle.close();
    }

    const nextUploaded = Math.max(row.uploadedBytes, input.offset + input.chunk.length);
    await db
      .update(mediaAttachments)
      .set({ uploadedBytes: nextUploaded })
      .where(eq(mediaAttachments.id, row.id));

    return { uploadedBytes: nextUploaded, byteSize: row.byteSize };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('not found') || error.message.includes('exceeds'))
    ) {
      throw error;
    }
    console.error('Failed to write upload chunk:', error);
    throw new Error('Failed to save upload chunk.', { cause: error });
  }
}

export async function completeResumableUpload(
  uploadId: string,
  uploaderId: number,
): Promise<MediaAttachmentDTO> {
  try {
    const rows = await db
      .select()
      .from(mediaAttachments)
      .where(
        and(eq(mediaAttachments.uploadId, uploadId), eq(mediaAttachments.uploaderId, uploaderId)),
      )
      .limit(1);

    if (rows.length === 0) throw new Error('Upload session not found.');
    const row = rows[0];
    const filePath = resolveConfinedPath(row.storageKey);
    const stat = await fsp.stat(filePath);

    if (stat.size < row.byteSize) {
      throw new Error('Upload is incomplete. Resume remaining chunks first.');
    }

    const [updated] = await db
      .update(mediaAttachments)
      .set({ status: 'ready', uploadedBytes: stat.size })
      .where(eq(mediaAttachments.id, row.id))
      .returning();

    return mapAttachmentRow(updated);
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('not found') || error.message.includes('incomplete'))
    ) {
      throw error;
    }
    console.error('Failed to complete upload:', error);
    throw new Error('Could not finalize upload.', { cause: error });
  }
}

export async function attachUploadToMessage(
  uploadId: string,
  uploaderId: number,
  messageId: number,
): Promise<void> {
  try {
    await db
      .update(mediaAttachments)
      .set({ messageId })
      .where(
        and(
          eq(mediaAttachments.uploadId, uploadId),
          eq(mediaAttachments.uploaderId, uploaderId),
        ),
      );
  } catch (error) {
    console.error('Failed to link media attachment to message:', error);
  }
}

export async function getAuthorizedMediaStream(
  uploadId: string,
  viewerUserId: number,
): Promise<{
  openStream: (range?: { start: number; end: number }) => fs.ReadStream;
  mimeType: string;
  fileName: string;
  byteSize: number;
  etag: string;
} | null> {
  try {
    const rows = await db
      .select()
      .from(mediaAttachments)
      .where(eq(mediaAttachments.uploadId, uploadId))
      .limit(1);

    if (rows.length === 0) return null;
    const row = rows[0];

    let authorized = row.uploaderId === viewerUserId;
    if (!authorized && row.messageId) {
      const msgRows = await db
        .select({ conversationId: messages.conversationId })
        .from(messages)
        .where(eq(messages.id, row.messageId))
        .limit(1);
      if (msgRows.length > 0) {
        authorized = await isConversationMember(msgRows[0].conversationId, viewerUserId);
      }
    }
    if (!authorized && !row.messageId) {
      // Allow authenticated viewing of active (non-expired) status story media
      const activeStory = await db
        .select({ id: statusStories.id })
        .from(statusStories)
        .where(
          and(
            eq(statusStories.mediaUploadId, uploadId),
            gt(statusStories.expiresAt, new Date()),
          ),
        )
        .limit(1);
      if (activeStory.length > 0) {
        authorized = true;
      } else {
        // Allow authenticated viewing of public broadcast channel post media
        const chanPost = await db
          .select({ id: channelPosts.id })
          .from(channelPosts)
          .where(eq(channelPosts.mediaUploadId, uploadId))
          .limit(1);
        if (chanPost.length > 0) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      throw new Error('Forbidden');
    }

    const filePath = resolveConfinedPath(row.storageKey);
    const stat = await fsp.stat(filePath);
    const etag = `"pulse-${row.uploadId}-${stat.size}"`;
    return {
      openStream: (range) =>
        range
          ? fs.createReadStream(filePath, { start: range.start, end: range.end })
          : fs.createReadStream(filePath),
      mimeType: row.mimeType,
      fileName: row.fileName,
      byteSize: stat.size,
      etag,
    };
  } catch (error) {
    if (error instanceof Error && error.message === 'Forbidden') throw error;
    console.error('Failed to open media stream:', error);
    return null;
  }
}
