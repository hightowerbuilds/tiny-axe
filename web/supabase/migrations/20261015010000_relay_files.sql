-- Images and files in Chat. A file goes to the private `relay-files` bucket
-- through a one-time signed upload (ta-remote-upload), and is kept in
-- buster_ta_files until a message takes it (ta-remote-send). A message
-- carries its files' id, name, type and size; a link to one is made on
-- request (ta-remote-file), for the owner's session or an agent's key. No
-- policies on the bucket: only the service role and signed links reach it.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'relay-files',
  'relay-files',
  false,
  10485760,
  array[
    'image/png', 'image/jpeg', 'image/gif', 'image/webp',
    'application/pdf',
    'text/plain', 'text/markdown', 'text/csv', 'application/json'
  ]
)
on conflict (id) do nothing;

create table public.buster_ta_files (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  -- The message that took it; null until then.
  message_id uuid references public.buster_ta_remote(id) on delete set null,
  name text not null check (char_length(name) between 1 and 200),
  type text not null check (char_length(type) between 1 and 100),
  size bigint not null check (size between 1 and 10485760),
  -- <owner_id>/<id>/<name>, in relay-files.
  path text not null unique,
  created_at timestamptz not null default timezone('utc', now())
);

create index idx_buster_ta_files_owner on public.buster_ta_files (owner_id, created_at desc);
create index idx_buster_ta_files_message on public.buster_ta_files (message_id);

alter table public.buster_ta_files enable row level security;
revoke all on public.buster_ta_files from anon, authenticated;

-- A message's files, as the page and the agents see them: [{id, name, type, size}].
alter table public.buster_ta_remote add column attachments jsonb not null default '[]'::jsonb;

-- A message may be only files: no text, as long as it has some.
alter table public.buster_ta_remote drop constraint buster_ta_remote_body_check;
alter table public.buster_ta_remote add constraint buster_ta_remote_body_check
  check (char_length(body) <= 20000 and (char_length(body) > 0 or jsonb_array_length(attachments) > 0));

create or replace function public.buster_ta_remote_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object(
      'id', new.id,
      'role', new.role,
      'body', new.body,
      'status', new.status,
      'reply_to', new.reply_to,
      'conversation', new.conversation,
      'attachments', new.attachments,
      'created_at', new.created_at,
      'updated_at', new.updated_at
    ),
    'message',
    'remote:' || new.owner_id::text,
    true
  );
  return new;
end;
$$;

revoke all on function public.buster_ta_remote_broadcast() from public, anon, authenticated;
