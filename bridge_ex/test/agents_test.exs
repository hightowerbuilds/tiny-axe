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
end
