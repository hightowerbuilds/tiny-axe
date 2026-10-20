// The Chat tab → a file it's about to send (an image, a PDF, a text file).
//
//   { name, type, size }  →  { file: {id, name, type, size}, path, token }
//
// The file is recorded, and the page uploads it straight to the private
// relay-files bucket with the one-time signed `token`; a message takes it
// later (ta-remote-send). Type and size are checked here and again by the
// bucket.

import {
  admin,
  BUCKET,
  body,
  FILE_TYPES,
  json,
  MAX_FILE,
  ownerForSession,
  bearer,
  safeName,
  serve,
} from "../_shared/remote.ts";

serve(async (req) => {
  const owner = await ownerForSession(bearer(req));
  if (!owner) return json(req, 401, { error: "Sign in first." });

  const input = await body(req);
  const name = String(input.name ?? "").trim().slice(0, 200);
  const type = String(input.type ?? "");
  const size = Number(input.size);
  if (!name) return json(req, 400, { error: "The file needs a name." });
  if (!FILE_TYPES.has(type)) {
    return json(req, 400, { error: "That kind of file can't be sent: images, PDFs and text files only." });
  }
  if (!Number.isInteger(size) || size < 1) return json(req, 400, { error: "That file is empty." });
  if (size > MAX_FILE) return json(req, 400, { error: `Files are at most ${MAX_FILE / 1024 / 1024} MB.` });

  const id = crypto.randomUUID();
  const path = `${owner}/${id}/${safeName(name)}`;
  const { data: file, error } = await admin
    .from("buster_ta_files")
    .insert({ id, owner_id: owner, name, type, size, path })
    .select("id, name, type, size")
    .single();
  if (error) throw new Error(error.message);

  const { data: signed, error: signError } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
  if (signError || !signed) throw new Error(`createSignedUploadUrl: ${signError?.message ?? "no link"}`);

  return json(req, 200, { file, path, token: signed.token });
});
