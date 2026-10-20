// The Chat tab: talk to your tiny-axe wherever it's running (tiny-axe
// docs/plan-remote-chat.md). Nothing reaches into that machine: this page
// and tiny-axe both dial out to Supabase Realtime and meet on your private
// channel, `remote:<your id>`.
//
// Messages are kept (the ta-remote-* edge functions, buster_ta_remote), so
// one sent while tiny-axe is off waits for it. The channel brings each new
// or changed message, what tiny-axe is doing about one (`status`) and its
// reply so far (`draft`); tiny-axe's presence there is the online dot. The
// history is fetched again whenever the channel (re)joins, so nothing missed
// while it was down stays missing.
//
// The tab opens on an empty chat; the first message starts a conversation
// (0012), and "New chat" starts another. Only the conversation you're in is
// shown. It's kept while this browser tab is open, so a reload doesn't lose
// it; a new visit starts empty. Earlier conversations are in the history.
//
// Replies are Markdown, shown through the same safe renderer as the saved
// chats (raw HTML as text, web links only, no images); your own messages
// are shown as text.
//
// Approvals (tiny-axe docs/plan-chrome-purchases.md, P3): when tiny-axe
// needs a yes for something in this chat (a purchase, a tool call, sending
// to Claude, a command), it shows here as a card. Approving takes your
// approval PIN (set in tiny-axe with /remote pin) and, for a purchase, the
// exact total. The PIN never leaves this page: it's turned into a one-time
// proof for this approval, this decision and this total (PBKDF2, then
// HMAC), which tiny-axe checks on your machine. Three wrong PINs switch
// approvals off until you switch them on again at the machine.

import type { RealtimeChannel } from "@supabase/supabase-js";
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { renderChat } from "../api/_lib/chats/render.ts";
import { session, supabase } from "./auth.ts";
import { ACCEPT, Attachments, fileType, isImage, MAX_FILE, MAX_FILES, PendingFiles, upload, type Attachment, type Pending } from "./files.tsx";
import { call } from "./functions.ts";

type Message = {
  id: string;
  role: "user" | "assistant";
  body: string;
  status: "pending" | "working" | "answered" | "failed";
  reply_to: string | null;
  /** Null for messages from before conversations. */
  conversation: string | null;
  /** Images and files sent with it (none on older messages). */
  attachments?: Attachment[];
  created_at: string;
};

type Live = { text?: string; status?: string };

type ApprovalBody = {
  title: string;
  lines?: string[];
  checks?: { ok: boolean; text: string }[];
  // A purchase: the total to type, and how it's shown.
  total?: string;
  total_text?: string;
};

type Approval = {
  id: string;
  message_id: string | null;
  kind: "purchase" | "tool" | "model" | "command";
  body: ApprovalBody;
  nonce: string;
  salt: string;
  iterations: number;
  status: "pending" | "answered" | "closed";
  decision?: string | null;
  outcome: string | null;
  created_at: string;
  expires_at: string;
};

