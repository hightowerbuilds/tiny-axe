// The site → a message for tiny-axe. Kept in buster_ta_remote, so it waits if
// tiny-axe is off; the table's trigger puts it on the owner's channel.
//
//   { body, conversation?, files? }   without a conversation, it starts a new
//                                     one; `files` are ids from
//                                     ta-remote-upload, already uploaded
//
// A message with files may have no text.

import {
  admin,
  bearer,
  body,
  BUCKET,
  COLUMNS,
  CONVERSATION,
  ID,
  json,
  MAX_BODY,
  MAX_FILES,
  ownerForSession,
  serve,
} from "../_shared/remote.ts";

serve(async (req) => {
  const owner = await ownerForSession(bearer(req));
  if (!owner) return json(req, 401, { error: "Sign in first." });

  const input = await body(req);
  const text = String(input.body ?? "").trim();
  if (text.length > MAX_BODY) return json(req, 400, { error: `Messages are at most ${MAX_BODY} characters.` });
  const given = input.conversation;
  if (given !== undefined && given !== null && (typeof given !== "string" || !CONVERSATION.test(given))) {
    return json(req, 400, { error: "That isn't a conversation." });
  }
  const conversation = typeof given === "string" ? given : crypto.randomUUID();

  const ids = input.files ?? [];
  if (!Array.isArray(ids) || ids.length > MAX_FILES || !ids.every((id) => typeof id === "string" && ID.test(id))) {
    return json(req, 400, { error: `files must be at most ${MAX_FILES} file ids.` });
  }
  if (!text && ids.length === 0) return json(req, 400, { error: "The message is empty." });

  // The files: the sender's own, not sent yet, and there in the bucket.
  let attachments: { id: string; name: string; type: string; size: number }[] = [];
  if (ids.length > 0) {
    const { data: rows, error } = await admin
      .from("buster_ta_files")
      .select("id, name, type, size, path")
      .eq("owner_id", owner)
      .is("message_id", null)
      .in("id", ids);
    if (error) throw new Error(error.message);
    if (!rows || rows.length !== new Set(ids).size) return json(req, 400, { error: "A file is missing or was sent already." });
    for (const row of rows) {
      const folder = row.path.slice(0, row.path.lastIndexOf("/"));
      const { data: there } = await admin.storage.from(BUCKET).list(folder);
      if (!there || there.length === 0) return json(req, 400, { error: `${row.name} hasn't finished uploading.` });
    }
    const order = new Map(ids.map((id, i) => [id, i]));
    attachments = rows
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .map(({ id, name, type, size }) => ({ id, name, type, size: Number(size) }));
  }

  const { data, error } = await admin
    .from("buster_ta_remote")
    .insert({ owner_id: owner, role: "user", body: text, conversation, attachments })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(error.message);

  if (attachments.length > 0) {
    // Taken by this message; a file another send took meanwhile undoes it.
    const { data: taken, error: takeError } = await admin
      .from("buster_ta_files")
      .update({ message_id: data.id })
      .eq("owner_id", owner)
      .is("message_id", null)
      .in("id", attachments.map((a) => a.id))
      .select("id");
    if (takeError || (taken ?? []).length !== attachments.length) {
      await admin.from("buster_ta_files").update({ message_id: null }).eq("message_id", data.id);
      await admin.from("buster_ta_remote").delete().eq("id", data.id);
      return json(req, 409, { error: "A file was sent with another message just now." });
    }
  }

  return json(req, 200, { message: data });
});
