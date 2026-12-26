defmodule TinyAxe.BridgeTest do
  # The Node bridge's tests (tests/bridge.test.ts), plus the things the Elixir bridge adds:
  # sessions on disk, restarts and crashed sessions coming back.
  use ExUnit.Case, async: true
  import ExUnit.CaptureLog
  alias TinyAxe.{Bridge, Protocol}

  @failed "The agent could not answer. Check it on this computer before retrying."

  defp bridge(agent, opts \\ []) do
    name = Module.concat(__MODULE__, "B#{System.unique_integer([:positive])}")
    key = Keyword.get_lazy(opts, :key, fn -> Base.encode16(:crypto.strong_rand_bytes(32), case: :lower) end)

    start_supervised!(
      Supervisor.child_spec(
        {Bridge,
         name: name, key: key, host: "Test Mac", agents: %{"claude" => agent},
         db: Keyword.get(opts, :db, ":memory:"),
         providers: Keyword.get(opts, :providers, fn -> [] end)},
        id: name
      )
    )

    %{name: name, key: key, url: ~c"http://127.0.0.1:#{Bridge.port(name)}/v1/chat"}
  end

  defp make(api, body, time \\ System.system_time(:millisecond)),
    do: Protocol.seal(%{type: "request", time: time, body: body}, api.key)

  defp post(api, wire, headers \\ []) do
    {:ok, {{_, status, _}, _, body}} =
      :httpc.request(:post, {api.url, headers, ~c"text/plain", wire}, [timeout: 200_000], body_format: :binary)

    {status, body}
  end

  defp request(api, body) do
    wire = make(api, body)
    assert {200, reply} = post(api, wire)
    assert {:ok, _, %{"type" => "reply", "requestId" => id, "body" => body}} = Protocol.open(reply, api.key)
    assert id == binary_part(wire, 0, 48)
    body
  end

  defp states(api) do
    %{"kind" => "sessions", "sessions" => sessions} = request(api, %{kind: "sessions"})
    Enum.map(sessions, &[&1["title"], &1["state"]])
  end

  defp eventually(fun, tries \\ 100) do
    cond do
      fun.() -> :ok
      tries == 0 -> flunk("never happened")
      true -> Process.sleep(10); eventually(fun, tries - 1)
    end
  end

  defp waiting_agent(test) do
    fn prompt, _cli, _session ->
      send(test, {:waiting, prompt, self()})
      receive do: (:go -> {:ok, "Re: " <> prompt, "cli"})
    end
  end

  test "paired phone can ping, send Unicode and resume only its own chat" do
    test = self()

    api =
      bridge(fn text, cli, _ ->
        send(test, {:cli, cli})
        {:ok, "Reply to " <> text, "mac-only-id"}
      end)

    assert request(api, %{kind: "ping"}) ==
             %{"kind" => "ready", "host" => "Test Mac", "features" => ["sessions", "providers", "background", "folders", "approvals", "history", "rename", "dogears", "browse", "activity", "queue"]}

    prompt = %{kind: "chat", text: "--hi\n🌲 & café"}
    first = request(api, prompt)
    assert first["kind"] == "answer"
    assert first["thread"] != "mac-only-id"
    assert first["text"] == "Reply to " <> prompt.text
    assert request(api, Map.put(prompt, :thread, "mac-only-id"))["kind"] == "error"
    request(api, Map.put(prompt, :thread, first["thread"]))
    request(api, prompt)
    assert for(_ <- 1..3, do: receive(do: ({:cli, cli} -> cli))) == [nil, "mac-only-id", nil]
  end

  test "rejects stale, invalid and duplicate requests without running Claude twice" do
    test = self()
    api = bridge(fn _, _, _ -> send(test, :called); {:ok, "hello", "new"} end)
    wire = make(api, %{kind: "chat", text: "test"})
    assert {401, ""} = post(api, "invalid")
    assert {401, ""} = post(api, make(api, %{kind: "chat", text: "test"}, System.system_time(:millisecond) - 120_000))
    assert {200, _} = post(api, wire)
    assert {401, ""} = post(api, wire)

    for text <- [" ", String.duplicate("a", Protocol.max_prompt() + 1)] do
      assert request(api, %{kind: "chat", text: text})["kind"] == "error"
    end

    assert_received :called
    refute_received :called
  end

  test "only POST /v1/chat answers, never a browser, and big bodies are refused" do
    api = bridge(fn _, _, _ -> {:ok, "x", "y"} end)
    port = Bridge.port(api.name)
    {:ok, {{_, 404, _}, _, _}} = :httpc.request(~c"http://127.0.0.1:#{port}/v1/chat")
    {:ok, {{_, 404, _}, _, _}} = :httpc.request(:post, {~c"http://127.0.0.1:#{port}/other", [], ~c"text/plain", "x"}, [], [])
    assert {404, _} = post(api, make(api, %{kind: "ping"}), [{~c"origin", ~c"https://example.com"}])
    assert {413, _} = post(api, String.duplicate("a", 160_001))
    assert request(api, %{kind: "something-new"}) == %{"kind" => "error", "message" => "Update the Tiny Axe bridge on this computer."}
  end

  test "lists sessions newest first and returns each one’s history" do
    n = :counters.new(1, [])

    api =
      bridge(fn text, _, _ ->
        :counters.add(n, 1, 1)
        {:ok, "Re: " <> text, "cli-#{:counters.get(n, 1)}"}
      end)

    assert request(api, %{kind: "sessions"}) == %{"kind" => "sessions", "host" => "Test Mac", "sessions" => []}
    first = request(api, %{kind: "chat", text: "  Plan the   roof\nschedule "})
    second = request(api, %{kind: "chat", text: "Second idea", provider: "claude"})
    assert first["kind"] == "answer" and second["kind"] == "answer"
    request(api, %{kind: "chat", text: "And the gutters?", thread: first["thread"]})
    %{"sessions" => listed} = request(api, %{kind: "sessions"})

    assert Enum.map(listed, &[&1["id"], &1["title"], &1["provider"], &1["turns"]]) ==
             [[first["thread"], "Plan the roof schedule", "claude", 2], [second["thread"], "Second idea", "claude", 1]]

    shown = request(api, %{kind: "session", thread: first["thread"]})
    assert is_integer(shown["started"]) and shown["updated"] >= shown["started"]
    assert hd(listed)["started"] == shown["started"]

    assert Map.drop(shown, ["started", "updated"]) == %{
             "kind" => "session", "thread" => first["thread"], "provider" => "claude", "state" => "idle",
             "title" => "Plan the roof schedule",
             "turns" => [
               %{"prompt" => "Plan the   roof\nschedule", "answer" => "Re: Plan the   roof\nschedule"},
               %{"prompt" => "And the gutters?", "answer" => "Re: And the gutters?"}
             ]
           }

    assert request(api, %{kind: "session", thread: "cli-1"})["kind"] == "error"
  end

  test "a session moves to History and back, keeps its agent's conversation, and can be renamed" do
    api = bridge(fn text, cli, _ -> {:ok, "Re: #{text} (#{cli || "new"})", "agent-conversation"} end)
    thread = request(api, %{kind: "chat", text: "Plan the roof"})["thread"]
    assert request(api, %{kind: "history"}) == %{"kind" => "history", "sessions" => []}

    assert request(api, %{kind: "rename", thread: thread, title: "  Roof   plan  "}) ==
             %{"kind" => "renamed", "thread" => thread, "title" => "Roof plan"}
    assert request(api, %{kind: "rename", thread: thread, title: "   "})["message"] == "Give the session a name."
    assert request(api, %{kind: "rename", thread: thread, title: String.duplicate("a", 121)})["kind"] == "error"
    assert request(api, %{kind: "session", thread: thread})["title"] == "Roof plan"

    assert request(api, %{kind: "archive", thread: thread}) == %{"kind" => "archived", "thread" => thread}
    assert request(api, %{kind: "sessions"})["sessions"] == []
    assert [%{"id" => ^thread, "title" => "Roof plan", "started" => started, "ended" => ended}] =
             request(api, %{kind: "history"})["sessions"]
    assert ended >= started
    assert request(api, %{kind: "session", thread: thread})["ended"] == ended
    assert request(api, %{kind: "chat", text: "More", thread: thread})["message"] =~ "in History"

    assert request(api, %{kind: "restore", thread: thread}) == %{"kind" => "restored", "thread" => thread}
    assert request(api, %{kind: "history"})["sessions"] == []
    assert [%{"id" => ^thread}] = request(api, %{kind: "sessions"})["sessions"]
    refute Map.has_key?(request(api, %{kind: "session", thread: thread}), "ended")
    # Reopened, it picks up the same conversation with the agent.
    assert request(api, %{kind: "chat", text: "More", thread: thread})["text"] == "Re: More (agent-conversation)"
  end

  test "dog ears keep a piece of a chat, in your order, under your headings" do
    api = bridge(fn text, _, _ -> {:ok, "Re: " <> text, "c"} end)
    thread = request(api, %{kind: "chat", text: "Plan the roof"})["thread"]
    assert request(api, %{kind: "dogears"}) == %{"kind" => "dogears", "dogears" => []}

    # Saved exactly as sent, so the phone can find the piece in the chat again.
    request(api, %{kind: "dogear", thread: thread, text: "- one\n- two "})
    request(api, %{kind: "dogear", thread: thread, text: "- one\n- two "})
    request(api, %{kind: "dogear", thread: thread, text: "second"})
    assert [%{"text" => "second", "id" => second}, %{"text" => "- one\n- two ", "id" => first} = clip] =
             request(api, %{kind: "dogears"})["dogears"]
    assert %{"kind" => "clip", "thread" => ^thread, "title" => "Plan the roof", "provider" => "claude"} = clip

    [%{"id" => heading, "kind" => "heading", "text" => "To do"} | _] =
      request(api, %{kind: "dogear-heading", text: " To  do "})["dogears"]

    # One the phone didn't know about yet stays on top.
    request(api, %{kind: "dogear", thread: thread, text: "new"})
    ordered = request(api, %{kind: "order-dogears", ids: [heading, first, second, "gone", 7]})["dogears"]
    assert Enum.map(ordered, & &1["text"]) == ["new", "To do", "- one\n- two ", "second"]

    request(api, %{kind: "rename", thread: thread, title: "Roof"})
    request(api, %{kind: "archive", thread: thread})
    assert %{"title" => "Roof", "archived" => true} = List.last(request(api, %{kind: "dogears"})["dogears"])

    # It outlives its session.
    ctx = Bridge.ctx(api.name)
    TinyAxe.Session.delete(TinyAxe.Sessions.find(ctx, thread))
    kept = List.last(request(api, %{kind: "undogear", id: heading})["dogears"])
    assert kept["text"] == "second" and kept["title"] == "Plan the roof"
    refute Map.has_key?(kept, "thread")

    assert request(api, %{kind: "dogear", thread: thread, text: "x"})["kind"] == "error"
    assert request(api, %{kind: "dogear-heading", text: "  "})["kind"] == "error"
  end

  test "a piece too long to dog-ear is refused" do
    api = bridge(fn _, _, _ -> {:ok, "ok", "c"} end)
    thread = request(api, %{kind: "chat", text: "hi"})["thread"]
    assert request(api, %{kind: "dogear", thread: thread, text: String.duplicate("a", 20_001)})["message"] =~ "too long"
    assert request(api, %{kind: "dogear", thread: thread, text: "  "})["kind"] == "error"
  end

  test "a working session can't move to History" do
    test = self()
    api = bridge(fn _text, _cli, _ -> send(test, {:running, self()}); receive(do: (:go -> {:ok, "Done", "c"})) end)
    thread = request(api, %{kind: "chat", text: "Long job", background: true})["thread"]
    assert_receive {:running, agent}
    assert request(api, %{kind: "archive", thread: thread})["message"] =~ "Stop the agent"
    send(agent, :go)
  end

  test "reports agent status and refuses agents without a chat adapter" do
    test = self()
    status = %{id: "codex", installed: true, signedIn: true, detail: "Signed in with ChatGPT"}
    api = bridge(fn _, _, _ -> send(test, :called); {:ok, "x", "y"} end, providers: fn -> [status] end)

    assert request(api, %{kind: "providers"}) == %{
             "kind" => "providers",
             "providers" => [%{"id" => "codex", "installed" => true, "signedIn" => true, "chat" => false,
                               "detail" => "Signed in with ChatGPT"}]
           }

    assert request(api, %{kind: "chat", text: "hi", provider: "codex"})["kind"] == "error"
    refute_received :called
  end

  test "background sessions keep working, show their state and clear \"done\" once viewed" do
    api = bridge(waiting_agent(self()))
    started = request(api, %{kind: "chat", text: "Fix the gutters", background: true})
    assert started["kind"] == "started"
    thread = started["thread"]
    assert_receive {:waiting, "Fix the gutters", agent}
    assert states(api) == [["Fix the gutters", "working"]]
    working = request(api, %{kind: "session", thread: thread})
    assert [working["state"], working["pending"], working["turns"]] == ["working", "Fix the gutters", []]
    assert request(api, %{kind: "chat", text: "again", thread: thread, background: true})["kind"] == "error"

    send(agent, :go)
    eventually(fn -> states(api) == [["Fix the gutters", "done"]] end)
    done = request(api, %{kind: "session", thread: thread})
    assert [done["state"], done["turns"]] == ["done", [%{"prompt" => "Fix the gutters", "answer" => "Re: Fix the gutters"}]]
    assert states(api) == [["Fix the gutters", "idle"]]
  end

  test "runs at most three agents, can stop one and reports a failure once" do
    api =
      bridge(fn
        "broken", _, _ -> {:error, "private"}
        _, _, _ -> receive(do: (:never -> :ok))
      end)

    threads =
      for text <- ~w(one two three) do
        reply = request(api, %{kind: "chat", text: text, background: true})
        assert reply["kind"] == "started"
        reply["thread"]
      end

    assert request(api, %{kind: "chat", text: "four", background: true})["kind"] == "error"
    assert request(api, %{kind: "providers"})["kind"] == "providers"

    [one | _] = threads
    assert request(api, %{kind: "stop", thread: one}) == %{"kind" => "stopped", "thread" => one}
    stopped = request(api, %{kind: "session", thread: one})
    assert {stopped["state"], Map.has_key?(stopped, "error")} == {"idle", false}

    broken = request(api, %{kind: "chat", text: "broken", background: true})
    assert broken["kind"] == "started"
    eventually(fn -> request(api, %{kind: "session", thread: broken["thread"]})["state"] == "failed" end)
    # That look cleared it, so the next one sees it idle.
    seen = request(api, %{kind: "session", thread: broken["thread"]})
    assert {seen["state"], Map.has_key?(seen, "error")} == {"idle", false}
  end

  test "the reply so far shows while the agent writes, and only the finished answer is kept" do
    test = self()

    api =
      bridge(fn prompt, _, session ->
        send(session, {:agent_partial, self(), "Half of"})
        send(test, {:waiting, prompt, self()})
        receive do: (:go -> {:ok, "Half of the answer", "cli"})
      end)

    thread = request(api, %{kind: "chat", text: "Write it", background: true})["thread"]
    assert_receive {:waiting, "Write it", agent}
    eventually(fn -> request(api, %{kind: "session", thread: thread})["partial"] == "Half of" end)
    send(agent, :go)
    eventually(fn -> request(api, %{kind: "session", thread: thread})["state"] != "working" end)
    done = request(api, %{kind: "session", thread: thread})
    refute Map.has_key?(done, "partial")
    assert done["turns"] == [%{"prompt" => "Write it", "answer" => "Half of the answer"}]
  end

  test "a failure is reported without its details" do
    api = bridge(fn _, _, _ -> {:error, "private"} end)
    broken = request(api, %{kind: "chat", text: "broken", background: true})
    eventually(fn -> states(api) == [["broken", "failed"]] end)
    failed = request(api, %{kind: "session", thread: broken["thread"]})
    assert failed["error"] == @failed
    refute failed["error"] =~ "private"
  end

  test "Claude launch is restricted and a crash does not expose its message" do
    assert TinyAxe.Agents.Claude.args(nil) ==
             ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
              "--output-format", "stream-json", "--verbose", "--include-partial-messages",
             "--append-system-prompt", TinyAxe.Agents.Phone.note()]

    assert TinyAxe.Agents.Claude.args("id") |> Enum.take(-2) == ["--resume", "id"]
    api = bridge(fn _, _, _ -> raise "private message" end)

    capture_log(fn ->
      result = request(api, %{kind: "chat", text: "hi"})
      assert result == %{"kind" => "error", "message" => @failed}
    end)

    # An older phone's chat that never got an answer leaves nothing behind.
    assert states(api) == []
  end

  test "TweetNaCl on the phone and this bridge understand each other" do
    api = bridge(fn text, _, _ -> {:ok, "Reply to " <> text, "cli"} end)
    body = %{kind: "chat", text: "Unicode 🌲 café ✓"}
    wire = tweetnacl(%{op: "seal", key: api.key, packet: %{type: "request", time: System.system_time(:millisecond), body: body}})
    assert {200, reply} = post(api, wire)
    %{"nonce" => nonce, "packet" => packet} = JSON.decode!(tweetnacl(%{op: "open", key: api.key, wire: reply}))
    assert nonce == String.slice(reply, 0, 48)
    assert packet["requestId"] == String.slice(wire, 0, 48)
    assert packet["body"]["text"] == "Reply to Unicode 🌲 café ✓"
  end

  defp tweetnacl(input) do
    file = Path.join(System.tmp_dir!(), "tiny-axe-interop-#{System.unique_integer([:positive])}.json")
    File.write!(file, JSON.encode!(input))

    try do
      {out, 0} = System.cmd("sh", ["-c", ~s(node --no-warnings test/support/interop.ts < "$0"), file])
      out
    after
      File.rm(file)
    end
  end

  describe "on disk" do
    setup do
      dir = Path.join(System.tmp_dir!(), "tiny-axe-test-#{System.unique_integer([:positive])}")
      File.mkdir_p!(dir)
      on_exit(fn -> File.rm_rf(dir) end)
      %{db: Path.join(dir, "bridge.db"), key: Base.encode16(:crypto.strong_rand_bytes(32), case: :lower)}
    end

    test "sessions and their history come back after a restart, and resume the agent's session", %{db: db, key: key} do
      test = self()
      agent = fn text, cli, _ -> send(test, {:cli, cli}); {:ok, "Re: " <> text, "cli-for-" <> text} end
      api = bridge(agent, db: db, key: key)
      first = request(api, %{kind: "chat", text: "Remember the roof"})
      stop_supervised!(api.name)

      api = bridge(agent, db: db, key: key)
      assert [%{"id" => id, "title" => "Remember the roof", "turns" => 1, "state" => "idle"}] =
               request(api, %{kind: "sessions"})["sessions"]

      assert id == first["thread"]
      request(api, %{kind: "chat", text: "And now?", thread: id})
      assert [nil, "cli-for-Remember the roof"] == for(_ <- 1..2, do: receive(do: ({:cli, cli} -> cli)))
      assert length(request(api, %{kind: "session", thread: id})["turns"]) == 2
    end

    test "a session that was working when the bridge stopped says so", %{db: db, key: key} do
      api = bridge(waiting_agent(self()), db: db, key: key)
      started = request(api, %{kind: "chat", text: "Long job", background: true})
      assert_receive {:waiting, "Long job", _}
      stop_supervised!(api.name)

      api = bridge(waiting_agent(self()), db: db, key: key)
      assert states(api) == [["Long job", "failed"]]
      shown = request(api, %{kind: "session", thread: started["thread"]})
      assert shown["error"] =~ "bridge stopped"
      refute Map.has_key?(shown, "pending")
      assert states(api) == [["Long job", "idle"]]
    end

    test "a crashed session comes back on its own without touching the others", %{db: db, key: key} do
      test = self()

      api =
        bridge(fn
          "slow", _, _ -> send(test, {:waiting, self()}); receive(do: (:go -> {:ok, "done slowly", "s"}))
          text, _, _ -> {:ok, "Re: " <> text, "cli"}
        end, db: db, key: key)

      steady = request(api, %{kind: "chat", text: "steady"})["thread"]
      busy = request(api, %{kind: "chat", text: "slow", background: true})["thread"]
      assert_receive {:waiting, slow_agent}
      ctx = Bridge.ctx(api.name)
      [{pid, _}] = Registry.lookup(ctx.registry, steady)
      Process.exit(pid, :kill)

      eventually(fn -> match?([{p, _}] when p != pid, Registry.lookup(ctx.registry, steady)) end)
      assert request(api, %{kind: "session", thread: steady})["turns"] == [%{"prompt" => "steady", "answer" => "Re: steady"}]
      send(slow_agent, :go)
      eventually(fn -> request(api, %{kind: "session", thread: busy})["turns"] != [] end)
    end
  end
end
