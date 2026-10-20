// Links to files that were sent, for whoever may see them: the owner's
// session (the Chat tab) or an agent's key (tiny-axe, BusterClaw).
//
//   { ids: [file id, …] }  →  { files: [{id, name, type, size, url}] }
//
// Each url is signed and runs out after an hour. Only files a message took,
// and only the owner's own.

import { admin, BUCKET, body, ID, json, MAX_FILES, ownerForEither, serve } from "../_shared/remote.ts";

const HOUR = 60 * 60;

serve(async (req) => {
  const owner = await ownerForEither(req);
  if (!owner) return json(req, 401, { error: "Sign in first, or send a tiny-axe key." });

  const { ids } = await body(req);
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_FILES * 10 || !ids.every((id) => typeof id === "string" && ID.test(id))) {
    return json(req, 400, { error: "ids must be a list of file ids." });
  }

  const { data: rows, error } = await admin
    .from("buster_ta_files")
    .select("id, name, type, size, path")
    .eq("owner_id", owner)
    .not("message_id", "is", null)
    .in("id", ids);
  if (error) throw new Error(error.message);
  if (!rows || rows.length === 0) return json(req, 200, { files: [] });

  const { data: signed, error: signError } = await admin.storage
    .from(BUCKET)
    .createSignedUrls(rows.map((r) => r.path), HOUR);
  if (signError) throw new Error(`createSignedUrls: ${signError.message}`);
  const url = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));

  return json(req, 200, {
    files: rows.map(({ path, ...file }) => ({ ...file, url: url.get(path) ?? null })),
  });
});
