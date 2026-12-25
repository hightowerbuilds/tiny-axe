defmodule TinyAxe.Agents.Fake do
  @moduledoc """
  A stand-in agent for the phone tests (`TINY_AXE_FAKE=1`). It answers "Reply to <prompt>"
  after a short pause, and keeps working for as long as a file named `hold` exists in the
  bridge's home folder, so a test can hold an agent busy and then let it finish. While it
  waits it shows the start of its reply, the way Claude's streams in.
  """
  @behaviour TinyAxe.Agent

  @impl true
  def run(prompt, _cli, session) do
    Process.sleep(250)
    reply = "Reply to " <> prompt
    send(session, {:agent_partial, self(), reply |> String.split(" ") |> Enum.take(3) |> Enum.join(" ")})
    hold = Path.join(TinyAxe.Identity.home(), "hold")
    wait_while(hold)
    {:ok, reply, "fake-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)}
  end

  defp wait_while(file) do
    if File.exists?(file) do
      Process.sleep(50)
      wait_while(file)
    end
  end
end
