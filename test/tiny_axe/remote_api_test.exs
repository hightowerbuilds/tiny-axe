defmodule TinyAxe.Remote.ApiTest do
  use ExUnit.Case, async: true

  alias TinyAxe.Remote.Api

  # Sends `/<kb>` as that many 1 KB chunks, with no length up front, so only
  # the bytes themselves say how big the file is.
  defmodule Chunks do
    @behaviour Plug

    @impl true
    def init(opts), do: opts

    @impl true
    def call(%Plug.Conn{path_info: [kb]} = conn, test) do
      conn = Plug.Conn.send_chunked(conn, 200)

      Enum.reduce_while(1..String.to_integer(kb), conn, fn i, conn ->
        case Plug.Conn.chunk(conn, String.duplicate("x", 1024)) do
          {:ok, conn} ->
            send(test, {:sent, i})
            {:cont, conn}

          {:error, _closed} ->
            {:halt, conn}
        end
      end)
    end
  end

  setup do
    {:ok, pid} =
      Bandit.start_link(plug: {Chunks, self()}, ip: {127, 0, 0, 1}, port: 0, startup_log: false)

    {:ok, {_ip, port}} = ThousandIsland.listener_info(pid)
    %{base: "http://127.0.0.1:#{port}"}
  end

  test "a file within the limit comes back whole", %{base: base} do
    assert {:ok, body} = Api.download("#{base}/3", 4 * 1024)
    assert byte_size(body) == 3 * 1024
  end

  test "a file past the limit stops downloading and says it's too big", %{base: base} do
    assert Api.download("#{base}/10000", 64 * 1024) == {:error, "too big"}
    # Nowhere near all 10,000 KB were taken in before it stopped.
    refute_received {:sent, 10_000}
  end
end
