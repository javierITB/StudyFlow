import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FolderOpen,
  Link2,
  Loader2,
  Send,
  Share2,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  FolderRecord,
  FolderShareLinkRecord,
  FolderShareRecord,
  FriendshipRecord,
  ShareRole,
  UserProfile,
} from '../types/studyflow';
import {
  buildFolderShareUrl,
  createFolderShareLink,
  fetchFolderShareLinks,
  fetchOutgoingSharesForFolder,
  removeFolderShare,
  revokeFolderShareLink,
  shareFolderWithFriend,
  updateFolderShareStatusOrRole,
} from '../lib/folderSharing';
import { formatErrorMessageEs } from '../lib/errorMessages';

interface ShareFolderModalProps {
  open: boolean;
  folder: FolderRecord | null;
  user: UserProfile | null;
  friendships: FriendshipRecord[];
  onClose: () => void;
  onOpenFriendsModal: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const ShareFolderModal: React.FC<ShareFolderModalProps> = ({
  open,
  folder,
  user,
  friendships,
  onClose,
  onOpenFriendsModal,
  onNotify,
}) => {
  const [role, setRole] = useState<ShareRole>('collaborator');
  const [channel, setChannel] = useState<'friend' | 'link'>('friend');
  const [outgoingShares, setOutgoingShares] = useState<FolderShareRecord[]>([]);
  const [activeLinks, setActiveLinks] = useState<FolderShareLinkRecord[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadMetadata = async () => {
    if (!user || !folder) return;
    setLoadingMeta(true);
    try {
      const [shares, links] = await Promise.all([
        fetchOutgoingSharesForFolder(user.id, folder.id),
        fetchFolderShareLinks(user.id, folder.id),
      ]);
      setOutgoingShares(shares);
      setActiveLinks(links);
    } catch {
      // Silenciar si está offline
    } finally {
      setLoadingMeta(false);
    }
  };

  useEffect(() => {
    if (open && user && folder) {
      setErrorMsg(null);
      void loadMetadata();
    }
  }, [open, user?.id, folder?.id]);

  if (!open || !folder || !user) return null;

  const acceptedFriends = friendships.filter((f) => f.status === 'accepted');

  const handleSendToFriend = async (friendId: string, friendLabel: string) => {
    setErrorMsg(null);
    setBusyId(friendId);
    try {
      await shareFolderWithFriend({
        folderId: folder.id,
        ownerId: user.id,
        recipientId: friendId,
        role,
      });
      onNotify(`Carpeta "${folder.name}" compartida con ${friendLabel}`, 'success');
      await loadMetadata();
    } catch (err) {
      setErrorMsg(formatErrorMessageEs(err, 'No se pudo compartir la carpeta'));
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateLink = async () => {
    setErrorMsg(null);
    setBusyId('gen_link');
    try {
      const link = await createFolderShareLink({
        folderId: folder.id,
        ownerId: user.id,
        role,
      });
      const url = buildFolderShareUrl(link.token);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopiedLinkId(link.id);
        setTimeout(() => setCopiedLinkId(null), 2500);
      }
      onNotify('Enlace de carpeta compartida generado y copiado', 'success');
      await loadMetadata();
    } catch (err) {
      setErrorMsg(formatErrorMessageEs(err, 'No se pudo generar el enlace'));
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyLink = async (link: FolderShareLinkRecord) => {
    const url = buildFolderShareUrl(link.token);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkId(link.id);
      setTimeout(() => setCopiedLinkId(null), 2000);
      onNotify('Enlace copiado al portapapeles', 'success');
    } catch {
      onNotify(url, 'info');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm fade-in">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col text-xs">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/35 flex items-center justify-center text-indigo-300 shrink-0">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                Compartir Carpeta: {folder.name}
              </h3>
              <p className="text-[11px] text-slate-400">
                Todo archivo o redacción que agregues a esta carpeta se compartirá automáticamente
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

        <div className="overflow-y-auto flex-1 space-y-4 pr-1">
          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs">
              {errorMsg}
            </div>
          )}

          {/* Permiso */}
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
            <label className="text-[11px] font-semibold text-slate-300 block">
              Permiso para los miembros de la carpeta
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRole('collaborator')}
                className={`p-2.5 rounded-xl border text-left transition-all ${
                  role === 'collaborator'
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <div className="font-bold">Colaborador (Lectura + Edición)</div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  Pueden leer, añadir documentos y editar redacciones de la carpeta
                </div>
              </button>
              <button
                type="button"
                onClick={() => setRole('viewer')}
                className={`p-2.5 rounded-xl border text-left transition-all ${
                  role === 'viewer'
                    ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <div className="font-bold">Lector (Solo lectura)</div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  Solo pueden abrir y leer documentos o trabajos de esta carpeta
                </div>
              </button>
            </div>
          </div>

          {/* Selector de canal */}
          <div className="flex gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setChannel('friend')}
              className={`flex-1 py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                channel === 'friend'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Invitar Amigo
            </button>
            <button
              type="button"
              onClick={() => setChannel('link')}
              className={`flex-1 py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                channel === 'link'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              Enlace de Invitación
            </button>
          </div>

          {channel === 'friend' ? (
            <div className="space-y-2">
              {acceptedFriends.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-center space-y-2">
                  <p className="text-slate-400">
                    Aún no tienes amigos agregados para compartir directamente.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenFriendsModal();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Buscar amigos por @usuario
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {acceptedFriends.map((f) => {
                    const peer = f.peer;
                    const peerId = peer?.id || (f.requesterId === user.id ? f.addresseeId : f.requesterId);
                    const label = peer?.username ? `@${peer.username}` : peer?.fullName || 'Amigo';
                    const existing = outgoingShares.find((s) => s.recipientId === peerId);
                    return (
                      <div
                        key={f.id}
                        className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/70 border border-slate-800"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">
                            {peer?.fullName || label}
                          </div>
                          <div className="text-[10px] text-indigo-300 font-mono">{label}</div>
                        </div>
                        {existing ? (
                          <span className="px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-semibold">
                            {existing.status === 'accepted' ? 'Con acceso' : 'Invitación pendiente'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === peerId}
                            onClick={() => void handleSendToFriend(peerId, label)}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5"
                          >
                            {busyId === peerId ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Send className="w-3.5 h-3.5" />
                            )}
                            Compartir
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <button
                type="button"
                disabled={busyId === 'gen_link'}
                onClick={() => void handleGenerateLink()}
                className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-2"
              >
                {busyId === 'gen_link' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Share2 className="w-4 h-4" />
                )}
                Generar y copiar enlace de carpeta ({role === 'collaborator' ? 'Colaborador' : 'Solo lectura'})
              </button>

              {activeLinks.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-400">
                    Enlaces activos ({activeLinks.length})
                  </div>
                  {activeLinks.map((lnk) => (
                    <div
                      key={lnk.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-mono text-slate-200 truncate">
                          ?folderShare={lnk.token}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Rol: {lnk.role === 'collaborator' ? 'Colaborador' : 'Solo lectura'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyLink(lnk)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                        title="Copiar enlace"
                      >
                        {copiedLinkId === lnk.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await revokeFolderShareLink(lnk.id);
                          await loadMetadata();
                        }}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
                        title="Revocar enlace"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Miembros actuales con acceso */}
          {!loadingMeta && outgoingShares.length > 0 && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <div className="text-[11px] font-semibold text-slate-300">
                Personas con acceso a esta carpeta ({outgoingShares.length})
              </div>
              <div className="space-y-1.5">
                {outgoingShares.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-950/60 border border-slate-800"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-white">
                        {s.recipientProfile?.fullName || 'Estudiante'}
                      </span>
                      {s.recipientProfile?.username && (
                        <span className="ml-1.5 text-indigo-300 font-mono text-[10px]">
                          @{s.recipientProfile.username}
                        </span>
                      )}
                      <span className="ml-2 text-[10px] text-slate-400">
                        ({s.status === 'accepted' ? 'Activo' : 'Pendiente'})
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={s.role}
                        onChange={async (e) => {
                          await updateFolderShareStatusOrRole(s.id, {
                            role: e.target.value as ShareRole,
                          });
                          await loadMetadata();
                        }}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[10px] text-slate-200"
                      >
                        <option value="collaborator">Colaborador</option>
                        <option value="viewer">Solo lectura</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          await removeFolderShare(s.id);
                          await loadMetadata();
                        }}
                        className="p-1 rounded text-slate-400 hover:text-rose-400"
                        title="Quitar acceso"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
