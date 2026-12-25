defmodule TinyAxeRelay.Router do
  @moduledoc """
  `GET /v1/bridge` is a bridge connecting, with its token. `POST /v1/m/<mailbox>` is a phone:
  it gets the bridge's own status and answer, 503 when that bridge isn't connected, or 504 when
  it doesn't answer. `GET /health` is for the host. Browsers and anything else get a bare 404.
  """
  @behaviour Plug
  import Plug.Conn
  alias TinyAxeRelay.{Limits, Socket}

  @impl true
  def init(ctx), do: ctx

  @impl true
  def call(conn, ctx) do
    conn = conn |> put_resp_header("cache-control", "no-store") |> put_resp_content_type("text/plain", nil)

    case {conn.method, conn.path_info, get_req_header(conn, "origin")} do
      {"GET", ["health"], _} -> send_resp(conn, 200, "ok")
      {"GET", ["v1", "bridge"], []} -> bridge(conn, ctx)
      {"POST", ["v1", "m", box], []} -> phone(conn, ctx, box)
      _ -> send_resp(conn, 404, "")
    end
  end

  defp bridge(conn, ctx) do
    with true <- Limits.ok?(ctx.counts, {:connect, address(conn, ctx)}, ctx.limits.connects) || 429,
         ["websocket"] <- conn |> get_req_header("upgrade") |> Enum.map(&String.downcase/1),
         ["Bearer " <> token] <- get_req_header(conn, "authorization"),
         true <- token =~ ~r/^[a-f0-9]{64}$/,
         box = TinyAxeRelay.mailbox(token),
         true <- ctx.allow == nil or box in ctx.allow || 403,
         true <- Registry.count(ctx.boxes) < ctx.limits.bridges || 503 do
      upgrade_adapter(conn, :websocket, {Socket, {ctx, box}, [timeout: 60_000, max_frame_size: ctx.limits.answer + 100]})
    else
      status when is_integer(status) -> send_resp(conn, status, "")
      _ -> send_resp(conn, 404, "")
    end
  end

  defp phone(conn, ctx, box) do
    with true <- box =~ ~r/^[a-f0-9]{64}$/ || 404,
         true <- Limits.ok?(ctx.counts, {:address, address(conn, ctx)}, ctx.limits.address) || 429,
         [{socket, _}] <- Registry.lookup(ctx.boxes, box),
         true <- Limits.ok?(ctx.counts, {:mailbox, box}, ctx.limits.mailbox) || 429,
         {:ok, wire, conn} <- read_body(conn, length: ctx.limits.message, read_timeout: 15_000),
         # Sealed messages are hex, and nothing else is passed on.
         true <- wire =~ ~r/\A[a-f0-9]+\z/ || 400 do
      {status, answer} = Socket.ask(socket, wire, ctx.wait)
      send_resp(conn, status, answer)
    else
      [] -> send_resp(conn, 503, "")
      {:more, _, conn} -> send_resp(conn, 413, "")
      {:error, _} -> send_resp(conn, 400, "")
      status -> send_resp(conn, status, "")
    end
  end

  # Fly adds the caller's address itself; anywhere else that header could be made up.
  defp address(conn, %{proxied: true}), do: List.first(get_req_header(conn, "fly-client-ip")) || conn.remote_ip
  defp address(conn, _), do: conn.remote_ip
end
