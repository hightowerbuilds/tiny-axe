defmodule TinyAxe.CLI do
  @moduledoc """
  Starts the bridge on this computer's private address and prints the pairing code, like
  `npm run bridge` did. Flags: `--show-code` prints the code again, `--new-code` makes a new
  key and signs out every phone. `--background` is how the terminal app starts it: the code
  is never printed, because its output goes to a log.

  Project folders, which the phone can choose too (inside your home folder): `--allow <folder>` lets phones start
  sessions there, with every edit and command waiting for the phone; `--trust <folder>` does
  the same but lets agents act there without asking; `--remove <folder>` stops both, and
  `--folders` lists them. These update
  the saved list and exit; a bridge that is already running sees the change at once.

  Environment: `TINY_AXE_RELAY` (another relay, or empty for none), `TINY_AXE_HOST`, `TINY_AXE_PORT` (default 8787), `TINY_AXE_NAME`,
  `TINY_AXE_HOME` (default `~/.tiny-axe`) and `TINY_AXE_FAKE=1`, which swaps in stand-in
  agents for the phone tests.
  """
  alias TinyAxe.{Bridge, Identity, Protocol}

  # The usual Wi-Fi and Ethernet names on macOS and Linux come first, then anything else private.
  @preferred ~w(en0 en1 wlan0 wlp2s0 eth0 enp0s31f6)

  def main(args) do
    if Enum.any?(args, &(&1 in ~w(--allow --trust --remove --folders))), do: folders(args), else: serve(args)
  end

  defp serve(args) do
    ip = System.get_env("TINY_AXE_HOST") || local_ip()

    unless ip && Protocol.local_address?(ip) do
      IO.puts(:stderr, "Connect to a private Wi-Fi network, or set TINY_AXE_HOST to this computer’s private IPv4 address.")
      System.halt(1)
    end

    port = port()
    {:ok, ip_tuple} = :inet.parse_ipv4strict_address(String.to_charlist(ip))

    # Checked before anything else, so a second copy never touches the key or the saved sessions.
    case :gen_tcp.listen(port, ip: ip_tuple, reuseaddr: true) do
      {:ok, socket} ->
        :gen_tcp.close(socket)

      {:error, :eaddrinuse} ->
        IO.puts(:stderr, "Port #{port} on #{ip} is already in use, probably by a Tiny Axe bridge that is already running.")
        IO.puts(:stderr, "Use that one (look for its window), or stop it with Ctrl+C first. TINY_AXE_PORT picks another port.")
        System.halt(1)

      {:error, reason} ->
        IO.puts(:stderr, "Couldn’t open #{ip}:#{port} (#{reason}). Check TINY_AXE_HOST and TINY_AXE_PORT.")
        System.halt(1)
    end

    %{key: key, created: created} = Identity.bridge_key("--new-code" in args)
    name = System.get_env("TINY_AXE_NAME") || hostname()
    fake = System.get_env("TINY_AXE_FAKE") == "1"

    opts = [
      name: TinyAxe.Main, key: key, host: name, ip: ip_tuple, port: port,
      db: Path.join(Identity.home(), "bridge.db")
    ]

    opts =
      if fake,
        do: opts ++ [agents: %{"claude" => TinyAxe.Agents.Fake, "codex" => TinyAxe.Agents.Fake},
                     providers: &TinyAxe.Providers.fake/0],
        else: opts

    case Bridge.start_link(opts) do
      {:ok, _} ->
        :ok

      {:error, reason} ->
        IO.puts(:stderr, "Couldn’t start the bridge on #{ip}:#{port}: #{inspect(reason)}")
        System.halt(1)
    end

    port = Bridge.port(TinyAxe.Main)
    pairing = "tinyaxe:1:#{ip}:#{port}:#{key}"
    started = &TinyAxe.Daemon.started(%{address: &1, port: port, name: name})
    started.(ip)
    # An address chosen by hand stays.
    look = if System.get_env("TINY_AXE_HOST"), do: nil, else: &local_ip/0
    {:ok, _} = Bridge.watch(TinyAxe.Main, address: ip, port: port, local: &TinyAxe.Network.local_name/0, look: look, moved: started)
    if command = TinyAxe.Awake.command(), do: {:ok, _} = Bridge.stay_awake(TinyAxe.Main, command)
    if url = TinyAxe.Relay.url(), do: {:ok, _} = Bridge.reach_out(TinyAxe.Main, url)
    IO.puts("Tiny Axe bridge on #{name} (#{ip}:#{port})")

    cond do
      "--background" in args ->
        :ok

      created ->
        IO.puts("New pairing code. On your phone, open Tiny Axe and scan it once. Keep it private.")
        show(pairing)

      true ->
        IO.puts("Phones that paired before reconnect on their own.")
        IO.puts("To add a phone: npm run bridge -- --show-code. To sign out every phone: npm run bridge -- --new-code.")
        if "--show-code" in args, do: show(pairing)
    end

    show_folders(Bridge.ctx(TinyAxe.Main).store)
    IO.puts("Press Ctrl+C to stop.")
    Process.sleep(:infinity)
  end

  defp folders(args) do
    {:ok, store} = TinyAxe.Store.start_link(name: TinyAxe.FolderStore, path: Path.join(Identity.home(), "bridge.db"))

    Enum.chunk_every(args, 2, 1)
    |> Enum.each(fn
      ["--allow", dir] -> allow(store, dir, true)
      ["--trust", dir] -> allow(store, dir, false)
      ["--remove", dir] -> remove(store, dir)
      _ -> :ok
    end)

    if List.last(args) in ~w(--allow --trust --remove), do: IO.puts(:stderr, "Name a folder after #{List.last(args)}.")
    show_folders(store)
    GenServer.stop(store)
  end

  defp allow(store, dir, ask) do
    path = TinyAxe.Folders.real(Path.expand(dir))

    cond do
      path == nil ->
        IO.puts(:stderr, "#{dir} isn’t a folder on this computer.")

      # A whole home folder or disk is too much to hand an agent.
      path in ["/", System.user_home!()] ->
        IO.puts(:stderr, "Choose a project folder, not #{tilde(path)} as a whole.")

      ask ->
        TinyAxe.Store.add_folder(store, path, true)
        IO.puts("Phones can now start sessions in #{tilde(path)}. Edits and commands there need your OK on the phone.")

      true ->
        TinyAxe.Store.add_folder(store, path, false)
        IO.puts("Agents in #{tilde(path)} can now edit files and run commands without asking. Each one is still logged. To have them ask again: npm run bridge -- --allow #{tilde(path)}")
    end
  end

  defp remove(store, dir) do
    path = TinyAxe.Folders.real(Path.expand(dir)) || Path.expand(dir)

    if TinyAxe.Store.remove_folder(store, path),
      do: IO.puts("Phones can no longer start sessions in #{tilde(path)}."),
      else: IO.puts(:stderr, "#{tilde(path)} wasn’t on the list.")
  end

  defp show_folders(store) do
    case TinyAxe.Store.folders(store) do
      [] ->
        IO.puts("No project folders yet. Choose one on the phone when you start a session, or here: npm run bridge -- --allow ~/code/project")

      list ->
        IO.puts("Project folders phones can work in:")
        Enum.each(list, &IO.puts("  #{tilde(&1.path)}#{if &1.ask, do: "", else: "  (runs without asking)"}"))
    end
  end

  defp tilde(path), do: String.replace_prefix(path, System.user_home!(), "~")

  defp show(pairing) do
    IO.puts(qr(pairing))
    IO.puts(pairing)
  end

  @doc "A QR code drawn with half blocks, two modules per character, dark on a white background."
  def qr(text), do: text |> qr_rows() |> Enum.map_join("\n", &("\e[47m\e[30m" <> &1 <> "\e[0m"))

  @doc "The same, as plain rows of half blocks, for a screen that colors them itself."
  def qr_rows(text) do
    rows = text |> EQRCode.encode() |> Map.fetch!(:matrix) |> Tuple.to_list() |> Enum.map(&Tuple.to_list/1)
    width = length(hd(rows)) + 4
    blank = List.duplicate(0, width)
    rows = [blank, blank] ++ Enum.map(rows, &([0, 0] ++ Enum.map(&1, fn m -> if m == 1, do: 1, else: 0 end) ++ [0, 0])) ++ [blank, blank, blank]

    rows
    |> Enum.chunk_every(2, 2, [blank])
    |> Enum.map(fn [top, bottom] ->
      Enum.zip_with(top, bottom, fn
        1, 1 -> "█"
        1, 0 -> "▀"
        0, 1 -> "▄"
        0, 0 -> " "
      end)
      |> Enum.join()
    end)
  end

  @doc "The port bridges listen on."
  def port, do: String.to_integer(System.get_env("TINY_AXE_PORT") || "8787")

  @doc "This computer's private address, or nil."
  def local_ip do
    {:ok, ifaces} = :inet.getifaddrs()
    choose(Enum.map(ifaces, fn {name, opts} -> {List.to_string(name), opts} end), route())
  end

  # Networks made by programs on this computer (Docker, virtual machines, VPNs). No phone is on them.
  @virtual ~r/^(docker|br-|veth|virbr|vnet|vmnet|vboxnet|lxc|lxd|podman|cni|flannel|cali|tun|tap|wg|tailscale|zt|utun|bridge)/

  @doc false
  # `route` is the address this computer uses to reach the internet. On Linux, where networks have
  # all sorts of names, it tells which one is the real one.
  def choose(ifaces, route) do
    ifaces = Enum.reject(ifaces, fn {name, _} -> name =~ @virtual end)
    {first, rest} = Enum.split_with(ifaces, fn {name, _} -> name in @preferred end)
    first = Enum.sort_by(first, fn {name, _} -> Enum.find_index(@preferred, &(&1 == name)) end)

    (first ++ rest)
    |> Enum.reject(fn {_, opts} -> :loopback in Keyword.get(opts, :flags, []) end)
    |> Enum.flat_map(fn {_, opts} -> for {:addr, {_, _, _, _} = a} <- opts, do: :inet.ntoa(a) |> List.to_string() end)
    |> Enum.filter(&(Protocol.local_address?(&1) and not String.starts_with?(&1, "100.")))
    |> then(&if(route in &1, do: route, else: List.first(&1)))
  end

  # Nothing is sent: choosing where a packet would go is enough to learn the address.
  defp route do
    with {:unix, :linux} <- :os.type(), {:ok, socket} <- :gen_udp.open(0, [:inet]) do
      found = with :ok <- :gen_udp.connect(socket, {1, 1, 1, 1}, 53), {:ok, {ip, _}} <- :inet.sockname(socket), do: ip |> :inet.ntoa() |> to_string()
      :gen_udp.close(socket)
      if is_binary(found), do: found
    else
      _ -> nil
    end
  end

  defp hostname do
    {:ok, name} = :inet.gethostname()
    name |> List.to_string() |> String.replace(~r/\.(local|lan|home)$/, "")
  end
end
