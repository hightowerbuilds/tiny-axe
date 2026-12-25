defmodule TinyAxeRelay.Limits do
  @moduledoc "Counts per minute, so nobody can flood the relay or a bridge behind it."
  use GenServer

  def defaults do
    %{
      # Requests a minute from one address, which a whole mobile network may share, and to one mailbox.
      address: 3_000, mailbox: 900,
      # Bridge connections a minute from one address, and in all at once.
      connects: 60, bridges: 2_000,
      # Requests one bridge is answering at once, and the largest message and answer in bytes.
      waiting: 32, message: 160_000, answer: 8_000_000
    }
  end

  def start_link(opts), do: GenServer.start_link(__MODULE__, opts[:name], name: opts[:name])

  @doc "Counts one more of `what`. False when that is over `max` this minute."
  def ok?(table, what, max) do
    key = {div(System.monotonic_time(:second), 60), what}
    :ets.update_counter(table, key, 1, {key, 0}) <= max
  end

  @impl true
  def init(name) do
    :ets.new(name, [:named_table, :public, write_concurrency: true])
    :timer.send_interval(60_000, :sweep)
    {:ok, name}
  end

  @impl true
  def handle_info(:sweep, name) do
    :ets.select_delete(name, [{{{:"$1", :_}, :_}, [{:<, :"$1", div(System.monotonic_time(:second), 60)}], [true]}])
    {:noreply, name}
  end
end
