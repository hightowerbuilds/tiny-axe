defmodule TinyAxe.Login do
  @moduledoc """
  Starts the bridge by itself, so phones can connect after a restart without opening anything. It
  is off until you turn it on in the terminal app.

  On a Mac, on means there is a file in `~/Library/LaunchAgents`, which macOS reads at login; off means
  there isn't. macOS runs Elixir itself, not a script: programs it starts at login may not read
  the Desktop or Documents folders, where projects often are, but Erlang can ask for that and
  what it starts inherits it. The job starts the same background bridge as the app, then ends.

  On Linux, on means a systemd service of your own (`~/.config/systemd/user`), which needs no
  sudo. systemd runs the bridge itself: from when the computer starts, also with nobody logged in,
  and again if it ever crashes. While it is on, the app starts the bridge through it too.
  """
  alias TinyAxe.{CLI, Daemon, Identity}

  # The bridge gets the same settings and the same PATH, where the agents' commands are.
  @kept ~w(PATH LANG SHELL TINY_AXE_HOME TINY_AXE_HOST TINY_AXE_PORT TINY_AXE_NAME TINY_AXE_RELAY TINY_AXE_FAKE)

  def available?, do: mac?() or systemd?()
  defp mac?, do: :os.type() == {:unix, :darwin}

  # Some Linux systems and containers have no systemd, or none for this user.
  defp systemd?, do: :os.type() == {:unix, :linux} and System.find_executable("systemctl") != nil and systemctl(["show-environment"]) == :ok

  @doc "Whether starting the bridge is systemd's job here."
  def service?, do: :os.type() == {:unix, :linux} and on?()

  @doc "Has systemd start the bridge."
  def start_service do
    # It may have given up on it, or be waiting to try again.
    systemctl(["reset-failed", label()])
    systemctl(["restart", label()])
  end

  @doc "Whether systemd is running the bridge or about to start it again after a crash."
  def service_up?, do: service?() and systemctl(["show", "-p", "ActiveState", label()], ~r/=(active|activating)$/m) == :ok

  defp systemctl(args, expect \\ ~r//) do
    # A login over SSH doesn't always say where the user's own systemd is.
    {uid, 0} = System.cmd("id", ["-u"])
    env = if System.get_env("XDG_RUNTIME_DIR"), do: [], else: [{"XDG_RUNTIME_DIR", "/run/user/" <> String.trim(uid)}]
    case System.cmd("systemctl", ["--user" | args], stderr_to_stdout: true, env: env), do: ({out, 0} -> (if out =~ expect, do: :ok, else: :error); {_, _} -> :error)
  end
  def on?, do: File.exists?(file())

  # A bridge with its own TINY_AXE_HOME is separate, here too.
  def label do
    case System.get_env("TINY_AXE_HOME") do
      nil -> "com.tinyaxe.bridge"
      home -> "com.tinyaxe.bridge." <> (:crypto.hash(:sha256, home) |> Base.encode16(case: :lower) |> binary_part(0, 8))
    end
  end

  def file do
    if mac?(),
      do: Path.join([System.user_home!(), "Library/LaunchAgents", label() <> ".plist"]),
      else: Path.join([System.get_env("XDG_CONFIG_HOME") || Path.join(System.user_home!(), ".config"), "systemd/user", label() <> ".service"])
  end

  def turn(on), do: if(mac?(), do: mac(on), else: linux(on))

  defp mac(true) do
    with :ok <- File.mkdir_p(Path.dirname(file())), :ok <- File.write(file(), plist()), do: :ok, else: (_ -> failed())
  end

  defp mac(false), do: if(File.rm(file()) in [:ok, {:error, :enoent}], do: :ok, else: failed())

  # The bridge running now is left alone either way, so no agent is cut off.
  defp linux(true) do
    with :ok <- File.mkdir_p(Path.dirname(file())), :ok <- File.write(file(), unit()),
         :ok <- systemctl(["daemon-reload"]), :ok <- systemctl(["enable", label()]) do
      # Without this, it would wait for you to log in and stop when you log out.
      {user, 0} = System.cmd("id", ["-un"])
      if loginctl = System.find_executable("loginctl"), do: System.cmd(loginctl, ["enable-linger", String.trim(user)], stderr_to_stdout: true)
      :ok
    else
      _ -> failed()
    end
  end

  defp linux(false) do
    systemctl(["disable", label()])
    # A bridge systemd started goes on without its file until it is stopped.
    with true <- File.rm(file()) in [:ok, {:error, :enoent}], :ok <- systemctl(["daemon-reload"]), do: :ok, else: (_ -> failed())
  end

  defp failed, do: {:error, "Couldn’t change #{TinyAxe.Folders.tilde(file())}."}

  @doc "Keeps the file right when Tiny Axe has moved or an agent was installed somewhere new."
  def refresh, do: if(on?() and available?() and File.read(file()) != {:ok, if(mac?(), do: plist(), else: unit())}, do: turn(true), else: :ok)

  @doc "The systemd service. A bridge that is stopped on purpose ends without an error, and stays stopped."
  def unit do
    program = [System.find_executable("elixir"), "--erl", "+Bd", "-S", "mix", "tiny_axe.bridge", "--background"]

    """
    [Unit]
    Description=Tiny Axe bridge
    # With no network yet it ends with an error, and is tried again until there is one.
    StartLimitIntervalSec=0

    [Service]
    WorkingDirectory=#{String.replace(File.cwd!(), "%", "%%")}
    ExecStart=#{Enum.map_join(program, " ", &(&1 |> quoted() |> String.replace("$", "$$")))}
    #{Enum.map_join(environment(), "\n", fn {k, v} -> "Environment=" <> quoted("#{k}=#{v}") end)}
    Restart=on-failure
    RestartSec=2
    StandardOutput=append:#{String.replace(Daemon.log(), "%", "%%")}
    StandardError=inherit

    [Install]
    WantedBy=default.target
    """
  end

  defp quoted(text), do: ~s(") <> (text |> String.replace("\\", "\\\\") |> String.replace(~s("), ~s(\\")) |> String.replace("%", "%%")) <> ~s(")

  defp environment do
    (for name <- @kept, value = System.get_env(name), do: {name, value}) |> Map.new() |> Map.put_new("LANG", "C.UTF-8") |> Enum.sort()
  end

  def plist do
    libs = :tiny_axe |> :code.lib_dir() |> to_string() |> Path.dirname()
    program = [System.find_executable("elixir"), "-pa", Path.join(libs, "*/ebin"), "-e", "TinyAxe.Login.run()"]
    env = for name <- @kept, value = System.get_env(name), do: {name, value}
    env = [{"TINY_AXE_DIR", File.cwd!()} | env] |> Map.new() |> Map.put_new("LANG", "en_US.UTF-8")

    """
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0"><dict>
      <key>Label</key><string>#{label()}</string>
      <key>RunAtLoad</key><true/>
      <!-- The bridge outlives the job that starts it. -->
      <key>AbandonProcessGroup</key><true/>
      <key>ProgramArguments</key><array>#{Enum.map(program, &"<string>#{escape(&1)}</string>")}</array>
      <key>EnvironmentVariables</key><dict>#{for {k, v} <- Enum.sort(env), do: "<key>#{k}</key><string>#{escape(v)}</string>"}</dict>
      <key>StandardOutPath</key><string>#{escape(log())}</string>
      <key>StandardErrorPath</key><string>#{escape(log())}</string>
    </dict></plist>
    """
  end

  defp log, do: Path.join(Identity.home(), "login.log")
  defp escape(text), do: text |> String.replace("&", "&amp;") |> String.replace("<", "&lt;") |> String.replace(">", "&gt;")

  @doc "What macOS runs at login."
  def run do
    File.cd!(System.fetch_env!("TINY_AXE_DIR"))
    {:ok, _} = Application.ensure_all_started(:inets)
    network(nil)

    case Daemon.again() || Daemon.start() do
      {:error, message} -> IO.puts("#{DateTime.utc_now()} #{message}")
      _ -> :ok
    end
  end

  # Wi-Fi takes a moment after login, or longer away from a known network. The address has to
  # hold still for two looks, as other networks can come up first.
  defp network(before) do
    now = System.get_env("TINY_AXE_HOST") || CLI.local_ip()
    unless now && now == before, do: (Process.sleep(4_000); network(now))
  end
end
