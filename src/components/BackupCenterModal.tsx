import React, { useEffect, useRef, useState } from 'react';
import {
  ArchiveRestore,
  CheckCircle2,
  Download,
  FileText,
  HardDrive,
  History,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BackupEntityType,
  BackupStorageStats,
  BackupTrashRecord,
  DocumentRecord,
  EntityVersionRecord,
  FolderRecord,
  PortableBackupBundle,
  StickyNoteRecord,
  StudyWorkDraft,
  TaskRecord,
} from '../types/studyflow';
import {
  exportPortableBackup,
  getBackupStorageStats,
  listEntityVersions,
  listTrashItems,
  reconstructEntityVersion,
  recordEntityVersion,
  removeTrashItem,
  validatePortableBackup,
} from '../lib/backupEngine';
import { formatFileSize } from '../lib/documentUtils';

interface BackupCenterModalProps {
  open: boolean;
  onClose: () => void;
  initialEntityFilter?: { type: BackupEntityType; id: string; title?: string } | null;
  userId?: string | null;
  works: StudyWorkDraft[];
  documents: DocumentRecord[];
  notes: StickyNoteRecord[];
  folders: FolderRecord[];
  tasks: TaskRecord[];
  onRestoreWorkVersion: (workId: string, restored: Partial<StudyWorkDraft>) => Promise<void>;
  onRestoreNoteVersion: (noteId: string, restored: Partial<StickyNoteRecord>) => Promise<void>;
  onRestoreFromTrash: (item: BackupTrashRecord) => Promise<void>;
  onImportPortableBundle: (bundle: PortableBackupBundle) => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const BackupCenterModal: React.FC<BackupCenterModalProps> = ({
  open,
  onClose,
  initialEntityFilter = null,
  userId,
  works,
  documents,
  notes,
  folders,
  tasks,
  onRestoreWorkVersion,
  onRestoreNoteVersion,
  onRestoreFromTrash,
  onImportPortableBundle,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'versions' | 'trash' | 'portable'>('versions');
  const [typeFilter, setTypeFilter] = useState<BackupEntityType | 'all'>('all');
  const [entityIdFilter, setEntityIdFilter] = useState<string | null>(null);
  const [versions, setVersions] = useState<EntityVersionRecord[]>([]);
  const [trash, setTrash] = useState<BackupTrashRecord[]>([]);
  const [stats, setStats] = useState<BackupStorageStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [vList, tList, s] = await Promise.all([
        listEntityVersions(
          typeFilter === 'all' ? undefined : typeFilter,
          entityIdFilter || undefined
        ),
        listTrashItems(),
        getBackupStorageStats(),
      ]);
      setVersions(vList);
      setTrash(tList);
      setStats(s);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      if (initialEntityFilter) {
        setTypeFilter(initialEntityFilter.type);
        setEntityIdFilter(initialEntityFilter.id);
        setActiveTab('versions');
      } else {
        setTypeFilter('all');
        setEntityIdFilter(null);
      }
    }
  }, [open, initialEntityFilter?.type, initialEntityFilter?.id]);

  useEffect(() => {
    if (open) {
      void loadAll();
    }
  }, [open, typeFilter, entityIdFilter]);

  if (!open) return null;

  const handleRestoreVersion = async (v: EntityVersionRecord) => {
    setBusyId(v.id);
    try {
      const recon = await reconstructEntityVersion(v.id, userId);
      if (!recon.verified) {
        onNotify(
          'Advertencia: el hash SHA-256 de esta versión no coincide exactamente, revisa el contenido restaurado.',
          'warning'
        );
      }
      if (v.entityType === 'work') {
        await onRestoreWorkVersion(v.entityId, recon.parsed as Partial<StudyWorkDraft>);
        onNotify(`Redacción "${v.entityTitle}" restaurada a v${v.versionNumber}`, 'success');
      } else if (v.entityType === 'note') {
        await onRestoreNoteVersion(v.entityId, recon.parsed as Partial<StickyNoteRecord>);
        onNotify(`Nota restaurada a v${v.versionNumber}`, 'success');
      } else {
        onNotify('Metadatos de versión verificados correctamente.', 'info');
      }
      await loadAll();
    } catch (err: any) {
      onNotify(err?.message || 'No se pudo reconstruir la versión.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateManualSnapshot = async () => {
    setBusyId('manual_all');
    try {
      let count = 0;
      for (const w of works) {
        await recordEntityVersion({
          entityType: 'work',
          entity: w,
          trigger: 'manual',
          userId,
        });
        count++;
      }
      for (const d of documents) {
        await recordEntityVersion({
          entityType: 'document',
          entity: d,
          trigger: 'manual',
          userId,
        });
        count++;
      }
      for (const n of notes) {
        await recordEntityVersion({
          entityType: 'note',
          entity: n,
          trigger: 'manual',
          userId,
        });
        count++;
      }
      onNotify(
        `Checkpoint deduplicado completado (${count} elementos verificados).`,
        'success'
      );
      await loadAll();
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadPortable = async () => {
    setBusyId('export_bundle');
    try {
      const bundle = await exportPortableBackup({
        folders,
        works,
        notes,
        tasks,
        documents,
      });
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `studyflow-backup-${new Date().toISOString().slice(0, 10)}.sfbackup.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Respaldo portátil .sfbackup.json descargado con firma SHA-256.', 'success');
    } finally {
      setBusyId(null);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyId('import_bundle');
    try {
      const text = await file.text();
      const check = await validatePortableBackup(text);
      if (!check.valid) {
        onNotify(check.error || 'Archivo de respaldo inválido', 'error');
        return;
      }
      await onImportPortableBundle(check.bundle);
      onNotify('Respaldo portátil verificado y restaurado exitosamente.', 'success');
      await loadAll();
    } catch (err: any) {
      onNotify(err?.message || 'Error al importar el respaldo.', 'error');
    } finally {
      setBusyId(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm fade-in">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col text-xs">
        {/* Cabecera */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-300">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                Centro de Respaldo, Versiones y Papelera
              </h3>
              <p className="text-[11px] text-slate-400">
                Deltas incrementales + compresión Gzip + deduplicación SHA-256 (sin copias 20x)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Métricas de eficiencia */}
        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-[10px] text-slate-400">Versiones Guardadas</div>
              <div className="text-base font-bold text-white mt-0.5">
                {stats.totalVersions}
              </div>
              <div className="text-[10px] text-indigo-300">
                {stats.uniqueBlobs} bloques únicos
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-[10px] text-slate-400">Sin Deduplicación</div>
              <div className="text-base font-bold text-slate-300 mt-0.5">
                {formatFileSize(stats.rawTotalBytes)}
              </div>
              <div className="text-[10px] text-slate-500">Tamaño bruto histórico</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-950/80 border border-emerald-500/30">
              <div className="text-[10px] text-emerald-300">Espacio Real Usado</div>
              <div className="text-base font-bold text-emerald-200 mt-0.5">
                {formatFileSize(stats.storedTotalBytes)}
              </div>
              <div className="text-[10px] text-emerald-400 font-semibold">
                {stats.savingsPercent}% ahorrado ({formatFileSize(stats.savedBytes)})
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-[10px] text-slate-400">Papelera Segura</div>
              <div className="text-base font-bold text-amber-300 mt-0.5">
                {stats.trashCount}
              </div>
              <div className="text-[10px] text-slate-500">Retención 30 días</div>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('versions')}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 ${
                activeTab === 'versions'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Historial de Versiones
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('trash')}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 ${
                activeTab === 'trash'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Papelera ({trash.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('portable')}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 ${
                activeTab === 'portable'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              Respaldo Portátil
            </button>
          </div>

          <button
            type="button"
            disabled={busyId === 'manual_all'}
            onClick={() => void handleCreateManualSnapshot()}
            className="px-3 py-1.5 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-indigo-200 font-semibold flex items-center gap-1.5"
          >
            {busyId === 'manual_all' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            Crear Checkpoint Ahora
          </button>
        </div>

        {/* Contenido */}
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {loading ? (
            <div className="py-12 flex items-center justify-center text-slate-400 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Cargando historial deduplicado...
            </div>
          ) : activeTab === 'versions' ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {(['all', 'work', 'document', 'note'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTypeFilter(t);
                      setEntityIdFilter(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                      typeFilter === t && !entityIdFilter
                        ? 'bg-indigo-600/25 border-indigo-400 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {t === 'all'
                      ? 'Todo'
                      : t === 'work'
                        ? 'Redacciones'
                        : t === 'document'
                          ? 'Documentos'
                          : 'Notas'}
                  </button>
                ))}
                {entityIdFilter && (
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 text-[11px] flex items-center gap-1.5">
                    Filtrado: {initialEntityFilter?.title || entityIdFilter}
                    <button
                      type="button"
                      onClick={() => setEntityIdFilter(null)}
                      className="hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </div>

              {versions.length === 0 ? (
                <div className="py-10 text-center text-slate-400 border border-dashed border-slate-800 rounded-xl">
                  No hay versiones registradas todavía. Edita una redacción o pulsa "Crear Checkpoint Ahora".
                </div>
              ) : (
                <div className="space-y-2">
                  {versions.map((v) => (
                    <div
                      key={v.id}
                      className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white truncate">
                            {v.entityTitle || v.entityId}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono text-[10px]">
                            v{v.versionNumber}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                              v.storageMode === 'delta'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : v.storageMode === 'blob_ref'
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-purple-500/15 text-purple-300'
                            }`}
                          >
                            {v.storageMode === 'delta'
                              ? 'Delta Incremental'
                              : v.storageMode === 'blob_ref'
                                ? 'Referencia CAS'
                                : 'Snapshot Gzip'}
                          </span>
                          <span className="text-[10px] text-slate-500 uppercase">
                            {v.trigger}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-2">
                          <span>{new Date(v.createdAt).toLocaleString()}</span>
                          <span>•</span>
                          <span>
                            Peso real: {formatFileSize(v.storedSize)} (original:{' '}
                            {formatFileSize(v.rawSize)})
                          </span>
                        </div>
                      </div>
                      {v.entityType !== 'document' && (
                        <button
                          type="button"
                          disabled={busyId === v.id}
                          onClick={() => void handleRestoreVersion(v)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 shrink-0"
                        >
                          {busyId === v.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          Restaurar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeTab === 'trash' ? (
            trash.length === 0 ? (
              <div className="py-10 text-center text-slate-400 border border-dashed border-slate-800 rounded-xl">
                La papelera está vacía. Cualquier archivo, redacción o nota eliminada se guardará aquí por 30 días.
              </div>
            ) : (
              <div className="space-y-2">
                {trash.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="font-bold text-white truncate">{item.title}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] uppercase">
                          {item.entityType}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-1">
                        Eliminado: {new Date(item.deletedAt).toLocaleString()} • Expira:{' '}
                        {new Date(item.expiresAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={async () => {
                          setBusyId(item.id);
                          try {
                            await onRestoreFromTrash(item);
                            await removeTrashItem(item.id, userId);
                            onNotify(`"${item.title}" restaurado desde la papelera.`, 'success');
                            await loadAll();
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5"
                      >
                        <ArchiveRestore className="w-3.5 h-3.5" />
                        Restaurar
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await removeTrashItem(item.id, userId);
                          await loadAll();
                        }}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
                        title="Eliminar definitivamente"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="space-y-3 p-4 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-bold text-white text-sm">
                    Respaldo Portátil Deduplicado (.sfbackup.json)
                  </h4>
                  <p className="text-slate-400 mt-1 leading-relaxed">
                    Exporta todas tus carpetas, redacciones, notas, tareas y metadatos de documentos en un único archivo comprimido con verificación criptográfica SHA-256.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busyId === 'export_bundle'}
                  onClick={() => void handleDownloadPortable()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  Descargar Respaldo Completo
                </button>
                <button
                  type="button"
                  disabled={busyId === 'import_bundle'}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-semibold flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  Importar y Verificar Respaldo
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.sfbackup.json"
                  className="hidden"
                  onChange={handleImportFile}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
