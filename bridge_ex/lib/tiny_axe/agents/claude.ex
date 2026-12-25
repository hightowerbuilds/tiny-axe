defmodule TinyAxe.Agents.Claude do
  @moduledoc """
  Claude through the official `claude` CLI, signed in to your own plan. Same restricted launch
  as the Node bridge: print mode, safe mode, no tools, no MCP servers, no slash commands.

  The prompt goes in on stdin from a private temporary file, never on the command line, so it
  can't be read as a flag. stderr is discarded so the phone never sees CLI internals.
  """
  @behaviour TinyAxe.Agent

  @timeout 165_000
  @max_output 2_000_000

  def args(cli) do
    ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
     "--output-format", "json"] ++ if(cli, do: ["--resume", cli], else: [])
  end

  @impl true
  def run(prompt, cli, session) do
    with exe when is_binary(exe) <- TinyAxe.Providers.claude_executable(),
         sh when is_binary(sh) <- System.find_executable("sh") do
      file = Path.join(System.tmp_dir!(), "tiny-axe-" <> Base.encode16(:crypto.strong_rand_bytes(8), case: :lower))
      File.write!(file, "")
      File.chmod!(file, 0o600)
      File.write!(file, prompt)

      try do
        port =
          Port.open({:spawn_executable, sh}, [
            :binary, :exit_status, :hide,
            args: ["-c", ~s(exec "$0" "$@" < "$TINY_AXE_PROMPT" 2>/dev/null), exe | args(cli)],
            env: [{~c"TINY_AXE_PROMPT", String.to_charlist(file)}],
            cd: TinyAxe.Bridge.workdir()
          ])

        {:os_pid, os_pid} = Port.info(port, :os_pid)
        send(session, {:agent_os_pid, self(), os_pid})
        # If the session process goes down, its agent goes with it instead of running on unseen.
        watch = Process.monitor(session)
        collect({port, os_pid, watch}, [], 0, System.monotonic_time(:millisecond) + @timeout)
      after
        File.rm(file)
      end
    else
      _ -> {:error, :not_installed}
    end
  end

  defp collect({port, os_pid, watch} = run, acc, size, deadline) do
    wait = max(0, deadline - System.monotonic_time(:millisecond))

    receive do
      {^port, {:data, chunk}} when size + byte_size(chunk) > @max_output ->
        kill(port, os_pid)
        {:error, :too_long}

      {^port, {:data, chunk}} ->
        collect(run, [acc | chunk], size + byte_size(chunk), deadline)

      {:DOWN, ^watch, :process, _, _} ->
        kill(port, os_pid)
        {:error, :stopped}

      {^port, {:exit_status, 0}} ->
        parse(IO.iodata_to_binary(acc))

      {^port, {:exit_status, _}} ->
        {:error, :failed}
    after
      wait ->
        kill(port, os_pid)
        {:error, :timeout}
    end
  end

  defp parse(output) do
    case JSON.decode(output) do
      {:ok, %{"result" => text, "session_id" => id} = res}
      when is_binary(text) and is_binary(id) and id != "" ->
        if res["is_error"] || String.trim(text) == "", do: {:error, :failed}, else: {:ok, String.trim(text), id}

      _ ->
        {:error, :failed}
    end
  end

  defp kill(port, os_pid) do
    System.cmd("kill", ["-TERM", Integer.to_string(os_pid)], stderr_to_stdout: true)
    Port.close(port)
  catch
    _, _ -> :ok
  end
end
