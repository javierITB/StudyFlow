-- StudyFlow 2.0 - Migración v7: Sistema de Backup Deduplicado (Deltas/CAS + Papelera) y Carpetas Compartidas
-- Script idempotente para ejecutar en Supabase.

-- ============================================================================
-- 1. SISTEMA DE BACKUP EFICIENTE Y VERSIONAMIENTO (CAS + DELTAS + PAPELERA)
-- ============================================================================

create table if not exists public.backup_blobs (
  user_id uuid not null references auth.users (id) on delete cascade,
  hash text not null,
  compressed_data text not null,
  raw_size bigint not null default 0,
  stored_size bigint not null default 0,
  mime_type text not null default 'text/plain',
  created_at timestamptz not null default now(),
  primary key (user_id, hash)
);

alter table public.backup_blobs enable row level security;
grant select, insert, update, delete on table public.backup_blobs to authenticated;

drop policy if exists "Users manage own backup blobs" on public.backup_blobs;
create policy "Users manage own backup blobs"
  on public.backup_blobs for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.entity_versions (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  entity_type text not null check (entity_type in ('work', 'note', 'document', 'folder')),
  entity_id text not null,
  entity_title text not null default '',
  version_number integer not null default 1,
  storage_mode text not null check (storage_mode in ('full', 'delta', 'blob_ref')),
  blob_hash text,
  base_version_id text,
  delta_ops jsonb,
  raw_size bigint not null default 0,
  stored_size bigint not null default 0,
  content_hash text not null,
  metadata jsonb not null default '{}'::jsonb,
  trigger_type text not null default 'auto' check (trigger_type in ('auto', 'manual', 'pre_delete', 'restore')),
  created_at timestamptz not null default now()
);

create index if not exists entity_versions_user_entity_idx
  on public.entity_versions (user_id, entity_type, entity_id, version_number desc);

alter table public.entity_versions enable row level security;
grant select, insert, update, delete on table public.entity_versions to authenticated;

drop policy if exists "Users manage own entity versions" on public.entity_versions;
create policy "Users manage own entity versions"
  on public.entity_versions for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.backup_trash (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  entity_type text not null check (entity_type in ('work', 'note', 'document', 'folder')),
  entity_id text not null,
  title text not null default '',
  payload jsonb not null default '{}'::jsonb,
  blob_hash text,
  raw_size bigint not null default 0,
  deleted_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);

create index if not exists backup_trash_user_deleted_idx
  on public.backup_trash (user_id, deleted_at desc);

alter table public.backup_trash enable row level security;
grant select, insert, update, delete on table public.backup_trash to authenticated;

drop policy if exists "Users manage own backup trash" on public.backup_trash;
create policy "Users manage own backup trash"
  on public.backup_trash for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ============================================================================
-- 2. CARPETAS COMPARTIDAS (LECTURA + REDACCIÓN AUTOMÁTICA POR FOLDER_ID)
-- ============================================================================

-- Asegurar columna folder_id en study_works
alter table public.study_works
  add column if not exists folder_id text references public.folders (id) on delete set null;

create index if not exists study_works_folder_idx
  on public.study_works (folder_id);

