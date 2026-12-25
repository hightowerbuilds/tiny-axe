defmodule TinyAxe.Agents.Approvals do
  @moduledoc """
  Lets an agent ask the phone before it uses a tool.

  For one agent run this opens a Unix socket in a private folder (`0700`) and writes an MCP
  config naming `priv/approve-mcp.mjs`, the approval tool Claude calls through its own
  `--permission-prompt-tool` flag. Each question arrives on the socket with a one-time token,
  goes to the session as `{:agent_approval, task, request}`, and waits for
  `{:approval_answer, allow, message}`. No answer in 10 minutes is a denial.

  Everything here is linked to the agent's task, so a stop, crash or finish closes it all.
  """

  @wait 600_000
  @max_request 8_000_000

  @doc "Opens the socket and returns `%{config: path, env: [...], close: fun}`, or nil when Node is missing."
  def open(session) do
    node = TinyAxe.Agents.Runner.find("node")
    script = Application.app_dir(:tiny_axe, "priv/approve-mcp.mjs")

    if node && File.exists?(script) do
      dir = Path.join(System.tmp_dir!(), "tiny-axe-" <> hex(8))
      File.mkdir_p!(dir)
      File.chmod!(dir, 0o700)
      socket = Path.join(dir, "approvals.sock")
      token = hex(24)

      {:ok, listen} =
        :gen_tcp.listen(0, [:binary, ifaddr: {:local, String.to_charlist(socket)}, active: false, packet: :raw])

      File.chmod(socket, 0o600)
      task = self()
      spawn_link(fn -> accept(listen, token, session, task) end)

      config = Path.join(dir, "mcp.json")
      File.write!(config, "")
      File.chmod!(config, 0o600)

      File.write!(config, JSON.encode!(%{mcpServers: %{tinyaxe: %{command: node, args: [script],
        env: %{"TINY_AXE_APPROVALS" => socket, "TINY_AXE_APPROVALS_TOKEN" => token}}}}))

      %{config: config, close: fn -> :gen_tcp.close(listen); File.rm_rf(dir) end}
    end
  end

  defp accept(listen, token, session, task) do
    case :gen_tcp.accept(listen) do
      {:ok, conn} ->
        # A question that goes wrong denies itself; it never takes the agent down with it.
        pid = spawn(fn -> receive(do: (:go -> answer(conn, token, session, task))) end)
        :ok = :gen_tcp.controlling_process(conn, pid)
        send(pid, :go)
        accept(listen, token, session, task)

      {:error, _} ->
        :ok
    end
  end

  defp answer(conn, token, session, task) do
    watch = Process.monitor(task)

    reply =
      with {:ok, line} <- read_line(conn, ""),
           {:ok, %{"token" => given, "tool_name" => tool} = req} when is_binary(given) and is_binary(tool) <-
             JSON.decode(line),
           true <- byte_size(given) == byte_size(token) and :crypto.hash_equals(given, token) do
        id = hex(8)
        send(session, {:agent_approval, task, %{id: id, tool: tool, input: req["input"] || %{}, reply: self()}})

        receive do
          {:approval_answer, ^id, allow, message} -> %{allow: allow, message: message}
          {:DOWN, ^watch, :process, _, _} -> %{allow: false, message: "The agent stopped."}
        after
          @wait -> %{allow: false, message: "Nobody answered on the phone in time."}
        end
      else
        _ -> %{allow: false, message: "Refused."}
      end

    :gen_tcp.send(conn, JSON.encode!(reply))
    :gen_tcp.close(conn)
  end

  defp read_line(conn, acc) do
    case :binary.split(acc, "\n") do
      [line, _] -> {:ok, line}
      [_] when byte_size(acc) > @max_request -> :error
      [_] ->
        case :gen_tcp.recv(conn, 0, 30_000) do
          {:ok, data} -> read_line(conn, acc <> data)
          _ -> :error
        end
    end
  end

  @doc "What the phone shows for a tool call: a one-line summary and the detail to review."
  def describe(tool, input, folder) do
    input = if is_map(input), do: input, else: %{}
    path = fn key -> relative(input[key], folder) end

    {summary, detail} =
      case tool do
        "Bash" -> {input["command"], input["description"]}
        "Write" -> {"write " <> path.("file_path"), input["content"]}
        "Edit" -> {"edit " <> path.("file_path"), diff(input["old_string"], input["new_string"])}
        "MultiEdit" -> {"edit " <> path.("file_path"), Enum.map_join(input["edits"] || [], "\n", &diff(&1["old_string"], &1["new_string"]))}
        "NotebookEdit" -> {"edit " <> path.("notebook_path"), input["new_source"]}
        "WebFetch" -> {"fetch " <> to_string(input["url"]), input["prompt"]}
        _ -> {tool, JSON.encode!(input)}
      end

    %{summary: clip(to_string(summary || tool), 300), detail: clip(to_string(detail || ""), 4000)}
  end

  defp diff(old, new) do
    lines = fn text, mark -> text |> to_string() |> String.split("\n") |> Enum.map_join("\n", &(mark <> &1)) end
    lines.(old, "- ") <> "\n" <> lines.(new, "+ ")
  end

  defp relative(path, folder) when is_binary(path) and is_binary(folder) do
    if String.starts_with?(path, folder <> "/"), do: Path.relative_to(path, folder), else: path
  end

  defp relative(path, _folder), do: to_string(path)

  defp clip(text, max) do
    if String.length(text) > max, do: String.slice(text, 0, max) <> "…", else: text
  end

  defp hex(n), do: Base.encode16(:crypto.strong_rand_bytes(n), case: :lower)
end
