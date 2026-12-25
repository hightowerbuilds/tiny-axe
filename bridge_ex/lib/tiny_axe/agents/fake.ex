defmodule TinyAxe.Agents.Fake do
  @moduledoc """
  A stand-in agent for the phone tests (`TINY_AXE_FAKE=1`). It answers "Reply to <prompt>"
  after a short pause, and keeps working for as long as a file named `hold` exists in the
  bridge's home folder, so a test can hold an agent busy and then let it finish. While it
  waits it shows the start of its reply, the way Claude's streams in.

  In a project folder, a prompt starting with "edit" asks the phone to approve an edit to
  README.md first, the way Claude asks before using a tool, and says what was decided.
  A prompt starting with "break" fails, and one starting with "long" gets a very long reply.
  """
  @behaviour TinyAxe.Agent

  @impl true
  def run(prompt, _cli, session, opts \\ %{}) do
    Process.sleep(250)
    folder = opts[:folder]

    reply =
      if folder != nil and String.starts_with?(prompt, "edit") do
        id = Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)
        send(session, {:agent_step, self(), "Read", %{"file_path" => Path.join(folder, "README.md")}})
        input = %{"file_path" => Path.join(folder, "README.md"), "old_string" => "old line", "new_string" => "new line"}
        send(session, {:agent_approval, self(), %{id: id, tool: "Edit", input: input, reply: self()}})

        receive do
          {:approval_answer, ^id, true, _} -> "Edited README.md"
          {:approval_answer, ^id, false, _} -> "Left README.md alone"
        end
      else
        "Reply to " <> prompt <> if(String.starts_with?(prompt, "long"), do: String.duplicate(" word", 14_000), else: "")
      end

    send(session, {:agent_partial, self(), reply |> String.split(" ") |> Enum.take(3) |> Enum.join(" ")})
    hold = Path.join(TinyAxe.Identity.home(), "hold")
    wait_while(hold)
    if String.starts_with?(prompt, "break"), do: {:error, :broken},
      else: {:ok, reply, "fake-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)}
  end

  defp wait_while(file) do
    if File.exists?(file) do
      Process.sleep(50)
      wait_while(file)
    end
  end
end