create table if not exists public.folder_shares (
  id uuid primary key default gen_random_uuid(),
  folder_id text not null references public.folders (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'collaborator' check (role in ('viewer', 'collaborator')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (folder_id, recipient_id)
);

create index if not exists folder_shares_recipient_idx
  on public.folder_shares (recipient_id, status);

create index if not exists folder_shares_folder_idx
  on public.folder_shares (folder_id, status);

alter table public.folder_shares enable row level security;
grant select, insert, update, delete on table public.folder_shares to authenticated;

create table if not exists public.folder_share_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  folder_id text not null references public.folders (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'collaborator' check (role in ('viewer', 'collaborator')),
  revoked boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists folder_share_links_token_idx
  on public.folder_share_links (token);

alter table public.folder_share_links enable row level security;
grant select, insert, update, delete on table public.folder_share_links to authenticated;

-- Helpers SECURITY DEFINER para permisos de carpetas sin recursión RLS
create or replace function private.is_folder_owner(p_folder_id text)
returns boolean
language sql
security definer set search_path = ''
as $$
  select exists (
    select 1 from public.folders f
    where f.id = p_folder_id
      and f.user_id = (select auth.uid())
  );
$$;

create or replace function private.can_read_folder(p_folder_id text)
returns boolean
language sql
security definer set search_path = ''
as $$
  select p_folder_id is not null and (
    exists (
      select 1 from public.folders f
      where f.id = p_folder_id
        and f.user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.folder_shares fs
      where fs.folder_id = p_folder_id
        and fs.recipient_id = (select auth.uid())
        and fs.status = 'accepted'
    )
  );
$$;

create or replace function private.can_collaborate_folder(p_folder_id text)
returns boolean
language sql
security definer set search_path = ''
as $$
  select p_folder_id is not null and (
    exists (
      select 1 from public.folders f
      where f.id = p_folder_id
        and f.user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.folder_shares fs
      where fs.folder_id = p_folder_id
        and fs.recipient_id = (select auth.uid())
        and fs.role = 'collaborator'
        and fs.status = 'accepted'
    )
  );
$$;

grant execute on function private.is_folder_owner(text) to authenticated;
grant execute on function private.can_read_folder(text) to authenticated;
grant execute on function private.can_collaborate_folder(text) to authenticated;

-- Políticas de folder_shares
drop policy if exists "Owners and recipients view folder shares" on public.folder_shares;
create policy "Owners and recipients view folder shares"
  on public.folder_shares for select
  to authenticated
  using ((select auth.uid()) = owner_id or (select auth.uid()) = recipient_id);

drop policy if exists "Owners insert folder shares" on public.folder_shares;
create policy "Owners insert folder shares"
  on public.folder_shares for insert
  to authenticated
  with check (
    (select auth.uid()) = owner_id
    and private.is_folder_owner(folder_id)
  );

drop policy if exists "Owners and recipients update folder shares" on public.folder_shares;
create policy "Owners and recipients update folder shares"
  on public.folder_shares for update
  to authenticated
  using ((select auth.uid()) = owner_id or (select auth.uid()) = recipient_id)
  with check ((select auth.uid()) = owner_id or (select auth.uid()) = recipient_id);

drop policy if exists "Owners and recipients delete folder shares" on public.folder_shares;
create policy "Owners and recipients delete folder shares"
  on public.folder_shares for delete
  to authenticated
  using ((select auth.uid()) = owner_id or (select auth.uid()) = recipient_id);

-- Políticas de folder_share_links
drop policy if exists "Owners manage own folder share links" on public.folder_share_links;
create policy "Owners manage own folder share links"
  on public.folder_share_links for all
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id and private.is_folder_owner(folder_id));

-- Permitir leer carpetas compartidas
drop policy if exists "Members read shared folders" on public.folders;
create policy "Members read shared folders"
  on public.folders for select
  to authenticated
  using (private.can_read_folder(id));

-- Permitir leer/colaborar documentos dentro de carpetas compartidas
drop policy if exists "Members read docs in shared folders" on public.documents;
create policy "Members read docs in shared folders"
  on public.documents for select
  to authenticated
  using (private.can_read_folder(folder_id));

drop policy if exists "Collaborators insert docs in shared folders" on public.documents;
create policy "Collaborators insert docs in shared folders"
  on public.documents for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    or private.can_collaborate_folder(folder_id)
  );

drop policy if exists "Collaborators update docs in shared folders" on public.documents;
create policy "Collaborators update docs in shared folders"
  on public.documents for update
  to authenticated
  using (private.can_collaborate_folder(folder_id))
  with check (private.can_collaborate_folder(folder_id));

-- Permitir leer/colaborar redacciones (study_works) dentro de carpetas compartidas
drop policy if exists "Members read works in shared folders" on public.study_works;
create policy "Members read works in shared folders"
  on public.study_works for select
  to authenticated
  using (private.can_read_folder(folder_id));

drop policy if exists "Collaborators insert works in shared folders" on public.study_works;
create policy "Collaborators insert works in shared folders"
  on public.study_works for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    or private.can_collaborate_folder(folder_id)
  );

drop policy if exists "Collaborators update works in shared folders" on public.study_works;
create policy "Collaborators update works in shared folders"
  on public.study_works for update
  to authenticated
  using (private.can_collaborate_folder(folder_id))
  with check (private.can_collaborate_folder(folder_id));

-- Actualizar can_read_doc / can_collaborate_doc para que notas y storage también hereden acceso de carpeta
create or replace function private.can_read_doc(p_doc_id text)
returns boolean
language sql
security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_doc_id
      and (
        d.user_id = (select auth.uid())
        or private.can_read_folder(d.folder_id)
      )
  ) or exists (
    select 1 from public.document_shares ds
    where ds.doc_id = p_doc_id
      and ds.recipient_id = (select auth.uid())
      and ds.share_mode = 'collaborative'
      and ds.status = 'accepted'
  );
$$;

create or replace function private.can_collaborate_doc(p_doc_id text)
returns boolean
language sql
security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_doc_id
      and (
        d.user_id = (select auth.uid())
        or private.can_collaborate_folder(d.folder_id)
      )
  ) or exists (
    select 1 from public.document_shares ds
    where ds.doc_id = p_doc_id
      and ds.recipient_id = (select auth.uid())
      and ds.share_mode = 'collaborative'
      and ds.role = 'collaborator'
      and ds.status = 'accepted'
  );
$$;

-- RPC para canjear enlace de carpeta compartida
create or replace function public.redeem_folder_share_link(p_token text)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_user_id uuid;
  v_link public.folder_share_links%rowtype;
  v_folder public.folders%rowtype;
  v_share_id uuid;
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    raise exception 'Debes iniciar sesión para abrir una carpeta compartida.';
  end if;

  select * into v_link
  from public.folder_share_links
  where token = trim(coalesce(p_token, ''))
    and revoked = false
    and (expires_at is null or expires_at > now())
  limit 1;

  if not found then
    raise exception 'Este enlace de carpeta compartida es inválido, expiró o fue revocado.';
  end if;

  select * into v_folder
  from public.folders
  where id = v_link.folder_id
  limit 1;

  if not found then
    raise exception 'La carpeta asociada a este enlace ya no existe.';
  end if;

  if v_link.owner_id = v_user_id then
    return jsonb_build_object(
      'status', 'owner',
      'folderId', v_folder.id,
      'folderName', v_folder.name,
      'role', 'owner'
    );
  end if;

  insert into public.folder_shares (folder_id, owner_id, recipient_id, role, status)
  values (v_folder.id, v_link.owner_id, v_user_id, v_link.role, 'accepted')
  on conflict (folder_id, recipient_id)
  do update set
    role = excluded.role,
    status = 'accepted',
    updated_at = now()
  returning id into v_share_id;

  return jsonb_build_object(
    'status', 'accepted',
    'shareId', v_share_id,
    'folderId', v_folder.id,
    'folderName', v_folder.name,
    'role', v_link.role
  );
end;
$$;

grant execute on function public.redeem_folder_share_link(text) to authenticated;
