defmodule TinyAxe.RelayTest do
  use ExUnit.Case, async: true
  alias TinyAxe.{Bridge, Protocol, Relay, Store}

  # The bridge and the real relay from ../relay, joined over a real socket.
  setup do
    n = System.unique_integer([:positive])
    key = :crypto.strong_rand_bytes(32) |> Base.encode16(case: :lower)
    relay = Module.concat(__MODULE__, "R#{n}")
    bridge = Module.concat(__MODULE__, "B#{n}")
    start_supervised!({TinyAxeRelay, name: relay}, id: :relay)
    start_supervised!({Bridge, name: bridge, key: key, host: "Mac", agents: %{"claude" => &asking/3}, providers: fn -> [] end}, id: :bridge)
    url = "http://127.0.0.1:#{TinyAxeRelay.port(relay)}"
    {:ok, _} = Bridge.reach_out(bridge, url)
    joined(relay, bridge)
    %{key: key, relay: relay, bridge: bridge, url: url}
  end

  # An agent that needs an OK, and says what it was told.
  defp asking(_prompt, _cli, session) do
    send(session, {:agent_approval, self(), %{id: "call-1", tool: "Bash", input: %{"command" => "ls"}, reply: self()}})
    receive do: ({:approval_answer, _, allow, _} -> {:ok, "allowed: #{allow}", "cli"})
  end

  defp until(check, tries \\ 200) do
    cond do
      check.() -> :ok
      tries == 0 -> flunk("never happened")
      true -> Process.sleep(20); until(check, tries - 1)
    end
  end

  # The bridge hears that it is connected a moment before the relay has its mailbox open.
  defp joined(relay, bridge),
    do: until(fn -> Relay.about(bridge).state == :ready and Registry.count(Module.concat(relay, Boxes)) == 1 end, 400)

  defp wire(key, body, time \\ System.system_time(:millisecond)), do: Protocol.seal(%{type: "request", time: time, body: body}, key)

  defp post(url, key, wire) do
    {:ok, {{_, status, _}, _, body}} = :httpc.request(:post, {~c"#{url}/v1/m/#{Relay.mailbox(key)}", [], ~c"text/plain", wire}, [], body_format: :binary)
    {status, body}
  end

  test "a phone reaches the bridge through the relay, which sees only sealed text", %{key: key, bridge: bridge, url: url} do
    wire = wire(key, %{kind: "ping"})
    refute wire =~ key
    assert {200, answer} = post(url, key, wire)
    assert {:ok, _, %{"requestId" => id, "body" => %{"kind" => "ready", "host" => "Mac", "relay" => ^url}}} = Protocol.open(answer, key)
    assert id == binary_part(wire, 0, 48)

    # Sending the same message again, as a relay could, does nothing. Nor does an old or a made-up one.
    assert {401, ""} = post(url, key, wire)
    assert {401, ""} = post(url, key, wire(key, %{kind: "ping"}, System.system_time(:millisecond) - 120_000))
    assert {401, ""} = post(url, key, wire(String.duplicate("e", 64), %{kind: "ping"}))

    # Many at once each get their own answer.
    1..20
    |> Task.async_stream(fn _ -> w = wire(key, %{kind: "ping"}); {200, a} = post(url, key, w); {:ok, _, %{"requestId" => id}} = Protocol.open(a, key); assert(id == binary_part(w, 0, 48)) end, max_concurrency: 20)
    |> Enum.each(&assert(match?({:ok, _}, &1)))

    assert [%{address: "away from home"}] = TinyAxe.Limiter.phones(Bridge.ctx(bridge).limiter)
  end

  test "neither the token nor the mailbox shows the key, and both sides name the mailbox alike", %{key: key} do
    assert Relay.mailbox(key) == TinyAxeRelay.mailbox(Relay.token(key))
    assert length(Enum.uniq([key, Relay.token(key), Relay.mailbox(key)])) == 3
    # The phone's own test expects the same name for this key.
    assert Relay.mailbox(String.duplicate("a", 64)) == "3a7f9c2d756883bd6da3a2fcb2ea4c716297d0e92f08f62434cca17137dfd84a"
  end

  test "it reconnects when the relay comes back", %{key: key, relay: relay, bridge: bridge, url: url} do
    port = TinyAxeRelay.port(relay)
    stop_supervised!(:relay)
    until(fn -> Relay.about(bridge).state == :connecting end)
    start_supervised!({TinyAxeRelay, name: relay, port: port}, id: :relay)
    joined(relay, bridge)
    assert {200, _} = post(url, key, wire(key, %{kind: "ping"}))
  end

  test "off means phones aren't given it, and it stays off", %{key: key, relay: relay, bridge: bridge, url: url} do
    assert :ok = Relay.turn(bridge, false)
    assert Relay.about(bridge) == %{on: false, state: :off, url: url}
    assert Store.setting(Bridge.ctx(bridge).store, "relay") == "off"
    until(fn -> post(url, key, wire(key, %{kind: "ping"})) == {503, ""} end)
    assert Relay.for_phones(bridge) == nil
    assert :ok = Relay.turn(bridge, true)
    joined(relay, bridge)
    assert {200, _} = post(url, key, wire(key, %{kind: "ping"}))
  end

  test "a chat too long to send at once can still be read, and its approval answered, from away", %{key: key, bridge: bridge, url: url} do
    ctx = Bridge.ctx(bridge)
    session = %{id: "long", provider: "claude", cli: "cli", title: "Long", updated: 1, state: "idle", pending: nil, error: nil, folder: nil, created: 1, archived: nil}
    Store.put(ctx.store, session)
    # Past the relay's 8 MB once sealed.
    answer = String.duplicate("a", 20_100)
    for n <- 1..200, do: :ok = Store.finish(ctx.store, session, %{prompt: "p#{n}", answer: answer})

    ask = fn body ->
      {200, sealed} = post(url, key, wire(key, body))
      assert byte_size(sealed) < 300_000
      {:ok, _, %{"body" => reply}} = Protocol.open(sealed, key)
      reply
    end

    assert %{"kind" => "started"} = ask.(%{kind: "chat", text: "Go on", thread: "long", background: true})
    until(fn -> ask.(%{kind: "session", thread: "long", after: 200})["approval"] end)
    assert %{"first" => first, "approval" => %{"call" => "call-1"}} = ask.(%{kind: "session", thread: "long", after: 0})
    assert %{"turns" => earlier, "oldest" => 1} = ask.(%{kind: "turns", thread: "long", before: first})
    assert List.last(earlier)["prompt"] == "p#{first - 1}"

    assert %{"kind" => "approved"} = ask.(%{kind: "approve", thread: "long", call: "call-1", allow: true})
    until(fn -> ask.(%{kind: "session", thread: "long", after: 200})["state"] == "done" end)
    assert %{"turns" => [%{"answer" => "allowed: true"}], "last" => 201} = ask.(%{kind: "session", thread: "long", after: 200})
  end

  test "a relay that keeps a list refuses others, and the bridge shows the name to add" do
    n = System.unique_integer([:positive])
    [key, relay, bridge] = [:crypto.strong_rand_bytes(32) |> Base.encode16(case: :lower), Module.concat(__MODULE__, "L#{n}"), Module.concat(__MODULE__, "LB#{n}")]
    start_supervised!({TinyAxeRelay, name: relay, allow: [String.duplicate("a", 64)]}, id: :listed)
    start_supervised!({Bridge, name: bridge, key: key, host: "Linux", agents: %{}, providers: fn -> [] end}, id: :outsider)
    {:ok, _} = Bridge.reach_out(bridge, "http://127.0.0.1:#{TinyAxeRelay.port(relay)}")
    until(fn -> Relay.about(bridge).state == :refused end)
    assert Relay.about(bridge).mailbox == Relay.mailbox(key)
  end
end
