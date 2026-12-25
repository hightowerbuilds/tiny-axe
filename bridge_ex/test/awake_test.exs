defmodule TinyAxe.AwakeTest do
  use ExUnit.Case, async: true
  alias TinyAxe.{Awake, Bridge, Client}

  defp alive?(marker), do: match?({_, 0}, System.cmd("pgrep", ["-f", marker]))
  defp until(check, tries \\ 100), do: check.() || (tries > 0 || flunk("never happened")) && (Process.sleep(20); until(check, tries - 1))

  test "it runs while on, stops when off or when the bridge ends, and is remembered" do
    n = System.unique_integer([:positive])
    # A stand-in for caffeinate that can be told apart from others.
    seconds = "98#{rem(n, 100_000)}.#{System.pid()}"
    command = {System.find_executable("sleep"), [seconds]}
    marker = "sleep " <> seconds
    db = Path.join(System.tmp_dir!(), "awake-#{n}-#{System.pid()}.db")
    on_exit(fn -> for end_ <- ["", "-wal", "-shm"], do: File.rm(db <> end_) end)
    key = String.duplicate("d", 64)
    start = fn name -> start_supervised!({Bridge, name: name, key: key, host: "Mac", db: db, agents: %{}, providers: fn -> [] end}, id: name) end

    one = Module.concat(__MODULE__, "A#{n}")
    start.(one)
    assert Awake.on?(one) == nil
    {:ok, _} = Bridge.stay_awake(one, command)
    target = %{address: "127.0.0.1", port: Bridge.port(one), key: key}
    assert {:ok, %{"awake" => false}} = Client.request(target, %{kind: "activity"})
    refute alive?(marker)

    assert {:ok, %{"on" => true}} = Client.request(target, %{kind: "awake", on: true})
    until(fn -> alive?(marker) end)
    assert {:ok, _} = Client.request(target, %{kind: "awake", on: false})
    until(fn -> not alive?(marker) end)
    {:ok, _} = Client.request(target, %{kind: "awake", on: true})
    until(fn -> alive?(marker) end)
    stop_supervised!(one)
    until(fn -> not alive?(marker) end)

    two = Module.concat(__MODULE__, "B#{n}")
    start.(two)
    {:ok, _} = Bridge.stay_awake(two, command)
    assert Awake.on?(two)
    until(fn -> alive?(marker) end)
  end
end
