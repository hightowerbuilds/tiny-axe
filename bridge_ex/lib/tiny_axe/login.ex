defmodule TinyAxe.Login do
  @moduledoc """
  Starts the bridge when you log in to this Mac, so phones can connect after a restart without
  opening anything, as long as its address on the network is the same. It is off until you turn it on in the terminal app.

  On means there is a file in `~/Library/LaunchAgents`, which macOS reads at login; off means
  there isn't. macOS runs Elixir itself, not a script: programs it starts at login may not read
  the Desktop or Documents folders, where projects often are, but Erlang can ask for that and
  what it starts inherits it. The job starts the same background bridge as the app, then ends.
  """
  alias TinyAxe.{CLI, Daemon, Identity}

  # The bridge gets the same settings and the same PATH, where the agents' commands are.
  @kept ~w(PATH LANG SHELL TINY_AXE_HOME TINY_AXE_HOST TINY_AXE_PORT TINY_AXE_NAME TINY_AXE_FAKE)

  def available?, do: :os.type() == {:unix, :darwin}
  def on?, do: File.exists?(file())

  # A bridge with its own TINY_AXE_HOME is separate, here too.
  def label do
    case System.get_env("TINY_AXE_HOME") do
      nil -> "com.tinyaxe.bridge"
      home -> "com.tinyaxe.bridge." <> (:crypto.hash(:sha256, home) |> Base.encode16(case: :lower) |> binary_part(0, 8))
    end
  end

  def file, do: Path.join([System.user_home!(), "Library/LaunchAgents", label() <> ".plist"])

  def turn(true) do
    with :ok <- File.mkdir_p(Path.dirname(file())), :ok <- File.write(file(), plist()), do: :ok, else: (_ -> failed())
  end

  def turn(false), do: if(File.rm(file()) in [:ok, {:error, :enoent}], do: :ok, else: failed())

  defp failed, do: {:error, "Couldn’t change #{TinyAxe.Folders.tilde(file())}."}

  @doc "Keeps the file right when Tiny Axe has moved or an agent was installed somewhere new."
  def refresh, do: if(available?() and on?() and File.read(file()) != {:ok, plist()}, do: turn(true), else: :ok)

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

    case Daemon.find() || Daemon.start() do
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
