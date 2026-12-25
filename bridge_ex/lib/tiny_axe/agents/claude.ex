defmodule TinyAxe.Agents.Claude do
  @moduledoc """
  Claude through the official `claude` CLI, signed in to your own plan: print mode, safe mode,
  no tools, no MCP servers, no slash commands. The prompt goes in on stdin as plain text.

  The reply streams in (`stream-json` with partial messages); the final `result` event is the
  answer that is saved.
  """
  @behaviour TinyAxe.Agent
  alias TinyAxe.Agents.Runner

  def args(cli) do
    ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
     "--output-format", "stream-json", "--verbose", "--include-partial-messages"] ++
      if(cli, do: ["--resume", cli], else: [])
  end

  def executable do
    local = Path.join(System.user_home!(), ".local/bin/claude")
    Application.get_env(:tiny_axe, :executables, %{})["claude"] || (File.exists?(local) && local) || Runner.find("claude")
  end

  @impl true
  def run(prompt, cli, session) do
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

  def handle(%{"type" => "result"} = result, _memory), do: {:set, :result, result}
  def handle(_event, _memory), do: []

  def finish(%{result: %{"result" => text, "session_id" => id} = result}, _streamed)
      when is_binary(text) and is_binary(id) and id != "" do
    if result["is_error"] || String.trim(text) == "", do: {:error, :failed}, else: {:ok, String.trim(text), id}
  end

  def finish(_memory, _streamed), do: {:error, :failed}
end
