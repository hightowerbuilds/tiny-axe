# Lobster Attack: tiny-axe's home

The hosted home of [tiny-axe](https://github.com/hightowerbuilds/tiny-axe):
every chat with it, searchable, and a line to it wherever it's running, for the
people its owner lets in. The plan is [here](../docs/plan-lobsterattack.md).
This directory is part of the Tiny Axe repository; it replaces the former
sibling `lobsterattack` checkout. Its earlier Git history is retained in
the import commit's second parent.

- **Site** (`src/`): SolidJS. Sign in with a username and password (Supabase
  Auth underneath: a username stands for `<username>@users.tiny-axe.invalid`);
  nothing shows without it. The home page has two tabs: **History**, the chat
  list with its search (also at `/chats`), and **Chat**, which talks to your
  tiny-axe over Supabase Realtime. One chat is at `/chats/<id>`. Polls
  `/api/changes` to keep up.
- **API** (`api/`): Hono on Vercel Edge.
  - `/api/mcp`: an MCP server (streamable HTTP, plain JSON) for tiny-axe,
    with its key (`Authorization: Bearer …`). Read tools for the model
    (`chat_search`, `chat_read`, `site_link`); `chat_push` and `signin_link`
    for tiny-axe's own code.
  - `/api/me`, `chats`, `chat`, `changes`: the site's reads, for a signed-in
    viewer who's in `buster_ta_members`.
  - `/api/signup`, `/api/device`: accounts, made from tiny-axe.
- **Remote chat** (`supabase/functions/ta-remote-*`): edge functions that keep
  the Chat tab's messages in `buster_ta_remote`.
- **Data**: Supabase, the `buster_ta_*` tables. The current relay migrations
  are in `supabase/migrations/`; the older shared-project migrations are
  retained in `supabase/migrations-hightower/`. The pending switch to the
  dedicated relay project is described in [NEXT.md](NEXT.md).

## Running it

```
cd web                       # from the Tiny Axe repository root
bun install
cp .env.example .env          # fill in the four values
bun run api:dev               # API on :3001
bun run dev                   # site on :5173 (proxies /api)
bun run test                  # API tests, in memory
bun run build                 # production assets in dist/
```

The website uses `web/.env`; the terminal application's `.env` stays at the
repository root. Run the API and frontend in separate terminals, both in
`web/`.

## Deployment from this repository

The local consolidation does not change the live Vercel project. Before its
next deployment, connect the existing Lobster Attack project to
`hightowerbuilds/tiny-axe` and set its **Root Directory** to `web`. This is the
[Vercel monorepo setup](https://vercel.com/docs/monorepos). Keep the existing
domain and project environment variables, with the pending Supabase changes
in [NEXT.md](NEXT.md) applied before deploying.

`web/vercel.json` sets the Vite framework, `bun install --frozen-lockfile`,
`bun run build`, and the `dist` output directory, alongside the existing API
rewrites and headers. All paths in that file are relative to `web/`.
Supabase functions and migrations also run from `web/`; they are deployed
separately from the Vercel frontend/API.

## Keys and viewers

```
bun run tinyaxe-key add-user luke                  # asks for the password; an owner
bun run tinyaxe-key add-user sam --owner luke      # a viewer of luke's site
bun run tinyaxe-key password luke                  # a new password
bun run tinyaxe-key key luke                       # tiny-axe's key, shown once; only its hash is kept
bun run tinyaxe-key let-in sam luke
bun run tinyaxe-key list luke
bun run tinyaxe-key revoke <key id>
```
