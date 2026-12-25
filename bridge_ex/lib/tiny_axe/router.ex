defmodule TinyAxe.Router do
  @moduledoc """
  The one route, `POST /v1/chat`. Anything else gets a bare 404, browsers (an Origin header)
  included. A request that can't be opened, is outside the 90-second window or is a replay gets
  a bare 401, so nothing is learned without the key.
  """
  @behaviour Plug
  import Plug.Conn
  alias TinyAxe.{Protocol, Replay, Session, Sessions}

  @max_body 160_000
  @legacy_wait 170_000

  @impl true
  def init(name), do: name

  @impl true
  def call(conn, name) do
    ctx = TinyAxe.Bridge.ctx(name)

    conn =
      conn
      |> put_resp_header("cache-control", "no-store")
      |> put_resp_content_type("text/plain", nil)

    if conn.method != "POST" or conn.request_path != "/v1/chat" or get_req_header(conn, "origin") != [] do
      send_resp(conn, 404, "")
    else
      handle(conn, ctx)
    end
  end

  defp handle(conn, ctx) do
    with {:ok, wire, conn} <- read(conn),
         {:ok, nonce, %{"type" => "request", "time" => time} = packet} <- Protocol.open(wire, ctx.key),
         :ok <- Replay.check(ctx.replay, nonce, time) do
      body = dispatch(ctx, packet["body"])
      send_resp(conn, 200, Protocol.seal(%{type: "reply", requestId: nonce, body: body}, ctx.key))
    else
      {:too_big, conn} -> send_resp(conn, 413, "")
      _ -> send_resp(conn, 401, "")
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
    do: %{kind: "ready", host: ctx.host, features: ["sessions", "providers", "background"]}

  defp dispatch(ctx, %{"kind" => "sessions"}),
    do: %{kind: "sessions", host: ctx.host, sessions: Sessions.list(ctx)}

  defp dispatch(ctx, %{"kind" => "session", "thread" => thread}) do
    with pid when is_pid(pid) <- Sessions.find(ctx, thread),
         s when is_map(s) <- safe(fn -> Session.view(pid) end) do
      %{kind: "session", thread: thread, provider: s.provider, turns: s.turns, state: s.state}
      |> maybe(:pending, s.pending)
      |> maybe(:partial, if(s.partial != "", do: s.partial))
      |> maybe(:error, s.error)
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
      {:started, thread} when background -> %{kind: "started", thread: thread}
      {:started, thread} -> wait(ctx, thread)
      {:error, message} -> error(message)
      :error -> error(Session.failed())
    end
  end

  defp dispatch(_ctx, %{"kind" => kind}) when kind in ~w(session stop),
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

  defp safe(fun) do
    fun.()
  catch
    :exit, _ -> :error
  end

  defp maybe(map, _key, nil), do: map
  defp maybe(map, key, value), do: Map.put(map, key, value)

  defp error(message), do: %{kind: "error", message: message}
end
