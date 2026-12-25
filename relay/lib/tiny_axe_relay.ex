defmodule TinyAxeRelay do
  @moduledoc """
  Lets a phone reach its computer from anywhere. Both connect out to here: the bridge keeps a
  WebSocket open, and the phone posts to that bridge's mailbox. The relay hands the sealed
  message over and the sealed answer back. It has no keys, saves nothing and logs no messages.

  A mailbox needs no account. The bridge shows a token made from its key, and the mailbox's
  name is a hash of that token. The phone knows the key, so it can work out the name; knowing
  the name isn't enough to take the bridge's place, and neither one reveals the key.

  Mailboxes live in this program's memory, so run exactly one machine.
  """
  use Supervisor

  @doc """
  Options: `:name`, `:port`, `:ip`, `:limits` (see `TinyAxeRelay.Limits`), `:wait` (how long a
  phone waits for its answer, in ms), `:allow` (mailbox names that may connect, or nil for any)
  and `:proxied` (behind Fly, whose header holds the caller's address).
  """
  def start_link(opts), do: Supervisor.start_link(__MODULE__, opts, name: Keyword.get(opts, :name, __MODULE__))

  @impl true
  def init(opts) do
    name = Keyword.get(opts, :name, __MODULE__)

    ctx = %{
      boxes: Module.concat(name, Boxes), counts: Module.concat(name, Counts),
      limits: Map.merge(TinyAxeRelay.Limits.defaults(), Keyword.get(opts, :limits, %{})),
      wait: Keyword.get(opts, :wait, 175_000), allow: opts[:allow], proxied: Keyword.get(opts, :proxied, false)
    }

    Supervisor.init([
      {Registry, keys: :unique, name: ctx.boxes},
      {TinyAxeRelay.Limits, name: ctx.counts},
      Supervisor.child_spec(
        {Bandit, plug: {TinyAxeRelay.Router, ctx}, ip: Keyword.get(opts, :ip, {127, 0, 0, 1}), port: Keyword.get(opts, :port, 0),
         startup_log: false, thousand_island_options: [read_timeout: 60_000]}, id: :http)
    ], strategy: :one_for_one)
  end

  def port(name \\ __MODULE__) do
    {_, pid, _, _} = name |> Supervisor.which_children() |> List.keyfind(:http, 0)
    {:ok, {_, port}} = ThousandIsland.listener_info(pid)
    port
  end

  @doc "The mailbox a bridge with this token owns. The phone's `mailbox` does the same."
  def mailbox(token), do: :crypto.hash(:sha512, "tiny-axe relay mailbox " <> token) |> binary_part(0, 32) |> Base.encode16(case: :lower)
end
