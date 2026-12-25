defmodule TinyAxe.Agents.Google do
  @moduledoc """
  Gemini through Google's official Antigravity CLI (`agy`), which replaced Gemini CLI for
  Google One plans, signed in to your own Google account (or a Gemini API key). It runs
  headless, as Google's terms allow, in its sandbox and without slash commands. Tool requests
  that need permission can't be answered headless, so they don't run: in a project folder it
  can read but not change anything.

  The prompt goes in on stdin as one `stream-json` message, never on the command line. The
  reply streams in as `text_delta` pieces; the final `result` event is the answer.
  """
  @behaviour TinyAxe.Agent
  alias TinyAxe.Agents.Runner

  def args(cli) do
    ["--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", "--sandbox"] ++
      if(cli, do: ["--conversation", cli], else: [])
  end

  def input(prompt), do: JSON.encode!(%{event: "user", message: %{content: prompt}}) <> "\n"

  @impl true
  def run(prompt, cli, session, opts \\ %{}) do
    Runner.run(%{exe: Runner.find("agy"), args: args(cli), input: input(prompt), cd: opts[:folder],
      handle: &handle/2, finish: &finish/2}, session)
  end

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
