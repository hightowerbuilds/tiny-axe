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

  The text so far goes to the session at most five times a second. The CLI is killed when its
  session goes away, when it runs past the time limit, or when its output gets too big.
  """

  @timeout 165_000
  @max_text 2_000_000
  @max_line 8_000_000
  @partial_ms 200

  # Where agent CLIs usually install, for when the bridge runs without the user's full PATH.
  @dirs ~w(.local/bin .bun/bin .npm-global/bin .cargo/bin)
  @system_dirs ~w(/opt/homebrew/bin /usr/local/bin)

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
  `finish` (fn memory, text -> result), and optionally `cd` (the folder to run in) and `env`. `memory` is a map of what `{:set, ...}` and
  `{:push, ...}` stored.
  """
  def run(opts, session) do
    with exe when is_binary(exe) <- opts.exe,
         sh when is_binary(sh) <- System.find_executable("sh") do
      file = Path.join(System.tmp_dir!(), "tiny-axe-" <> Base.encode16(:crypto.strong_rand_bytes(8), case: :lower))
      File.write!(file, "")
      File.chmod!(file, 0o600)
      File.write!(file, opts.input)

      try do
        port =
          Port.open({:spawn_executable, sh}, [
            :binary, :exit_status, :hide,
            args: ["-c", ~s(exec "$0" "$@" < "$TINY_AXE_INPUT" 2>/dev/null), exe | opts.args],
            env: [{~c"TINY_AXE_INPUT", String.to_charlist(file)} |
                  Enum.map(Map.get(opts, :env, []), fn {k, v} -> {String.to_charlist(k), String.to_charlist(v)} end)],
            cd: Map.get(opts, :cd) || TinyAxe.Bridge.workdir()
          ])

        {:os_pid, os_pid} = Port.info(port, :os_pid)
        send(session, {:agent_os_pid, self(), os_pid})
        # If the session process goes down, its agent goes with it instead of running on unseen.
        watch = Process.monitor(session)
        now = System.monotonic_time(:millisecond)

        collect(%{port: port, os_pid: os_pid, watch: watch, session: session, opts: opts, buf: "",
          text: [], size: 0, memory: %{}, sent: now - @partial_ms, deadline: now + @timeout})
      after
        File.rm(file)
      end
    else
      _ -> {:error, :not_installed}
    end
  end

  defp collect(%{port: port, watch: watch} = r) do
    wait = max(0, r.deadline - System.monotonic_time(:millisecond))

    receive do
      {^port, {:data, chunk}} ->
        case lines(%{r | buf: r.buf <> chunk}) do
          {:ok, r} -> collect(r)
          error -> stop(r, error)
        end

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
    if r.size > @max_text, do: {:error, :too_long}, else: {:ok, tell(r)}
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
