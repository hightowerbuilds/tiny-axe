defmodule TinyAxe.TUITest do
  # The terminal app's screens and keys, without a terminal, and what the bridge tells it.
  use ExUnit.Case, async: true
  alias TinyAxe.{Bridge, Client, Store}
  alias TinyAxe.TUI.{Model, Text, View}

  @bridge %{address: "192.168.1.9", port: 8787, key: String.duplicate("a", 64), name: "Test Mac", pid: "1", features: ["activity"]}

  defp up(tab \\ :activity) do
    {m, _} = Model.new(tab: tab) |> Model.news({:bridge, {:ok, @bridge}})
    m
  end

  defp screen(m, w \\ 110, h \\ 36) do
    lines = View.render(m, w, h)
    assert length(lines) == h
    for line <- lines, do: assert(Text.width(line) == w, "not #{w} wide: #{inspect(Text.plain(line))}")
    Enum.map_join(lines, "\n", &Text.plain/1)
  end

  defp keys(m, list), do: Enum.reduce(list, {m, []}, fn key, {m, _} -> Model.key(m, key) end)
  defp reply(m, tag, body), do: m |> Model.news({:reply, tag, {:ok, body}}) |> elem(0)

  defp session(id, extra),
    do: Map.merge(%{"id" => id, "title" => "Chat " <> id, "provider" => "claude", "state" => "idle", "updated" => System.system_time(:millisecond)}, extra)

  defp busy do
    reply(up(), :activity, %{"kind" => "activity", "phones" => [], "sessions" => [session("one", %{"waiting" => true, "state" => "working"}), session("two", %{"folder" => "website"})],
      "audit" => [%{"at" => 0, "summary" => "npm test\nmore", "allowed" => true, "auto" => true}, %{"at" => 0, "summary" => "rm -rf x", "allowed" => false, "auto" => false}],
      "session" => %{"thread" => "one", "title" => "Chat one", "provider" => "claude", "state" => "working", "folder" => "garden", "prompt" => "Fix it",
        "steps" => ["read README.md"], "answer" => Enum.map_join(1..80, "\n", &"line #{&1}"), "approval" => %{"summary" => "edit README.md"}}})
  end

  test "text from agents can't move the cursor, and is measured in columns" do
    assert Text.clean("a\e[31mred\e[0m\e]0;title\ab\r\tc\u202Ed") == "ared]0;titleb  cd"
    assert Text.width("漢字🌲é") == 7
    assert Text.clip("漢字漢字", 6) == "漢字…"
    assert Text.wrap("  the quick brown fox", 11) == ["  the quick", "  brown fox"]
    assert Text.wrap("abcdefghij kl\n\nz", 4) == ["abcd", "efgh", "ij", "kl", "", "z"]
    assert Text.fit(["漢字漢字"], 6) |> Text.width() == 6
    assert Text.paint([{"x", [:accent, :bold]}, "y"]) |> IO.iodata_to_binary() == "\e[38;5;114;1mx\e[0my"
  end

  test "the activity screen shows sessions, the newest of the reply, and what waits for the phone" do
    text = screen(busy())
    for part <- ["● running", "sessions · 2", "website  Chat two", "● claude · garden  waiting", "❯ Fix it", "▸ read README.md", "line 80",
                 "Waiting for your OK on the phone", "edit README.md", "› npm test", "✕ rm -rf x", "▲1"], do: assert(text =~ part, part)
    refute text =~ "line 1 "
    # Any size stays exact, down to one that is too small to use.
    for {w, h} <- [{60, 24}, {44, 12}, {92, 14}, {200, 60}], do: assert(screen(busy(), w, h) =~ "Chat one")
    assert screen(busy(), 30, 8) =~ "Make this window"
  end

  test "picking another session asks for it, and a late answer about the last one is ignored" do
    {m, todo} = Model.key(busy(), :down)
    assert todo == [{:ask, :activity, %{kind: "activity", thread: "two"}}]
    late = %{"kind" => "activity", "phones" => [], "audit" => [], "sessions" => m.sessions, "session" => %{"thread" => "one", "title" => "Chat one"}}
    assert reply(m, :activity, late).session == nil
    assert reply(m, :activity, put_in(late["session"]["thread"], "two")).session["thread"] == "two"
    # The end of the list is the end.
    assert Model.watched(m |> keys([:down, :down]) |> elem(0))["id"] == "two"
  end

  test "the phone screen shows the code as a QR, and signing phones out asks first" do
    m = up(:phone)
    text = screen(m)
    assert text =~ hd(tl(TinyAxe.CLI.qr_rows(Model.code(m)))) and text =~ "Waiting for a phone"
    refute text =~ @bridge.key
    assert screen(m, 60, 20) =~ "too small for the QR code"
    assert screen(m, 60, 36) =~ hd(tl(TinyAxe.CLI.qr_rows(Model.code(m))))
    assert {_, [{:copy, "tinyaxe:1:192.168.1.9:8787:" <> _}]} = Model.key(m, "c")
    assert {asked, []} = Model.key(m, "n")
    assert screen(asked) =~ "Every phone is signed out"
    assert {%{confirm: nil}, []} = Model.key(asked, :enter)
    assert {%{status: :starting}, [:new_code]} = Model.key(asked, "y")
  end

  test "agents sign in with their own command; installing shows the command first" do
    m = up(:agents) |> reply(:providers, %{"providers" => [
      %{"id" => "claude", "installed" => true, "signedIn" => true, "detail" => "Signed in"},
      %{"id" => "codex", "installed" => true, "signedIn" => false, "detail" => "Not signed in"},
      %{"id" => "gemini", "installed" => false, "signedIn" => false, "detail" => "Not installed"}]})
    assert screen(m) =~ "$ codex login"
    assert {%{notice: "Already signed in."}, []} = Model.key(m, :enter)
    assert {_, [{:run, "codex login"}]} = keys(m, [:down, :enter])
    assert {asked, []} = keys(m, [:down, :down, :enter])
    assert screen(asked, 130) =~ "Run this to install it?  curl"
    assert {_, [{:run, "curl" <> _}]} = Model.key(asked, "y")
  end

  test "folders: full access asks first, asking again doesn't, and browsing adds one" do
    m = up(:folders) |> reply(:folders, %{"folders" => [%{"id" => "f", "name" => "app", "path" => "~/app", "ask" => true}]})
    assert screen(m) =~ "asks first   app  ~/app"
    assert {asked, []} = Model.key(m, :enter)
    assert {_, [{:ask, :opened, %{path: "~/app", ask: false}}]} = Model.key(asked, "y")
    full = put_in(m.folders, [%{"id" => "f", "name" => "app", "path" => "~/app", "ask" => false}])
    assert {_, [{:ask, :opened, %{path: "~/app", ask: true}}]} = Model.key(full, :enter)
    assert {_, [{:ask, :folders, %{kind: "close-folder", id: "f"}}]} = keys(m, ["d", "y"])

    m = reply(m, :place, %{"kind" => "browse", "path" => "~/code", "up" => "~", "folders" => [%{"name" => "x", "path" => "~/code/x", "project" => true}]})
    assert screen(m) =~ "▸ x  project"
    assert {_, [{:ask, :place, %{path: "~/code/x"}}]} = Model.key(m, :enter)
    assert {_, [{:ask, :place, %{path: "~"}}]} = Model.key(m, :left)
    assert {_, [{:ask, :opened, %{path: "~/code", ask: true}}]} = Model.key(m, "o")
    assert {%{place: nil}, []} = Model.key(m, :esc)
  end

  test "new sessions start where the app was opened, and that can be changed" do
    {m, todo} = Model.new(folder: "/x/code/app") |> Model.news({:bridge, {:ok, @bridge}})
    assert {:ask, :start, %{kind: "start-folder", path: "/x/code/app"}} in todo
    # Only once: a restart doesn't undo a later choice.
    {_, again} = Model.news(m, {:bridge, {:ok, @bridge}})
    refute Enum.any?(again, &match?({:ask, :start, _}, &1))

    m = reply(m, :start, %{"folders" => [%{"id" => "f", "name" => "web", "path" => "~/web", "ask" => true}], "start" => %{"name" => "app", "path" => "~/code/app"}})
    assert screen(m) =~ "192.168.1.9:8787  ~/code/app" and m.notice =~ "New sessions start in ~/code/app"
    {m, _} = Model.key(m, "4")
    assert screen(m) =~ "New sessions start in ~/code/app"
    assert {_, [{:ask, :start, %{path: "~/web"}}]} = Model.key(m, "s")

    # Run again in another folder, the command tells this window instead of opening a second one.
    assert {_, [{:ask, :start, %{path: "/x/other"}}]} = Model.news(m, {:note, "folder /x/other"})
    assert {%{opened: "/x/other"}, []} = Model.news(%{m | bridge: nil}, {:note, "folder /x/other"})
    assert {%{notice: "Tiny Axe is open here."}, []} = Model.news(m, {:note, "show"})
    assert {_, [:quit]} = Model.news(m, {:note, "close"})
  end

  # Clicks the first place on the screen that shows this text.
  defp click(m, text, w \\ 110, h \\ 36) do
    line = Enum.find(View.render(m, w, h), &(Text.plain(&1) =~ text)) || flunk("not on screen: #{text}")
    [before, _] = String.split(Text.plain(line), text, parts: 2)
    case Text.at(line, Text.width(before)) do
      %{click: does} -> Model.click(m, does)
      _ -> flunk("not clickable: #{text}")
    end
  end

  test "every button can be clicked, and in a narrow window none is cut off" do
    m = busy()
    assert {%{watching: "two"}, [{:ask, :activity, %{thread: "two"}}]} = click(m, "Chat two")
    assert {%{tab: :folders}, _} = click(m, "folders")
    assert {%{tab: :activity}, _} = click(up(:phone), "activity")
    assert {_, [{:copy, _}]} = click(up(:phone), "copy code")
    assert {_, [:quit]} = click(m, "quit")

    for tab <- Model.tabs(), {w, h} <- [{44, 14}, {55, 24}, {110, 36}] do
      m = %{up(tab) | folders: [], providers: []}
      for word <- ["restart", "stop", "quit", "mouse off", "activity", "folders"], do: click(m, word, w, h)
      {asked, []} = click(m, "stop", w, h)
      # Only the question's own buttons work while it is open.
      assert {^asked, []} = click(asked, "folders", w, h)
      assert {%{confirm: nil}, [:stop]} = click(asked, " yes", w, h)
      assert {%{confirm: nil}, []} = click(asked, " no ", w, h)
    end

    {down, []} = Model.news(m, {:bridge, :stopped})
    assert {_, [:start]} = click(down, "[ start the bridge ]")
    assert {_, [{:mouse, false}]} = click(m, "mouse off")
    assert {%{notice: nil}, []} = click(%{m | notice: "Copied"}, "Copied")
  end

  test "starting at login is a switch, shown only where it works" do
    refute screen(up()) =~ "login"
    m = %{up() | login: false}
    assert {^m, [{:login, true}]} = click(m, "start at login: off")
    {on, []} = Model.news(m, {:login, true})
    assert on.notice =~ "The bridge now starts"
    assert {_, [{:login, false}]} = click(%{on | notice: nil}, "start at login: on", 44, 20)
    assert {%{login: false, notice: "No"}, []} = Model.news(m, {:login, {:error, "No"}})

    # macOS runs Elixir directly, with the PATH agents are found on and never the pairing code.
    plist = TinyAxe.Login.plist()
    assert plist =~ "<string>#{System.find_executable("elixir")}</string>" and plist =~ "<key>PATH</key>"
    refute plist =~ "bridge-key"
  end

  test "on Linux it is a systemd service that comes back after a crash, and holds no code" do
    unit = TinyAxe.Login.unit()
    assert unit =~ ~s(ExecStart="#{System.find_executable("elixir")}" "--erl" "+Bd" "-S" "mix" "tiny_axe.bridge" "--background")
    assert unit =~ "Restart=on-failure" and unit =~ ~s(Environment="PATH=) and unit =~ "WorkingDirectory=/"
    refute unit =~ "bridge-key"
  end

  test "the address is one a phone can reach, not Docker's or a VPN's" do
    card = fn name, ip -> {name, [flags: [:up], addr: ip]} end
    linux = [{"lo", [flags: [:up, :loopback], addr: {127, 0, 0, 1}]}, card.("docker0", {172, 17, 0, 1}), card.("virbr0", {192, 168, 122, 1}),
             card.("tun0", {10, 8, 0, 2}), card.("enp5s0", {10, 0, 0, 7}), card.("wlp3s0", {192, 168, 1, 20})]
    assert TinyAxe.CLI.choose(linux, "192.168.1.20") == "192.168.1.20"
    assert TinyAxe.CLI.choose(linux, "10.0.0.7") == "10.0.0.7"
    # Through a VPN, or with no internet, the first real network has to do.
    assert TinyAxe.CLI.choose(linux, "10.8.0.2") == "10.0.0.7"
    assert TinyAxe.CLI.choose(linux, nil) == "10.0.0.7"
    assert TinyAxe.CLI.choose([card.("docker0", {172, 17, 0, 1})], nil) == nil
    assert TinyAxe.CLI.choose([card.("en5", {10, 0, 0, 9}), card.("en0", {192, 168, 1, 4})], nil) == "192.168.1.4"
  end

  test "a computer the relay doesn't let in yet says what to do" do
    m = reply(up(:phone), :activity, %{"kind" => "activity", "sessions" => [], "audit" => [], "phones" => [],
      "relay" => %{"on" => true, "state" => "refused", "mailbox" => String.duplicate("ab", 32)}})
    assert screen(m) =~ "not let in by the relay yet"
    assert screen(m) =~ "relay/allow"
  end

  test "the phone screen shows and switches away from home" do
    refute screen(up(:phone)) =~ "away from home"
    m = reply(up(:phone), :activity, %{"kind" => "activity", "sessions" => [], "audit" => [], "phones" => [], "relay" => %{"on" => true, "state" => "ready"}})
    assert screen(m) =~ "● ready"
    {asked, []} = click(m, "away from home: on")
    assert {_, [{:ask, :relay, %{on: false}}]} = Model.key(asked, "y")
    off = %{m | relay: %{"on" => false, "state" => "off"}}
    assert {_, [{:ask, :relay, %{on: true}}]} = click(off, "away from home: off", 55, 24)
  end

  test "keeping awake is a switch on the phone screen, shown where it works" do
    refute screen(up(:phone)) =~ "awake"
    m = reply(up(:phone), :activity, %{"kind" => "activity", "sessions" => [], "audit" => [], "phones" => [], "relay" => %{"on" => true, "state" => "ready"}, "awake" => false})
    assert screen(m) =~ "may fall asleep"
    assert {_, [{:ask, :awake, %{on: true}}]} = click(m, "keep awake: off", 55, 24)
    on = reply(m, :awake, %{"on" => true})
    assert on.notice =~ "while it is plugged in"
    assert screen(%{on | notice: nil}) =~ "stays awake while plugged in"
    assert {_, [{:ask, :awake, %{on: false}}]} = click(%{on | notice: nil}, "keep awake: on")
  end

  test "clicking folders and agents: the row picks, its switch or command acts" do
    folder = &%{"id" => &1, "name" => &1, "path" => "~/" <> &1, "ask" => &2}
    m = %{up(:folders) | folders: [folder.("app", true), folder.("web", false)]}
    assert {%{at: %{folders: 1}}, []} = click(m, "web")
    assert {%{at: %{folders: 1}}, [{:ask, :opened, %{path: "~/web", ask: true}}]} = click(m, "full access")
    # Giving full access still asks first.
    assert {%{confirm: {"Give agents full access from app?" <> _, _}}, []} = click(m, "asks first ")

    place = reply(m, :place, %{"kind" => "browse", "path" => "~/code", "up" => "~", "folders" => [%{"name" => "x", "path" => "~/code/x"}, %{"name" => "yy", "path" => "~/code/yy"}]})
    assert {_, [{:ask, :place, %{path: "~/code/yy"}}]} = click(place, "yy")
    assert {_, [{:ask, :place, %{path: "~"}}]} = click(place, "← up")
    assert {_, [{:ask, :opened, %{path: "~/code", ask: false}}]} = click(place, "add, full access")

    agents = %{up(:agents) | providers: [%{"id" => "codex", "installed" => true, "signedIn" => false, "detail" => "Not signed in"}]}
    assert {%{at: %{agents: 1}}, []} = click(agents, "codex")
    assert {_, [{:run, "codex login"}]} = click(agents, "$ codex login")
  end

  test "the wheel scrolls the reply, which stays put until it is back at the end" do
    m = busy()
    [on | _] = for line <- View.render(m, 110, 36), %{wheel: {:reply, _, _} = on} <- [Text.at(line, 100)], do: on
    {:reply, top, max} = on
    assert top == max and max > 0
    {up, []} = Model.wheel(m, on, -1)
    assert up.scroll.reply == max - 3
    text = screen(up)
    refute text =~ "line 80"
    assert text =~ "↓ latest" and text =~ "↑ earlier"
    assert screen(up |> click("↓ latest") |> elem(0)) =~ "line 80"
    assert {%{scroll: %{reply: nil}}, []} = Model.wheel(up, on, 1)
    # Never past the start, and another session starts at its end.
    top = Enum.reduce(1..100, m, fn _, m -> m |> Model.wheel(on, -1) |> elem(0) end)
    assert top.scroll.reply == 0 and screen(top) =~ "line 1 "
    assert {%{scroll: %{reply: nil}}, _} = click(top, "Chat two")
    # Over the list it moves through the sessions, and a question holds it still.
    assert {%{watching: "two"}, _} = Model.wheel(m, :list, 1)
    asked = %{m | confirm: {"Sure?", :stop}}
    assert {^asked, []} = Model.wheel(asked, :list, 1)
  end

  test "a stopped, older or lost bridge says what to do, and quitting only quits" do
    # It may only be moving to a new address, so it looks for a while first.
    {lost, [:find]} = Model.news(up(), {:reply, :activity, {:error, :down}})
    assert screen(lost) =~ "Looking for the bridge"
    assert {%{status: :up}, _} = Model.news(lost, {:bridge, {:ok, @bridge}})
    {down, []} = Model.news(lost, {:bridge, {:error, "The bridge stopped answering."}})
    assert screen(down) =~ "stopped answering" and screen(down) =~ "start the bridge"
    assert {%{status: :starting}, [:start]} = Model.key(down, :enter)
    {old, []} = Model.new() |> Model.news({:bridge, {:ok, %{@bridge | features: ["sessions"]}}})
    assert screen(old) =~ "Press r to restart it"
    assert {_, [:restart]} = keys(old, ["r", "y"])
    assert {_, [:quit]} = Model.key(up(), "q")
    assert {_, [:stop]} = keys(up(), ["x", "y"])
  end

  test "the activity feed shows live work without marking anything as seen, and lists phones" do
    test = self()
    name = Module.concat(__MODULE__, "B#{System.unique_integer([:positive])}")
    agent = fn _, _, session, _ -> send(session, {:agent_partial, self(), "Half"}); send(test, {:agent, self()}); receive(do: (:go -> {:ok, "Whole", "c"})) end
    start_supervised!({Bridge, name: name, key: @bridge.key, host: "Test Mac", agents: %{"claude" => agent}, providers: fn -> [] end})
    ctx = Bridge.ctx(name)
    target = %{address: "127.0.0.1", port: Bridge.port(name), key: @bridge.key}
    {:started, id} = TinyAxe.Sessions.chat(ctx, %{"text" => "Go"}, nil)
    assert_receive {:agent, pid}
    TinyAxe.Session.info(TinyAxe.Sessions.find(ctx, id))

    assert {:ok, %{"session" => %{"answer" => "Half", "prompt" => "Go", "state" => "working"}, "phones" => []}} = Client.request(target, %{kind: "activity", thread: id})
    send(pid, :go)
    for _ <- 1..2, do: (Process.sleep(50); assert({:ok, %{"session" => %{"answer" => "Whole", "state" => "done"}}} = Client.request(target, %{kind: "activity", thread: id})))
    assert {:ok, activity} = Client.request(target, %{kind: "activity", thread: "gone"})
    refute Map.has_key?(activity, "session")

    # Only a request that isn't from this computer's own app counts as a phone.
    wire = TinyAxe.Protocol.seal(%{type: "request", time: System.system_time(:millisecond), body: %{kind: "ping"}}, @bridge.key)
    :httpc.request(:post, {~c"http://127.0.0.1:#{target.port}/v1/chat", [], ~c"text/plain", wire}, [], [])
    assert {:ok, %{"phones" => [%{"address" => "127.0.0.1"}]}} = Client.request(target, %{kind: "activity"})

    folder = Store.add_folder(ctx.store, System.tmp_dir!())
    assert {:ok, %{"folders" => []}} = Client.request(target, %{kind: "close-folder", id: folder.id})
    assert {:error, "The running bridge uses a different code. Restart it."} = Client.request(%{target | key: String.duplicate("b", 64)}, %{kind: "ping"})
  end
end
