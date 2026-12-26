defmodule TinyAxe.NetworkTest do
  # On its own: it gives up a port and takes it again, and another test could get it in between.
  use ExUnit.Case, async: false
  alias TinyAxe.{Bridge, Client, Network, Sessions}

  @key String.duplicate("c", 64)

  test "a new address moves the listener, and working agents carry on" do
    test = self()
    name = Module.concat(__MODULE__, "B#{System.unique_integer([:positive])}")
    agent = fn _, _, _, _ -> send(test, {:agent, self()}); receive(do: (:go -> {:ok, "Done", "c"})) end
    start_supervised!({Bridge, name: name, key: @key, host: "Mac", agents: %{"claude" => agent}, providers: fn -> [] end})
    port = Bridge.port(name)
    target = %{address: "127.0.0.1", port: port, key: @key}
    {:ok, before} = Client.request(target, %{kind: "ping"})
    refute Map.has_key?(before, "local")

    {:ok, address} = Agent.start_link(fn -> "127.0.0.1" end)
    {:ok, _} = Bridge.watch(name, address: "10.0.0.9", port: port, every: 30, local: fn -> "mac.local" end,
      look: fn -> Agent.get(address, & &1) end, moved: &send(test, {:moved, &1}))

    ctx = Bridge.ctx(name)
    {:started, id} = Sessions.chat(ctx, %{"text" => "Go"}, nil)
    assert_receive {:agent, pid}
    session = Sessions.find(ctx, id)
    listener = fn -> name |> Supervisor.which_children() |> List.keyfind(:http, 0) |> elem(1) end
    first = listener.()

    assert_receive {:moved, "127.0.0.1"}, 3_000
    refute listener.() == first
    Process.sleep(60)
    assert {:ok, %{"local" => "mac.local", "at" => at}} = Client.request(target, %{kind: "ping"})
    assert at == "127.0.0.1:#{port}"
    assert {:ok, %{"local" => "mac.local", "sessions" => [%{"state" => "working"}]}} = Client.request(target, %{kind: "sessions"})
    assert Process.alive?(pid) and Sessions.find(ctx, id) == session

    # No network, or an address that can't be used, leaves it trying until there is a good one.
    Agent.update(address, fn _ -> nil end)
    refute_receive {:moved, _}, 120
    Agent.update(address, fn _ -> "10.255.255.254" end)
    refute_receive {:moved, _}, 200
    Agent.update(address, fn _ -> "127.0.0.1" end)
    assert_receive {:moved, "127.0.0.1"}, 3_000
    send(pid, :go)
    Process.sleep(60)
    assert {:ok, %{"sessions" => [%{"state" => "done"}]}} = Client.request(target, %{kind: "sessions"})
  end

  test "the local name is one phones accept" do
    assert Network.local_name() == nil or Network.local_name() =~ ~r/^[a-z0-9][a-z0-9-]{0,62}\.local$/
  end
end
