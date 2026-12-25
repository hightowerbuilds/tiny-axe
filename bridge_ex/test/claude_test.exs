defmodule TinyAxe.ClaudeTest do
  # Runs the real Claude adapter, Port and all, against a script that streams like the CLI.
  use ExUnit.Case, async: false
  alias TinyAxe.Agents.Claude

  setup do
    Application.put_env(:tiny_axe, :claude, Path.expand("support/fake-claude.sh", __DIR__))
    on_exit(fn -> Application.delete_env(:tiny_axe, :claude) end)
  end

  test "streams the reply as it arrives and returns the finished answer" do
    assert {:ok, "Hello 🌲", "abc"} = Claude.run("--hi there", "abc", self())
    assert_received {:agent_os_pid, _, os_pid} when is_integer(os_pid)
    assert_received {:agent_partial, _, "Hel"}
    assert_received {:agent_partial, _, "Hello 🌲"}
  end

  test "a reply the CLI marks as an error is a failure" do
    assert {:error, :failed} = Claude.run("something else", "abc", self())
  end
end
