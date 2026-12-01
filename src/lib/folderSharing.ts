import {
  DocumentRecord,
  DocumentType,
  FolderColor,
  FolderRecord,
  FolderShareLinkRecord,
  FolderShareRecord,
  PublicProfile,
  RedeemedFolderShareLinkResult,
  ShareRole,
  ShareStatus,
  StudyWorkDraft,
} from '../types/studyflow';
import { mapWorkRow } from './cloudSync';
import { fetchPublicProfilesMap } from './collaboration';
import { supabase } from './supabaseClient';

function generateSecureToken(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function extractFolderShareTokenFromSearch(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const token = params.get('folderShare')?.trim();
    return token || null;
  } catch {
    return null;
  }
}

export function buildFolderShareUrl(token: string): string {
  if (typeof window === 'undefined') return `?folderShare=${encodeURIComponent(token)}`;
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('folderShare', token);
  return url.toString();
}

export async function shareFolderWithFriend(params: {
  folderId: string;
  ownerId: string;
  recipientId: string;
  role: ShareRole;
}): Promise<void> {
  if (!supabase) throw new Error('Supabase no configurado');
  const { error } = await supabase.from('folder_shares').upsert(
    {
      folder_id: params.folderId,
      owner_id: params.ownerId,
      recipient_id: params.recipientId,
      role: params.role,
      status: 'pending',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'folder_id,recipient_id' }
  );
  if (error) throw error;
}

export async function updateFolderShareStatusOrRole(
  shareId: string,
  updates: { status?: ShareStatus; role?: ShareRole }
): Promise<void> {
  if (!supabase) throw new Error('Supabase no configurado');
  const { error } = await supabase
    .from('folder_shares')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', shareId);
  if (error) throw error;
}

export async function removeFolderShare(shareId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase no configurado');
  const { error } = await supabase.from('folder_shares').delete().eq('id', shareId);
  if (error) throw error;
}

export async function fetchOutgoingSharesForFolder(
  ownerId: string,
  folderId: string
): Promise<FolderShareRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('folder_shares')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('folder_id', folderId)
    .neq('status', 'revoked')
    .order('created_at', { ascending: false });

  if (error || !data) return [];

  const recipientIds = data.map((r) => r.recipient_id as string);
  const profilesMap = await fetchPublicProfilesMap(recipientIds);

  return data.map((r) => ({
    id: r.id,
    folderId: r.folder_id,
    ownerId: r.owner_id,
    recipientId: r.recipient_id,
    role: r.role as ShareRole,
    status: r.status as ShareStatus,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    recipientProfile: profilesMap.get(r.recipient_id),
  }));
}

export async function fetchIncomingFolderShares(
  userId: string
): Promise<FolderShareRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('folder_shares')
    .select('*')
    .eq('recipient_id', userId)
    .in('status', ['pending', 'accepted'])
    .order('updated_at', { ascending: false });

  if (error || !data) return [];

  const ownerIds = data.map((r) => r.owner_id as string);
  const folderIds = data.map((r) => r.folder_id as string);

  const [profilesMap, foldersRes] = await Promise.all([
    fetchPublicProfilesMap(ownerIds),
    folderIds.length > 0
      ? supabase.from('folders').select('id, name, color').in('id', folderIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const folderMetaMap = new Map<string, { name: string; color: FolderColor }>();
  for (const f of (foldersRes.data || []) as Array<{ id: string; name: string; color: string }>) {
    folderMetaMap.set(f.id, {
      name: f.name,
      color: (f.color || 'indigo') as FolderColor,
    });
  }

  return data.map((r) => {
    const meta = folderMetaMap.get(r.folder_id);
    return {
      id: r.id,
      folderId: r.folder_id,
      ownerId: r.owner_id,
      recipientId: r.recipient_id,
      role: r.role as ShareRole,
      status: r.status as ShareStatus,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      folderName: meta?.name || 'Carpeta compartida',
      folderColor: meta?.color || 'indigo',
      ownerProfile: profilesMap.get(r.owner_id),
    };
  });
}

export async function createFolderShareLink(params: {
  folderId: string;
  ownerId: string;
  role: ShareRole;
  expiresInDays?: number | null;
}): Promise<FolderShareLinkRecord> {
  if (!supabase) throw new Error('Supabase no configurado');
  const token = generateSecureToken();
  const expiresAt = params.expiresInDays
    ? new Date(Date.now() + params.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
    : null;

  const { data, error } = await supabase
    .from('folder_share_links')
    .insert({
      token,
      folder_id: params.folderId,
      owner_id: params.ownerId,
      role: params.role,
      revoked: false,
      expires_at: expiresAt,
    })
    .select('*')
    .single();

  if (error) throw error;
  return {
    id: data.id,
    token: data.token,
    folderId: data.folder_id,
    ownerId: data.owner_id,
    role: data.role as ShareRole,
    revoked: Boolean(data.revoked),
    expiresAt: data.expires_at,
    createdAt: data.created_at,
  };
}

export async function fetchFolderShareLinks(
  ownerId: string,
  folderId: string
): Promise<FolderShareLinkRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('folder_share_links')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('folder_id', folderId)
    .eq('revoked', false)
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id,
    token: r.token,
    folderId: r.folder_id,
    ownerId: r.owner_id,
    role: r.role as ShareRole,
    revoked: Boolean(r.revoked),
    expiresAt: r.expires_at,
    createdAt: r.created_at,
  }));
}

