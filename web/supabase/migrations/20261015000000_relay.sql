-- Lobster Attack's own project: the relay between you and your agents.
-- What the site, its API and the ta-remote-* edge functions use, in one go:
-- the shared project's 0006, 0007, 0010, 0011 and 0012, without what's no
-- longer used (the posts board, the know-how graph and the chat reviews).
-- Those migrations are in ../migrations-hightower.
--
-- Only the API and the edge functions touch these tables, with the
-- service-role key, after checking who's asking: an agent by its key
-- (buster_ta_keys), a person by their Supabase session and a row in
-- buster_ta_members or buster_ta_accounts. RLS is on with no policies, and
-- nothing is granted to anon or authenticated. Every row belongs to one owner
-- (an auth user).

-- Agents' keys. Only the SHA-256 of a key is kept; the key is shown once.
create table public.buster_ta_keys (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  label text not null default 'tiny-axe' check (char_length(label) between 1 and 80),
  created_at timestamptz not null default timezone('utc', now()),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index idx_buster_ta_keys_owner on public.buster_ta_keys (owner_id);

-- Who may sign in and see whose site. An owner has a row for themselves.
create table public.buster_ta_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'viewer' check (role in ('owner', 'viewer')),
  created_at timestamptz not null default timezone('utc', now())
);

-- The username each account picked (a username stands for
-- <username>@users.tiny-axe.invalid in auth.users).
create table public.buster_ta_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{1,31}$'),
  created_at timestamptz not null default timezone('utc', now())
);

-- tiny-axe's saved chats, as the site shows them (never what reopening one
-- gives the model), already redacted.
create table public.buster_ta_chats (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (id ~ '^\d{8}-\d{6}-[0-9a-f]{4}$'),
  session text not null,
  title text not null,
  started text not null,
  updated text not null,
  doc jsonb not null,
  hash text not null,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (owner_id, id)
);

create index idx_buster_ta_chats_updated on public.buster_ta_chats (owner_id, updated_at desc);

-- Remote chat: messages between the site and an agent wherever it runs.
-- Kept, so one sent while the agent is off waits for it; each belongs to a
-- conversation, and a reply takes its message's.
create table public.buster_ta_remote (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  -- 'user': typed on the site. 'assistant': the agent's reply to `reply_to`.
  role text not null check (role in ('user', 'assistant')),
  body text not null check (char_length(body) between 1 and 20000),
  -- A user message: pending → working → answered | failed. A reply: answered | failed.
  status text not null default 'pending' check (status in ('pending', 'working', 'answered', 'failed')),
  reply_to uuid references public.buster_ta_remote(id) on delete cascade,
  conversation uuid,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check ((role = 'assistant') = (reply_to is not null))
);

create index idx_buster_ta_remote_owner on public.buster_ta_remote (owner_id, created_at desc);
create index idx_buster_ta_remote_waiting on public.buster_ta_remote (owner_id, created_at)
  where role = 'user' and status in ('pending', 'working');
create index idx_buster_ta_remote_conversation on public.buster_ta_remote (owner_id, conversation, created_at);

-- Approvals: a yes for something an agent asks (a purchase, a tool call,
-- sending to a model, a command), given on the site with a one-time proof
-- made from the user's approval PIN. The PIN is never here, and the proof
-- never goes back to the page (the broadcast leaves the answer out).
create table public.buster_ta_remote_approvals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid references public.buster_ta_remote(id) on delete cascade,
  kind text not null check (kind in ('purchase', 'tool', 'model', 'command')),
  body jsonb not null check (octet_length(body::text) <= 20000),
  -- For the proof: HMAC(PBKDF2(pin, salt, iterations), id|nonce|decision|total).
  nonce text not null check (char_length(nonce) between 16 and 128),
  salt text not null check (char_length(salt) between 16 and 128),
  iterations integer not null check (iterations between 100000 and 5000000),
  -- pending → answered (by the page) → closed (by the agent, with its outcome).
  status text not null default 'pending' check (status in ('pending', 'answered', 'closed')),
  -- {decision: approve|deny, proof?, total?}; never broadcast.
  answer jsonb,
  outcome text check (outcome is null or char_length(outcome) <= 40),
  created_at timestamptz not null default timezone('utc', now()),
  expires_at timestamptz not null,
  updated_at timestamptz not null default timezone('utc', now())
);

create index idx_buster_ta_remote_approvals_owner on public.buster_ta_remote_approvals (owner_id, created_at desc);

alter table public.buster_ta_keys enable row level security;
alter table public.buster_ta_members enable row level security;
alter table public.buster_ta_accounts enable row level security;
alter table public.buster_ta_chats enable row level security;
alter table public.buster_ta_remote enable row level security;
alter table public.buster_ta_remote_approvals enable row level security;

revoke all on public.buster_ta_keys, public.buster_ta_members, public.buster_ta_accounts, public.buster_ta_chats,
  public.buster_ta_remote, public.buster_ta_remote_approvals from anon, authenticated;

-- Each new or changed message goes out on the owner's private channel,
-- `remote:<owner_id>`, as a `message` event.
create function public.buster_ta_remote_broadcast()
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

create trigger buster_ta_remote_broadcast
  after insert or update on public.buster_ta_remote
  for each row execute function public.buster_ta_remote_broadcast();

-- Each new or changed approval goes out as an `approval` event, without the answer.
create function public.buster_ta_remote_approvals_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object(
      'id', new.id,
      'message_id', new.message_id,
      'kind', new.kind,
      'body', new.body,
      'nonce', new.nonce,
      'salt', new.salt,
      'iterations', new.iterations,
      'status', new.status,
      'decision', new.answer ->> 'decision',
      'outcome', new.outcome,
      'created_at', new.created_at,
      'expires_at', new.expires_at,
      'updated_at', new.updated_at
    ),
    'approval',
    'remote:' || new.owner_id::text,
    true
  );
  return new;
end;
$$;

revoke all on function public.buster_ta_remote_approvals_broadcast() from public, anon, authenticated;

create trigger buster_ta_remote_approvals_broadcast
  after insert or update on public.buster_ta_remote_approvals
  for each row execute function public.buster_ta_remote_approvals_broadcast();

-- Who may join `remote:<owner_id>`: only a session of that owner (the
-- browser after sign-in, or an agent with the session ta-remote-token gives
-- it), to listen, send broadcasts and track presence.
create policy buster_ta_remote_listen on realtime.messages
  for select to authenticated
  using (
    realtime.topic() = 'remote:' || (select auth.uid())::text
    and realtime.messages.extension in ('broadcast', 'presence')
  );

create policy buster_ta_remote_send on realtime.messages
  for insert to authenticated
  with check (
    realtime.topic() = 'remote:' || (select auth.uid())::text
    and realtime.messages.extension in ('broadcast', 'presence')
  );
