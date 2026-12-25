defmodule TinyAxe.Daemon do
  @moduledoc """
  The bridge as a background program. A running bridge writes `~/.tiny-axe/bridge.json` with
  its process id and address; the terminal app reads it to find, start, stop and restart the
  bridge, which keeps running when the app or its terminal closes.
  """
  alias TinyAxe.{CLI, Client, Identity, Login}

  @quiet "The bridge didn’t start. See ~/.tiny-axe/bridge.log."

  def log, do: Path.join(Identity.home(), "bridge.log")
  defp file, do: Path.join(Identity.home(), "bridge.json")

  @doc "Called by a bridge once it is listening."
  def started(info), do: File.write(file(), JSON.encode!(Map.put(info, :pid, System.pid())))

  @doc "The running bridge as a target for `TinyAxe.Client`, with its `name`, `pid` and `features`, or nil."
  def find do
    with {:ok, json} <- File.read(file()),
         {:ok, %{"address" => ip, "port" => port, "name" => name, "pid" => pid}} <- JSON.decode(json),
         %{} = target <- target(ip, port),
         {:ok, %{"kind" => "ready"} = ready} <- Client.request(target, %{kind: "ping"}) do
      Map.merge(target, %{name: name, pid: pid, features: ready["features"] || []})
    else
      _ -> nil
    end
  end

  @doc """
  Like `find/0`, but a bridge that is running and doesn't answer gets a while to move to this
  computer's new address (`TinyAxe.Network`), and one that crashed until systemd has it back.
  """
  def again(tries \\ 20) do
    case find() do
      nil -> if tries > 0 and (running?() or Login.service_up?()), do: (Process.sleep(1_000); again(tries - 1))
      bridge -> bridge
    end
  end

  defp running? do
    with {:ok, json} <- File.read(file()), {:ok, %{"pid" => pid}} <- JSON.decode(json), do: bridge?(pid), else: (_ -> false)
  end

  defp bridge?(pid) do
    {command, _} = System.cmd("ps", ["-o", "command=", "-p", to_string(pid)], stderr_to_stdout: true)
    command =~ "tiny_axe.bridge"
  end

  defp target(ip, port) do
    case File.read(Path.join(Identity.home(), "bridge-key")) do
      {:ok, key} -> %{address: ip, port: port, key: String.trim(key)}
      _ -> nil
    end
  end

  @doc "Starts a bridge in the background and waits for it. Returns `{:ok, bridge}` or `{:error, message}`."
  def start(args \\ []) do
    if (System.get_env("TINY_AXE_HOST") || CLI.local_ip()) == nil do
      {:error, "Connect this computer to Wi-Fi or a network first."}
    else
      File.mkdir_p!(Identity.home())
      # One that no longer answers goes first:
      # two bridges would share the same sessions.
      with {:ok, json} <- File.read(file()), {:ok, %{"pid" => pid}} <- JSON.decode(json), do: stop(%{pid: pid})
      File.rm(file())
      File.write!(log(), "")
      File.chmod(log(), 0o600)

      if Login.service?(), do: service(args), else: background(args)
    end
  end

  # nohup and its own process group: closing this terminal doesn't end it.
  defp background(args) do
    command = ~s(nohup elixir --erl +Bd -S mix tiny_axe.bridge --background "$@" >> "$TINY_AXE_LOG" 2>&1 < /dev/null &)
    System.cmd("sh", ["-c", command, "sh" | args], env: [{"TINY_AXE_LOG", log()}])
    wait(100)
  end

  # systemd runs one fixed command, so a new code is made here first.
  defp service(args) do
    if "--new-code" in args, do: Identity.bridge_key(true)
    Login.refresh()
    if Login.start_service() == :ok, do: wait(100), else: background([])
  end

  defp wait(0), do: {:error, problem()}

  defp wait(tries) do
    Process.sleep(200)

    cond do
      bridge = find() -> {:ok, bridge}
      # It says why on its way out.
      tries < 85 and problem() != @quiet -> {:error, problem()}
      true -> wait(tries - 1)
    end
  end

  defp problem do
    with {:ok, text} <- File.read(log()),
         line when is_binary(line) <- text |> String.split("\n", trim: true) |> Enum.find(&(&1 =~ ~r/^(Port |Couldn’t |Connect )/)) do
      line
    else
      _ -> @quiet
    end
  end

  @doc "Stops the bridge this file describes, after checking the process really is one."
  def stop(%{pid: pid}) do
    if bridge?(pid) do
      System.cmd("kill", ["-TERM", to_string(pid)], stderr_to_stdout: true)
      gone(pid, 50)
    else
      {:error, "Couldn’t find the bridge’s process. Stop it where it was started."}
    end
  end

  defp gone(_pid, 0), do: {:error, "The bridge didn’t stop."}

  defp gone(pid, tries) do
    case System.cmd("ps", ["-p", to_string(pid)], stderr_to_stdout: true) do
      {_, 0} -> Process.sleep(100); gone(pid, tries - 1)
      _ -> File.rm(file()); :ok
    end
  end
end
