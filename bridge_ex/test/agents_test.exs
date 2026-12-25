defmodule TinyAxe.AgentsTest do
  # Runs each real adapter, Port and all, against a script that replays its CLI's events.
  use ExUnit.Case, async: false
  alias TinyAxe.Agents.{Claude, Codex, Google}

  setup do
    scripts = %{"claude" => "fake-claude.sh", "codex" => "fake-codex.sh", "agy" => "fake-agy.sh"}
    Application.put_env(:tiny_axe, :executables, Map.new(scripts, fn {k, v} -> {k, Path.expand("support/" <> v, __DIR__)} end))
    on_exit(fn -> Application.delete_env(:tiny_axe, :executables) end)
  end

  defp partials do
    receive do
      {:agent_partial, _, text} -> [text | partials()]
    after
      0 -> []
    end
  end

  describe "Claude" do
    test "streams the reply as it arrives and returns the finished answer" do
      assert {:ok, "Hello 🌲", "abc"} = Claude.run("--hi there", "abc", self())
      assert_received {:agent_os_pid, _, os_pid} when is_integer(os_pid)
      assert partials() == ["Hel", "Hello 🌲"]
    end

    test "a reply the CLI marks as an error is a failure" do
      assert {:error, :failed} = Claude.run("something else", "abc", self())
    end
  end

  describe "Codex" do
    test "starts read-only, shows each message as it completes and keeps only the final answer" do
      assert {:ok, "Hello 🌲", "new-thread"} = Codex.run("--hi there", nil, self())
      assert partials() == ["Looking into it.", "Looking into it.\n\nHello 🌲"]
    end

    test "resumes its own thread" do
      assert {:ok, "Hello 🌲", "old-thread"} = Codex.run("--hi there", "old-thread", self())
    end

    test "a failed turn is a failure" do
      assert {:error, :failed} = Codex.run("break", nil, self())
    end
  end

  describe "Google (Antigravity CLI)" do
    test "sends the prompt as one JSON line, streams the text and starts a paragraph after a tool step" do
      assert {:ok, "Let me check.\n\nHello 🌲", "new-conv"} = Google.run("--hi there", nil, self())
      assert List.last(partials()) == "Let me check.\n\nHello 🌲"
    end

    test "resumes its own conversation" do
      assert {:ok, _, "old-conv"} = Google.run("--hi there", "old-conv", self())
    end

    test "an error result is a failure even when the CLI exits 0" do
      assert {:error, :failed} = Google.run("break", nil, self())
    end
  end

  test "Claude's tool calls become steps, one line each" do
    event = %{"type" => "assistant", "message" => %{"content" => [
      %{"type" => "text", "text" => "Looking."},
      %{"type" => "tool_use", "name" => "Grep", "input" => %{"pattern" => "TODO"}},
      %{"type" => "tool_use", "name" => "Bash", "input" => %{"command" => "npm test\nnpm run lint"}}]}}
    assert Claude.handle(event, %{}) == [{:step, "Grep", %{"pattern" => "TODO"}}, {:step, "Bash", %{"command" => "npm test\nnpm run lint"}}]
    assert TinyAxe.Agents.Approvals.step("Grep", %{"pattern" => "TODO"}, nil) == "search for TODO"
    assert TinyAxe.Agents.Approvals.step("Bash", %{"command" => "npm test\nnpm run lint"}, nil) == "run npm test"
    assert TinyAxe.Agents.Approvals.step("mcp__x__y", nil, nil) == "mcp__x__y"
  end

  describe "in a project folder" do
    setup do
      folder = Path.join(System.tmp_dir!(), "tiny-axe-folder-#{System.unique_integer([:positive])}")
      File.mkdir_p!(folder)
      on_exit(fn -> File.rm_rf(folder) end)
      # Its real path, as `--allow` saves it and as the CLIs report it (macOS links /var to /private/var).
      {real, 0} = System.cmd("pwd", ["-P"], cd: folder)
      %{folder: String.trim(real)}
    end

    # Runs the agent like a session would, answering its one question with `allow`.
    defp run_answering(module, cli, folder, allow) do
      test = self()
      task = Task.async(fn -> module.run("change it", cli, test, %{folder: folder}) end)
      assert_receive {:agent_approval, _, %{id: id, reply: reply} = request}, 5000
      send(reply, {:approval_answer, id, allow, nil})
      {Task.await(task, 10_000), request}
    end

    defp sent(folder), do: folder |> Path.join("fake-log.jsonl") |> File.read!() |> String.split("\n", trim: true) |> Enum.map(&JSON.decode!/1)

    test "Codex asks before changing a file, with your own MCP servers and apps switched off", %{folder: folder} do
      {result, request} = run_answering(Codex, nil, folder, true)
      assert result == {:ok, "Changed it.", "folder-thread"}
      assert request.tool == "Patch"
      assert_received {:agent_step, _, "Read", %{"file_path" => readme}}
      assert TinyAxe.Agents.Approvals.step("Read", %{"file_path" => readme}, folder) == "read README.md"
      assert_received {:agent_step, _, "Patch", _}
      assert TinyAxe.Agents.Approvals.describe(request.tool, request.input, folder) ==
               %{summary: "edit README.md", detail: "README.md\n@@ -1 +1 @@\n-old\n+new"}

      log = sent(folder)
      start = Enum.find(log, &(&1["method"] == "thread/start"))["params"]
      assert start["cwd"] == folder and start["sandbox"] == "read-only" and start["approvalPolicy"] == "on-request"
      assert start["config"] == %{"features" => %{"apps" => false}, "mcp_servers" => %{"cephalopod" => %{"enabled" => false}}}
      refute inspect(log) =~ "never-forwarded"
      # A question it can't answer from the phone gets a polite no rather than a hang.
      assert Enum.find(log, &(&1["id"] == 7))["error"]["code"] == -32601
      assert Enum.find(log, &(&1["id"] == 0))["result"] == %{"decision" => "accept"}
    end

    test "Codex with full access runs without a sandbox or questions, and logs what it does", %{folder: folder} do
      # The stand-in asks anyway, so answer it.
      test = self()
      task = Task.async(fn -> Codex.run("change it", nil, test, %{folder: folder, full: true}) end)
      assert_receive {:agent_approval, _, %{id: id, reply: reply}}, 5000
      send(reply, {:approval_answer, id, true, nil})
      assert {:ok, "Changed it.", _} = Task.await(task, 10_000)
      start = Enum.find(sent(folder), &(&1["method"] == "thread/start"))["params"]
      assert start["sandbox"] == "danger-full-access" and start["approvalPolicy"] == "never"
      assert start["config"]["mcp_servers"] == %{"cephalopod" => %{"enabled" => false}}
      assert_received {:agent_did, _, "Bash", %{"command" => _}}
      assert_received {:agent_did, _, "Patch", _}
    end

    test "Codex resumes its thread and carries on after a denial", %{folder: folder} do
      {result, _} = run_answering(Codex, "old-thread", folder, false)
      assert result == {:ok, "Left it.", "old-thread"}
      log = sent(folder)
      assert Enum.find(log, &(&1["method"] == "thread/resume"))["params"]["threadId"] == "old-thread"
      assert Enum.find(log, &(&1["id"] == 0))["result"] == %{"decision" => "decline"}
    end

    test "Gemini asks before writing a file and streams the reply around it", %{folder: folder} do
      {result, request} = run_answering(Google, nil, folder, true)
      assert result == {:ok, "Writing notes.\n\nWrote notes.txt.", "folder-session"}
      assert_received {:agent_step, _, "Read", %{"file_path" => readme}}
      assert Path.basename(readme) == "README.md"
      assert_received {:agent_step, _, "Write", %{"file_path" => notes}}
      assert TinyAxe.Agents.Approvals.step("Write", %{"file_path" => notes}, folder) == "write notes.txt"
      assert TinyAxe.Agents.Approvals.describe(request.tool, request.input, folder) ==
               %{summary: "create notes.txt", detail: "notes.txt\n+ apples"}

      log = sent(folder)
      assert Enum.find(log, &(&1["method"] == "session/new"))["params"] == %{"cwd" => folder, "mcpServers" => []}
      assert Enum.find(log, &(&1["id"] == "p1"))["result"] == %{"outcome" => %{"outcome" => "selected", "optionId" => "allow"}}
    end

    test "Gemini skips the replayed history and says so when it stops after a denial", %{folder: folder} do
      {result, _} = run_answering(Google, "folder-session", folder, false)
      assert result == {:ok, "Writing notes.", "folder-session"}
      assert Enum.find(sent(folder), &(&1["method"] == "session/load"))["params"]["sessionId"] == "folder-session"
      assert Enum.find(sent(folder), &(&1["id"] == "p1"))["result"]["outcome"]["optionId"] == "deny"
    end

    test "no answer is a denial, and the time waiting doesn't count against the limit", %{folder: folder} do
      # Ten minutes is too long for a test; the Runner's timer message stands in for it.
      test = self()
      task = Task.async(fn -> Codex.run("change it", nil, test, %{folder: folder}) end)
      assert_receive {:agent_approval, runner, %{id: id}}, 5000
      send(runner, {:approval_timeout, id})
      assert_receive {:agent_approval_closed, ^runner, ^id}
      assert Task.await(task, 10_000) == {:ok, "Left it.", "folder-thread"}
    end
  end
end
