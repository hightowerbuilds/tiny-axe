defmodule TinyAxe.Network do
  @moduledoc """
  Keeps the bridge reachable when this computer's address changes, as routers do now and then.

  It looks at the address every few seconds. A new one that holds for two looks gets the
  listener: only that moves, so sessions and working agents carry on. Phones find the new
  address by the computer's `.local` name, which `about/1` gives them ahead of time.
  """
  use GenServer
  alias TinyAxe.Bridge

  @every 5_000

  @doc """
  Options: `:bridge` (its name), `:address`, `:port`, `:local` (a function returning the
  `.local` name or nil), `:look` (a function returning the address now or nil; leave it out when
  the address was chosen by hand), `:moved` (told the new address) and `:every`.
  """
  def start_link(opts), do: GenServer.start_link(__MODULE__, opts)

  @doc "What phones are told: `local`, the name to look for, and `at`, where the bridge is now."
  def about(bridge), do: :persistent_term.get({__MODULE__, bridge}, %{})

  @doc "This computer's name on the local network, such as `studio.local`."
  def local_name do
    name =
      case :os.type() do
        {:unix, :darwin} -> with {name, 0} <- System.cmd("scutil", ["--get", "LocalHostName"], stderr_to_stdout: true), do: name, else: (_ -> "")
        _ -> :inet.gethostname() |> elem(1) |> to_string() |> String.split(".") |> hd()
      end

    name = String.trim(name)
    if name =~ ~r/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/, do: String.downcase(name) <> ".local"
  end

  @impl true
  def init(opts) do
    s = opts |> Map.new() |> Map.merge(%{seen: nil, looks: 0}) |> Map.put_new(:every, @every)
    s = Map.put(s, :name, s.local.())
    tell(s)
    Process.send_after(self(), :look, s.every)
    {:ok, s}
  end

  @impl true
  def handle_info(:look, s) do
    now = if s[:look], do: s.look.()
    s = if now && now != s.address && now == s.seen, do: move(s, now), else: s
    # The name can change too, though rarely.
    s = if rem(s.looks, 12) == 11, do: %{s | name: s.local.()}, else: s
    tell(s)
    Process.send_after(self(), :look, s.every)
    {:noreply, %{s | seen: now, looks: s.looks + 1}}
  end

  def handle_info(_, s), do: {:noreply, s}

  # If the address is gone again before it can be used, the next look tries again.
  defp move(s, address) do
    case Bridge.listen(s.bridge, address, s.port) do
      :ok -> s.moved.(address); %{s | address: address}
      :error -> %{s | address: nil}
    end
  end

  defp tell(s) do
    about = %{at: s.address && "#{s.address}:#{s.port}", local: s.name} |> Map.reject(fn {_, v} -> v == nil end)
    if about != about(s.bridge), do: :persistent_term.put({__MODULE__, s.bridge}, about)
  end
end