export async function revokeFolderShareLink(linkId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase no configurado');
  const { error } = await supabase
    .from('folder_share_links')
    .update({ revoked: true })
    .eq('id', linkId);
  if (error) throw error;
}

export async function redeemFolderShareLink(
  token: string
): Promise<RedeemedFolderShareLinkResult> {
  if (!supabase) throw new Error('Supabase no configurado');
  const { data, error } = await supabase.rpc('redeem_folder_share_link', {
    p_token: token,
  });
  if (error) throw error;
  return data as RedeemedFolderShareLinkResult;
}

/**
 * Obtiene todas las carpetas compartidas conmigo (aceptadas) junto con TODOS
 * los documentos (Lectura) y redacciones (Redacción) que vivan dentro de ellas.
 */
export async function fetchSharedFoldersWithMe(userId: string): Promise<{
  folders: FolderRecord[];
  documents: DocumentRecord[];
  works: StudyWorkDraft[];
}> {
  if (!supabase) return { folders: [], documents: [], works: [] };

  const { data: shares, error: sharesErr } = await supabase
    .from('folder_shares')
    .select('id, folder_id, owner_id, role')
    .eq('recipient_id', userId)
    .eq('status', 'accepted');

  if (sharesErr || !shares || shares.length === 0) {
    return { folders: [], documents: [], works: [] };
  }

  const folderIds = Array.from(new Set(shares.map((s) => s.folder_id as string)));
  const ownerIds = Array.from(new Set(shares.map((s) => s.owner_id as string)));

  const shareByFolder = new Map<string, { shareId: string; ownerId: string; role: ShareRole }>();
  for (const s of shares) {
    shareByFolder.set(s.folder_id, {
      shareId: s.id,
      ownerId: s.owner_id,
      role: (s.role as ShareRole) || 'viewer',
    });
  }

  const [profilesMap, foldersRes, docsRes, worksRes] = await Promise.all([
    fetchPublicProfilesMap(ownerIds),
    supabase.from('folders').select('*').in('id', folderIds),
    supabase.from('documents').select('*').in('folder_id', folderIds),
    supabase.from('study_works').select('*').in('folder_id', folderIds),
  ]);

  const folders: FolderRecord[] = ((foldersRes.data || []) as Array<Record<string, unknown>>).map((f) => {
    const folderId = String(f.id);
    const meta = shareByFolder.get(folderId);
    const ownerProfile: PublicProfile | undefined = meta ? profilesMap.get(meta.ownerId) : undefined;
    return {
      id: folderId,
      name: String(f.name || 'Carpeta compartida'),
      color: (String(f.color || 'indigo') as FolderColor),
      createdAt: String(f.created_at || new Date().toISOString()),
      ownerId: String(f.user_id || meta?.ownerId || ''),
      ownerUsername: ownerProfile?.username || ownerProfile?.fullName || null,
      sharedRole: meta?.role || 'viewer',
      shareId: meta?.shareId,
    };
  });

  const documents: DocumentRecord[] = ((docsRes.data || []) as Array<Record<string, unknown>>).map((d) => {
    const folderId = (d.folder_id as string | null) ?? null;
    const meta = folderId ? shareByFolder.get(folderId) : undefined;
    const ownerProfile = meta ? profilesMap.get(meta.ownerId) : undefined;
    return {
      id: String(d.id),
      folderId,
      name: String(d.name || 'Documento'),
      fileType: (String(d.file_type || 'pdf') as DocumentType),
      size: Number(d.size || 0),
      pageCount: Number(d.page_count || 1),
      currentPage: Number(d.current_page || 1),
      uploadDate: String(d.upload_date || new Date().toISOString()),
      storagePath: (d.storage_path as string | null) ?? null,
      deadline: (d.deadline as string | null) ?? null,
      ownerId: String(d.user_id || meta?.ownerId || ''),
      ownerUsername: ownerProfile?.username || ownerProfile?.fullName || null,
      sharedRole: meta?.role || 'viewer',
      shareId: meta?.shareId,
    };
  });

  const works: StudyWorkDraft[] = ((worksRes.data || []) as Array<Record<string, unknown>>).map((w) => {
    const mapped = mapWorkRow(w);
    const meta = mapped.folderId ? shareByFolder.get(mapped.folderId) : undefined;
    const ownerProfile = meta ? profilesMap.get(meta.ownerId) : undefined;
    return {
      ...mapped,
      ownerId: String(w.user_id || meta?.ownerId || ''),
      ownerUsername: ownerProfile?.username || ownerProfile?.fullName || null,
      sharedRole: meta?.role || 'viewer',
      shareId: meta?.shareId,
      isShared: true,
    };
  });

  return { folders, documents, works };
}
