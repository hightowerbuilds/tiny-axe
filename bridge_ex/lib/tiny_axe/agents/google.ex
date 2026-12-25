defmodule TinyAxe.Agents.Google do
  @moduledoc """
  Gemini through Google's official Antigravity CLI (`agy`), which replaced Gemini CLI for
  Google One plans, signed in to your own Google account (or a Gemini API key).

  Plain chat runs it headless, as Google's terms allow, in its sandbox and without slash
  commands. The prompt goes in on stdin as one `stream-json` message, never on the command
  line. The reply streams in as `text_delta` pieces; the final `result` event is the answer.

  In a project folder it runs `agy acp`, the Agent Client Protocol server its terms name for
  third-party interfaces. It reads on its own; each file change and command it asks permission
  for waits for the phone. No sandbox there: every command already needs your OK, and in the
  sandbox an approved command that writes (even `git add`) fails and asks again outside it.
  With full access to the folder the session says yes to each of those itself, and logs it.
  A resumed conversation replays its history first, which is skipped.
  """
  @behaviour TinyAxe.Agent
  alias TinyAxe.Agents.{Phone, Runner}

  def args(cli) do
    ["--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", "--sandbox"] ++
      if(cli, do: ["--conversation", cli], else: [])
  end

  def input(prompt), do: JSON.encode!(%{event: "user", message: %{content: prompt}}) <> "\n"

  @impl true
  def run(prompt, cli, session, opts \\ %{})

  def run(prompt, cli, session, %{folder: folder} = opts) when is_binary(folder) do
    turn = %{prompt: Phone.first(prompt, cli), cli: cli, folder: folder}

    Runner.run(%{exe: Runner.find("agy"), args: ["acp"], rpc: true, cd: folder, timeout: Runner.folder_timeout(opts[:full] == true),
      handle: &acp(&1, &2, turn), finish: &acp_finish/2,
      input: rpc(1, "initialize", %{protocolVersion: 1, clientInfo: %{name: "tiny-axe", version: "1"},
        clientCapabilities: %{fs: %{readTextFile: false, writeTextFile: false}, terminal: false}}) <> "\n"},
      session)
  end

  def run(prompt, cli, session, _opts) do
    Runner.run(%{exe: Runner.find("agy"), args: args(cli), input: input(Phone.first(prompt, cli)), handle: &handle/2, finish: &finish/2},
      session)
  end

  defp rpc(id, method, params), do: JSON.encode!(%{jsonrpc: "2.0", id: id, method: method, params: params})
  defp message(id, method, params), do: %{jsonrpc: "2.0", id: id, method: method, params: params}

  # A tool call it wants to make, the way the phone shows it.
  def tool(%{} = call) do
    args = if is_map(call["rawInput"]), do: call["rawInput"], else: call["args"] || %{}
    diffs = for %{"type" => "diff"} = d <- List.wrap(call["content"]), do: %{"path" => d["path"],
      "kind" => if(d["oldText"] in [nil, ""], do: "add", else: "update"), "old" => d["oldText"], "new" => d["newText"]}

    cond do
      call["kind"] == "execute" -> {"Bash", %{"command" => args["CommandLine"] || call["title"], "description" => args["toolSummary"]}}
      diffs != [] -> {"Patch", %{"changes" => diffs}}
      true -> {to_string(call["name"] || call["title"] || "a tool"), args}
    end
  end

  # A tool call as a step on the phone: reading and searching have their own wording.
  def step(call) do
    args = if is_map(call["rawInput"]), do: call["rawInput"], else: call["args"] || %{}
    where = args["Path"] || args["AbsolutePath"] || get_in(List.wrap(call["locations"]), [Access.at(0), "path"])

    case call["kind"] do
      "read" -> {"Read", %{"file_path" => where || call["title"]}}
      "search" -> {"Grep", %{"pattern" => args["Query"] || args["Pattern"] || call["title"]}}
      "edit" when is_binary(where) -> {"Write", %{"file_path" => where}}
      _ -> tool(call)
    end
  end

  def acp(%{"method" => "session/request_permission", "id" => id, "params" => p}, _memory, _turn) do
    {tool, input} = tool(p["toolCall"] || %{})
    options = List.wrap(p["options"])

    {:ask, tool, input, fn allow, _memory ->
      kind = if allow, do: "allow_once", else: "reject_once"
      choice = Enum.find(options, &(&1["kind"] == kind))
      outcome = if choice, do: %{outcome: "selected", optionId: choice["optionId"]}, else: %{outcome: "cancelled"}
      [{:send, %{jsonrpc: "2.0", id: id, result: %{outcome: outcome}}} | if(allow, do: [], else: [{:set, :denied, true}])]
    end}
  end

  # The bridge offers no files or terminal of its own, so other requests are turned down.
  def acp(%{"method" => _, "id" => id}, _memory, _turn),
    do: {:send, %{jsonrpc: "2.0", id: id, error: %{code: -32601, message: "Tiny Axe can’t answer this from the phone."}}}

  def acp(%{"id" => 1, "result" => _}, _memory, turn) do
    params = %{cwd: turn.folder, mcpServers: []}

    if turn.cli,
      do: [{:set, :loading, true}, {:send, message(2, "session/load", Map.put(params, :sessionId, turn.cli))}],
      else: {:send, message(2, "session/new", params)}
  end

  def acp(%{"id" => 2, "result" => result}, _memory, turn) do
    id = (is_map(result) && result["sessionId"]) || turn.cli
    [{:set, :conversation, id}, {:set, :loading, false},
     {:send, message(3, "session/prompt", %{sessionId: id, prompt: [%{type: "text", text: turn.prompt}]})}]
  end

  def acp(%{"id" => 3, "result" => %{"stopReason" => reason}}, _memory, _turn), do: [{:set, :stop, reason}, :done]
  def acp(%{"id" => _, "error" => _}, _memory, _turn), do: [{:set, :failed, true}, :done]

  def acp(%{"method" => "session/update", "params" => %{"update" => update}}, memory, _turn) do
    cond do
      memory[:loading] -> []
      update["sessionUpdate"] == "agent_message_chunk" ->
        text = get_in(update, ["content", "text"])
        if is_binary(text), do: if(memory[:tool], do: [:break, {:set, :tool, false}], else: []) ++ [{:append, text}], else: []
      update["sessionUpdate"] == "tool_call" ->
        {tool, input} = step(update)
        [{:set, :tool, true}, {:step, tool, input}]
      true -> []
    end
  end

  def acp(_message, _memory, _turn), do: []

  def acp_finish(%{conversation: id, stop: reason} = memory, streamed)
      when is_binary(id) and reason in ~w(end_turn max_tokens max_turn_requests refusal) do
    cond do
      memory[:failed] -> {:error, :failed}
      streamed != "" -> {:ok, streamed, id}
      # After a denial it often ends the turn without a word.
      memory[:denied] -> {:ok, "Gemini stopped after you denied its request.", id}
      true -> {:error, :failed}
    end
  end

  def acp_finish(_memory, _streamed), do: {:error, :failed}

  def handle(%{"event" => "init", "conversation_id" => id}, _memory) when is_binary(id), do: {:set, :conversation, id}

  def handle(%{"event" => "step_update", "step_update" => %{"step_type" => "agent_response"} = step}, memory) do
    # Text after a tool step is a new paragraph.
    index = step["step_index"]
    new = if memory[:step] not in [nil, index], do: [:break], else: []
    new ++ [{:set, :step, index}, {:append, step["text_delta"] || ""}]
  end

  def handle(%{"event" => "result", "result" => %{} = result}, _memory), do: {:set, :result, result}
  def handle(_event, _memory), do: []

  def finish(%{result: %{"status" => "SUCCESS", "response" => text} = result} = memory, _streamed)
      when is_binary(text) do
    id = result["conversation_id"] || memory[:conversation]
    if is_binary(id) and String.trim(text) != "", do: {:ok, String.trim(text), id}, else: {:error, :failed}
  end

  def finish(_memory, _streamed), do: {:error, :failed}
end
