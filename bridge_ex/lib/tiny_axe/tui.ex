defmodule TinyAxe.TUI do
  @moduledoc """
  The Tiny Axe terminal app: connect a phone, sign in to agents, choose folders and watch what
  the agents are doing. Prompting stays on the phone.

  `bin/tiny-axe-tui` starts it with the terminal in raw mode and puts the terminal back afterwards,
  even if this crashes. It is a client of the bridge, which runs as its own background program
  (`TinyAxe.Daemon`), so quitting here leaves phones connected.

  One process reads keys, one loop owns the model and the screen, and every request runs in its
  own process, so a slow answer never freezes the keys.

  Only one window is open per computer. The launcher sees to that, and leaves a note in
  `~/.tiny-axe/app-note` when it is run again somewhere else.
  """
  alias TinyAxe.{Client, Daemon}
  alias TinyAxe.TUI.{Model, Text, View}

  @tick 120
  # Ticks between looks at the bridge: about a second.
  @poll 8
  # The launcher runs the command in this file, then starts the app again.
  @run_code 10

  def main do
    :logger.set_primary_config(:level, :none)
    {:ok, _} = Application.ensure_all_started(:inets)
    first = not File.exists?(Path.join(TinyAxe.Identity.home(), "bridge-key"))
    # Back from signing in to an agent, it opens where it left off.
    tab = cond do
      System.get_env("TINY_AXE_TAB") == "agents" -> :agents
      first -> :phone
      true -> :activity
    end

    IO.write("\e[?1049h\e[?25l\e[2J")
    me = self()
    spawn_link(fn -> read_keys(me) end)
    connect()
    :timer.send_interval(@tick, :tick)
    loop(%{model: Model.new(tab: tab, folder: folder()), shown: [], size: nil, asking: MapSet.new(), esc: ""})
  end

  # Where the command was run. The home folder is no project, so it changes nothing.
  defp folder do
    folder = System.get_env("TINY_AXE_FOLDER")
    if folder not in [nil, ""] and TinyAxe.Folders.tilde(folder) != "~", do: folder
  end

  defp loop(s) do
    s = draw(s)

    receive do
      {:key, char} -> s |> typed(char) |> loop()
      :tick -> s |> tick() |> loop()
      {:reply, tag, _} = news -> %{s | asking: MapSet.delete(s.asking, tag)} |> hear(news) |> loop()
      {:bridge, _} = news -> s |> hear(news) |> loop()
      _ -> loop(s)
    end
  end

  defp hear(s, news), do: s.model |> Model.news(news) |> carry_out(s)
  defp press(s, key), do: s.model |> Model.key(key) |> carry_out(s)

  defp tick(s) do
    # A lone Escape is one with nothing after it by the next tick.
    s = if s.esc == "\e", do: press(%{s | esc: ""}, :esc), else: s
    s = update_in(s.model.spin, &(&1 + 1))
    s = if rem(s.model.spin, 4) == 0, do: read_note(s), else: s

    if s.model.bridge && rem(s.model.spin, @poll) == 0 do
      shown = Model.watched(s.model)
      again = if s.model.tab == :agents and rem(s.model.spin, 16 * @poll) == 0, do: Model.load(s.model), else: []
      carry_out({s.model, [Model.activity(shown && shown["id"]) | again]}, s)
    else
      s
    end
  end

  defp read_note(s) do
    file = Path.join(TinyAxe.Identity.home(), "app-note")

    with {:ok, note} <- File.read(file) do
      File.rm(file)
      # The bell marks this window, so it is easy to find.
      if note != "close", do: IO.write("\a")
      hear(s, {:note, note})
    else
      _ -> s
    end
  end

  defp carry_out({model, todo}, s), do: Enum.reduce(todo, %{s | model: model}, &carry_out_one/2)

  # One request of each kind at a time, except that picking another session asks right away.
  defp carry_out_one({:ask, tag, body}, s) do
    if s.model.bridge && (tag != :activity or not MapSet.member?(s.asking, tag)) do
      me = self()
      bridge = s.model.bridge
      timeout = if tag == :providers, do: 25_000, else: 5_000
      spawn(fn -> send(me, {:reply, tag, Client.request(bridge, body, timeout)}) end)
      %{s | asking: MapSet.put(s.asking, tag)}
    else
      s
    end
  end

  defp carry_out_one(:start, s), do: manage(s, fn _ -> Daemon.start() end)
  defp carry_out_one(:restart, s), do: manage(s, fn b -> with :ok <- stop(b), do: Daemon.start() end)
  defp carry_out_one(:new_code, s), do: manage(s, fn b -> with :ok <- stop(b), do: Daemon.start(["--new-code"]) end)
  defp carry_out_one(:stop, s), do: manage(s, fn b -> with :ok <- stop(b), do: :stopped end)
  defp carry_out_one({:copy, text}, s), do: (copy(text); s)
  defp carry_out_one({:run, command}, _s), do: (File.write!(System.fetch_env!("TINY_AXE_RUN"), command); leave(@run_code))
  defp carry_out_one(:quit, _s), do: leave(0)

  defp manage(s, work) do
    me = self()
    spawn(fn -> send(me, {:bridge, work.(Daemon.find())}) end)
    s
  end

  defp stop(nil), do: :ok
  defp stop(bridge), do: Daemon.stop(bridge)

  defp connect do
    me = self()
    spawn(fn -> send(me, {:bridge, if(found = Daemon.find(), do: {:ok, found}, else: Daemon.start())}) end)
  end

  defp leave(code) do
    IO.write("\e[0m\e[?25h\e[?1049l")
    System.halt(code)
  end

  # Only the lines that changed are sent.
  defp draw(s) do
    {:ok, w} = with {:error, _} <- :io.columns(), do: {:ok, 80}
    {:ok, h} = with {:error, _} <- :io.rows(), do: {:ok, 24}
    same = s.size == {w, h}
    lines = View.render(s.model, w, h)

    changed =
      for {line, i} <- Enum.with_index(lines), not same or Enum.at(s.shown, i) != line,
          do: ["\e[", to_string(i + 1), ";1H", Text.paint(line)]

    if changed != [], do: IO.write(["\e[?2026h", if(same, do: [], else: "\e[2J"), changed, "\e[?2026l"])
    %{s | shown: lines, size: {w, h}}
  end

  # Keys

  defp read_keys(to) do
    case :io.get_chars("", 1) do
      char when is_binary(char) -> send(to, {:key, char}); read_keys(to)
      # The terminal is gone.
      _ -> System.halt(0)
    end
  end

  @sequences %{"\e[A" => :up, "\e[B" => :down, "\e[C" => :right, "\e[D" => :left, "\eOA" => :up, "\eOB" => :down,
               "\eOC" => :right, "\eOD" => :left, "\e[Z" => :back_tab}

  defp typed(%{esc: ""} = s, "\e"), do: %{s | esc: "\e"}
  defp typed(%{esc: ""} = s, char), do: press(s, name(char))

  defp typed(s, char) do
    seq = s.esc <> char

    cond do
      key = @sequences[seq] -> press(%{s | esc: ""}, key)
      seq in ["\e[", "\eO"] or seq =~ ~r/^\e\[[0-9;]*$/ -> %{s | esc: seq}
      # Escape, then an ordinary key.
      s.esc == "\e" -> %{s | esc: ""} |> press(:esc) |> typed(char)
      true -> %{s | esc: ""}
    end
  end

  defp name("\t"), do: :tab
  defp name(char) when char in ["\r", "\n"], do: :enter
  defp name(char) when char in [<<127>>, "\b"], do: :backspace
  defp name(<<3>>), do: :ctrl_c
  defp name(char), do: char

  defp copy(text) do
    tools = [{"pbcopy", []}, {"wl-copy", []}, {"xclip", ["-selection", "clipboard"]}, {"xsel", ["-ib"]}]

    case Enum.find(tools, fn {tool, _} -> System.find_executable(tool) end) do
      # The code goes in on stdin, so it never shows in the process list.
      {tool, args} ->
        port = Port.open({:spawn_executable, System.find_executable(tool)}, [:binary, args: args])
        Port.command(port, text)
        Port.close(port)

      # Over SSH, the terminal itself can do it.
      nil -> IO.write(["\e]52;c;", Base.encode64(text), "\a"])
    end
  end
end
