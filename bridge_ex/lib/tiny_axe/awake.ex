defmodule TinyAxe.Awake do
  @moduledoc """
  Keeps this Mac from going to sleep while it is plugged in, so phones can reach it. Off until
  you turn it on in the terminal app, and remembered after that.

  It runs macOS's own `caffeinate`, which stops with the bridge. On battery the Mac sleeps as
  usual, and the screen may turn off either way.
  """
  use GenServer
  alias TinyAxe.{Bridge, Store}

  def start_link(opts), do: GenServer.start_link(__MODULE__, opts, name: name(opts[:bridge]))
  defp name(bridge), do: Module.concat(bridge, Awake)

  @doc "The command that does it (`-s`: only on power, `-w`: until this program ends), or nil where there is none."
  def command do
    with {:unix, :darwin} <- :os.type(), path when is_binary(path) <- System.find_executable("caffeinate"),
      do: {path, ["-s", "-w", System.pid()]}, else: (_ -> nil)
  end

  @doc "Whether it is on, or nil where it isn't offered."
  def on?(bridge), do: if(pid = Process.whereis(name(bridge)), do: GenServer.call(pid, :on?))
  def turn(bridge, on), do: if(pid = Process.whereis(name(bridge)), do: GenServer.call(pid, {:turn, on}))

  @impl true
  def init(opts) do
    Process.flag(:trap_exit, true)
    store = Bridge.ctx(opts[:bridge]).store
    {:ok, run(%{store: store, command: opts[:command], on: Store.setting(store, "awake") == "on", port: nil})}
  end

  @impl true
  def handle_call(:on?, _from, s), do: {:reply, s.on, s}

  def handle_call({:turn, on}, _from, s) do
    Store.put_setting(s.store, "awake", if(on, do: "on", else: "off"))
    {:reply, :ok, run(%{s | on: on})}
  end

  # Something ended it; start it again, not too eagerly.
  @impl true
  def handle_info({port, {:exit_status, _}}, %{port: port} = s), do: (Process.send_after(self(), :run, 5_000); {:noreply, %{s | port: nil}})
  def handle_info(:run, s), do: {:noreply, run(s)}
  def handle_info(_, s), do: {:noreply, s}

  @impl true
  def terminate(_, s), do: run(%{s | on: false})

  defp run(%{on: true, port: nil, command: {path, args}} = s),
    do: %{s | port: Port.open({:spawn_executable, path}, [:binary, :exit_status, args: args])}

  # Closing the port would leave it running; ending it closes the port.
  defp run(%{on: false, port: port} = s) when port != nil do
    with {:os_pid, pid} <- Port.info(port, :os_pid), do: System.cmd("kill", [to_string(pid)], stderr_to_stdout: true)
    %{s | port: nil}
  end

  defp run(s), do: s
end
