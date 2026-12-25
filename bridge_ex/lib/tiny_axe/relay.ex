defmodule TinyAxe.Relay do
  @moduledoc """
  Reaches phones that are away from home. The bridge keeps one connection open to the relay
  (`relay/` in this repository), which hands it the sealed messages phones post to this
  computer's mailbox and takes the sealed answers back. The relay never gets the key: the
  bridge shows it a token made from the key, and the mailbox's name is made from the token.

  Messages from there are opened, checked for age and replays, and limited like any other
  (`TinyAxe.Router.answer/3`). It reconnects by itself after a lost network or a sleep.
  """
  use GenServer
  alias TinyAxe.{Bridge, Router, Store}

  # The hosted relay. TINY_AXE_RELAY names another, and an empty one means none.
  @hosted "https://tiny-axe-relay.fly.dev"
  @ping 20_000
  @slowest 30_000

  def start_link(opts), do: GenServer.start_link(__MODULE__, opts, name: name(opts[:bridge]))
  defp name(bridge), do: Module.concat(bridge, Relay)

  @doc "The relay's address, or nil where there is none."
  def url, do: with("" <- System.get_env("TINY_AXE_RELAY", @hosted || ""), do: nil)

  @doc "What screens show: `%{on, state, url}`, where `state` is off, connecting, ready or refused. A relay that lets in only computers it was told about refuses others; `mailbox` is then what to tell it. Nil without a relay."
  def about(bridge), do: :persistent_term.get({__MODULE__, bridge}, nil)

  @doc "The address phones use while this is on, or nil."
  def for_phones(bridge), do: (case about(bridge) do %{on: true, url: url} -> url; _ -> nil end)

  @doc "Turns it on or off, and remembers that."
  def turn(bridge, on), do: if(about(bridge), do: GenServer.call(name(bridge), {:turn, on}, 15_000))

  def token(key), do: digest("tiny-axe relay token " <> key)
  def mailbox(key), do: digest("tiny-axe relay mailbox " <> token(key))
  defp digest(text), do: :crypto.hash(:sha512, text) |> binary_part(0, 32) |> Base.encode16(case: :lower)

  @impl true
  def init(opts) do
    # Connections are linked to nothing else, and a crash report must not show the key.
    Process.flag(:sensitive, true)
    ctx = Bridge.ctx(opts[:bridge])
    s = %{bridge: opts[:bridge], ctx: ctx, url: opts[:url], on: Store.setting(ctx.store, "relay") != "off",
          conn: nil, ref: nil, ws: nil, status: nil, wait: 1_000, answered: true, timer: nil}
    {:ok, s |> tell(:connecting) |> later(0)}
  end

  @impl true
  def handle_call({:turn, on}, _from, s) do
    Store.put_setting(s.ctx.store, "relay", if(on, do: "on", else: "off"))
    s = %{drop(s) | on: on, wait: 1_000}
    {:reply, :ok, s |> tell(:connecting) |> later(0)}
  end

  @impl true
  def handle_info(:connect, %{on: true, conn: nil} = s), do: {:noreply, connect(s)}
  def handle_info(:connect, s), do: {:noreply, s}

  # A connection that died in its sleep looks open, so each ping has to be answered by the next.
  def handle_info({:ping, ref}, %{ref: ref, ws: ws} = s) when ws != nil do
    if s.answered do
      Process.send_after(self(), {:ping, ref}, @ping)
      {:noreply, push(%{s | answered: false}, :ping)}
    else
      {:noreply, lost(s)}
    end
  end

  # One that never finished connecting.
  def handle_info({:ping, ref}, %{ref: ref} = s) when ref != nil, do: {:noreply, lost(s)}
  def handle_info({:ping, _}, s), do: {:noreply, s}

  # An answer for a phone, unless the connection it came by is gone.
  def handle_info({:answer, ref, n, status, body}, %{ref: ref, ws: ws} = s) when ws != nil,
    do: {:noreply, push(s, {:text, "#{n} #{status} #{body}"})}

  def handle_info({:answer, _, _, _, _}, s), do: {:noreply, s}

  def handle_info(message, %{conn: conn} = s) when conn != nil do
    case Mint.WebSocket.stream(conn, message) do
      {:ok, conn, parts} -> {:noreply, Enum.reduce(parts, %{s | conn: conn}, &part/2)}
      {:error, conn, _, _} -> {:noreply, lost(%{s | conn: conn})}
      :unknown -> {:noreply, s}
    end
  end

  def handle_info(_, s), do: {:noreply, s}

  defp connect(s) do
    uri = URI.parse(s.url)
    {http, ws, tls} = if uri.scheme == "https", do: {:https, :wss, [cacerts: :public_key.cacerts_get()]}, else: {:http, :ws, []}

    with {:ok, conn} <- Mint.HTTP.connect(http, uri.host, uri.port, protocols: [:http1], transport_opts: [timeout: 8_000] ++ tls),
         {:ok, conn, ref} <- Mint.WebSocket.upgrade(ws, conn, "/v1/bridge", [{"authorization", "Bearer " <> token(s.ctx.key)}]) do
      Process.send_after(self(), {:ping, ref}, @ping)
      %{s | conn: conn, ref: ref, ws: nil, status: nil, answered: true}
    else
      {:error, conn, _} -> lost(%{s | conn: conn})
      {:error, _} -> lost(s)
    end
  end

  defp part({:status, ref, status}, %{ref: ref} = s), do: %{s | status: status}

  defp part({:headers, ref, headers}, %{ref: ref, conn: conn} = s) when conn != nil do
    case Mint.WebSocket.new(conn, ref, s.status, headers) do
      {:ok, conn, ws} -> tell(%{s | conn: conn, ws: ws, wait: 1_000}, :ready)
      {:error, conn, _} -> lost(%{s | conn: conn}, if(s.status == 403, do: :refused, else: :connecting))
    end
  end

  defp part({:data, ref, data}, %{ref: ref, ws: ws} = s) when ws != nil do
    case Mint.WebSocket.decode(ws, data) do
      {:ok, ws, frames} -> Enum.reduce(frames, %{s | ws: ws}, &frame/2)
      {:error, _, _} -> lost(s)
    end
  end

  defp part({:error, ref, _}, %{ref: ref} = s), do: lost(s)
  defp part(_, s), do: s

  defp frame(_, %{ws: nil} = s), do: s
  defp frame({:pong, _}, s), do: %{s | answered: true}
  defp frame({:ping, data}, s), do: push(s, {:pong, data})
  defp frame({:close, _, _}, s), do: lost(s)

  defp frame({:text, text}, s) do
    with [n, wire] <- String.split(text, " ", parts: 2) do
      me = self()
      %{ref: ref, ctx: ctx} = s

      Task.Supervisor.start_child(ctx.tasks, fn ->
        {status, body} = Router.answer(ctx, wire, :relay)
        send(me, {:answer, ref, n, status, body})
      end)
    end

    %{s | answered: true}
  end

  defp frame(_, s), do: s

  defp push(s, frame) do
    with {:ok, ws, data} <- Mint.WebSocket.encode(s.ws, frame),
         {:ok, conn} <- Mint.WebSocket.stream_request_body(s.conn, s.ref, data) do
      %{s | ws: ws, conn: conn}
    else
      _ -> lost(s)
    end
  end

  # Tries again after a wait that doubles each time, up to half a minute.
  defp lost(s, state \\ :connecting) do
    s = drop(s)
    # Refused, it keeps asking, and says so until it is let in.
    %{s | wait: min(s.wait * 2, @slowest)} |> tell(state) |> later(s.wait)
  end

  defp drop(s) do
    if s.conn, do: Mint.HTTP.close(s.conn)
    %{s | conn: nil, ref: nil, ws: nil}
  end

  defp later(%{on: false} = s, _), do: s

  defp later(s, wait) do
    if s.timer, do: Process.cancel_timer(s.timer)
    %{s | timer: Process.send_after(self(), :connect, wait)}
  end

  defp tell(s, state) do
    about = %{on: s.on, state: if(s.on, do: state, else: :off), url: s.url}
    about = if about.state == :refused, do: Map.put(about, :mailbox, mailbox(s.ctx.key)), else: about
    if about != about(s.bridge), do: :persistent_term.put({__MODULE__, s.bridge}, about)
    s
  end
end