const OUTCOMES: Record<string, string> = {
  approved: "Approved: tiny-axe went ahead.",
  denied: "Denied: tiny-axe didn't do it.",
  wrong_pin: "Wrong PIN: tiny-axe didn't do it.",
  expired: "Expired: tiny-axe didn't do it.",
  withdrawn: "No longer needed.",
  refused: "tiny-axe refused it (see its reply).",
};

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The one-time proof tiny-axe checks: HMAC(PBKDF2(pin, salt), id|nonce|approve|total). */
async function proofFor(a: Approval, pin: string, total: string): Promise<string> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(a.salt), iterations: a.iterations },
    base,
    256,
  );
  const key = await crypto.subtle.importKey("raw", bits, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${a.id}|${a.nonce}|approve|${total}`)));
}

// The conversation the Chat tab is on; null for a new, empty one.
const KEPT = "remote-conversation";
const [conversation, setConversationTo] = createSignal<string | null>(
  (() => {
    try {
      return sessionStorage.getItem(KEPT);
    } catch {
      return null;
    }
  })(),
);
function setConversation(id: string | null) {
  setConversationTo(id);
  try {
    if (id) sessionStorage.setItem(KEPT, id);
    else sessionStorage.removeItem(KEPT);
  } catch {
    // Kept only as a convenience.
  }
}

/** Starts a new, empty chat. */
export const newChat = () => setConversation(null);

const byTime = (a: Message, b: Message) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);

export function RemoteChat() {
  const [messages, setMessages] = createStore<Message[]>([]);
  // What tiny-axe is doing about each message it's on, and its reply so far.
  const [live, setLive] = createStore<Record<string, Live>>({});
  const [approvals, setApprovals] = createStore<Approval[]>([]);
  const [online, setOnline] = createSignal(false);
  const [channelState, setChannelState] = createSignal<"joining" | "joined" | "down">("joining");
  const [problem, setProblem] = createSignal<string | null>(null);
  const [loaded, setLoaded] = createSignal(false);
  const [text, setText] = createSignal("");
  const [sending, setSending] = createSignal(false);
  // Files for the next message, uploading as soon as they're added.
  const [pending, setPending] = createStore<Pending[]>([]);
  const [dragging, setDragging] = createSignal(false);
  let picker: HTMLInputElement | undefined;
  let log: HTMLDivElement | undefined;
  let input: HTMLTextAreaElement | undefined;
  // Messages from the channel for a conversation the page doesn't know yet:
  // the one a send is starting, until its answer says which it is.
  let held: Message[] = [];

  const upsert = (m: Message) => {
    if (m.conversation !== conversation()) {
      if (sending()) held = [...held.filter((h) => h.id !== m.id), m].slice(-20);
      return;
    }
    const at = messages.findIndex((x) => x.id === m.id);
    if (at >= 0) setMessages(at, reconcile(m));
    else setMessages([...messages, m].sort(byTime));
    // A reply ends the live one.
    if (m.role === "assistant" && m.reply_to) setLive(m.reply_to, undefined!);
  };

  const upsertApproval = (a: Approval) => {
    const at = approvals.findIndex((x) => x.id === a.id);
    if (at >= 0) setApprovals(at, reconcile(a));
    else setApprovals([...approvals, a]);
  };

  const load = async () => {
    const showing = conversation();
    try {
      // Without a conversation there's nothing to show yet but the approvals.
      const { messages: kept, approvals: asked } = await call("ta-remote-history", showing ? { conversation: showing } : {});
      if (showing !== conversation()) return;
      setMessages(reconcile(showing ? (kept as Message[]).filter((m) => m.conversation === showing).sort(byTime) : [], { key: "id" }));
      setApprovals(reconcile((asked ?? []) as Approval[], { key: "id" }));
      setProblem(null);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setLoaded(true);
    }
  };

  createEffect(
    on(
      () => session()?.user.id,
      (owner) => {
        if (!owner || !supabase) return;
        const client = supabase;
        let channel: RealtimeChannel | undefined;
        let gone = false;

        load();
        client.realtime.setAuth().then(() => {
          if (gone) return;
          channel = client.channel(`remote:${owner}`, { config: { private: true } });
          channel
            .on("broadcast", { event: "message" }, ({ payload }) => upsert(payload as Message))
            .on("broadcast", { event: "approval" }, ({ payload }) => upsertApproval(payload as Approval))
            .on("broadcast", { event: "draft" }, ({ payload }) => setLive(payload.reply_to, (was) => ({ ...was, text: payload.text })))
            .on("broadcast", { event: "status" }, ({ payload }) => setLive(payload.reply_to, (was) => ({ ...was, status: payload.text })))
            .on("presence", { event: "sync" }, () => setOnline("tiny-axe" in channel!.presenceState()))
            .subscribe((status) => {
              if (status === "SUBSCRIBED") {
                setChannelState("joined");
                // Whatever changed while the channel was down.
                load();
              } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
                setChannelState("down");
                setOnline(false);
              }
            });
        });

        onCleanup(() => {
          gone = true;
          if (channel) client.removeChannel(channel);
        });
      },
    ),
  );

  // New chat: an empty log, and the box ready to type in.
  createEffect(
    on(
      conversation,
      (now) => {
        if (now !== null) return;
        setMessages([]);
        setLive(reconcile({}));
        setProblem(null);
        input?.focus();
      },
      { defer: true },
    ),
  );

  // Follow the conversation down, unless you've scrolled up to read.
  let pinned = true;
  createEffect(
    on(
      () => [messages.length, approvals.length, JSON.stringify(live)],
      () => {
        if (log && pinned) queueMicrotask(() => (log!.scrollTop = log!.scrollHeight));
      },
    ),
  );

  const addFiles = (list: FileList | File[] | null | undefined) => {
    for (const file of [...(list ?? [])]) {
      const type = fileType(file);
      if (!type) {
        setProblem(`${file.name} can't be sent: images, PDFs and text files only.`);
        continue;
      }
      if (file.size > MAX_FILE) {
        setProblem(`${file.name} is over ${MAX_FILE / 1024 / 1024} MB.`);
        continue;
      }
      if (pending.length >= MAX_FILES) {
        setProblem(`At most ${MAX_FILES} files a message.`);
        break;
      }
      const key = crypto.randomUUID();
      const preview = isImage(type) ? URL.createObjectURL(file) : null;
      setPending(pending.length, { key, name: file.name, type, size: file.size, preview, status: "uploading" });
      const update = (patch: Partial<Pending>) => setPending((f) => f.key === key, patch);
      upload(file, type).then(
        (id) => update({ status: "ready", id }),
        (e) => update({ status: "failed", error: (e as Error).message }),
      );
    }
  };

  const removeFile = (key: string) => {
    const gone = pending.find((f) => f.key === key);
    if (gone?.preview) URL.revokeObjectURL(gone.preview);
    setPending(pending.filter((f) => f.key !== key));
  };

  const uploading = () => pending.some((f) => f.status === "uploading");
  const ready = () => pending.filter((f) => f.status === "ready" && f.id).map((f) => f.id!);
  const canSend = () => !sending() && !uploading() && (text().trim() !== "" || ready().length > 0);

  const send = async (e: Event) => {
    e.preventDefault();
    const body = text().trim();
    if (!canSend()) return;
    setSending(true);
    try {
      const { message } = (await call("ta-remote-send", {
        body,
        conversation: conversation() ?? undefined,
        files: ready(),
      })) as { message: Message };
      for (const f of pending) if (f.preview) URL.revokeObjectURL(f.preview);
      setPending([]);
      if (conversation() === null) setConversation(message.conversation);
      upsert(message);
      for (const m of held) upsert(m);
      held = [];
      setText("");
      setProblem(null);
      pinned = true;
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setSending(false);
      input?.focus();
    }
  };

  // An approval for a message in this conversation, or for none while it waits.
  const cardsFor = (id: string | null) =>
    approvals.filter((a) => a.message_id === id && (id !== null || a.status === "pending"));

  const replyTo = (id: string) => messages.find((m) => m.role === "assistant" && m.reply_to === id);

  const waiting = (m: Message) => {
    if (m.status === "pending") return online() ? "sent; tiny-axe will pick it up in a moment" : "waiting for tiny-axe to be back";
    if (m.status === "failed" && !replyTo(m.id)) return "tiny-axe couldn't answer this";
    // Taken up, then tiny-axe went away: it won't run it again on its own.
    if (m.status === "working" && !online()) return "tiny-axe went offline while working on this; send it again once it's back";
    return null;
  };

  return (
    <div
      class="chat-box"
      classList={{ dragging: dragging() }}
      aria-label="Chat with tiny-axe"
      onDragOver={(e) => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files.length) return;
        e.preventDefault();
        setDragging(false);
        addFiles(e.dataTransfer.files);
        input?.focus();
      }}
    >
      <div class="chat-status">
        <span classList={{ "online-dot": true, on: online() }} aria-hidden="true" />
        <span class="chat-state">
          {online()
            ? "tiny-axe is online"
            : channelState() === "joining"
              ? "connecting…"
              : channelState() === "down"
                ? "not connected; trying again"
                : "tiny-axe is offline: messages wait until it's back (/remote on in tiny-axe)"}
        </span>
        <button type="button" class="new-chat" disabled={messages.length === 0} onClick={newChat}>
          New chat
        </button>
      </div>
      <div
        class="chat-log"
        ref={log}
        onScroll={() => {
          if (log) pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
        }}
      >
        <Show when={!loaded()}>
          <p class="empty">Loading…</p>
        </Show>
        <Show when={loaded() && messages.length === 0}>
          <p class="empty">A new chat. Ask tiny-axe something; it answers from your machine.</p>
        </Show>
        <ol class="transcript">
          <For each={messages}>
            {(m) => (
              <>
                <li class={`message ${m.role}`} classList={{ failed: m.status === "failed" }}>
                  <div class="who">{m.role === "user" ? "You" : "tiny-axe"}</div>
                  <Show when={(m.attachments ?? []).length > 0}>
                    <Attachments files={m.attachments!} />
                  </Show>
                  <Show when={m.body}>
                    <Show when={m.role === "assistant"} fallback={<div class="body plain">{m.body}</div>}>
                      <div class="body" innerHTML={renderChat(m.body)} />
                    </Show>
                  </Show>
                  <Show when={m.role === "user" && waiting(m)}>{(why) => <div class="note">{why()}</div>}</Show>
                </li>
                <For each={m.role === "user" ? cardsFor(m.id) : []}>{(a) => <ApprovalCard approval={a} onUpdate={upsertApproval} />}</For>
                <Show when={m.role === "user" && m.status === "working" && online() && !replyTo(m.id)}>
                  <li class="message assistant live" aria-live="polite">
                    <div class="who">tiny-axe</div>
                    <Show when={live[m.id]?.status}>{(s) => <div class="activity">{s()}</div>}</Show>
                    <Show when={live[m.id]?.text} fallback={<div class="body thinking">…</div>}>
                      {(t) => <div class="body" innerHTML={renderChat(t())} />}
                    </Show>
                  </li>
                </Show>
              </>
            )}
          </For>
          <For each={cardsFor(null)}>{(a) => <ApprovalCard approval={a} onUpdate={upsertApproval} />}</For>
        </ol>
      </div>
      <Show when={problem()}>{(p) => <p class="problem chat-problem">{p()}</p>}</Show>
      <Show when={pending.length > 0}>
        <PendingFiles files={pending} remove={removeFile} />
      </Show>
      <form class="chat-send" onSubmit={send}>
        <input
          ref={picker}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            addFiles(e.currentTarget.files);
            e.currentTarget.value = "";
          }}
        />
        <button type="button" class="attach" title="Add images or files" aria-label="Add images or files" onClick={() => picker?.click()}>
          📎
        </button>
        <textarea
          ref={input}
          rows={1}
          placeholder="Ask tiny-axe…"
          aria-label="Message"
          value={text()}
          onInput={(e) => setText(e.currentTarget.value)}
          onPaste={(e) => {
            // A pasted picture (a screenshot) becomes a file; pasted text stays text.
            if (e.clipboardData?.files.length) {
              e.preventDefault();
              addFiles(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            // Enter sends; shift+enter is a new line.
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) send(e);
          }}
        />
        <button type="submit" class="button" disabled={!canSend()}>
          {sending() ? "Sending…" : uploading() ? "Uploading…" : "Send"}
        </button>
      </form>
    </div>
  );
}

