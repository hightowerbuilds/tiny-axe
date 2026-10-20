# Next things to do

Where Lobster Attack stands as of 2026-10-15, and what's left.

**Repository update, 2026-10-19:** the website now lives in `tiny-axe/web/`.
Its history and pending changes were preserved. The deployment state below
is the last recorded state, not a fresh check of the live services. The
Vercel repository connection and root directory still need the changes
described in [README.md](README.md#deployment-from-this-repository).

## Where things are

- **Live on lobsterattack.yachts:** agent pages, Chat first, phone menu, the
  lobster sign-in page, Captain Hook's hook behind BusterClaw's Chat and the
  double-bit axe behind TinyAxe's. The live site still runs on the old Supabase project
  (hightower-builds, `gbnizxzurmbzeelacztr`).
- **New Supabase project:** `lobsterattack` (`tzptdzmwypdmmnmbruke`). The relay
  tables, the files bucket and all edge functions are set up there, and your
  account (`axeman`), your agent key and 12 chats are copied over.
- **Included in the October 19 main update:** the new project configuration
  and images and files in Chat. tiny-axe's default address and file reading
  are in the repository root (`../`). Source publication does not verify
  the production settings or complete the live checks below.

## Step 1: Switch Vercel to the new project (you)

Configure the existing Vercel project to use `hightowerbuilds/tiny-axe` with
Root Directory `web` before deploying the consolidated repository.

In Vercel → lobsterattack → Settings → Environment Variables (Production),
change these 4:

| Variable | New value |
| --- | --- |
| `SUPABASE_URL` | `https://tzptdzmwypdmmnmbruke.supabase.co` |
| `VITE_SUPABASE_URL` | `https://tzptdzmwypdmmnmbruke.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | anon key (local `.env`, or Supabase → API Keys → Legacy) |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key (same places) |

**Finish this before connecting the consolidated repository for automatic
deployment or deploying the site.** `vercel.json` now only allows the new
project, so deploying with the old environment values would break the site.

## Step 2: Deploy and restart

1. The October 19 main update includes `web/`, its deployment configuration
   and files in Chat, alongside the terminal application's changes.
2. After Step 1's Vercel settings are ready, deploy that revision from
   `web/`. Once automatic deployment is connected, later pushes can
   redeploy the site.
3. Restart tiny-axe to load the installed release (rebuilt on October 19).

## Step 3: Check it live

- Sign in as `axeman` on lobsterattack.yachts.
- Chat: send a message and get tiny-axe's answer.
- Files: attach an image, a PDF and a `.md` (with 📎, paste and drop).
  Thumbnails show, links open, and tiny-axe reads the text file.
- History still shows the 12 chats.

## Step 4: Clean up

- Drop the `buster_ta_*` tables and the `ta-remote-*` functions from
  hightower-builds. Ask first: that project is shared with other apps.
- Delete the old `origin/tiny-axe-home` branch, if you want it gone.
- Delete `.env.bak-hightower` once everything works.

## Later

- **New chat for real:** each site conversation starts a fresh tiny-axe chat.
- **Reopen past chats** from History.
- **Connect BusterClaw:** a pairing code, then BusterClaw checks the relay for
  messages (it prefers that to websockets). Its Twilio webhooks still point at
  the deleted voice and SMS functions; you handle Twilio.
- **Remove files that were uploaded but never sent**, on a schedule.
- **Let viewers use Chat.** Right now only the owner can.
