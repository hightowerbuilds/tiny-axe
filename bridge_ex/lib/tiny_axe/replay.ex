defmodule TinyAxe.Replay do
  @moduledoc "Remembers request nonces until their 90-second window passes, so a captured request can't be sent twice."
  use GenServer

  def start_link(opts), do: GenServer.start_link(__MODULE__, %{}, name: Keyword.fetch!(opts, :name))

  @doc "Returns `:ok` the first time a nonce is seen inside the window, `:stale` or `:seen` otherwise."
  def check(replay, nonce, time), do: GenServer.call(replay, {:check, nonce, time})

  @impl true
  def init(seen), do: {:ok, seen}

  @impl true
  def handle_call({:check, nonce, time}, _from, seen) do
    now = System.system_time(:millisecond)
    skew = TinyAxe.Protocol.skew_ms()
    seen = Map.reject(seen, fn {_, expiry} -> expiry < now end)

    cond do
      not is_integer(time) or abs(time - now) > skew -> {:reply, :stale, seen}
      Map.has_key?(seen, nonce) -> {:reply, :seen, seen}
      true -> {:reply, :ok, Map.put(seen, nonce, time + skew)}
    end
  end
end
