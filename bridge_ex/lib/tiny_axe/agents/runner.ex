defmodule TinyAxe.Agents.Runner do
  @moduledoc """
  Runs one agent CLI for one prompt: the part every agent shares.

  The CLI starts under a Port through `/bin/sh`, with its input on stdin from a private
  temporary file (`0600`), never on the command line, and stderr discarded so CLI internals
  never reach the phone. It runs in the bridge's working folder. Its stdout is read as JSON
  lines; the agent's `handle` turns each event into actions, and its `finish` turns what was
  collected into the answer.

  Actions: `{:append, text}` adds to the reply so far, `:break` starts a new paragraph,
  `{:set, key, value}` and `{:push, key, value}` remember things for `finish`.

  Two-way CLIs (`rpc: true`, for Codex's app-server and Antigravity's ACP server) keep stdin
  open instead: `input` is written to it at the start, `{:send, message}` writes one JSON line,
  and `:done` ends the run, since such a server doesn't exit on its own.

  `{:step, tool, input}` reports something the agent is doing (reading a file, running a
  command), which the phone lists while it works. `{:did, tool, input}` puts something it did
  without asking, with full access, in the audit log.

  Approvals: `{:ask, tool, input, respond}` shows the tool call on the phone and later runs
  `respond.(allow, memory)` for the actions that answer the CLI. Claude's approval tool asks
  the same way, with an `{:approval_ask, pid, tool, input}` message, and gets
  `{:approval_answer, allow, message}` back. No answer in 10 minutes is a denial, and the
  time spent waiting on the phone doesn't count against the time limit.

  The text so far goes to the session at most five times a second. The CLI is killed when its
  session goes away, when it runs past the time limit, or when its output gets too big.
  """

  @timeout 165_000
  @wait 600_000
  @max_text 2_000_000
  @max_line 8_000_000
  @partial_ms 200

  # Where agent CLIs usually install, for when the bridge runs without the user's full PATH.
  @dirs ~w(.local/bin .bun/bin .npm-global/bin .cargo/bin)
  @system_dirs ~w(/opt/homebrew/bin /usr/local/bin)

  @doc "How long an agent may work in a project folder, not counting time waiting on the phone."
  def folder_timeout(full \\ false), do: if(full, do: 2 * 60 * 60_000, else: 20 * 60_000)

  @doc "The path of an agent CLI, or nil. Tests point an agent at a script with the `:executables` setting."
  def find(name) do
    override = Application.get_env(:tiny_axe, :executables, %{})[name]
    home = System.user_home!()

    override ||
      Enum.find(Enum.map(@dirs, &Path.join([home, &1, name])) ++ Enum.map(@system_dirs, &Path.join(&1, name)),
        &File.regular?/1) ||
      System.find_executable(name)
  end

  @doc """
  Options: `exe`, `args`, `input` (sent on stdin), `handle` (fn event, memory -> actions),
  `finish` (fn memory, text -> result), and optionally `cd` (the folder to run in), `env`,
  `timeout` (milliseconds) and `rpc`. `memory` is a map of what `{:set, ...}` and
  `{:push, ...}` stored.
  """
  def run(opts, session) do
    with exe when is_binary(exe) <- opts.exe,
         sh when is_binary(sh) <- System.find_executable("sh") do
      file = Path.join(System.tmp_dir!(), "tiny-axe-" <> Base.encode16(:crypto.strong_rand_bytes(8), case: :lower))
      File.write!(file, "")
      File.chmod!(file, 0o600)

      rpc = Map.get(opts, :rpc, false)
      File.write!(file, if(rpc, do: "", else: opts.input))
      shell = if rpc, do: ~s(exec "$0" "$@" 2>/dev/null), else: ~s(exec "$0" "$@" < "$TINY_AXE_INPUT" 2>/dev/null)

      try do
        port =
          Port.open({:spawn_executable, sh}, [
            :binary, :exit_status, :hide,
            args: ["-c", shell, exe | opts.args],
            env: [{~c"TINY_AXE_INPUT", String.to_charlist(file)} |
                  Enum.map(Map.get(opts, :env, []), fn {k, v} -> {String.to_charlist(k), String.to_charlist(v)} end)],
            cd: Map.get(opts, :cd) || TinyAxe.Bridge.workdir()
          ])

        if rpc, do: Port.command(port, opts.input)
        {:os_pid, os_pid} = Port.info(port, :os_pid)
        send(session, {:agent_os_pid, self(), os_pid})
        # If the session process goes down, its agent goes with it instead of running on unseen.
        watch = Process.monitor(session)
        now = System.monotonic_time(:millisecond)

        collect(%{port: port, os_pid: os_pid, watch: watch, session: session, opts: opts, buf: "",
          text: [], size: 0, memory: %{}, sent: now - @partial_ms, asks: %{},
          deadline: now + Map.get(opts, :timeout, @timeout)})
      after
        File.rm(file)
      end
    else
      _ -> {:error, :not_installed}
    end
  end

  defp collect(%{port: port, watch: watch} = r) do
    # While the phone is deciding, the clock stops; each question has its own 10 minutes.
    wait = if r.asks == %{}, do: max(0, r.deadline - System.monotonic_time(:millisecond)), else: :infinity

    receive do
      {^port, {:data, chunk}} ->
        case lines(%{r | buf: r.buf <> chunk}) do
          {:ok, r} -> collect(r)
          {:done, r} -> stop(r, r.opts.finish.(r.memory, r.text |> IO.iodata_to_binary() |> String.trim()))
          error -> stop(r, error)
        end

      {:approval_ask, from, tool, input} when is_pid(from) ->
        collect(ask(r, tool, input, from))

      {:approval_answer, id, allow, message} when is_map_key(r.asks, id) ->
        answered(r, id, allow == true, message)

      {:approval_timeout, id} when is_map_key(r.asks, id) ->
        send(r.session, {:agent_approval_closed, self(), id})
        answered(r, id, false, "Nobody answered on the phone within 10 minutes.")

      {:DOWN, ^watch, :process, _, _} ->
        stop(r, {:error, :stopped})

      {^port, {:exit_status, 0}} ->
        with {:ok, r} <- line(r, r.buf),
             do: r.opts.finish.(r.memory, r.text |> IO.iodata_to_binary() |> String.trim())

      {^port, {:exit_status, _}} ->
        {:error, :failed}
    after
      wait -> stop(r, {:error, :timeout})
    end
  end

  defp answered(r, id, allow, message) do
    {ask, asks} = Map.pop(r.asks, id)
    r = %{r | asks: asks, deadline: r.deadline + System.monotonic_time(:millisecond) - ask.since}

    case ask.respond do
      from when is_pid(from) ->
        send(from, {:approval_answer, allow, message})
        collect(r)

      respond ->
        case allow |> respond.(r.memory) |> List.wrap() |> apply_all(r) do
          {:ok, r} -> collect(r)
          {:done, r} -> stop(r, r.opts.finish.(r.memory, r.text |> IO.iodata_to_binary() |> String.trim()))
          error -> stop(r, error)
        end
    end
  end

  defp ask(r, tool, input, respond) do
    id = Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)
    send(r.session, {:agent_approval, self(), %{id: id, tool: tool, input: input, reply: self()}})
    Process.send_after(self(), {:approval_timeout, id}, @wait)
    %{r | asks: Map.put(r.asks, id, %{respond: respond, since: System.monotonic_time(:millisecond)})}
  end

  defp lines(r) do
    case :binary.split(r.buf, "\n") do
      [line, rest] -> with {:ok, r} <- line(%{r | buf: rest}, line), do: lines(r)
      [_] when byte_size(r.buf) > @max_line -> {:error, :too_long}
      [_] -> {:ok, r}
    end
  end

  defp line(r, line) do
    case JSON.decode(line) do
      {:ok, %{} = event} -> event |> r.opts.handle.(r.memory) |> List.wrap() |> apply_all(r)
      _ -> {:ok, r}
    end
  end

  defp apply_all(actions, r) do
    r = Enum.reduce(actions, r, &act/2)

    cond do
      r.size > @max_text -> {:error, :too_long}
      Map.get(r, :done) -> {:done, r}
      true -> {:ok, tell(r)}
    end
  end

  defp act({:send, message}, r) do
    Port.command(r.port, JSON.encode!(message) <> "\n")
    r
  end

  defp act({:ask, tool, input, respond}, r) when is_function(respond, 2), do: ask(r, tool, input, respond)
  defp act(:done, r), do: Map.put(r, :done, true)

  defp act({:step, tool, input}, r) do
    send(r.session, {:agent_step, self(), tool, input})
    r
  end

  defp act({:did, tool, input}, r) do
    send(r.session, {:agent_did, self(), tool, input})
    r
  end

  defp act({:append, piece}, r) when is_binary(piece) and piece != "",
    do: %{r | text: [r.text | piece], size: r.size + byte_size(piece)}

  defp act(:break, %{size: 0} = r), do: r
  defp act(:break, r), do: %{r | text: [r.text | "\n\n"], size: r.size + 2}
  defp act({:set, key, value}, r), do: %{r | memory: Map.put(r.memory, key, value)}
  defp act({:push, key, value}, r), do: %{r | memory: Map.update(r.memory, key, [value], &(&1 ++ [value]))}
  defp act(_, r), do: r

  # Only when the text grew, and no more often than every 200 ms.
  defp tell(r) do
    now = System.monotonic_time(:millisecond)

    if r.size > Map.get(r, :told, 0) and now - r.sent >= @partial_ms do
      send(r.session, {:agent_partial, self(), r.text |> IO.iodata_to_binary() |> String.trim_leading()})
      r |> Map.put(:sent, now) |> Map.put(:told, r.size)
    else
      r
    end
  end

  defp stop(r, error) do
    try do
      System.cmd("kill", ["-TERM", Integer.to_string(r.os_pid)], stderr_to_stdout: true)
      Port.close(r.port)
    catch
      _, _ -> :ok
    end

    error
  end
end
