import {
  BackupBlobRecord,
  BackupEntityType,
  BackupStorageStats,
  BackupTrashRecord,
  BackupTriggerType,
  DeltaOp,
  DocumentRecord,
  EntityVersionRecord,
  FolderRecord,
  PortableBackupBundle,
  StickyNoteRecord,
  StudyWorkDraft,
  TaskRecord,
} from '../types/studyflow';
import { dbDelete, dbGet, dbGetAll, dbPut } from './localDb';
import { supabase } from './supabaseClient';

const FULL_CHECKPOINT_INTERVAL = 10;
const TRASH_RETENTION_DAYS = 30;

// ============================================================================
// 1. HASHING SHA-256 Y COMPRESIÓN NATIVA (GZIP)
// ============================================================================

export async function computeSha256(input: string | ArrayBuffer): Promise<string> {
  const bytes =
    typeof input === 'string'
      ? new TextEncoder().encode(input)
      : new Uint8Array(input);

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Fallback determinístico si crypto.subtle no está disponible
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}_${bytes.length}`;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function compressString(
  text: string
): Promise<{ compressedData: string; rawSize: number; storedSize: number }> {
  const rawBytes = new TextEncoder().encode(text);
  const rawSize = rawBytes.byteLength;

  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new Blob([rawBytes])
        .stream()
        .pipeThrough(new CompressionStream('gzip'));
      const compressedBuffer = await new Response(stream).arrayBuffer();
      const b64 = uint8ToBase64(new Uint8Array(compressedBuffer));
      const compressedData = `gz:${b64}`;
      return {
        compressedData,
        rawSize,
        storedSize: compressedData.length,
      };
    } catch {
      // Fallback si CompressionStream falla en algún entorno
    }
  }

  const plainB64 = `raw:${uint8ToBase64(rawBytes)}`;
  return {
    compressedData: plainB64,
    rawSize,
    storedSize: plainB64.length,
  };
}

export async function decompressString(compressedData: string): Promise<string> {
  if (compressedData.startsWith('gz:')) {
    const bytes = base64ToUint8(compressedData.slice(3));
    if (typeof DecompressionStream !== 'undefined') {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const stream = new Blob([copy])
        .stream()
        .pipeThrough(new DecompressionStream('gzip'));
      const decompressedBuffer = await new Response(stream).arrayBuffer();
      return new TextDecoder().decode(decompressedBuffer);
    }
    throw new Error('Este navegador no soporta DecompressionStream para descomprimir snapshots gzip.');
  }
  if (compressedData.startsWith('raw:')) {
    const bytes = base64ToUint8(compressedData.slice(4));
    return new TextDecoder().decode(bytes);
  }
  return compressedData;
}

// ============================================================================
// 2. MOTOR DE DELTAS INCREMENTALES POR LÍNEAS (LOSSLESS LCS DIFF)
// ============================================================================

export function computeLineDelta(oldText: string, newText: string): DeltaOp[] {
  if (oldText === newText) {
    const lines = oldText.split('\n');
    return [['=', lines.length]];
  }

  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const ops: DeltaOp[] = [];
  if (prefix > 0) {
    ops.push(['=', prefix]);
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  if (midOld.length === 0 && midNew.length > 0) {
    ops.push(['+', midNew]);
  } else if (midNew.length === 0 && midOld.length > 0) {
    ops.push(['-', midOld]);
  } else if (midOld.length > 0 && midNew.length > 0) {
    // Si la sección modificada es acotada, calculamos LCS exacto por línea
    if (midOld.length * midNew.length <= 160_000) {
      const m = midOld.length;
      const n = midNew.length;
      const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

      for (let i = m - 1; i >= 0; i--) {
        for (let j = n - 1; j >= 0; j--) {
          if (midOld[i] === midNew[j]) {
            dp[i][j] = dp[i + 1][j + 1] + 1;
          } else {
            dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
          }
        }
      }

      let i = 0;
      let j = 0;
      let eqCount = 0;
      let delBuf: string[] = [];
      let addBuf: string[] = [];

      const flushEdits = () => {
        if (delBuf.length > 0) {
          ops.push(['-', delBuf]);
          delBuf = [];
        }
        if (addBuf.length > 0) {
          ops.push(['+', addBuf]);
          addBuf = [];
        }
      };

      const flushEq = () => {
        if (eqCount > 0) {
          ops.push(['=', eqCount]);
          eqCount = 0;
        }
      };

      while (i < m && j < n) {
        if (midOld[i] === midNew[j]) {
          flushEdits();
          eqCount++;
          i++;
          j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
          flushEq();
          delBuf.push(midOld[i]);
          i++;
        } else {
          flushEq();
          addBuf.push(midNew[j]);
          j++;
        }
      }
      while (i < m) {
        flushEq();
        delBuf.push(midOld[i]);
        i++;
      }
      while (j < n) {
        flushEq();
        addBuf.push(midNew[j]);
        j++;
      }
      flushEq();
      flushEdits();
    } else {
      ops.push(['-', midOld]);
      ops.push(['+', midNew]);
    }
  }

  if (suffix > 0) {
    const lastOp = ops[ops.length - 1];
    if (lastOp && lastOp[0] === '=') {
      lastOp[1] += suffix;
    } else {
      ops.push(['=', suffix]);
    }
  }

  return ops;
}

export function applyLineDelta(baseText: string, ops: DeltaOp[]): string {
  const baseLines = baseText.split('\n');
  const out: string[] = [];
  let cursor = 0;

  for (const op of ops) {
    if (op[0] === '=') {
      const count = op[1];
      for (let i = 0; i < count; i++) {
        if (cursor < baseLines.length) {
          out.push(baseLines[cursor++]);
        }
      }
    } else if (op[0] === '-') {
      cursor += op[1].length;
    } else if (op[0] === '+') {
      for (const line of op[1]) {
        out.push(line);
      }
    }
  }

  return out.join('\n');
}

// ============================================================================
// 3. ALMACÉN DEDUPLICADO (CONTENT-ADDRESSABLE BLOBS)
// ============================================================================

async function storeBlobDeduplicated(
  text: string,
  mimeType: string,
  userId?: string | null
): Promise<{ hash: string; rawSize: number; storedSize: number }> {
  const hash = await computeSha256(text);
  const existing = await dbGet<BackupBlobRecord>('backup_blobs', hash).catch(() => undefined);

  if (existing) {
    const updated: BackupBlobRecord = {
      ...existing,
      refCount: (existing.refCount || 1) + 1,
    };
    await dbPut('backup_blobs', updated).catch(() => {});
    return {
      hash,
      rawSize: existing.rawSize,
      storedSize: 0, // 0 bytes adicionales porque el blob ya existía!
    };
  }

  const { compressedData, rawSize, storedSize } = await compressString(text);
  const record: BackupBlobRecord = {
    hash,
    compressedData,
    rawSize,
    storedSize,
    mimeType,
    createdAt: new Date().toISOString(),
    refCount: 1,
  };
  await dbPut('backup_blobs', record);

  if (userId && supabase) {
    void supabase
      .from('backup_blobs')
      .upsert(
        {
          user_id: userId,
          hash,
          compressed_data: compressedData,
          raw_size: rawSize,
          stored_size: storedSize,
          mime_type: mimeType,
          created_at: record.createdAt,
        },
        { onConflict: 'user_id,hash' }
      )
      .then(() => {}, () => {});
  }

  return { hash, rawSize, storedSize };
}

async function readBlobDecompressed(
  hash: string,
  userId?: string | null
): Promise<string | null> {
  const local = await dbGet<BackupBlobRecord>('backup_blobs', hash).catch(() => undefined);
  if (local) {
    return decompressString(local.compressedData);
  }

  if (userId && supabase) {
    const { data } = await supabase
      .from('backup_blobs')
      .select('compressed_data, raw_size, stored_size, mime_type, created_at')
      .eq('user_id', userId)
      .eq('hash', hash)
      .maybeSingle();

    if (data?.compressed_data) {
      await dbPut('backup_blobs', {
        hash,
        compressedData: data.compressed_data,
        rawSize: Number(data.raw_size || 0),
        storedSize: Number(data.stored_size || 0),
        mimeType: String(data.mime_type || 'text/plain'),
        createdAt: String(data.created_at || new Date().toISOString()),
        refCount: 1,
      }).catch(() => {});
      return decompressString(data.compressed_data);
    }
  }

  return null;
}

// ============================================================================
// 4. VERSIONAMIENTO INCREMENTAL Y PODA INTELIGENTE (THINNING)
// ============================================================================

function serializeEntityForVersion(
  entityType: BackupEntityType,
  entity: StudyWorkDraft | StickyNoteRecord | DocumentRecord | FolderRecord
): { payloadStr: string; title: string; metadata: Record<string, unknown>; rawBytes: number } {
  if (entityType === 'work') {
    const w = entity as StudyWorkDraft;
    const payload = {
      title: w.title,
      contentHtml: w.contentHtml,
      contentText: w.contentText || '',
      wordCount: w.wordCount,
      targetWordCount: w.targetWordCount ?? null,
      tags: w.tags || [],
      paperSize: w.paperSize || 'letter',
      folderId: w.folderId ?? null,
      linkedDocId: w.linkedDocId ?? null,
    };
    const payloadStr = JSON.stringify(payload);
    return {
      payloadStr,
      title: w.title || 'Trabajo sin título',
      metadata: { wordCount: w.wordCount, folderId: w.folderId ?? null },
      rawBytes: new TextEncoder().encode(payloadStr).byteLength,
    };
  }

  if (entityType === 'note') {
    const n = entity as StickyNoteRecord;
    const payloadStr = JSON.stringify(n);
    return {
      payloadStr,
      title: (n.content || '').slice(0, 60) || 'Nota',
      metadata: { zone: n.zone, docId: n.docId, page: n.page },
      rawBytes: new TextEncoder().encode(payloadStr).byteLength,
    };
  }

  if (entityType === 'document') {
    const d = entity as DocumentRecord;
    const metaOnly = {
      id: d.id,
      folderId: d.folderId,
      name: d.name,
      fileType: d.fileType,
      size: d.size,
      pageCount: d.pageCount,
      currentPage: d.currentPage,
      uploadDate: d.uploadDate,
      storagePath: d.storagePath || null,
      deadline: d.deadline || null,
    };
    const payloadStr = JSON.stringify(metaOnly);
    return {
      payloadStr,
      title: d.name,
      metadata: {
        fileType: d.fileType,
        size: d.size,
        storagePath: d.storagePath || null,
        folderId: d.folderId,
      },
      rawBytes: Math.max(d.size || 0, new TextEncoder().encode(payloadStr).byteLength),
    };
  }

  const f = entity as FolderRecord;
  const payloadStr = JSON.stringify(f);
  return {
    payloadStr,
    title: f.name,
    metadata: { color: f.color },
    rawBytes: new TextEncoder().encode(payloadStr).byteLength,
  };
}

export async function listEntityVersions(
  entityType?: BackupEntityType,
  entityId?: string
): Promise<EntityVersionRecord[]> {
  const all = await dbGetAll<EntityVersionRecord>('entity_versions').catch(() => []);
  return all
    .filter((v) => {
      if (entityType && v.entityType !== entityType) return false;
      if (entityId && v.entityId !== entityId) return false;
      return true;
    })
    .sort((a, b) => b.versionNumber - a.versionNumber || b.createdAt.localeCompare(a.createdAt));
}

export async function recordEntityVersion(params: {
  entityType: BackupEntityType;
  entity: StudyWorkDraft | StickyNoteRecord | DocumentRecord | FolderRecord;
  trigger?: BackupTriggerType;
  userId?: string | null;
}): Promise<EntityVersionRecord | null> {
  const { entityType, entity, trigger = 'auto', userId } = params;
  const { payloadStr, title, metadata, rawBytes } = serializeEntityForVersion(entityType, entity);
  const contentHash = await computeSha256(payloadStr);

  const existingVersions = await listEntityVersions(entityType, entity.id);
  const latest = existingVersions[0];

  // Deduplicación: si el contenido exacto no cambió, no guardamos copia redundante
  if (latest && latest.contentHash === contentHash && trigger === 'auto') {
    return latest;
  }

  const nextVersionNumber = latest ? latest.versionNumber + 1 : 1;
  const versionId = `ver_${entityType}_${entity.id}_${nextVersionNumber}_${Date.now()}`;
  const now = new Date().toISOString();

  let record: EntityVersionRecord;

  if (entityType === 'document') {
    // Para documentos binarios (PDF/DOCX/PPTX) nunca duplicamos el archivo 20 veces:
    // guardamos solo una referencia ligera al storagePath/blobHash.
    const metaBytes = new TextEncoder().encode(payloadStr).byteLength;
    record = {
      id: versionId,
      entityType,
      entityId: entity.id,
      entityTitle: title,
      versionNumber: nextVersionNumber,
      storageMode: 'blob_ref',
      blobHash: contentHash,
      baseVersionId: null,
      deltaOps: null,
      rawSize: rawBytes,
      storedSize: metaBytes,
      contentHash,
      metadata: { ...metadata, snapshotPayload: payloadStr },
      trigger,
      createdAt: now,
    };
  } else {
    // Para redacciones y notas: checkpoint comprimido cada FULL_CHECKPOINT_INTERVAL, y deltas en el medio
    const shouldMakeFullCheckpoint =
      !latest ||
      nextVersionNumber % FULL_CHECKPOINT_INTERVAL === 1 ||
      trigger === 'manual' ||
      trigger === 'pre_delete';

    let savedAsDelta = false;
    let deltaOps: DeltaOp[] | null = null;

    if (!shouldMakeFullCheckpoint && latest) {
      try {
        const prevRecon = await reconstructEntityVersion(latest.id, userId);
        if (prevRecon && typeof prevRecon.rawText === 'string') {
          const candidateDelta = computeLineDelta(prevRecon.rawText, payloadStr);
          const deltaBytes = new TextEncoder().encode(JSON.stringify(candidateDelta)).byteLength;
          // Solo guardamos como delta si realmente ahorra espacio frente a un snapshot comprimido
          if (deltaBytes < rawBytes * 0.65) {
            deltaOps = candidateDelta;
            savedAsDelta = true;
          }
        }
      } catch {
        savedAsDelta = false;
      }
    }

    if (savedAsDelta && deltaOps && latest) {
      const deltaSize = new TextEncoder().encode(JSON.stringify(deltaOps)).byteLength;
      record = {
        id: versionId,
        entityType,
        entityId: entity.id,
        entityTitle: title,
        versionNumber: nextVersionNumber,
        storageMode: 'delta',
        blobHash: null,
        baseVersionId: latest.id,
        deltaOps,
        rawSize: rawBytes,
        storedSize: deltaSize,
        contentHash,
        metadata,
        trigger,
        createdAt: now,
      };
    } else {
      const blob = await storeBlobDeduplicated(payloadStr, 'application/json', userId);
      record = {
        id: versionId,
        entityType,
        entityId: entity.id,
        entityTitle: title,
        versionNumber: nextVersionNumber,
        storageMode: 'full',
        blobHash: blob.hash,
        baseVersionId: null,
        deltaOps: null,
        rawSize: rawBytes,
        storedSize: blob.storedSize,
        contentHash,
        metadata,
        trigger,
        createdAt: now,
      };
    }
  }

  await dbPut('entity_versions', record);

  // Poda inteligente para no acumular cientos de autoguardados antiguos
  void pruneOldAutoVersions(entityType, entity.id).catch(() => {});

  if (userId && supabase) {
    void supabase
      .from('entity_versions')
      .upsert(
        {
          id: record.id,
          user_id: userId,
          entity_type: record.entityType,
          entity_id: record.entityId,
          entity_title: record.entityTitle,
          version_number: record.versionNumber,
          storage_mode: record.storageMode,
          blob_hash: record.blobHash,
          base_version_id: record.baseVersionId,
          delta_ops: record.deltaOps,
          raw_size: record.rawSize,
          stored_size: record.storedSize,
          content_hash: record.contentHash,
          metadata: record.metadata,
          trigger_type: record.trigger,
          created_at: record.createdAt,
        },
        { onConflict: 'id' }
      )
      .then(() => {}, () => {});
  }

  return record;
}

export async function reconstructEntityVersion(
  versionId: string,
  userId?: string | null
): Promise<{
  version: EntityVersionRecord;
  rawText: string;
  parsed: Record<string, unknown>;
  verified: boolean;
}> {
  const target = await dbGet<EntityVersionRecord>('entity_versions', versionId);
  if (!target) {
    throw new Error('No se encontró la versión solicitada en el historial.');
  }

  if (target.storageMode === 'blob_ref') {
    const rawText = String(target.metadata?.snapshotPayload || '{}');
    const hash = await computeSha256(rawText);
    return {
      version: target,
      rawText,
      parsed: JSON.parse(rawText),
      verified: hash === target.contentHash,
    };
  }

  if (target.storageMode === 'full' && target.blobHash) {
    const rawText = await readBlobDecompressed(target.blobHash, userId);
    if (rawText === null) {
      throw new Error('No se pudo recuperar el snapshot comprimido de esta versión.');
    }
    const hash = await computeSha256(rawText);
    return {
      version: target,
      rawText,
      parsed: JSON.parse(rawText),
      verified: hash === target.contentHash,
    };
  }

  // Reconstrucción en cadena desde el checkpoint 'full' anterior aplicando los deltas
  const chain = (await listEntityVersions(target.entityType, target.entityId)).sort(
    (a, b) => a.versionNumber - b.versionNumber
  );

  const targetIdx = chain.findIndex((v) => v.id === target.id);
  if (targetIdx === -1) {
    throw new Error('Cadena de versiones incompleta.');
  }

  let baseIdx = targetIdx;
  while (baseIdx >= 0 && chain[baseIdx].storageMode !== 'full') {
    baseIdx--;
  }

  if (baseIdx < 0 || !chain[baseIdx].blobHash) {
    throw new Error('No se encontró un punto de control base para reconstruir el delta.');
  }

  let currentText = await readBlobDecompressed(chain[baseIdx].blobHash!, userId);
  if (currentText === null) {
    throw new Error('Falta el blob base de la cadena de versiones.');
  }

  for (let i = baseIdx + 1; i <= targetIdx; i++) {
    const step = chain[i];
    if (step.storageMode === 'full' && step.blobHash) {
      const fullTxt = await readBlobDecompressed(step.blobHash, userId);
      if (fullTxt !== null) currentText = fullTxt;
    } else if (step.storageMode === 'delta' && step.deltaOps) {
      currentText = applyLineDelta(currentText, step.deltaOps);
    }
  }

  const hash = await computeSha256(currentText);
  return {
    version: target,
    rawText: currentText,
    parsed: JSON.parse(currentText),
    verified: hash === target.contentHash,
  };
}

/**
 * Poda inteligente: conserva versiones manuales y checkpoints 'full' referenciados por deltas,
 * y compacta autoguardados antiguos (1/día entre 24h y 7d, 1/semana > 7d).
 */
async function pruneOldAutoVersions(
  entityType: BackupEntityType,
  entityId: string
): Promise<void> {
  const versions = (await listEntityVersions(entityType, entityId)).sort(
    (a, b) => a.versionNumber - b.versionNumber
  );
  if (versions.length <= 15) return;

  const now = Date.now();
  const ONE_DAY = 24 * 60 * 60 * 1000;
  const SEVEN_DAYS = 7 * ONE_DAY;

  // Identificar qué versiones 'full' son base de algún delta existente
  const protectedIds = new Set<string>();
  for (let i = 0; i < versions.length; i++) {
    const v = versions[i];
    if (v.storageMode === 'delta') {
      // Proteger hacia atrás hasta el 'full' anterior
      for (let j = i - 1; j >= 0; j--) {
        protectedIds.add(versions[j].id);
        if (versions[j].storageMode === 'full') break;
      }
    }
  }

  const seenDayBuckets = new Set<string>();
  const seenWeekBuckets = new Set<string>();

  for (let i = versions.length - 1; i >= 0; i--) {
    const v = versions[i];
    if (v.trigger !== 'auto') continue;
    if (protectedIds.has(v.id)) continue;
    if (i >= versions.length - 5) continue; // Siempre mantener las 5 más recientes

    const age = now - new Date(v.createdAt).getTime();
    if (age <= ONE_DAY) continue;

    const date = new Date(v.createdAt);
    if (age <= SEVEN_DAYS) {
      const dayKey = `${date.getUTCFullYear()}-${date.getUTCMonth()}-${date.getUTCDate()}`;
      if (seenDayBuckets.has(dayKey)) {
        await dbDelete('entity_versions', v.id).catch(() => {});
      } else {
        seenDayBuckets.add(dayKey);
      }
    } else {
      const weekNum = Math.floor(date.getTime() / SEVEN_DAYS);
      const weekKey = `w_${weekNum}`;
      if (seenWeekBuckets.has(weekKey)) {
        await dbDelete('entity_versions', v.id).catch(() => {});
      } else {
        seenWeekBuckets.add(weekKey);
      }
    }
  }
}

// ============================================================================
// 5. PAPELERA DE RECICLAJE (SOFT-DELETE CON RECUPERACIÓN 30 DÍAS)
// ============================================================================

export async function moveToTrash(params: {
  entityType: BackupEntityType;
  entityId: string;
  title: string;
  payload: Record<string, unknown>;
  rawSize?: number;
  userId?: string | null;
}): Promise<BackupTrashRecord> {
  const now = new Date();
  const expires = new Date(now.getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const payloadStr = JSON.stringify(params.payload);
  const rawSize = params.rawSize ?? new TextEncoder().encode(payloadStr).byteLength;

  const trashRecord: BackupTrashRecord = {
    id: `trash_${params.entityType}_${params.entityId}_${Date.now()}`,
    entityType: params.entityType,
    entityId: params.entityId,
    title: params.title,
    payload: params.payload,
    blobHash: null,
    rawSize,
    deletedAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  };

  await dbPut('backup_trash', trashRecord);

  if (params.userId && supabase) {
    void supabase
      .from('backup_trash')
      .upsert(
        {
          id: trashRecord.id,
          user_id: params.userId,
          entity_type: trashRecord.entityType,
          entity_id: trashRecord.entityId,
          title: trashRecord.title,
          payload: trashRecord.payload,
          blob_hash: trashRecord.blobHash,
          raw_size: trashRecord.rawSize,
          deleted_at: trashRecord.deletedAt,
          expires_at: trashRecord.expiresAt,
        },
        { onConflict: 'id' }
      )
      .then(() => {}, () => {});
  }

  return trashRecord;
}

export async function listTrashItems(): Promise<BackupTrashRecord[]> {
  const all = await dbGetAll<BackupTrashRecord>('backup_trash').catch(() => []);
  const nowMs = Date.now();
  const active: BackupTrashRecord[] = [];
  for (const item of all) {
    if (new Date(item.expiresAt).getTime() <= nowMs) {
      void dbDelete('backup_trash', item.id).catch(() => {});
    } else {
      active.push(item);
    }
  }
  return active.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export async function removeTrashItem(trashId: string, userId?: string | null): Promise<void> {
  await dbDelete('backup_trash', trashId);
  if (userId && supabase) {
    void supabase
      .from('backup_trash')
      .delete()
      .eq('id', trashId)
      .eq('user_id', userId)
      .then(() => {}, () => {});
  }
}

// ============================================================================
// 6. TELEMETRÍA DE AHORRO Y RESPALDO PORTÁTIL (.sfbackup.json)
// ============================================================================

export async function getBackupStorageStats(): Promise<BackupStorageStats> {
  const [versions, blobs, trash] = await Promise.all([
    dbGetAll<EntityVersionRecord>('entity_versions').catch(() => []),
    dbGetAll<BackupBlobRecord>('backup_blobs').catch(() => []),
    listTrashItems(),
  ]);

  const rawTotalBytes = versions.reduce((acc, v) => acc + (v.rawSize || 0), 0);
  // El almacenamiento real en disco es: suma de blobs únicos + suma de deltas/metadatos
  const blobsBytes = blobs.reduce((acc, b) => acc + (b.storedSize || 0), 0);
  const deltaAndRefBytes = versions
    .filter((v) => v.storageMode !== 'full')
    .reduce((acc, v) => acc + (v.storedSize || 0), 0);
  const storedTotalBytes = blobsBytes + deltaAndRefBytes;

  const savedBytes = Math.max(0, rawTotalBytes - storedTotalBytes);
  const savingsPercent =
    rawTotalBytes > 0 ? Math.round((savedBytes / rawTotalBytes) * 100) : 0;

  const sorted = [...versions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    totalVersions: versions.length,
    uniqueBlobs: blobs.length,
    rawTotalBytes,
    storedTotalBytes,
    savedBytes,
    savingsPercent,
    trashCount: trash.length,
    lastBackupAt: sorted[0]?.createdAt || null,
  };
}

export async function exportPortableBackup(snapshot: {
  folders: FolderRecord[];
  works: StudyWorkDraft[];
  notes: StickyNoteRecord[];
  tasks: TaskRecord[];
  documents: DocumentRecord[];
}): Promise<PortableBackupBundle> {
  const stats = await getBackupStorageStats();
  const blobsMap: PortableBackupBundle['blobs'] = {};

  // Deduplicar trabajos y notas en el paquete portátil usando compresión gzip
  for (const w of snapshot.works) {
    const raw = JSON.stringify(w);
    const hash = await computeSha256(raw);
    if (!blobsMap[hash]) {
      const comp = await compressString(raw);
      blobsMap[hash] = {
        compressedData: comp.compressedData,
        rawSize: comp.rawSize,
        mimeType: 'application/json',
      };
    }
  }

  const corePayload = {
    folders: snapshot.folders,
    works: snapshot.works,
    notes: snapshot.notes,
    tasks: snapshot.tasks,
    documentsMeta: snapshot.documents.map(({ data: _data, ...rest }) => rest),
  };

  const integrityHash = await computeSha256(JSON.stringify(corePayload));

  return {
    format: 'studyflow-backup-v1',
    exportedAt: new Date().toISOString(),
    integrityHash,
    stats,
    ...corePayload,
    blobs: blobsMap,
  };
}

export async function validatePortableBackup(
  rawJson: string
): Promise<{ valid: boolean; bundle: PortableBackupBundle; error?: string }> {
  const parsed = JSON.parse(rawJson) as PortableBackupBundle;
  if (!parsed || parsed.format !== 'studyflow-backup-v1') {
    return {
      valid: false,
      bundle: parsed,
      error: 'El archivo no corresponde a un respaldo válido de StudyFlow (.sfbackup.json).',
    };
  }

  const corePayload = {
    folders: parsed.folders || [],
    works: parsed.works || [],
    notes: parsed.notes || [],
    tasks: parsed.tasks || [],
    documentsMeta: parsed.documentsMeta || [],
  };
  const computed = await computeSha256(JSON.stringify(corePayload));
  if (computed !== parsed.integrityHash) {
    return {
      valid: false,
      bundle: parsed,
      error: 'La firma de integridad SHA-256 no coincide (archivo alterado o corrupto).',
    };
  }

  return { valid: true, bundle: parsed };
}
