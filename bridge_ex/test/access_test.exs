defmodule TinyAxe.AccessTest do
  # Agent access: project folders chosen on the computer, and tool calls approved on the phone.
  use ExUnit.Case, async: true
  alias TinyAxe.{Bridge, Protocol, Store}
  alias TinyAxe.Agents.{Approvals, Claude}

  setup do
    root = Path.join(System.tmp_dir!(), "tiny-axe-access-#{System.unique_integer([:positive])}")
    project = Path.join(root, "roof-plans")
    File.mkdir_p!(project)
    on_exit(fn -> File.rm_rf(root) end)
    %{project: project}
  end

  # An agent that asks to edit README.md, like Claude asking its approval tool, then reports
  # the answer and the folder it ran in.
  defp asking_agent(test) do
    fn prompt, _cli, session, opts ->
      send(test, {:ran_in, opts[:folder]})

      if prompt == "edit" do
        send(session, {:agent_step, self(), "Read", %{"file_path" => Path.join(opts.folder, "README.md")}})
        input = %{"file_path" => Path.join(opts.folder, "README.md"), "old_string" => "old", "new_string" => "new"}
        send(session, {:agent_approval, self(), %{id: "call-1", tool: "Edit", input: input, reply: self()}})

        receive do
          {:approval_answer, "call-1", allow, _} -> {:ok, "allowed: #{allow}", "cli"}
        end
      else
        {:ok, "Re: " <> prompt, "cli"}
      end
    end
  end

  defp bridge(agent) do
    name = Module.concat(__MODULE__, "B#{System.unique_integer([:positive])}")
    key = Base.encode16(:crypto.strong_rand_bytes(32), case: :lower)
    start_supervised!(Supervisor.child_spec({Bridge, name: name, key: key, host: "Test Mac",
      agents: %{"claude" => agent}, providers: fn -> [] end}, id: name))
    %{name: name, key: key, ctx: Bridge.ctx(name), url: ~c"http://127.0.0.1:#{Bridge.port(name)}/v1/chat"}
  end

  defp request(api, body) do
    wire = Protocol.seal(%{type: "request", time: System.system_time(:millisecond), body: body}, api.key)
    {:ok, {{_, 200, _}, _, reply}} = :httpc.request(:post, {api.url, [], ~c"text/plain", wire}, [], body_format: :binary)
    {:ok, _, %{"body" => body}} = Protocol.open(reply, api.key)
    body
  end

  defp eventually(fun, tries \\ 100) do
    cond do
      fun.() -> :ok
      tries == 0 -> flunk("never happened")
      true -> Process.sleep(10); eventually(fun, tries - 1)
    end
  end

  test "lists allowed folders and runs a session in the one the phone picked", %{project: project} do
    api = bridge(asking_agent(self()))
    assert request(api, %{kind: "folders"}) == %{"kind" => "folders", "folders" => []}
    folder = Store.add_folder(api.ctx.store, project)
    assert %{"folders" => [%{"id" => id, "name" => "roof-plans", "path" => path}]} = request(api, %{kind: "folders"})
    assert id == folder.id and path == project

    thread = request(api, %{kind: "chat", text: "hello", folder: id, background: true})["thread"]
    assert_receive {:ran_in, ^project}
    eventually(fn -> request(api, %{kind: "session", thread: thread})["state"] == "done" end)
    assert request(api, %{kind: "session", thread: thread})["folder"] == "roof-plans"
    assert [%{"folder" => "roof-plans"}] = request(api, %{kind: "sessions"})["sessions"]

    # A follow-up runs in the same folder without the phone naming it again.
    request(api, %{kind: "chat", text: "again", thread: thread, background: true})
    assert_receive {:ran_in, ^project}

    # Plain chat still runs in no folder.
    request(api, %{kind: "chat", text: "plain", background: true})
    assert_receive {:ran_in, nil}
  end

  test "a tool call waits for the phone, shows what it will do, and is recorded", %{project: project} do
    api = bridge(asking_agent(self()))
    folder = Store.add_folder(api.ctx.store, project)
    thread = request(api, %{kind: "chat", text: "edit", folder: folder.id, background: true})["thread"]

    eventually(fn -> request(api, %{kind: "session", thread: thread})["approval"] != nil end)
    waiting = request(api, %{kind: "session", thread: thread})
    assert waiting["state"] == "working"
    assert waiting["steps"] == ["read README.md"]
    assert waiting["approval"] == %{"call" => "call-1", "tool" => "Edit", "summary" => "edit README.md",
             "detail" => "- old\n+ new"}
    assert [%{"waiting" => true}] = request(api, %{kind: "sessions"})["sessions"]

    assert request(api, %{kind: "approve", thread: thread, call: "nope", allow: true})["kind"] == "error"
    assert request(api, %{kind: "approve", thread: thread, call: "call-1", allow: true}) ==
             %{"kind" => "approved", "thread" => thread, "call" => "call-1"}

    eventually(fn -> request(api, %{kind: "session", thread: thread})["state"] == "done" end)
    done = request(api, %{kind: "session", thread: thread})
    refute Map.has_key?(done, "approval")
    refute Map.has_key?(done, "steps")
    assert List.last(done["turns"])["answer"] == "allowed: true"
    refute Map.has_key?(hd(request(api, %{kind: "sessions"})["sessions"]), "waiting")
    assert Store.audit_log(api.ctx.store, thread) == [%{tool: "Edit", summary: "edit README.md", allowed: true, auto: false}]

    # Denying works the same way.
    request(api, %{kind: "chat", text: "edit", thread: thread, background: true})
    eventually(fn -> request(api, %{kind: "session", thread: thread})["approval"] != nil end)
    request(api, %{kind: "approve", thread: thread, call: "call-1", allow: false})
    eventually(fn -> request(api, %{kind: "session", thread: thread})["state"] == "done" end)
    assert List.last(request(api, %{kind: "session", thread: thread})["turns"])["answer"] == "allowed: false"
    assert List.last(Store.audit_log(api.ctx.store, thread)).allowed == false
  end

  test "a folder set to run without asking answers for the phone, and logs each call", %{project: project} do
    api = bridge(asking_agent(self()))
    Store.add_folder(api.ctx.store, project, false)
    assert %{"folders" => [%{"ask" => false}]} = request(api, %{kind: "folders"})
    [folder] = Store.folders(api.ctx.store)
    thread = request(api, %{kind: "chat", text: "edit", folder: folder.id, background: true})["thread"]
    eventually(fn -> request(api, %{kind: "session", thread: thread})["state"] == "done" end)
    assert List.last(request(api, %{kind: "session", thread: thread})["turns"])["answer"] == "allowed: true"
    assert Store.audit_log(api.ctx.store, thread) == [%{tool: "Edit", summary: "edit README.md", allowed: true, auto: true}]

    # Allowing it again on the computer brings the question back.
    assert Store.add_folder(api.ctx.store, project).ask
    request(api, %{kind: "chat", text: "edit", thread: thread, background: true})
    eventually(fn -> request(api, %{kind: "session", thread: thread})["approval"] != nil end)
  end

  test "a folder that is no longer allowed, or never was, can't be used", %{project: project} do
    api = bridge(asking_agent(self()))
    assert request(api, %{kind: "chat", text: "hi", folder: "unknown"})["message"] =~ "isn’t allowed"
    folder = Store.add_folder(api.ctx.store, project)
    thread = request(api, %{kind: "chat", text: "hi", folder: folder.id})["thread"]
    assert_received {:ran_in, ^project}
    assert Store.remove_folder(api.ctx.store, project)
    assert request(api, %{kind: "chat", text: "again", thread: thread})["message"] =~ "isn’t allowed"
    refute_received {:ran_in, _}
  end

  test "Claude in a folder gets its tools, restricted, with the phone as the only approver" do
    args = Claude.args(nil, "/tmp/mcp.json")
    assert "--restricted" in args
    refute "--safe-mode" in args
    assert Enum.chunk_every(args, 2, 1) |> Enum.member?(["--tools", "Bash,Read,Edit,Write,NotebookEdit,Glob,Grep,WebSearch,WebFetch"])
    assert Enum.chunk_every(args, 2, 1) |> Enum.member?(["--mcp-config", "/tmp/mcp.json"])
    assert Enum.chunk_every(args, 2, 1) |> Enum.member?(["--permission-prompt-tool", "mcp__tinyaxe__approve"])
    assert "--strict-mcp-config" in args
    assert Claude.args("id", "/tmp/mcp.json") |> Enum.take(-2) == ["--resume", "id"]
  end

  test "Claude with full access gets every built-in tool and your settings, but not your MCP servers" do
    args = Claude.args("id", "/tmp/mcp.json", true)
    refute "--restricted" in args or "--safe-mode" in args or "--disable-slash-commands" in args
    pairs = Enum.chunk_every(args, 2, 1)
    assert ["--tools", "default"] in pairs
    assert ["--permission-prompt-tool", "mcp__tinyaxe__approve"] in pairs
    assert "--strict-mcp-config" in args
  end

  test "the phone can walk the home folder and open a project, but not reach outside it" do
    home = System.user_home!()
    name = "tiny-axe-test-#{System.unique_integer([:positive])}"
    root = Path.join(home, name)
    File.mkdir_p!(Path.join(root, "app/.git"))
    File.mkdir_p!(Path.join(root, "notes"))
    File.mkdir_p!(Path.join(root, ".secret"))
    File.write!(Path.join(root, "file.txt"), "")
    File.ln_s!("/", Path.join(root, "disk"))
    on_exit(fn -> File.rm_rf(root) end)
    test = self()
    api = bridge(fn _, _, _, opts -> send(test, {:opts, opts}); {:ok, "ok", "cli"} end)

    top = request(api, %{kind: "browse"})
    assert top["path"] == "~" and not Map.has_key?(top, "up")
    assert %{"name" => name, "path" => "~/" <> name, "project" => false} in top["folders"]
    refute Enum.any?(top["folders"], &(String.starts_with?(&1["name"], ".") or &1["name"] == "Library"))

    assert request(api, %{kind: "browse", path: "~/" <> name}) == %{"kind" => "browse", "path" => "~/" <> name, "up" => "~",
             "folders" => [%{"name" => "app", "path" => "~/#{name}/app", "project" => true},
                           %{"name" => "notes", "path" => "~/#{name}/notes", "project" => false}]}

    for path <- ["/", "/etc", "~/..", "~/#{name}/disk", "~/#{name}/disk/etc", "~/#{name}/.secret", "~/#{name}/gone", "a" <> <<0>>] do
      assert request(api, %{kind: "browse", path: path})["kind"] == "error", path
      assert request(api, %{kind: "open-folder", path: path, ask: false})["kind"] == "error", path
    end
    assert request(api, %{kind: "open-folder", path: "~", ask: true})["message"] =~ "whole home folder"
    assert Store.folders(api.ctx.store) == []

    assert %{"kind" => "folder", "folder" => %{"id" => id, "name" => "app", "ask" => false}} =
             request(api, %{kind: "open-folder", path: "~/#{name}/app", ask: false})
    thread = request(api, %{kind: "chat", text: "build", folder: id})["thread"]
    app = TinyAxe.Folders.real(Path.join(root, "app"))
    assert_received {:opts, %{folder: ^app, full: true}}

    # Offering a folder first gives agents no access to it.
    assert %{"start" => %{"name" => "notes", "path" => notes}, "folders" => [_]} =
             request(api, %{kind: "start-folder", path: Path.join(root, "notes")})
    assert notes == "~/#{name}/notes" and request(api, %{kind: "folders"})["start"]["path"] == notes
    assert request(api, %{kind: "start-folder", path: "~/#{name}/.secret"})["kind"] == "error"
    File.rmdir!(Path.join(root, "notes"))
    refute Map.has_key?(request(api, %{kind: "folders"}), "start")

    # Switching it back to asking applies to the session's next message.
    assert %{"folder" => %{"id" => ^id, "ask" => true}} = request(api, %{kind: "open-folder", path: "~/#{name}/app", ask: true})
    request(api, %{kind: "chat", text: "more", thread: thread})
    assert_received {:opts, %{folder: ^app, full: false}}
  end

  test "a folder allowed on the computer can be switched from the phone wherever it is", %{project: project} do
    api = bridge(asking_agent(self()))
    Store.add_folder(api.ctx.store, project)
    assert %{"folder" => %{"ask" => false}} = request(api, %{kind: "open-folder", path: project, ask: false})
  end

  test "the approval tool asks the agent's Runner over its socket and answers Claude" do
    test = self()

    # The approvals run inside a task, as they do for a real agent, which passes questions on.
    task =
      Task.async(fn ->
        approvals = Approvals.open(test)
        send(test, {:config, approvals.config})
        relay = fn relay ->
          receive do
            {:approval_ask, _, _, _} = ask -> send(test, ask); relay.(relay)
            :done -> approvals.close.()
          end
        end
        relay.(relay)
      end)

    assert_receive {:config, config}, 5_000
    %{"mcpServers" => %{"tinyaxe" => server}} = config |> File.read!() |> JSON.decode!()
    assert File.stat!(config).mode |> Bitwise.band(0o777) == 0o600

    port =
      Port.open({:spawn_executable, server["command"]}, [:binary, :exit_status, args: server["args"],
        env: Enum.map(server["env"], fn {k, v} -> {String.to_charlist(k), String.to_charlist(v)} end)])

    rpc = fn msg -> Port.command(port, JSON.encode!(Map.put(msg, :jsonrpc, "2.0")) <> "\n") end
    rpc.(%{id: 1, method: "initialize", params: %{protocolVersion: "2025-06-18"}})
    rpc.(%{id: 2, method: "tools/list"})
    input = %{"command" => "rm -rf build", "description" => "Clean the build"}
    rpc.(%{id: 3, method: "tools/call", params: %{name: "approve", arguments: %{tool_name: "Bash", input: input}}})

    assert_receive {:approval_ask, from, "Bash", ^input}, 5000
    assert Approvals.describe("Bash", input, nil) == %{summary: "rm -rf build", detail: "Clean the build"}
    send(from, {:approval_answer, false, "Denied on the phone."})

    replies = collect(port, "", 3)
    assert replies[1]["result"]["serverInfo"]["name"] == "tinyaxe"
    assert [%{"name" => "approve"}] = replies[2]["result"]["tools"]
    [%{"text" => text}] = replies[3]["result"]["content"]
    assert JSON.decode!(text) == %{"behavior" => "deny", "message" => "Denied on the phone."}

    Port.close(port)
    send(task.pid, :done)
    Task.await(task)
    refute File.exists?(config)
  end

  defp collect(port, buf, want) do
    lines = buf |> String.split("\n", trim: true) |> Enum.map(&JSON.decode!/1)

    if length(lines) >= want do
      Map.new(lines, &{&1["id"], &1})
    else
      receive do
        {^port, {:data, data}} -> collect(port, buf <> data, want)
      after
        5000 -> flunk("the approval tool didn't answer")
      end
    end
  end
end