function ApprovalCard(props: { approval: Approval; onUpdate: (a: Approval) => void }) {
  const a = () => props.approval;
  const [pin, setPin] = createSignal("");
  const [total, setTotal] = createSignal("");
  const [busy, setBusy] = createSignal<"approve" | "deny" | null>(null);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 5000);
  onCleanup(() => clearInterval(timer));

  const expired = () => a().status === "pending" && Date.parse(a().expires_at) <= now();
  const open = () => a().status === "pending" && !expired();
  const purchase = () => a().kind === "purchase";

  const answer = async (decision: "approve" | "deny") => {
    if (busy()) return;
    setProblem(null);
    if (decision === "approve") {
      if (pin().length < 6) return setProblem("Type your approval PIN (set with /remote pin in tiny-axe).");
      if (purchase() && !total().trim()) return setProblem(`Type the total, ${a().body.total ?? ""}, to buy.`);
    }
    setBusy(decision);
    try {
      const body: Record<string, unknown> = { id: a().id, decision };
      if (decision === "approve") {
        const typed = purchase() ? total().trim() : "";
        body.total = typed;
        body.proof = await proofFor(a(), pin(), typed);
      }
      const { approval } = await call("ta-remote-approve", body);
      // The answer is in; the PIN goes.
      setPin("");
      props.onUpdate({ ...(approval as Approval), decision });
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const state = () => {
    if (a().status === "closed") return OUTCOMES[a().outcome ?? ""] ?? "Closed.";
    if (a().status === "answered") return a().decision === "deny" ? "Denied; telling tiny-axe…" : "Sent; tiny-axe is checking it…";
    if (expired()) return OUTCOMES.expired;
    return null;
  };

  return (
    <li class="message approval" classList={{ purchase: purchase(), done: !open() }}>
      <div class="who">{purchase() ? "tiny-axe wants to buy" : "tiny-axe asks"}</div>
      <div class="approval-title">{a().body.title}</div>
      <For each={a().body.lines ?? []}>{(line) => <div class="approval-line">{line}</div>}</For>
      <Show when={(a().body.checks ?? []).length > 0}>
        <ul class="approval-checks">
          <For each={a().body.checks}>{(c) => <li classList={{ ok: c.ok, failed: !c.ok }}>{c.ok ? "✓" : "✗"} {c.text}</li>}</For>
        </ul>
      </Show>
      <Show when={open()} fallback={<div class="note">{state()}</div>}>
        <form
          class="approval-form"
          onSubmit={(e) => {
            e.preventDefault();
            answer("approve");
          }}
        >
          <Show when={purchase()}>
            <label>
              Type the total{a().body.total_text ? ` (${a().body.total_text})` : ""}
              <input inputmode="decimal" autocomplete="off" value={total()} onInput={(e) => setTotal(e.currentTarget.value)} />
            </label>
          </Show>
          <label>
            Approval PIN
            <input type="password" autocomplete="off" value={pin()} onInput={(e) => setPin(e.currentTarget.value)} />
          </label>
          <div class="approval-buttons">
            <button type="submit" class="button approve" disabled={busy() !== null}>
              {busy() === "approve" ? "Checking…" : purchase() ? "Buy" : "Approve"}
            </button>
            <button type="button" class="button" disabled={busy() !== null} onClick={() => answer("deny")}>
              {busy() === "deny" ? "Denying…" : "Deny"}
            </button>
          </div>
          <div class="note">
            Waits until {new Date(a().expires_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}; then it's a no.
          </div>
        </form>
      </Show>
      <Show when={problem()}>{(p) => <div class="note problem-note">{p()}</div>}</Show>
    </li>
  );
}
