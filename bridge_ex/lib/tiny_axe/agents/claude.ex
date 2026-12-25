defmodule TinyAxe.Agents.Claude do
  @moduledoc """
  Claude through the official `claude` CLI, signed in to your own plan. Same restricted launch
  as the Node bridge: print mode, safe mode, no tools, no MCP servers, no slash commands.

  The prompt goes in on stdin from a private temporary file, never on the command line, so it
  can't be read as a flag. stderr is discarded so the phone never sees CLI internals.

  Claude's reply streams in (`stream-json`), and the text so far goes to the session about five
  times a second so the phone can show it while Claude writes. The final `result` event is the
  answer that is saved.
  """
  @behaviour TinyAxe.Agent

  @timeout 165_000
  # Limits on the reply text, and on one line of the CLI's event stream.
  @max_text 2_000_000
  @max_line 8_000_000
  # How often the session hears about new text while Claude writes.
  @partial_ms 200

  def args(cli) do
    ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
     "--output-format", "stream-json", "--verbose", "--include-partial-messages"] ++
      if(cli, do: ["--resume", cli], else: [])
  end

  @impl true
  def run(prompt, cli, session) do
    with exe when is_binary(exe) <- Application.get_env(:tiny_axe, :claude) || TinyAxe.Providers.claude_executable(),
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

        now = System.monotonic_time(:millisecond)

        collect(%{port: port, os_pid: os_pid, watch: watch, session: session, buf: "", text: [],
          size: 0, sent: now - @partial_ms, result: nil, deadline: now + @timeout})
      after
        File.rm(file)
      end
    else
      _ -> {:error, :not_installed}
    end
  end

  # Reads the CLI's events one line at a time, passing the reply on as it grows.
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
        with {:ok, r} <- event(r, r.buf), do: finish(r.result)

      {^port, {:exit_status, _}} ->
        {:error, :failed}
    after
      wait -> stop(r, {:error, :timeout})
    end
  end

  defp lines(r) do
    case :binary.split(r.buf, "\n") do
      [line, rest] -> with {:ok, r} <- event(%{r | buf: rest}, line), do: lines(r)
      [_] when byte_size(r.buf) > @max_line -> {:error, :too_long}
      [_] -> {:ok, r}
    end
  end

  defp event(r, line) do
    case JSON.decode(line) do
      {:ok, %{"type" => "stream_event", "event" => %{"type" => "content_block_delta",
              "delta" => %{"type" => "text_delta", "text" => piece}}}} when is_binary(piece) ->
        r = %{r | text: [r.text | piece], size: r.size + byte_size(piece)}
        if r.size > @max_text, do: {:error, :too_long}, else: {:ok, tell(r)}

      # A second message in the same reply starts a new paragraph.
      {:ok, %{"type" => "stream_event", "event" => %{"type" => "message_start"}}} when r.size > 0 ->
        {:ok, %{r | text: [r.text | "\n\n"], size: r.size + 2}}

      {:ok, %{"type" => "result"} = result} ->
        {:ok, %{r | result: result}}

      _ ->
        {:ok, r}
    end
  end

  defp tell(r) do
    now = System.monotonic_time(:millisecond)

    if now - r.sent >= @partial_ms do
      send(r.session, {:agent_partial, self(), IO.iodata_to_binary(r.text)})
      %{r | sent: now}
    else
      r
    end
  end

  defp finish(%{"result" => text, "session_id" => id} = result)
       when is_binary(text) and is_binary(id) and id != "" do
    if result["is_error"] || String.trim(text) == "", do: {:error, :failed}, else: {:ok, String.trim(text), id}
  end

  defp finish(_), do: {:error, :failed}

  defp stop(r, error) do
    kill(r.port, r.os_pid)
    error
  end

  defp kill(port, os_pid) do
    System.cmd("kill", ["-TERM", Integer.to_string(os_pid)], stderr_to_stdout: true)
    Port.close(port)
  catch
    _, _ -> :ok
  end
end
