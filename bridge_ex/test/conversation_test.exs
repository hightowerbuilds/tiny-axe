defmodule TinyAxe.ConversationTest do
  # What a phone can count on when it leaves a chat, loses its connection or has a long history:
  # nothing it sent is lost, nothing it reads is changed by reading, and every answer stays small.
  use ExUnit.Case, async: true
  alias TinyAxe.{Bridge, Protocol, Sessions, Store}
  alias Exqlite.Sqlite3

  setup do
    dir = Path.join(System.tmp_dir!(), "tiny-axe-talk-#{System.unique_integer([:positive])}")
    File.mkdir_p!(dir)
    on_exit(fn -> File.rm_rf(dir) end)
    %{db: Path.join(dir, "bridge.db")}
  end

  defp bridge(agent, db \\ ":memory:") do
    name = Module.concat(__MODULE__, "B#{System.unique_integer([:positive])}")
    key = Base.encode16(:crypto.strong_rand_bytes(32), case: :lower)
    start_supervised!(Supervisor.child_spec({Bridge, name: name, key: key, host: "Mac", agents: %{"claude" => agent}, db: db, providers: fn -> [] end}, id: name))
    %{name: name, key: key, ctx: Bridge.ctx(name)}
  end

  defp request(api, body) do
    wire = Protocol.seal(%{type: "request", time: System.system_time(:millisecond), body: body}, api.key)
    {200, reply} = TinyAxe.Router.answer(api.ctx, wire, {127, 0, 0, 1})
    {:ok, _, %{"body" => body}} = Protocol.open(reply, api.key)
    body
  end

  defp look(api, thread, more \\ %{}), do: request(api, Map.merge(%{kind: "session", thread: thread, after: 0}, more))

  defp chat(api, text, thread \\ nil) do
    body = %{kind: "chat", text: text, background: true}
    %{"kind" => "started", "thread" => thread} = request(api, if(thread, do: Map.put(body, :thread, thread), else: body))
    thread
  end

  defp settled(api, thread), do: eventually(fn -> look(api, thread)["state"] != "working" end)

  defp eventually(fun, tries \\ 200) do
    cond do
      fun.() -> :ok
      tries == 0 -> flunk("never happened")
      true -> Process.sleep(10); eventually(fun, tries - 1)
    end
  end

  # Puts a session straight into the store, as if it had been there a while.
  defp seed(api, id, turns \\ [], fields \\ %{}) do
    session = Map.merge(%{id: id, provider: "claude", cli: "cli", title: id, updated: 1, state: "idle", pending: nil, error: nil,
      folder: nil, created: 1, archived: nil}, fields)
    Store.put(api.ctx.store, session)
    for t <- turns, do: :ok = Store.finish(api.ctx.store, session, t)
    assert Sessions.find(api.ctx, id)
    id
  end

  test "a code explanation keeps the matched lines across edits, restart, history and dog ears", %{db: db} do
    folder = Path.dirname(db)
    path = Path.join(folder, "calc.ts")
    File.write!(path, "// heading\r\n  return total;\r\n}\r\n")
    block = "```explain\ncalc.ts\nKeep the running total.\n\n  return total;\n}\n```"
    agent = fn _, _, _ -> {:ok, block, "cli"} end
    api = bridge(agent, db)
    project = Store.add_folder(api.ctx.store, folder)
    %{"thread" => id} = request(api, %{kind: "chat", text: "Explain", folder: project.id, background: true})
    settled(api, id)
    assert [%{"answer" => ^block, "sourceLines" => %{^block => 2}}] = look(api, id)["turns"]
    request(api, %{kind: "archive", thread: id})
    File.write!(path, "changed\n")
    stop_supervised!(api.name)
    api = bridge(agent, db)
    assert [%{"answer" => ^block, "sourceLines" => %{^block => 2}}] = look(api, id)["turns"]
    request(api, %{kind: "dogear", thread: id, turn: 1, text: block})
    assert [%{"text" => ^block, "sourceLine" => 2}] = request(api, %{kind: "dogears"})["dogears"]
  end

  test "only complete, unique, project-local excerpts get a line number", %{db: db} do
    folder = Path.join(Path.dirname(db), "project")
    File.mkdir!(folder)
    path = Path.join(folder, "a.ts")
    File.write!(path, "x\nx\nx\n   y 🌲")
    outside = Path.join(Path.dirname(db), "outside")
    File.write!(outside, "other")
    File.ln_s!(outside, Path.join(folder, "link"))
    File.ln_s!(Path.dirname(db), Path.join(folder, "parent"))
    block = fn path, quote -> "~~~explain\n#{path}\nA note.\n\n#{quote}\n~~~" end
    exact = block.("a.ts", "   y 🌲")
    assert TinyAxe.Excerpts.source_lines(exact, folder) == %{exact => 4}
    dotted = block.("./a.ts", "   y 🌲")
    assert TinyAxe.Excerpts.source_lines(dotted, folder) == %{dotted => 4}
    assert TinyAxe.Excerpts.source_lines(exact, nil) == %{}
    for text <- [block.("a.ts", "x\nx"), block.("a.ts", "y 🌲"), block.("../outside", "other"),
                 block.("parent/outside", "other"), block.(outside, "other"), block.("link", "other"),
                 block.("missing", "a"), String.trim_trailing(exact, "~~~"), "```md\n#{exact}\n```"] do
      assert TinyAxe.Excerpts.source_lines(text, folder) == %{}
    end
  end

  # An agent that answers one message each time it is told to, so a test decides what finishes when.
  defp stepwise do
    test = self()
    agent = fn text, cli, _ ->
      send(test, {:running, text, cli, self()})
      receive do: (:answer -> {:ok, "Re: " <> text, "cli-" <> text}; :fail -> {:error, "private"})
    end
    agent
  end

  defp running(text) do
    assert_receive {:running, ^text, cli, pid}, 2000
    {pid, cli}
  end

  defp queue(api, thread, text, place \\ "next"),
    do: request(api, %{kind: "chat", text: text, thread: thread, background: true, queue: place})

  defp waiting(api, thread), do: for(%{"text" => text} <- look(api, thread)["queue"], do: text)

  test "messages sent while the agent works wait, and go one at a time in order" do
    api = bridge(stepwise())
    thread = chat(api, "one")
    {pid, _} = running("one")
    assert %{"queue" => [], "held" => false} = look(api, thread)
    assert %{"kind" => "queued", "thread" => ^thread} = queue(api, thread, "two")
    assert %{"kind" => "queued"} = queue(api, thread, " three ")
    # A phone that hasn't noticed the agent working waits as well; one from before queues is refused.
    assert %{"kind" => "queued"} = queue(api, thread, "four", "now")
    assert %{"kind" => "error"} = request(api, %{kind: "chat", text: "old", thread: thread, background: true})
    assert waiting(api, thread) == ["two", "three", "four"]
    assert [%{"queued" => 3, "state" => "working"}] = request(api, %{kind: "sessions"})["sessions"]

    # One is taken back, once.
    [_, %{"id" => id}, _] = look(api, thread)["queue"]
    assert %{"kind" => "unqueued", "text" => "three"} = request(api, %{kind: "unqueue", thread: thread, id: id})
    assert %{"kind" => "error"} = request(api, %{kind: "unqueue", thread: thread, id: id})

    send(pid, :answer)
    # Each goes on from the conversation as the one before it left it.
    {pid, "cli-one"} = running("two")
    assert %{"state" => "working", "pending" => "two"} = look(api, thread)
    assert waiting(api, thread) == ["four"]
    refute_received {:running, "four", _, _}
    send(pid, :answer)
    {pid, "cli-two"} = running("four")
    send(pid, :answer)
    settled(api, thread)
    assert %{"state" => "done", "queue" => [], "turns" => turns} = look(api, thread)
    assert Enum.map(turns, & &1["prompt"]) == ["one", "two", "four"]
  end

  test "after a failure or a stop the rest wait for you" do
    api = bridge(stepwise())
    thread = chat(api, "one")
    {pid, _} = running("one")
    queue(api, thread, "two")
    send(pid, :fail)
    eventually(fn -> look(api, thread)["state"] == "failed" end)
    # Sent by a phone that hasn't heard of the failure yet.
    queue(api, thread, "three")
    assert %{"held" => true, "unsent" => "one"} = look(api, thread)
    assert waiting(api, thread) == ["two", "three"]
    refute_receive {:running, _, _, _}, 100

    # Sending the failed one again goes first, and the rest follow.
    assert %{"kind" => "started"} = queue(api, thread, "one again", "now")
    {pid, _} = running("one again")
    send(pid, :answer)
    running("two")
    request(api, %{kind: "stop", thread: thread})
    assert %{"held" => true, "state" => "idle"} = look(api, thread)
    assert waiting(api, thread) == ["three"]
    refute_receive {:running, _, _, _}, 100

    assert %{"kind" => "resumed"} = request(api, %{kind: "resume", thread: thread})
    {pid, _} = running("three")
    send(pid, :answer)
    settled(api, thread)
    assert %{"held" => false, "queue" => []} = look(api, thread)
  end

  test "waiting messages survive a restart and History, and nothing starts by itself", %{db: db} do
    long = String.duplicate("🌲", 5000)
    api = bridge(stepwise(), db)
    thread = chat(api, "one")
    running("one")
    queue(api, thread, "two")
    queue(api, thread, long)
    stop_supervised!(api.name)

    api = bridge(stepwise(), db)
    assert %{"state" => "failed", "unsent" => "one", "held" => true, "queue" => [%{"text" => "two"}, last]} = look(api, thread)
    # Only the start of a long one is shown; taking it back gives all of it.
    assert String.length(last["text"]) == 301
    assert %{"text" => ^long} = request(api, %{kind: "unqueue", thread: thread, id: last["id"]})
    request(api, %{kind: "archive", thread: thread})
    request(api, %{kind: "resume", thread: thread})
    refute_receive {:running, _, _, _}, 100
    request(api, %{kind: "restore", thread: thread})
    request(api, %{kind: "resume", thread: thread})
    running("two")
  end

  test "with every agent busy, messages in other chats wait for the first one free" do
    api = bridge(stepwise())
    idle = seed(api, "idle")
    [first | _] = for n <- 1..3, do: chat(api, "busy #{n}")
    [{pid, _}, {second, _}, _] = for n <- 1..3, do: running("busy #{n}")
    assert %{"kind" => "error"} = request(api, %{kind: "chat", text: "old phone", background: true})
    assert %{"kind" => "queued"} = queue(api, idle, "waits first", "now")
    assert %{"kind" => "queued", "thread" => new} = request(api, %{kind: "chat", text: "new chat", background: true, queue: "now"})
    assert %{"state" => "idle", "held" => false} = look(api, new)
    refute_receive {:running, _, _, _}, 100
    send(pid, :answer)
    running("waits first")
    refute_receive {:running, _, _, _}, 100
    assert look(api, first)["state"] == "done"
    send(second, :answer)
    running("new chat")
  end

  test "a queue has a limit, and one that can no longer be sent says why", %{db: db} do
    folder = Path.join(Path.dirname(db), "project")
    File.mkdir!(folder)
    api = bridge(stepwise())
    project = Store.add_folder(api.ctx.store, folder)
    %{"thread" => thread} = request(api, %{kind: "chat", text: "one", folder: project.id, background: true})
    {pid, _} = running("one")
    for n <- 1..10, do: assert(%{"kind" => "queued"} = queue(api, thread, "m#{n}"))
    assert %{"kind" => "error", "message" => "10 messages" <> _} = queue(api, thread, "m11")
    Store.remove_folder(api.ctx.store, folder)
    send(pid, :answer)
    eventually(fn -> look(api, thread)["state"] == "failed" end)
    assert %{"held" => true, "error" => "This folder isn’t allowed" <> _, "turns" => [%{"answer" => "Re: one"}]} = look(api, thread)
    assert length(waiting(api, thread)) == 10
  end

  test "a follow-up that failed can still be sent after leaving the chat", %{db: db} do
    agent = fn "broken" <> _, _, _ -> {:error, "private"}; text, _, _ -> {:ok, "Re: " <> text, "cli"} end
    api = bridge(agent, db)
    thread = chat(api, "First")
    settled(api, thread)
    chat(api, "broken  follow-up\n🌲", thread)
    settled(api, thread)

    failed = look(api, thread)
    assert %{"state" => "failed", "unsent" => "broken  follow-up\n🌲", "turns" => [%{"prompt" => "First"}]} = failed
    refute Map.has_key?(failed, "pending")

    # Seeing the error doesn't lose the message, and neither does a restart. The next one replaces it.
    request(api, %{kind: "seen", thread: thread, updated: failed["updated"]})
    stop_supervised!(api.name)
    api = bridge(agent, db)
    assert %{"state" => "idle", "unsent" => "broken  follow-up\n🌲"} = look(api, thread)
    chat(api, "Better", thread)
    settled(api, thread)
    refute Map.has_key?(look(api, thread), "unsent")
  end

  test "a message cut off by the bridge stopping can still be sent; one you stopped is let go", %{db: db} do
    agent = fn _, _, _ -> receive(do: (:never -> :ok)) end
    api = bridge(agent, db)
    [cut, stopped] = for text <- ["Cut off", "Stopped"], do: chat(api, text)
    request(api, %{kind: "stop", thread: stopped})
    stop_supervised!(api.name)

    api = bridge(agent, db)
    assert %{"state" => "failed", "unsent" => "Cut off"} = look(api, cut)
    refute Map.has_key?(look(api, stopped), "unsent")
  end

  test "an answer and everything that goes with it are saved together or not at all", %{db: db} do
    agent = fn text, cli, _ -> {:ok, "Re: #{text} after #{inspect(cli)}", "cli-1"} end
    api = bridge(agent, db)
    {:ok, other} = Sqlite3.open(db)
    :ok = Sqlite3.execute(other, "CREATE TRIGGER no BEFORE UPDATE ON sessions WHEN NEW.state = 'done' BEGIN SELECT RAISE(ABORT, 'no'); END")
    thread = chat(api, "Build it")
    settled(api, thread)
    failed = look(api, thread)
    assert %{"state" => "failed", "turns" => [], "unsent" => "Build it"} = failed
    assert failed["error"] =~ "Check its work before sending this again"

    # On disk there is no half-finished turn either.
    stop_supervised!(api.name)
    api = bridge(agent, db)
    assert %{turns: [], last: 0, cli: nil, state: "failed", unsent: "Build it"} = Store.load(api.ctx.store, thread)

    :ok = Sqlite3.execute(other, "DROP TRIGGER no")
    Sqlite3.close(other)
    chat(api, "Build it", thread)
    settled(api, thread)
    stop_supervised!(api.name)
    api = bridge(agent, db)
    assert %{turns: [%{answer: "Re: Build it after nil"}], last: 1, cli: "cli-1", state: "done", pending: nil, unsent: nil} =
             Store.load(api.ctx.store, thread)
  end

  test "asking twice shows the same result, and only what was seen is cleared" do
    api = bridge(fn _, _, _ -> {:error, "private"} end)
    thread = chat(api, "One")
    settled(api, thread)
    # The first answer may be lost on the way; the second says the same.
    first = look(api, thread)
    assert first["error"]
    assert look(api, thread) == first
    assert request(api, %{kind: "seen", thread: thread, updated: first["updated"]}) == %{"kind" => "seen", "thread" => thread}
    assert %{"state" => "idle"} = seen = look(api, thread)
    refute Map.has_key?(seen, "error")

    # A late word about the first result says nothing about the second.
    Process.sleep(2)
    chat(api, "Two", thread)
    settled(api, thread)
    request(api, %{kind: "seen", thread: thread, updated: first["updated"]})
    assert look(api, thread)["state"] == "failed"
    assert request(api, %{kind: "seen", thread: "gone", updated: 1})["kind"] == "error"
  end

  test "a phone gets only the turns it is missing, and earlier ones a page at a time" do
    api = bridge(fn text, _, _ -> {:ok, "Re: " <> text, "cli"} end)
    long = String.duplicate("a", 30_000)
    thread = seed(api, "long", for(n <- 1..205, do: %{prompt: "p#{n}", answer: long}))

    newest = look(api, thread)
    assert %{"first" => 203, "last" => 205, "oldest" => 6} = newest
    assert Enum.map(newest["turns"], & &1["prompt"]) == ["p203", "p204", "p205"]
    assert %{"turns" => [], "first" => 206, "last" => 205} = look(api, thread, %{after: 205})
    assert %{"turns" => [%{"prompt" => "p205"}], "first" => 205} = look(api, thread, %{after: 204})
    # More than there is: the phone knew another database, so it starts over.
    assert look(api, thread, %{after: 900})["first"] == 203

    # Paging back reaches every turn that is kept, once.
    all =
      Stream.unfold(206, fn before ->
        page = request(api, %{kind: "turns", thread: thread, before: before})
        assert page["first"] + length(page["turns"]) == before
        if page["turns"] != [], do: {Enum.map(page["turns"], & &1["prompt"]), page["first"]}
      end)

    assert all |> Enum.reverse() |> List.flatten() == for(n <- 6..205, do: "p#{n}")

    # One turn too long for a page still comes, by itself.
    big = seed(api, "big", [%{prompt: "small", answer: "x"}, %{prompt: "big", answer: String.duplicate("b", 500_000)}])
    assert %{"first" => 2, "turns" => [%{"prompt" => "big"}], "oldest" => 1} = look(api, big)

    # A phone from before pages leaves `after` out and gets everything, without the numbers.
    old = request(api, %{kind: "session", thread: big})
    assert length(old["turns"]) == 2
    refute Map.has_key?(old, "last")
  end

  test "the reply being written arrives in pieces that fit together" do
    test = self()
    api = bridge(fn _, _, session -> send(test, {:agent, self(), session}); receive(do: (:go -> {:ok, "done", "cli"})) end)
    thread = chat(api, "Write")
    assert_receive {:agent, agent, session}
    say = fn text -> send(session, {:agent_partial, agent, text}) end
    refute Map.has_key?(look(api, thread), "partial")

    say.("Grüße 🌲")
    one = look(api, thread)
    assert %{"partial" => "Grüße 🌲", "live" => %{"id" => id, "from" => 0, "to" => to}} = one
    say.("Grüße 🌲 und mehr")
    assert %{"partial" => " und mehr", "live" => %{"id" => ^id, "from" => ^to, "to" => to}} = look(api, thread, %{live: %{id: id, at: to}})
    assert %{"partial" => "", "live" => %{"from" => ^to, "to" => ^to}} = look(api, thread, %{live: %{id: id, at: to}})
    # Places that make no sense get it all again: past the end, inside a character, not a number.
    for at <- [999, 3, "x"], do: assert(%{"partial" => "Grüße 🌲 und mehr"} = look(api, thread, %{live: %{id: id, at: at}}))

    # It starts over with something else.
    text = String.duplicate("é🌲", 50_000)
    say.(text)
    assert %{"live" => %{"id" => other, "from" => 0}} = look(api, thread, %{live: %{id: id, at: to}})
    assert other != id

    whole =
      Stream.unfold(0, fn at ->
        %{"partial" => piece, "live" => %{"from" => ^at, "to" => to}} = look(api, thread, %{live: %{id: other, at: at}})
        assert byte_size(piece) <= 120_000
        if piece != "", do: {piece, to}
      end)
      |> Enum.join()

    assert whole == text
    send(agent, :go)
    settled(api, thread)
    refute Map.has_key?(look(api, thread), "live")
  end

  test "reopening from History makes room, and never by moving a session that is working or the one reopened" do
    api = bridge(fn _, _, _ -> receive(do: (:never -> :ok)) end)
    busy = chat(api, "busy")
    for n <- 1..49, do: seed(api, "s#{n}", [], %{updated: n})
    seed(api, "past", [], %{updated: 0, archived: 5})
    assert length(Sessions.list(api.ctx)) == 50

    assert request(api, %{kind: "restore", thread: "past"})["kind"] == "restored"
    open = Enum.map(Sessions.list(api.ctx), & &1.id)
    assert length(open) == 50
    assert busy in open and "past" in open
    assert Enum.map(Sessions.history(api.ctx), & &1.id) == ["s1"]
    assert look(api, busy)["state"] == "working"
    assert request(api, %{kind: "archive", thread: busy})["message"] =~ "Stop the agent"
  end

  test "moving a session to a full History drops the oldest one there" do
    api = bridge(fn _, _, _ -> {:error, "x"} end)
    for n <- 1..200, do: seed(api, "h#{n}", [], %{archived: n})
    seed(api, "now")
    assert request(api, %{kind: "archive", thread: "now"})["kind"] == "archived"
    past = Enum.map(Sessions.history(api.ctx), & &1.id)
    assert length(past) == 200
    assert hd(past) == "now"
    assert "h2" in past
    refute "h1" in past
    assert Store.load(api.ctx.store, "h1") == nil
  end
end
