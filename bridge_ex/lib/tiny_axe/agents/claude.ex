defmodule TinyAxe.Agents.Claude do
  @moduledoc """
  Claude through the official `claude` CLI, signed in to your own plan. The prompt goes in on
  stdin as plain text, and slash commands are off.

  Plain chat: safe mode, no tools, no MCP servers.

  In a project folder: Claude gets the tools for working on a project (`@project_tools`), in
  `--restricted` mode (file tools confined to the folder, your own Claude settings files
  ignored, no bypassing permissions), and every tool call that needs permission goes to the
  phone through Tiny Axe's approval tool, the only MCP server it loads.

  With full access to the folder: every built-in tool, your own and the project's Claude
  settings, skills and hooks, as when you run `claude` there yourself. The approval tool still
  gets each call that would have asked, and the session says yes and logs it. Your own MCP
  servers and connectors (mail, banking and so on) stay off, since nothing would ask first.

  The reply streams in (`stream-json` with partial messages); the final `result` event is the
  answer that is saved.
  """
  @behaviour TinyAxe.Agent
  alias TinyAxe.Agents.Runner

  # What Claude may use in a project folder. Reading and searching run on their own; editing,
  # commands and fetching ask the phone first. Restricted mode only keeps Bash when it is named.
  @project_tools ~w(Bash Read Edit Write NotebookEdit Glob Grep WebSearch WebFetch)

  # Nobody is there to answer these.
  @not_on_phone "AskUserQuestion,EnterPlanMode"

  @stream ["--output-format", "stream-json", "--verbose", "--include-partial-messages",
           "--append-system-prompt", TinyAxe.Agents.Phone.note()]

  def args(cli, approvals \\ nil, full \\ false)

  def args(cli, nil, _full),
    do: ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands"] ++ @stream ++ resume(cli)

  def args(cli, config, true) do
    ["-p", "--tools", "default", "--disallowedTools", @not_on_phone, "--strict-mcp-config", "--mcp-config", config,
     "--permission-mode", "default", "--permission-prompts", "host",
     "--permission-prompt-tool", "mcp__tinyaxe__approve"] ++ @stream ++ resume(cli)
  end

  def args(cli, config, false) do
    ["-p", "--restricted", "--tools", Enum.join(@project_tools, ","), "--strict-mcp-config", "--mcp-config", config,
     "--permission-mode", "default", "--permission-prompts", "host",
     "--permission-prompt-tool", "mcp__tinyaxe__approve", "--disable-slash-commands"] ++ @stream ++ resume(cli)
  end

  defp resume(nil), do: []
  defp resume(cli), do: ["--resume", cli]

  def executable do
    local = Path.join(System.user_home!(), ".local/bin/claude")
    Application.get_env(:tiny_axe, :executables, %{})["claude"] || (File.exists?(local) && local) || Runner.find("claude")
  end

  @impl true
  def run(prompt, cli, session, opts \\ %{})

  def run(prompt, cli, session, %{folder: folder} = opts) when is_binary(folder) do
    full = opts[:full] == true

    case TinyAxe.Agents.Approvals.open(session) do
      nil ->
        {:error, :no_approvals}

      approvals ->
        try do
          # Waiting on the phone can take a while; Claude shouldn't give up on the approval tool first.
          Runner.run(%{exe: executable(), args: args(cli, approvals.config, full), input: prompt, cd: folder,
            env: %{"MCP_TOOL_TIMEOUT" => "660000"}, timeout: Runner.folder_timeout(full), handle: &handle/2,
            finish: &finish/2}, session)
        after
          approvals.close.()
        end
    end
  end

  def run(prompt, cli, session, _opts) do
    Runner.run(%{exe: executable(), args: args(cli), input: prompt, handle: &handle/2, finish: &finish/2}, session)
  end

  def handle(%{"type" => "stream_event", "event" => event}, _memory) do
    case event do
      %{"type" => "content_block_delta", "delta" => %{"type" => "text_delta", "text" => piece}} -> {:append, piece}
      # A second message in the same reply starts a new paragraph.
      %{"type" => "message_start"} -> :break
      _ -> []
    end
  end

  # Each finished message lists the tools it calls, with their input.
  def handle(%{"type" => "assistant", "message" => %{"content" => content}}, _memory) when is_list(content),
    do: for(%{"type" => "tool_use", "name" => name} = use <- content, do: {:step, name, use["input"] || %{}})

  def handle(%{"type" => "result"} = result, _memory), do: {:set, :result, result}
  def handle(_event, _memory), do: []

  def finish(%{result: %{"result" => text, "session_id" => id} = result}, _streamed)
      when is_binary(text) and is_binary(id) and id != "" do
    if result["is_error"] || String.trim(text) == "", do: {:error, :failed}, else: {:ok, String.trim(text), id}
  end

  def finish(_memory, _streamed), do: {:error, :failed}
end
