defmodule TinyAxe.CLI do
  @moduledoc """
  Starts the bridge on this computer's private address and prints the pairing code, like
  `npm run bridge` did. Flags: `--show-code` prints the code again, `--new-code` makes a new
  key and signs out every phone.

  Environment: `TINY_AXE_HOST`, `TINY_AXE_PORT` (default 8787), `TINY_AXE_NAME`,
  `TINY_AXE_HOME` (default `~/.tiny-axe`) and `TINY_AXE_FAKE=1`, which swaps in stand-in
  agents for the phone tests.
  """
  alias TinyAxe.{Bridge, Identity, Protocol}

  # The usual Wi-Fi and Ethernet names on macOS and Linux come first, then anything else private.
  @preferred ~w(en0 en1 wlan0 wlp2s0 eth0 enp0s31f6)

  def main(args) do
    ip = System.get_env("TINY_AXE_HOST") || local_ip()

    unless ip && Protocol.local_address?(ip) do
      IO.puts(:stderr, "Connect to a private Wi-Fi network, or set TINY_AXE_HOST to this computer’s private IPv4 address.")
      System.halt(1)
    end

    port = String.to_integer(System.get_env("TINY_AXE_PORT") || "8787")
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
    IO.puts("Tiny Axe bridge on #{name} (#{ip}:#{port})")

    cond do
      created ->
        IO.puts("New pairing code. On your phone, open Tiny Axe and scan it once. Keep it private.")
        show(pairing)

      true ->
        IO.puts("Phones that paired before reconnect on their own.")
        IO.puts("To add a phone: npm run bridge -- --show-code. To sign out every phone: npm run bridge -- --new-code.")
        if "--show-code" in args, do: show(pairing)
    end

    IO.puts("Press Ctrl+C to stop.")
    Process.sleep(:infinity)
  end

  defp show(pairing) do
    IO.puts(qr(pairing))
    IO.puts(pairing)
  end

  @doc "A QR code drawn with half blocks, two modules per character, dark on a white background."
  def qr(text) do
    rows = text |> EQRCode.encode() |> Map.fetch!(:matrix) |> Tuple.to_list() |> Enum.map(&Tuple.to_list/1)
    width = length(hd(rows)) + 4
    blank = List.duplicate(0, width)
    rows = [blank, blank] ++ Enum.map(rows, &([0, 0] ++ Enum.map(&1, fn m -> if m == 1, do: 1, else: 0 end) ++ [0, 0])) ++ [blank, blank, blank]

    rows
    |> Enum.chunk_every(2, 2, [blank])
    |> Enum.map_join("\n", fn [top, bottom] ->
      line =
        Enum.zip_with(top, bottom, fn
          1, 1 -> "█"
          1, 0 -> "▀"
          0, 1 -> "▄"
          0, 0 -> " "
        end)

      "\e[47m\e[30m" <> Enum.join(line) <> "\e[0m"
    end)
  end

  defp local_ip do
    {:ok, ifaces} = :inet.getifaddrs()
    ifaces = Enum.map(ifaces, fn {name, opts} -> {List.to_string(name), opts} end)
    {first, rest} = Enum.split_with(ifaces, fn {name, _} -> name in @preferred end)
    first = Enum.sort_by(first, fn {name, _} -> Enum.find_index(@preferred, &(&1 == name)) end)

    (first ++ rest)
    |> Enum.reject(fn {_, opts} -> :loopback in Keyword.get(opts, :flags, []) end)
    |> Enum.flat_map(fn {_, opts} -> for {:addr, {_, _, _, _} = a} <- opts, do: :inet.ntoa(a) |> List.to_string() end)
    |> Enum.find(&(Protocol.local_address?(&1) and not String.starts_with?(&1, "100.")))
  end

  defp hostname do
    {:ok, name} = :inet.gethostname()
    name |> List.to_string() |> String.replace(~r/\.(local|lan|home)$/, "")
  end
end
