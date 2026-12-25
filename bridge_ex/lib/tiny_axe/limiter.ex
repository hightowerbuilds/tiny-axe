defmodule TinyAxe.Limiter do
  @moduledoc """
  Keeps any one address from flooding the bridge or guessing at it. Each address gets a number
  of requests a minute (600 by default; a phone watching a session sends about 120), and after
  a number of requests that fail to open (20 by default: the wrong key, a replay, a stale
  time) it is refused for the rest of that minute. Refused requests get a bare 429 before
  anything is decrypted.
  """
  use GenServer

  @window 60_000

  def start_link(opts),
    do: GenServer.start_link(__MODULE__, Keyword.get(opts, :limits, %{}), name: Keyword.fetch!(opts, :name))

  @doc "Counts a request from `ip`. Returns `:ok` or `:limited`."
  def check(limiter, ip), do: GenServer.call(limiter, {:check, ip})

  @doc "Counts a request from `ip` that couldn't be opened."
  def failed(limiter, ip), do: GenServer.cast(limiter, {:failed, ip})

  @doc "Notes that a phone at `ip` was just answered."
  def seen(limiter, ip), do: GenServer.cast(limiter, {:seen, ip})
  @doc "Phones answered since the bridge started, the latest first: `%{address, seen}`."
  def phones(limiter), do: GenServer.call(limiter, :phones)

  @impl true
  def init(limits) do
    {:ok, %{phones: %{}, requests: Map.get(limits, :requests, 600), failures: Map.get(limits, :failures, 20), window: nil, counts: %{}}}
  end

  @impl true
  def handle_call({:check, ip}, _from, s) do
    s = roll(s)
    %{requests: n, failures: f} = Map.get(s.counts, ip, %{requests: 0, failures: 0})
    s = put_in(s.counts[ip], %{requests: n + 1, failures: f})
    {:reply, if(n + 1 > s.requests or f >= s.failures, do: :limited, else: :ok), s}
  end

  def handle_call(:phones, _from, s) do
    phones = for {ip, at} <- s.phones, do: %{address: shown(ip), seen: at}
    {:reply, Enum.sort_by(phones, & &1.seen, :desc), s}
  end

  @impl true
  def handle_cast({:seen, ip}, s), do: {:noreply, put_in(s.phones[ip], System.system_time(:millisecond))}

  def handle_cast({:failed, ip}, s) do
    s = roll(s)
    {:noreply, update_in(s.counts[ip], fn
      nil -> %{requests: 0, failures: 1}
      c -> %{c | failures: c.failures + 1}
    end)}
  end

  # Everything that comes through the relay counts as one address.
  defp shown(:relay), do: "away from home"
  defp shown(ip), do: ip |> :inet.ntoa() |> to_string()

  # A new minute starts every count again.
  defp roll(s) do
    window = div(System.monotonic_time(:millisecond), @window)
    if window == s.window, do: s, else: %{s | window: window, counts: %{}}
  end
end
