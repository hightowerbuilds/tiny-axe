defmodule TinyAxe.TUI.Model do
  @moduledoc """
  What the terminal app knows and how keys and news from the bridge change it. Pure: `key/2`
  and `news/2` return the new model and a list of things to do, which `TinyAxe.TUI` carries out:

  `{:ask, tag, body}` sends the bridge a request, `:start`, `:stop`, `:restart`, `:find` and
  `:new_code` manage it, `{:copy, text}` fills the clipboard, `{:run, command}` leaves the screen to run a
  command in the terminal, `{:mouse, on}` turns the mouse on or off, `{:login, on}`
  whether the bridge starts at login, and `:quit` ends the app. The bridge keeps running after that.

  There is deliberately no way to prompt an agent here: that happens on the phone.
  """

  @tabs [:activity, :phone, :agents, :folders]
  @agents ~w(claude codex gemini)

  # The same commands the phone's settings show, each the agent's own.
  @connect %{
    "claude" => %{install: "curl -fsSL https://claude.ai/install.sh | bash", sign_in: "claude auth login"},
    "codex" => %{install: "npm install -g @openai/codex", sign_in: "codex login"},
    "gemini" => %{install: "curl -fsSL https://antigravity.google/cli/install.sh | bash", sign_in: "agy login"}
  }

  # On Linux the system's npm folder usually needs sudo; this one is yours, and the bridge looks there.
  defp install(id) do
    if id == "codex" and :os.type() == {:unix, :linux}, do: "npm install -g --prefix ~/.local @openai/codex", else: @connect[id].install
  end

  def tabs, do: @tabs
  def agents, do: @agents

  def new(opts \\ []) do
    %{tab: Keyword.get(opts, :tab, :activity), bridge: nil, status: :starting, problem: nil,
      # opened: the folder the app was run in, until the bridge has been told. start: where new sessions start.
      opened: opts[:folder], start: nil,
      sessions: [], session: nil, audit: [], phones: [], relay: nil, awake: nil, providers: nil, folders: nil, place: nil,
      at: %{activity: 0, agents: 0, folders: 0, place: 0}, watching: nil, confirm: nil, notice: nil, spin: 0,
      # reply: the first line of the reply in view, or nil to follow its end.
      scroll: %{reply: nil, audit: 0}, mouse: true,
      # Whether the bridge starts at login, or nil where that isn't offered.
      login: opts[:login]}
  end

  @doc "The session shown in full, by id: the one picked, or the first."
  def watched(m), do: Enum.find(m.sessions, &(&1["id"] == m.watching)) || List.first(m.sessions)

  def command(id, provider) do
    if provider["installed"], do: {:sign_in, @connect[id].sign_in}, else: {:install, install(id)}
  end

  # The mouse. What is under it comes from the screen: see `TinyAxe.TUI.View`.

  @doc "A click. While a question is open only its own buttons work."
  def click(%{confirm: {_, _}} = m, action) when action not in [{:key, "y"}, {:key, "n"}], do: {m, []}
  def click(m, {:key, key}), do: key(m, key)
  def click(m, {:watch, id}), do: watch(%{m | notice: nil}, id)
  def click(m, {:pick, list, i}), do: {put_in(%{m | notice: nil}.at[list], i), []}
  # A row's own button: pick the row, then press enter on it.
  def click(m, {:enter, list, i}), do: m |> put_in([:at, list], i) |> key(:enter)
  def click(m, {:scroll, what, to}), do: {put_in(m.scroll[what], to), []}

  @doc "One notch of the wheel, `by` -1 or 1."
  def wheel(%{confirm: {_, _}} = m, _, _), do: {m, []}
  def wheel(m, {what, top, max}, by), do: {scroll(m, what, top, max, 3 * by), []}
  def wheel(%{bridge: %{}} = m, on, by) when on == :list or m.tab in [:agents, :folders], do: key(m, if(by < 0, do: :up, else: :down))
  def wheel(m, _, _), do: {m, []}

  def scroll(m, what, top, max, by) do
    to = clamp((m.scroll[what] || top) + by, max + 1)
    put_in(m.scroll[what], if(what == :reply and to == max, do: nil, else: to))
  end

  # Keys

  def key(m, key), do: pressed(%{m | notice: nil}, key)

  defp pressed(%{confirm: {_, action}} = m, key) do
    m = %{m | confirm: nil}
    if key in ["y", "Y"], do: act(m, action), else: {m, []}
  end

  defp pressed(m, key) when key in ["q", :ctrl_c], do: {m, [:quit]}
  defp pressed(%{place: place} = m, key) when place != nil and key in [:esc, "a"], do: {%{m | place: nil}, []}
  defp pressed(m, key) when key in ["1", "2", "3", "4"], do: open(m, Enum.at(@tabs, String.to_integer(key) - 1))
  defp pressed(m, :tab), do: open(m, next(m.tab, 1))
  defp pressed(m, :back_tab), do: open(m, next(m.tab, -1))
  defp pressed(%{place: nil} = m, :right), do: open(m, next(m.tab, 1))
  defp pressed(%{place: nil} = m, :left), do: open(m, next(m.tab, -1))

  defp pressed(m, "m") do
    say = if m.mouse, do: "Mouse off, so you can select text. Press m to turn it back on.", else: "Mouse on."
    {%{m | mouse: not m.mouse, notice: say}, [{:mouse, not m.mouse}]}
  end

  defp pressed(%{login: on} = m, "l") when is_boolean(on), do: {m, [{:login, not on}]}
  defp pressed(m, "r"), do: ask_first(m, "Restart the bridge? Agents that are working will stop.", :restart)

  defp pressed(m, "x") do
    if m.bridge, do: ask_first(m, "Stop the bridge? Phones can’t connect until it starts again.", :stop), else: {m, []}
  end

  defp pressed(%{bridge: nil, status: :stopped} = m, :enter), do: act(m, :start)

  defp pressed(%{tab: :activity} = m, key) when key in [:up, :down] do
    index = Enum.find_index(m.sessions, &(&1 == watched(m))) || 0

    case Enum.at(m.sessions, clamp(index + step(key), length(m.sessions))) do
      nil -> {m, []}
      session -> watch(m, session["id"])
    end
  end

  defp pressed(%{tab: :phone, bridge: %{}} = m, "c"), do: {%{m | notice: "Copied the pairing code. Paste it on your phone."}, [{:copy, code(m)}]}

  defp pressed(%{tab: :phone, bridge: %{}, relay: %{"on" => true}} = m, "w"),
    do: ask_first(m, "Turn off away from home? Phones will only connect on your own network.", {:ask, :relay, %{kind: "relay", on: false}})

  defp pressed(%{tab: :phone, bridge: %{}, relay: %{}} = m, "w"), do: {m, [{:ask, :relay, %{kind: "relay", on: true}}]}

  defp pressed(%{tab: :phone, bridge: %{}, awake: on} = m, "k") when is_boolean(on), do: {m, [{:ask, :awake, %{kind: "awake", on: not on}}]}

  defp pressed(%{tab: :phone} = m, "n"),
    do: ask_first(m, "Make a new code? Every phone is signed out, and agents that are working stop.", :new_code)

  defp pressed(%{tab: :agents} = m, key) when key in [:up, :down], do: {move(m, :agents, key, @agents), []}

  defp pressed(%{tab: :agents, providers: [_ | _] = list} = m, :enter) do
    id = Enum.at(@agents, m.at.agents)
    provider = Enum.find(list, &(&1["id"] == id)) || %{}

    case if(provider["signedIn"], do: :ready, else: command(id, provider)) do
      :ready -> {%{m | notice: "Already signed in."}, []}
      {:sign_in, command} -> {m, [{:run, command}]}
      # Installing runs a script from the web, so it shows the command first.
      {:install, command} -> ask_first(m, "Run this to install it?  " <> command, {:run, command})
    end
  end

  defp pressed(%{tab: :folders, place: %{} = place} = m, key) do
    picked = Enum.at(place["folders"], m.at.place)

    cond do
      key in [:up, :down] -> {move(m, :place, key, place["folders"]), []}
      key in [:enter, :right] and picked != nil -> {m, [{:ask, :place, %{kind: "browse", path: picked["path"]}}]}
      key in [:left, :backspace] and place["up"] != nil -> {m, [{:ask, :place, %{kind: "browse", path: place["up"]}}]}
      key == "s" -> {%{m | place: nil}, [start(place["path"])]}
      key == "f" -> {m, [{:ask, :opened, %{kind: "open-folder", path: place["path"], ask: false}}]}
      key == "o" -> {m, [{:ask, :opened, %{kind: "open-folder", path: place["path"], ask: true}}]}
      true -> {m, []}
    end
  end

  defp pressed(%{tab: :folders, bridge: %{}} = m, key) do
    folder = Enum.at(m.folders || [], m.at.folders)

    cond do
      key in [:up, :down] -> {move(m, :folders, key, m.folders || []), []}
      key == "a" -> {m, [{:ask, :place, %{kind: "browse"}}]}
      folder == nil -> {m, []}
      key == "s" -> {m, [start(folder["path"])]}
      key in [:enter, " "] and folder["ask"] == false -> {m, [{:ask, :opened, %{kind: "open-folder", path: folder["path"], ask: true}}]}
      key in [:enter, " "] ->
        ask_first(m, "Give agents full access from #{folder["name"]}? They won’t ask before running commands.",
          {:ask, :opened, %{kind: "open-folder", path: folder["path"], ask: false}})
      key == "d" -> ask_first(m, "Remove #{folder["name"]} from the list? The folder itself stays.", {:ask, :folders, %{kind: "close-folder", id: folder["id"]}})
      true -> {m, []}
    end
  end

  defp pressed(m, _key), do: {m, []}

  defp watch(m, id) do
    if watched(m)["id"] == id, do: {%{m | watching: id}, []},
      else: {%{m | watching: id, session: nil, scroll: %{m.scroll | reply: nil}}, [activity(id)]}
  end

  defp ask_first(m, question, action), do: {%{m | confirm: {question, action}}, []}

  defp act(m, action) when action in [:start, :restart, :new_code], do: {%{m | bridge: nil, status: :starting, problem: nil}, [action]}
  defp act(m, action), do: {m, [action]}

  defp open(m, tab), do: {%{m | tab: tab, place: nil}, load(%{m | tab: tab})}

  @doc "What a screen needs from the bridge when it opens."
  def load(%{bridge: nil}), do: []
  def load(%{tab: :agents}), do: [{:ask, :providers, %{kind: "providers"}}]
  def load(%{tab: :folders}), do: [{:ask, :folders, %{kind: "folders"}}]
  def load(_), do: []

  defp start(path), do: {:ask, :start, %{kind: "start-folder", path: path}}

  def activity(thread), do: {:ask, :activity, %{kind: "activity", thread: thread}}

  defp next(tab, by), do: Enum.at(@tabs, Integer.mod(Enum.find_index(@tabs, &(&1 == tab)) + by, length(@tabs)))
  defp move(m, list, key, items), do: put_in(m.at[list], clamp(m.at[list] + step(key), length(items)))
  defp step(:up), do: -1
  defp step(:down), do: 1
  defp clamp(n, count), do: n |> min(count - 1) |> max(0)

  # News

  # From the launcher, run again in another folder while this window is open.
  def news(m, {:note, "close"}), do: {m, [:quit]}
  def news(%{bridge: nil} = m, {:note, "folder " <> path}), do: {%{m | opened: path}, []}
  def news(m, {:note, "folder " <> path}), do: {m, [start(path)]}
  def news(m, {:note, _}), do: {%{m | notice: "Tiny Axe is open here."}, []}

  def news(m, {:bridge, {:ok, bridge}}) do
    old = "activity" not in bridge.features
    m = %{m | bridge: if(old, do: nil, else: bridge), status: if(old, do: :old, else: :up), problem: nil}
    where = if m.opened, do: start(m.opened), else: {:ask, :folders, %{kind: "folders"}}
    if old, do: {m, []}, else: {%{m | opened: nil}, Enum.uniq([activity(m.watching), where | load(m)])}
  end

  def news(m, {:bridge, :stopped}), do: {%{m | bridge: nil, status: :stopped, problem: nil, sessions: [], session: nil, phones: []}, []}
  def news(m, {:bridge, {:error, message}}), do: {%{m | bridge: nil, status: :stopped, problem: message}, []}

  # A bridge that stops answering was stopped, or is moving to this computer's new address.
  def news(m, {:reply, _tag, {:error, :down}}) do
    if m.bridge, do: {%{m | bridge: nil, status: :lost}, [:find]}, else: {m, []}
  end

  def news(m, {:reply, :activity, {:ok, %{"kind" => "activity"} = a}}) do
    m = %{m | sessions: a["sessions"], audit: a["audit"], phones: a["phones"], relay: a["relay"], awake: a["awake"]}
    shown = watched(m)
    # An answer about the session shown before this one is skipped.
    session = if shown && a["session"]["thread"] == shown["id"], do: a["session"], else: m.session
    session = if shown && session && session["thread"] == shown["id"], do: session
    # A new prompt starts at the end of its own reply.
    m = if session["prompt"] != m.session["prompt"], do: put_in(m.scroll.reply, nil), else: m
    {%{m | session: session}, if(shown && session == nil && m.watching != shown["id"], do: [activity(shown["id"])], else: [])}
  end

  def news(m, {:reply, :relay, {:ok, %{"on" => on}}}) do
    say = if on, do: "Phones can reach this computer from anywhere while it is on.", else: "Phones only connect on your own network now."
    {%{m | notice: say}, [activity(m.watching)]}
  end

  def news(m, {:reply, :awake, {:ok, %{"on" => on}}}) do
    say = if on, do: "This computer stays awake while it is plugged in. Closing a laptop’s lid can still put it to sleep.", else: "This computer sleeps as usual now."
    {%{m | notice: say, awake: on}, []}
  end

  def news(m, {:reply, :providers, {:ok, %{"providers" => list}}}), do: {%{m | providers: list}, []}
  def news(m, {:reply, :folders, {:ok, %{"folders" => list} = f}}), do: {keep_place(%{m | folders: list, start: f["start"]}), []}

  def news(m, {:reply, :start, {:ok, %{"start" => %{"path" => path}} = f}}) do
    {m, []} = news(m, {:reply, :folders, {:ok, f}})
    {%{m | notice: "New sessions start in #{path}. You can pick another folder on the phone."}, []}
  end

  def news(m, {:reply, :place, {:ok, %{"kind" => "browse"} = place}}), do: {put_in(%{m | place: place}.at.place, 0), []}

  def news(m, {:reply, :opened, {:ok, %{"folder" => folder}}}) do
    how = if folder["ask"] == false, do: "Agents have full access from #{folder["name"]}.", else: "Agents ask first in #{folder["name"]}."
    {%{m | place: nil, notice: how}, [{:ask, :folders, %{kind: "folders"}}]}
  end

  def news(m, {:login, true}), do: {%{m | login: true, notice: if(:os.type() == {:unix, :darwin}, do: "The bridge now starts when you log in to this Mac.", else: "The bridge now starts with this computer, and after its next restart (r) comes back by itself if it stops.")}, []}
  def news(m, {:login, false}), do: {%{m | login: false, notice: "The bridge no longer starts by itself. The one running now stays on."}, []}
  def news(m, {:login, {:error, message}}), do: {%{m | notice: message}, []}

  def news(m, {:reply, _tag, {:error, message}}), do: {%{m | notice: message}, []}
  def news(m, _), do: {m, []}

  defp keep_place(m), do: put_in(m.at.folders, clamp(m.at.folders, length(m.folders)))

  def code(%{bridge: b}), do: "tinyaxe:1:#{b.address}:#{b.port}:#{b.key}"
end
