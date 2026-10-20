// Images and files in Chat. A file starts uploading as soon as it's added
// (📎, paste or drop): ta-remote-upload records it and gives a one-time
// signed upload, and it goes straight to the private relay-files bucket. A
// message then takes the files that are ready. Sent files are shown through
// short-lived signed links (ta-remote-file); images inline, others as links.

import { createResource, For, Show } from "solid-js";
import { supabase } from "./auth.ts";
import { call } from "./functions.ts";

export type Attachment = { id: string; name: string; type: string; size: number };

export const MAX_FILE = 10 * 1024 * 1024;
export const MAX_FILES = 10;

// What can be sent, as the bucket allows: by type, or by the name's ending
// when the browser doesn't say (it often doesn't for .md).
const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
};
const ALLOWED = new Set(Object.values(TYPES));
export const ACCEPT = [...ALLOWED, ...Object.keys(TYPES).map((e) => `.${e}`)].join(",");

/** A file's type as the relay takes it, or null if it can't be sent. */
export function fileType(file: File): string | null {
  if (ALLOWED.has(file.type)) return file.type;
  const ending = file.name.split(".").pop()?.toLowerCase() ?? "";
  return TYPES[ending] ?? null;
}

export const isImage = (type: string) => type.startsWith("image/");

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A file being added to the next message. */
export type Pending = {
  key: string;
  name: string;
  type: string;
  size: number;
  /** An image's preview, from this browser. */
  preview: string | null;
  status: "uploading" | "ready" | "failed";
  id?: string;
  error?: string;
};

/** Uploads a file; its id, for the message that takes it. */
export async function upload(file: File, type: string): Promise<string> {
  if (!supabase) throw new Error("This site isn't set up to sign in yet.");
  const { file: kept, path, token } = await call("ta-remote-upload", { name: file.name, type, size: file.size });
  const { error } = await supabase.storage.from("relay-files").uploadToSignedUrl(path, token, file, { contentType: type });
  if (error) throw new Error(error.message);
  return kept.id as string;
}

// Signed links, kept a little less long than they last (an hour).
const links = new Map<string, { url: string | null; until: number }>();
const KEEP_MS = 50 * 60 * 1000;

async function linksFor(ids: string[]): Promise<Map<string, string | null>> {
  const now = Date.now();
  const missing = ids.filter((id) => (links.get(id)?.until ?? 0) < now);
  if (missing.length > 0) {
    const { files } = (await call("ta-remote-file", { ids: missing })) as { files: { id: string; url: string | null }[] };
    for (const id of missing) links.set(id, { url: files.find((f) => f.id === id)?.url ?? null, until: now + KEEP_MS });
  }
  return new Map(ids.map((id) => [id, links.get(id)?.url ?? null]));
}

/** A message's files: images as pictures (each opens full size), others as links. */
export function Attachments(props: { files: Attachment[] }) {
  const [urls] = createResource(
    () => props.files.map((f) => f.id).join(","),
    (ids) => linksFor(ids.split(",")),
  );
  const url = (id: string) => urls()?.get(id) ?? undefined;

  return (
    <div class="attachments">
      <For each={props.files}>
        {(f) => (
          <Show
            when={isImage(f.type)}
            fallback={
              <a class="file-link" href={url(f.id)} target="_blank" rel="noopener noreferrer">
                <span aria-hidden="true">📄</span> {f.name} <span class="size">{size(f.size)}</span>
              </a>
            }
          >
            <a class="image-link" href={url(f.id)} target="_blank" rel="noopener noreferrer" title={f.name}>
              <Show when={url(f.id)} fallback={<span class="image-wait">{f.name}</span>}>
                {(src) => <img src={src()} alt={f.name} loading="lazy" />}
              </Show>
            </a>
          </Show>
        )}
      </For>
    </div>
  );
}

/** The files waiting to go with the next message, each with a ✕. */
export function PendingFiles(props: { files: Pending[]; remove: (key: string) => void }) {
  return (
    <ul class="pending-files" aria-label="Files to send">
      <For each={props.files}>
        {(f) => (
          <li classList={{ failed: f.status === "failed" }}>
            <Show when={f.preview} fallback={<span class="pending-icon" aria-hidden="true">📄</span>}>
              {(src) => <img src={src()} alt="" />}
            </Show>
            <span class="pending-name">{f.name}</span>
            <span class="pending-state">
              {f.status === "uploading" ? "uploading…" : f.status === "failed" ? (f.error ?? "failed") : size(f.size)}
            </span>
            <button type="button" aria-label={`Remove ${f.name}`} onClick={() => props.remove(f.key)}>
              ✕
            </button>
          </li>
        )}
      </For>
    </ul>
  );
}
