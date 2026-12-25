defmodule TinyAxe.SecurityTest do
  # The security pass: what someone without the key, or with an old one, a captured request
  # or a guessed approval, can and can't do.
  use ExUnit.Case, async: true
  alias TinyAxe.{Bridge, Identity, Protocol, Store}
  alias TinyAxe.Agents.Approvals

  defp bridge(opts) do
    name = Module.concat(__MODULE__, "B#{System.unique_integer([:positive])}")
    key = Keyword.get_lazy(opts, :key, fn -> Base.encode16(:crypto.strong_rand_bytes(32), case: :lower) end)
    agent = Keyword.get(opts, :agent, fn prompt, _cli, _session, _opts -> {:ok, "Re: " <> prompt, "cli"} end)

    start_supervised!(Supervisor.child_spec({Bridge, name: name, key: key, host: "Test Mac",
      agents: %{"claude" => agent}, providers: fn -> [] end, limits: Keyword.get(opts, :limits, %{})}, id: name))

    %{key: key, ctx: Bridge.ctx(name), url: ~c"http://127.0.0.1:#{Bridge.port(name)}/v1/chat"}
  end

  defp seal(body, key), do: Protocol.seal(%{type: "request", time: System.system_time(:millisecond), body: body}, key)

  defp post(api, wire) do
    {:ok, {{_, status, _}, _, reply}} = :httpc.request(:post, {api.url, [], ~c"text/plain", wire}, [], body_format: :binary)
    {status, reply}
  end

  defp request(api, body) do
    {200, reply} = post(api, seal(body, api.key))
    {:ok, _, %{"body" => body}} = Protocol.open(reply, api.key)
    body
  end

  defp eventually(fun, tries \\ 100) do
    cond do
      fun.() -> :ok
      tries == 0 -> flunk("never happened")
      true -> Process.sleep(10); eventually(fun, tries - 1)
    end
  end

  test "after a few failed requests an address is turned away, even with the right key" do
    api = bridge(limits: %{failures: 3})
    wrong = Base.encode16(:crypto.strong_rand_bytes(32), case: :lower)
    for _ <- 1..3, do: assert({401, ""} = post(api, seal(%{kind: "ping"}, wrong)))
    assert {429, ""} = post(api, seal(%{kind: "ping"}, api.key))
  end

  test "an address sending too many requests is turned away for the rest of the minute" do
    api = bridge(limits: %{requests: 3})
    for _ <- 1..3, do: assert(request(api, %{kind: "ping"})["kind"] == "ready")
    assert {429, ""} = post(api, seal(%{kind: "ping"}, api.key))
  end

  test "a new code signs out every phone holding the old one" do
    dir = Path.join(System.tmp_dir!(), "tiny-axe-key-#{System.unique_integer([:positive])}")
    on_exit(fn -> File.rm_rf(dir) end)
    old = Identity.bridge_key(false, dir)
    assert Identity.bridge_key(false, dir).key == old.key
    new = Identity.bridge_key(true, dir)
    assert new.key != old.key and File.read!(new.file) == new.key <> "\n"
    assert File.stat!(new.file).mode |> Bitwise.band(0o777) == 0o600

    # The bridge starts with the saved key, as the CLI does; the old code no longer opens it.
    api = bridge(key: Identity.bridge_key(false, dir).key)
    assert {401, ""} = post(api, seal(%{kind: "ping"}, old.key))
    assert request(api, %{kind: "ping"})["kind"] == "ready"
  end

  test "a captured approval can't be sent again, and an approval only answers its own session" do
    project = Path.join(System.tmp_dir!(), "tiny-axe-sec-#{System.unique_integer([:positive])}")
    File.mkdir_p!(project)
    on_exit(fn -> File.rm_rf(project) end)

    agent = fn _prompt, _cli, session, opts ->
      send(session, {:agent_approval, self(), %{id: "call-1", tool: "Bash", input: %{"command" => "rm -rf build"}, reply: self()}})

      receive do
        {:approval_answer, "call-1", allow, _} -> {:ok, "allowed: #{allow}", opts.folder}
      end
    end

    api = bridge(agent: agent)
    folder = Store.add_folder(api.ctx.store, project)
    one = request(api, %{kind: "chat", text: "one", folder: folder.id, background: true})["thread"]
    two = request(api, %{kind: "chat", text: "two", folder: folder.id, background: true})["thread"]
    eventually(fn -> request(api, %{kind: "session", thread: two})["approval"] != nil end)

    # The right call id sent for the wrong session answers nothing.
    assert request(api, %{kind: "approve", thread: one, call: "nope", allow: true})["kind"] == "error"

    wire = seal(%{kind: "approve", thread: two, call: "call-1", allow: false}, api.key)
    assert {200, _} = post(api, wire)
    assert {401, ""} = post(api, wire)
    eventually(fn -> request(api, %{kind: "session", thread: two})["state"] == "done" end)
    assert List.last(request(api, %{kind: "session", thread: two})["turns"])["answer"] == "allowed: false"
    assert Store.audit_log(api.ctx.store, two) == [%{tool: "Bash", summary: "rm -rf build", allowed: false, auto: false}]

    # The first session is still waiting for its own answer.
    assert request(api, %{kind: "session", thread: one})["approval"]["call"] == "call-1"
  end

  test "the approval tool refuses a caller without the run's token and never asks the phone" do
    test = self()

    task =
      Task.async(fn ->
        approvals = Approvals.open(test)
        send(test, {:config, approvals.config})
        receive do: (:done -> approvals.close.())
      end)

    assert_receive {:config, config}
    %{"mcpServers" => %{"tinyaxe" => %{"env" => env}}} = config |> File.read!() |> JSON.decode!()
    socket = env["TINY_AXE_APPROVALS"]
    assert File.stat!(Path.dirname(socket)).mode |> Bitwise.band(0o777) == 0o700

    {:ok, conn} = :gen_tcp.connect({:local, String.to_charlist(socket)}, 0, [:binary, active: false])
    :ok = :gen_tcp.send(conn, JSON.encode!(%{token: String.duplicate("0", 48), tool_name: "Bash", input: %{}}) <> "\n")
    {:ok, reply} = :gen_tcp.recv(conn, 0, 5000)
    assert JSON.decode!(reply) == %{"allow" => false, "message" => "Refused."}
    refute_received {:approval_ask, _, _, _}

    send(task.pid, :done)
    Task.await(task)
  end
end
