defmodule TinyAxe.Agents.Codex do
  @moduledoc """
  Codex through the official `codex` CLI, signed in to your own ChatGPT plan (or an API key).

  Plain chat runs `codex exec` in a read-only sandbox, with the prompt on stdin. Codex reports
  each message when it is complete, so the phone sees the reply grow a message at a time.

  In a project folder it runs `codex app-server`, Codex's own interface for apps, so it can
  ask before acting: the thread has a read-only sandbox and the `on-request` approval policy.
  Reading runs on its own; every command that writes, needs the network or leaves the
  sandbox, and every file change, waits for the phone. Your own Codex MCP servers and apps are
  switched off for the thread, so nothing runs without asking; the bridge reads only their
  names from Codex's config. Replies stream word by word there.

  With full access to the folder there is no sandbox and nothing to ask: Codex builds, installs
  and uses the network as it needs to, and each command and file change goes in the audit log.
  Your own MCP servers and apps stay off there too.

  Either way the final answer is the messages marked `final_answer`.
  """
  @behaviour TinyAxe.Agent
  alias TinyAxe.Agents.{Phone, Runner}

  def args(nil), do: ["exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "-"]
  # A resumed thread keeps the sandbox it was started with.
  def args(cli), do: ["exec", "resume", "--json", "--skip-git-repo-check", cli, "-"]

  @impl true
  def run(prompt, cli, session, opts \\ %{})

  def run(prompt, cli, session, %{folder: folder} = opts) when is_binary(folder) do
    turn = %{prompt: Phone.first(prompt, cli), cli: cli, folder: folder, full: opts[:full] == true}

    Runner.run(%{exe: Runner.find("codex"), args: ["app-server"], rpc: true, cd: folder,
      timeout: Runner.folder_timeout(turn.full), handle: &server(&1, &2, turn), finish: &finish/2,
      input: JSON.encode!(%{id: 1, method: "initialize", params: %{clientInfo: %{name: "tiny-axe", version: "1"}}}) <> "\n"},
      session)
  end

  def run(prompt, cli, session, _opts) do
    Runner.run(%{exe: Runner.find("codex"), args: args(cli), input: Phone.first(prompt, cli), handle: &handle/2, finish: &finish/2}, session)
  end

  @doc "The thread settings in a project folder: asks before writing, with your own MCP servers and apps off."
  def thread(turn, config) do
    servers = if is_map(config) and is_map(config["mcp_servers"]), do: Map.keys(config["mcp_servers"]), else: []

    {sandbox, policy} = if turn[:full], do: {"danger-full-access", "never"}, else: {"read-only", "on-request"}

    %{cwd: turn.folder, sandbox: sandbox, approvalPolicy: policy,
      config: %{"features" => %{"apps" => false}, "mcp_servers" => Map.new(servers, &{&1, %{"enabled" => false}})}}
    |> then(&if(turn.cli, do: Map.put(&1, :threadId, turn.cli), else: &1))
  end

  # The app-server's questions, which wait for the phone.
  def server(%{"method" => "item/commandExecution/requestApproval", "id" => id, "params" => p}, _memory, _turn) do
    actions = p["commandActions"] || []
    command = if actions != [], do: Enum.map_join(actions, " && ", & &1["command"]), else: p["command"]
    {:ask, "Bash", %{"command" => command, "description" => p["reason"]}, decide(id)}
  end

  def server(%{"method" => "item/fileChange/requestApproval", "id" => id, "params" => p}, memory, _turn) do
    {:ask, "Patch", %{"changes" => memory[{:changes, p["itemId"]}] || [], "reason" => p["reason"]}, decide(id)}
  end

  # Anything else it asks (more permissions, questions for the user) gets a polite no.
  def server(%{"method" => _, "id" => id}, _memory, _turn),
    do: {:send, %{id: id, error: %{code: -32601, message: "Tiny Axe can’t answer this from the phone."}}}

  # Start-up: initialize, read which MCP servers to switch off, start or resume the thread, send the prompt.
  def server(%{"id" => 1, "result" => _}, _memory, turn),
    do: [{:send, %{method: "initialized"}}, {:send, %{id: 2, method: "config/read", params: %{cwd: turn.folder, excludeOrigins: true}}}]

  def server(%{"id" => 2} = reply, _memory, turn) do
    config = get_in(reply, ["result", "config"])
    {:send, %{id: 3, method: if(turn.cli, do: "thread/resume", else: "thread/start"), params: thread(turn, config)}}
  end

  def server(%{"id" => 3, "result" => %{"thread" => %{"id" => thread}}}, _memory, turn) when is_binary(thread),
    do: [{:set, :thread, thread}, {:send, %{id: 4, method: "turn/start",
      params: %{threadId: thread, input: [%{type: "text", text: turn.prompt}]}}}]

  def server(%{"id" => _, "error" => _}, _memory, _turn), do: [{:set, :failed, true}, :done]

  def server(%{"method" => "item/started", "params" => %{"item" => item}}, _memory, turn) do
    case item do
      %{"type" => "agentMessage"} -> :break
      %{"type" => "fileChange", "id" => id, "changes" => changes} ->
        [{:set, {:changes, id}, changes}, {:step, "Patch", %{"changes" => changes}}] ++
          if(turn[:full], do: [{:did, "Patch", %{"changes" => changes}}], else: [])
      %{"type" => "commandExecution"} -> Enum.map(actions(item), &{:step, elem(&1, 0), elem(&1, 1)}) ++
        if(turn[:full], do: [{:did, "Bash", %{"command" => item["command"]}}], else: [])
      _ -> []
    end
  end

  def server(%{"method" => "item/agentMessage/delta", "params" => %{"delta" => text}}, _memory, _turn) when is_binary(text),
    do: {:append, text}

  def server(%{"method" => "item/completed", "params" => %{"item" => %{"type" => "agentMessage", "phase" => "final_answer", "text" => text}}},
             _memory, _turn) when is_binary(text),
    do: {:push, :final, text}

  def server(%{"method" => "turn/completed", "params" => %{"turn" => turn}}, _memory, _turn) do
    if turn["status"] == "completed", do: [{:set, :completed, true}, :done], else: [{:set, :failed, true}, :done]
  end

  def server(_message, _memory, _turn), do: []

  # What a command does, as Codex parsed it: reading a file, listing, searching, or running.
  defp actions(item) do
    case item["commandActions"] do
      [_ | _] = list ->
        for a <- list do
          case a["type"] do
            "read" -> {"Read", %{"file_path" => a["path"] || a["name"]}}
            "listFiles" -> {"Glob", %{"pattern" => a["path"] || "."}}
            "search" -> {"Grep", %{"pattern" => a["query"] || a["command"]}}
            _ -> {"Bash", %{"command" => a["command"]}}
          end
        end

      _ ->
        [{"Bash", %{"command" => item["command"]}}]
    end
  end

  defp decide(id) do
    fn allow, _memory ->
      [{:send, %{id: id, result: %{decision: if(allow, do: "accept", else: "decline")}}} |
       if(allow, do: [], else: [{:set, :denied, true}])]
    end
  end

  def handle(%{"type" => "thread.started", "thread_id" => id}, _memory) when is_binary(id), do: {:set, :thread, id}

  def handle(%{"type" => "item.completed", "item" => %{"type" => "agent_message", "text" => text} = item}, _memory)
      when is_binary(text) do
    [:break, {:append, text}] ++ if(item["phase"] == "final_answer", do: [{:push, :final, text}], else: [])
  end

  def handle(%{"type" => "turn.completed"}, _memory), do: {:set, :completed, true}
  def handle(%{"type" => type}, _memory) when type in ["turn.failed", "error"], do: {:set, :failed, true}
  def handle(_event, _memory), do: []

  def finish(%{thread: id, completed: true} = memory, streamed) when is_binary(id) do
    answer = memory |> Map.get(:final, []) |> Enum.join("\n\n") |> String.trim()
    answer = if answer == "", do: streamed, else: answer
    answer = if answer == "" and memory[:denied], do: "Codex stopped after you denied its request.", else: answer
    if memory[:failed] || answer == "", do: {:error, :failed}, else: {:ok, answer, id}
  end

  def finish(_memory, _streamed), do: {:error, :failed}
end
