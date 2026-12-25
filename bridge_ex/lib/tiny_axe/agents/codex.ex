defmodule TinyAxe.Agents.Codex do
  @moduledoc """
  Codex through the official `codex` CLI, signed in to your own ChatGPT plan (or an API key).
  It runs `codex exec` in a read-only sandbox, so in a project folder it can read the project
  but not change it, and `codex exec` turns down any request for approval on its own. The prompt goes in on stdin.

  Codex reports each message when it is complete rather than word by word, so the phone sees
  the reply grow a message at a time. Its final answer is the messages marked `final_answer`.
  """
  @behaviour TinyAxe.Agent
  alias TinyAxe.Agents.Runner

  def args(nil), do: ["exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "-"]
  # A resumed thread keeps the sandbox it was started with.
  def args(cli), do: ["exec", "resume", "--json", "--skip-git-repo-check", cli, "-"]

  @impl true
  def run(prompt, cli, session, opts \\ %{}) do
    Runner.run(%{exe: Runner.find("codex"), args: args(cli), input: prompt, cd: opts[:folder],
      handle: &handle/2, finish: &finish/2}, session)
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
    if memory[:failed] || answer == "", do: {:error, :failed}, else: {:ok, answer, id}
  end

  def finish(_memory, _streamed), do: {:error, :failed}
end
