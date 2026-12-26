defmodule TinyAxe.Router do
  @moduledoc """
  The one route, `POST /v1/chat`. Anything else gets a bare 404, browsers (an Origin header)
  included. A request that can't be opened, is outside the 90-second window or is a replay gets
  a bare 401, so nothing is learned without the key. An address sending too much, or failing
  too often, gets a bare 429 for the rest of the minute (`TinyAxe.Limiter`).
  """
  @behaviour Plug
  import Plug.Conn
  alias TinyAxe.{Protocol, Replay, Session, Sessions}

  @max_body 160_000
  @legacy_wait 170_000
  @max_dogear 20_000
  # The most conversation one answer carries, in bytes of JSON (twice that once sealed). A single
  # longer turn still goes, alone. Kept well under the relay's limit and quick on a slow connection.
  @page 120_000
  # How much of each waiting message the phone is shown; taking one out gives all of it.
  @glimpse 300

  @impl true
  def init(name), do: name

  @impl true
  def call(conn, name) do
    ctx = TinyAxe.Bridge.ctx(name)

    conn =
      conn
      |> put_resp_header("cache-control", "no-store")
      |> put_resp_content_type("text/plain", nil)

    cond do
      conn.method != "POST" or conn.request_path != "/v1/chat" or get_req_header(conn, "origin") != [] ->
        send_resp(conn, 404, "")

      TinyAxe.Limiter.check(ctx.limiter, conn.remote_ip) == :limited ->
        send_resp(conn, 429, "")

      true ->
        case read(conn) do
          {:ok, wire, conn} -> {status, body} = opened(ctx, wire, conn.remote_ip); send_resp(conn, status, body)
          {:too_big, conn} -> send_resp(conn, 413, "")
          :error -> send_resp(conn, 401, "")
        end
    end
  end

  @doc "Answers a sealed message that came another way than this route: `{status, sealed answer}`."
  def answer(ctx, wire, from) do
    cond do
      TinyAxe.Limiter.check(ctx.limiter, from) == :limited -> {429, ""}
      byte_size(wire) > @max_body -> {413, ""}
      true -> opened(ctx, wire, from)
    end
  end

  defp opened(ctx, wire, from) do
    with {:ok, nonce, %{"type" => "request", "time" => time} = packet} <- Protocol.open(wire, ctx.key),
         :ok <- Replay.check(ctx.replay, nonce, time) do
      # The computer's own screen speaks this protocol too, and isn't a phone.
      unless match?(%{"from" => "computer"}, packet["body"]), do: TinyAxe.Limiter.seen(ctx.limiter, from)
      body = dispatch(ctx, packet["body"])
      {200, Protocol.seal(%{type: "reply", requestId: nonce, body: body}, ctx.key)}
    else
      _ -> TinyAxe.Limiter.failed(ctx.limiter, from); {401, ""}
    end
  end

  defp read(conn) do
    case read_body(conn, length: @max_body, read_timeout: 10_000) do
      {:ok, wire, conn} -> {:ok, wire, conn}
      {:more, _, conn} -> {:too_big, conn}
      _ -> :error
    end
  end

  defp dispatch(ctx, %{"kind" => "ping"}),
    do: %{kind: "ready", host: ctx.host,
      features: ["sessions", "providers", "background", "folders", "approvals", "history", "rename", "dogears", "browse", "activity", "queue"]}
      |> Map.merge(TinyAxe.Network.about(ctx.name))
      |> maybe(:relay, TinyAxe.Relay.for_phones(ctx.name))

  defp dispatch(ctx, %{"kind" => "sessions"}),
    do: %{kind: "sessions", host: ctx.host, sessions: summaries(ctx, Sessions.list(ctx))}
      |> maybe(:local, TinyAxe.Network.about(ctx.name)[:local])
      |> maybe(:relay, TinyAxe.Relay.for_phones(ctx.name))

  # Sessions moved to History: the same summaries, with `ended`, when each was moved there.
  defp dispatch(ctx, %{"kind" => "history"}),
    do: %{kind: "history", sessions: summaries(ctx, Sessions.history(ctx))}

  defp dispatch(ctx, %{"kind" => kind, "thread" => thread}) when kind in ~w(archive restore) do
    with :ok <- safe(fn -> Sessions.move(ctx, if(kind == "archive", do: :archive, else: :restore), thread) end) do
      %{kind: if(kind == "archive", do: "archived", else: "restored"), thread: thread}
    else
      {:error, message} -> error(message)
      _ -> error(Sessions.expired())
    end
  end

  defp dispatch(ctx, %{"kind" => "rename", "thread" => thread, "title" => title}) when is_binary(title) do
    title = title |> String.split(~r/\s+/u, trim: true) |> Enum.join(" ")

    with true <- title != "" or {:error, "Give the session a name."},
         true <- String.length(title) <= 120 or {:error, "Keep the name to 120 characters."},
         pid when is_pid(pid) <- Sessions.find(ctx, thread),
         :ok <- safe(fn -> Session.rename(pid, title) end) do
      %{kind: "renamed", thread: thread, title: title}
    else
      {:error, message} -> error(message)
      _ -> error(Sessions.expired())
    end
  end

  # Dog ears. Every change answers with the whole list, so the phone never has to guess.
  defp dispatch(ctx, %{"kind" => "dogears"}), do: dogears(ctx)

  defp dispatch(ctx, %{"kind" => "dogear", "thread" => thread, "text" => text} = body) when is_binary(text) do
    with true <- (String.trim(text) != "" and String.length(text) <= @max_dogear) or {:error, "That piece is too long to dog-ear."},
         pid when is_pid(pid) <- Sessions.find(ctx, thread),
         %{} = s <- safe(fn -> Session.info(pid) end),
         line = excerpt_line(s, body["turn"], text),
         :ok <- TinyAxe.Store.add_dogear(ctx.store, %{kind: "clip", text: text, session: s.id, title: s.title, provider: s.provider, sourceLine: line}) do
      dogears(ctx)
    else
      {:error, message} -> error(message)
      _ -> error(Sessions.expired())
    end
  end

  defp dispatch(ctx, %{"kind" => "dogear-heading", "text" => text}) when is_binary(text) do
    text = text |> String.split(~r/\s+/u, trim: true) |> Enum.join(" ")

    with true <- (text != "" and String.length(text) <= 120) or {:error, "Give the heading 1 to 120 characters."},
         :ok <- TinyAxe.Store.add_dogear(ctx.store, %{kind: "heading", text: text}) do
      dogears(ctx)
    else
      {:error, message} -> error(message)
    end
  end

  defp dispatch(ctx, %{"kind" => "undogear", "id" => id}) when is_binary(id) do
    TinyAxe.Store.remove_dogear(ctx.store, id)
    dogears(ctx)
  end

  defp dispatch(ctx, %{"kind" => "order-dogears", "ids" => ids}) when is_list(ids) do
    TinyAxe.Store.order_dogears(ctx.store, ids)
    dogears(ctx)
  end

  # The phone sees each folder's name and where it is, written from your home folder.
  defp dispatch(ctx, %{"kind" => "folders"}) do
    start = TinyAxe.Store.start_folder(ctx.store)

    %{kind: "folders", folders: Enum.map(TinyAxe.Store.folders(ctx.store), &shown_folder/1)}
    |> maybe(:start, if(start && File.dir?(start), do: %{name: Path.basename(start), path: TinyAxe.Folders.tilde(start)}))
  end

  # The folder to offer first for new sessions. It is only a suggestion: agents get in when a
  # session is started there, with the access chosen then.
  defp dispatch(ctx, %{"kind" => "start-folder", "path" => path}) when is_binary(path) do
    case allowed(ctx, path) do
      {:ok, dir} -> TinyAxe.Store.set_start_folder(ctx.store, dir); dispatch(ctx, %{"kind" => "folders"})
      {:error, message} -> error(message)
    end
  end

  defp dispatch(ctx, %{"kind" => "close-folder", "id" => id}) when is_binary(id) do
    folder = Enum.find(TinyAxe.Store.folders(ctx.store), &(&1.id == id))
    if folder, do: TinyAxe.Store.remove_folder(ctx.store, folder.path)
    dispatch(ctx, %{"kind" => "folders"})
  end

  # What the computer's own screen shows: every open session, one of them in full, the latest
  # decisions and the phones that have connected. Unlike `session`, it marks nothing as seen.
  defp dispatch(ctx, %{"kind" => "activity"} = body) do
    list = Sessions.list(ctx)
    pid = Enum.any?(list, &(&1.id == body["thread"])) && Sessions.find(ctx, body["thread"])

    %{kind: "activity", host: ctx.host, sessions: summaries(ctx, list), phones: TinyAxe.Limiter.phones(ctx.limiter),
      audit: TinyAxe.Store.recent_audit(ctx.store, 30)}
    |> maybe(:session, if(is_pid(pid), do: activity(ctx, safe(fn -> Session.peek(pid) end))))
    |> maybe(:relay, with(%{} = relay <- TinyAxe.Relay.about(ctx.name), do: Map.take(relay, [:on, :state, :mailbox])))
    |> maybe(:awake, TinyAxe.Awake.on?(ctx.name))
  end

  # Whether phones can reach this computer away from home.
  defp dispatch(ctx, %{"kind" => "relay", "on" => on}) when is_boolean(on) do
    if TinyAxe.Relay.turn(ctx.name, on) == :ok,
      do: %{kind: "relay", on: on}, else: error("This bridge has no relay.")
  end

  # Whether this computer stays awake while it is plugged in.
  defp dispatch(ctx, %{"kind" => "awake", "on" => on}) when is_boolean(on) do
    if TinyAxe.Awake.turn(ctx.name, on) == :ok,
      do: %{kind: "awake", on: on}, else: error("This computer can’t be kept awake from here.")
  end

  # Looking for a project folder on this computer, and opening one for agents. `ask: false` is
  # full access: agents there act without asking. The phone checks Face ID before it sends that.
  defp dispatch(_ctx, %{"kind" => "browse"} = body) do
    case TinyAxe.Folders.browse(body["path"]) do
      {:ok, found} -> found |> Map.reject(fn {_, v} -> v == nil end) |> Map.put(:kind, "browse")
      {:error, message} -> error(message)
    end
  end

  defp dispatch(ctx, %{"kind" => "open-folder", "path" => path, "ask" => ask}) when is_binary(path) and is_boolean(ask) do
    case allowed(ctx, path) do
      {:ok, dir} -> %{kind: "folder", folder: shown_folder(TinyAxe.Store.add_folder(ctx.store, dir, ask))}
      {:error, message} -> error(message)
    end
  end

  defp dispatch(ctx, %{"kind" => "approve", "thread" => thread, "call" => call, "allow" => allow})
       when is_binary(call) and is_boolean(allow) do
    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         :ok <- safe(fn -> Session.answer(pid, call, allow) end) do
      %{kind: "approved", thread: thread, call: call}
    else
      {:error, message} -> error(message)
      _ -> error(Sessions.expired())
    end
  end

  # The phone says which turn it has up to (`after`) and how much of the reply being written, and
  # gets what is new. Reading changes nothing here, so a phone may ask again on another network;
  # it says what it saw with `seen`. Older phones leave `after` out: they get the whole
  # conversation, and asking counts as seeing it.
  defp dispatch(ctx, %{"kind" => "session", "thread" => thread} = body) do
    paged = is_integer(body["after"])

    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         s when is_map(s) <- safe(fn -> if paged, do: Session.peek(pid), else: Session.view(pid) end) do
      # A phone ahead of this computer has turns from before its database was replaced.
      since = if paged and body["after"] in 0..s.last, do: body["after"], else: 0
      turns = if paged, do: page(s, since + 1, s.last), else: %{turns: s.turns}

      %{kind: "session", thread: thread, provider: s.provider, state: s.state, title: s.title,
        started: s[:created] || s.updated, updated: s.updated}
      |> Map.merge(turns)
      |> maybe(:ended, s[:archived])
      |> maybe(:folder, folder_names(ctx)[s[:folder]])
      |> maybe(:approval, s[:approval])
      |> maybe(:steps, if(s[:steps] not in [nil, []], do: s[:steps]))
      |> maybe(:pending, s.pending)
      |> Map.merge(if paged, do: written(s, body["live"]), else: %{})
      |> maybe(:partial, if(not paged and s.partial != "", do: s.partial))
      |> maybe(:unsent, s[:unsent])
      |> Map.merge(if paged, do: %{queue: Enum.map(s.queue, &glimpse/1), held: s.held}, else: %{})
      |> maybe(:error, s.error)
    else
      _ -> error(Sessions.expired())
    end
  end

  # Earlier turns, a page at a time: the newest ones before turn `before`.
  defp dispatch(ctx, %{"kind" => "turns", "thread" => thread, "before" => before}) when is_integer(before) do
    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         s when is_map(s) <- safe(fn -> Session.peek(pid) end) do
      Map.merge(%{kind: "turns", thread: thread}, page(s, 1, min(before - 1, s.last)))
    else
      _ -> error(Sessions.expired())
    end
  end

  defp dispatch(ctx, %{"kind" => "seen", "thread" => thread, "updated" => updated}) when is_integer(updated) do
    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         :ok <- safe(fn -> Session.seen(pid, updated) end) do
      %{kind: "seen", thread: thread}
    else
      _ -> error(Sessions.expired())
    end
  end

  # Takes a waiting message back, to change it or drop it.
  defp dispatch(ctx, %{"kind" => "unqueue", "thread" => thread, "id" => id}) when is_binary(id) do
    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         {:ok, text} <- safe(fn -> Session.unqueue(pid, id) end) do
      %{kind: "unqueued", thread: thread, text: text}
    else
      :gone -> error("That message was already sent or removed.")
      _ -> error(Sessions.expired())
    end
  end

  # Sends the messages that were held after a failure, a stop or a restart.
  defp dispatch(ctx, %{"kind" => "resume", "thread" => thread}) do
    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         :ok <- safe(fn -> Session.resume(pid) end) do
      Sessions.next(ctx)
      %{kind: "resumed", thread: thread}
    else
      _ -> error(Sessions.expired())
    end
  end

  defp dispatch(ctx, %{"kind" => "stop", "thread" => thread}) do
    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         :ok <- safe(fn -> Session.stop_job(pid) end) do
      %{kind: "stopped", thread: thread}
    else
      _ -> error(Sessions.expired())
    end
  end

  defp dispatch(ctx, %{"kind" => "providers"}) do
    case safe(fn -> TinyAxe.Providers.get(ctx.providers, Map.keys(ctx.agents)) end) do
      list when is_list(list) -> %{kind: "providers", providers: list}
      _ -> error("Couldn’t check the agents on this computer.")
    end
  end

  defp dispatch(ctx, %{"kind" => "chat"} = body) do
    background = body["background"] == true

    case safe(fn -> Sessions.chat(ctx, body, if(background, do: nil, else: self())) end) do
      {:queued, thread} -> %{kind: "queued", thread: thread}
      {:started, thread} when background -> %{kind: "started", thread: thread}
      {:started, thread} -> wait(ctx, thread)
      {:error, message} -> error(message)
      :error -> error(Session.failed())
    end
  end

  defp dispatch(_ctx, %{"kind" => kind}) when kind in ~w(session turns seen stop unqueue resume approve archive restore rename dogear),
    do: error(Sessions.expired())

  defp dispatch(_ctx, _body), do: error("Update the Tiny Axe bridge on this computer.")

  # Older phones wait for the answer on the same request.
  defp wait(ctx, thread) do
    receive do
      {:tiny_axe_job, ^thread, {:ok, text, _cli}} -> %{kind: "answer", text: text, thread: thread}
      {:tiny_axe_job, ^thread, _} -> error(Session.failed())
    after
      @legacy_wait ->
        if pid = Sessions.find(ctx, thread), do: safe(fn -> Session.stop_job(pid) end)
        error(Session.failed())
    end
  end

  defp summaries(ctx, list) do
    names = folder_names(ctx)

    for x <- list do
      x
      |> Map.drop([:folder, :waiting, :created, :archived, :queued, :held])
      |> Map.put(:started, x[:created] || x.updated)
      |> maybe(:ended, x[:archived])
      |> maybe(:folder, names[x[:folder]])
      |> maybe(:waiting, x[:waiting] || nil)
      |> maybe(:queued, if(x.queued > 0, do: x.queued))
    end
  end

  # The newest turns numbered `from` to `to` that fit in one answer. `first` is the number of the
  # first one sent, `last` the newest there is and `oldest` the oldest still kept.
  defp page(s, from, to) do
    oldest = s.last - length(s.turns) + 1

    {turns, _} =
      s.turns
      |> Enum.with_index(oldest)
      |> Enum.reverse()
      |> Enum.filter(fn {_, n} -> n >= from and n <= to end)
      |> Enum.reduce_while({[], 0}, fn {turn, _}, {taken, size} ->
        size = size + byte_size(JSON.encode!(turn))
        if taken == [] or size <= @page, do: {:cont, {[turn | taken], size}}, else: {:halt, {taken, size}}
      end)

    %{turns: turns, first: max(to, oldest - 1) - length(turns) + 1, last: s.last, oldest: oldest}
  end

  # The reply being written, from where the phone has it up to. `id` changes when it starts over.
  # `from` and `to` are places in it that the phone only hands back.
  defp written(%{partial: text, writing: id}, live) when is_binary(text) and text != "" do
    from =
      case live do
        %{"id" => ^id, "at" => at} when is_integer(at) and at >= 0 and at <= byte_size(text) -> if boundary?(text, at), do: at, else: 0
        _ -> 0
      end

    to = back(text, min(from + @page, byte_size(text)))
    %{partial: binary_part(text, from, to - from), live: %{id: id, from: from, to: to}}
  end

  defp written(_s, _live), do: %{}

  # Never cuts a character in half.
  defp back(text, at), do: if(boundary?(text, at), do: at, else: back(text, at - 1))
  defp boundary?(text, at), do: at in [0, byte_size(text)] or Bitwise.band(:binary.at(text, at), 0xC0) != 0x80

  defp excerpt_line(s, turn, text) when is_integer(turn) do
    first = s.last - length(s.turns) + 1
    if turn >= first and turn <= s.last, do: get_in(Enum.at(s.turns, turn - first), [:sourceLines, text])
  end
  defp excerpt_line(_, _, _), do: nil

  defp dogears(ctx) do
    list = for d <- TinyAxe.Store.dogears(ctx.store), do: Map.reject(d, fn {_, v} -> v in [nil, false] end)
    %{kind: "dogears", dogears: list}
  end

  # One that was allowed on the computer may be anywhere, so it is matched before the rules for new ones.
  defp allowed(ctx, path) do
    known = Enum.find(TinyAxe.Store.folders(ctx.store), &(path in [&1.path, TinyAxe.Folders.tilde(&1.path)]))
    if known, do: {:ok, known.path}, else: TinyAxe.Folders.openable(path)
  end

  defp glimpse(%{id: id, text: text}),
    do: %{id: id, text: if(String.length(text) > @glimpse, do: String.slice(text, 0, @glimpse) <> "…", else: text)}

  defp activity(ctx, %{} = s) do
    last = List.last(s.turns) || %{prompt: nil, answer: nil}

    %{thread: s.id, provider: s.provider, title: s.title, state: s.state, steps: s.steps, prompt: s.pending || last.prompt}
    |> maybe(:answer, if(s.pending, do: s.partial, else: last.answer))
    |> maybe(:folder, folder_names(ctx)[s[:folder]])
    |> maybe(:approval, s.approval)
    |> maybe(:error, s.error)
  end

  defp activity(_ctx, _), do: nil

  defp shown_folder(f), do: %{id: f.id, name: f.name, path: TinyAxe.Folders.tilde(f.path), ask: f.ask}

  defp folder_names(ctx), do: Map.new(TinyAxe.Store.folders(ctx.store), &{&1.id, &1.name})

  defp safe(fun) do
    fun.()
  catch
    :exit, _ -> :error
  end

  defp maybe(map, _key, nil), do: map
  defp maybe(map, key, value), do: Map.put(map, key, value)

  defp error(message), do: %{kind: "error", message: message}
end
