defmodule TinyAxe.TUI.View do
  @moduledoc """
  Draws the model as exactly `h` lines of `w` columns. Pure, so the tests can read the screen.

  Pieces of a line say what a click or the wheel does on them (`TinyAxe.TUI.Text.on/2`), so what
  can be clicked is always exactly what is drawn.
  """
  import TinyAxe.TUI.Text
  alias TinyAxe.TUI.Model

  @spin ~w(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)
  @names %{"claude" => "claude", "codex" => "codex", "gemini" => "gemini"}
  @colors %{"claude" => :accent, "codex" => :soft, "gemini" => :blue}

  def render(m, w, h) when w < 44 or h < 12,
    do: fill([["Make this window a little bigger."], button({"q", "quit", "q"})], w, h) |> tap(fn _ -> m end)

  def render(m, w, h) do
    foot = foot(m, w)
    body = h - 4 - length(foot)
    [header(m, w), tabs(m, w), rule(w)] ++ fill(screen(m, w - 2, body) |> Enum.map(&[" " | &1]), w, body) ++ [rule(w) | foot]
    |> fill(w, h)
  end

  defp fill(lines, w, h), do: (lines ++ List.duplicate([], max(0, h - length(lines)))) |> Enum.take(h) |> Enum.map(&fit(&1, w))
  defp rule(w), do: [{String.duplicate("─", w), :faint}]
  defp label(text, w), do: [{"── ", :faint}, {text, :muted}, {" " <> String.duplicate("─", max(0, w - width(text) - 4)), :faint}]

  defp header(m, w) do
    left = [{" Tiny Axe", [:accent, :bold]}, {" ▸ ", :faint}] ++ if(m.bridge, do: [{m.bridge.name, :soft}, {"  #{m.bridge.address}:#{m.bridge.port}", :muted}], else: []) ++
      if(m.bridge && m.start, do: ["  " | on([{clean(m.start["path"]), :blue}], press("4"))], else: [])

    right =
      case m.status do
        :up -> {"● running ", :green}
        :starting -> {"#{spin(m)} starting ", :amber}
        :lost -> {"#{spin(m)} reconnecting ", :amber}
        :old -> {"▲ needs a restart ", :amber}
        :stopped -> {"○ stopped ", :red}
      end

    does = case m.status do
      :stopped -> press(:enter)
      :old -> press("r")
      _ -> %{}
    end

    fit(left, w - width([right])) ++ on([right], does)
  end

  defp tabs(m, w) do
    waiting = Enum.count(m.sessions, & &1["waiting"])

    m |> Map.get(:tab) |> then(fn tab ->
      Model.tabs() |> Enum.with_index(1) |> Enum.flat_map(fn {t, n} ->
        name = to_string(t)
        number = if w < 54, do: " ", else: " #{n} "

        [" " | on(if(t == tab, do: [{"[ #{name} ]", [:text, :bold]}], else: [{number, :faint}, {name <> " ", :muted}]) ++
          if(t == :activity and waiting > 0, do: [{"▲#{waiting} ", :amber}], else: []), press(to_string(n)))]
      end)
    end)
  end

  # The buttons, on as many lines as they need. A narrow window still shows them all.
  defp foot(%{confirm: {question, _}}, w),
    do: Enum.map(para("▲ " <> question, w - 2, :amber), &[" " | &1]) ++ [button({"y", "yes", "y"}) ++ [" "] ++ button({"n", "no", "n"})]

  defp foot(%{notice: notice}, w) when is_binary(notice), do: Enum.map(para(notice, w - 2, :text), &on(fit([" " | &1], w), press(nil)))

  defp foot(m, w) do
    own =
      case m do
        %{bridge: nil, status: :stopped} -> [{"enter", "start the bridge", :enter}]
        %{bridge: nil} -> []
        %{tab: :activity} -> [{"↑", "", :up}, {"↓", "session", :down}]
        %{tab: :phone} -> [{"c", "copy code", "c"}, {"n", "new code", "n"}] ++
          if(m.relay, do: [{"w", "away from home: #{if m.relay["on"], do: "on", else: "off"}", "w"}], else: []) ++
          if(m.awake == nil, do: [], else: [{"k", "keep awake: #{if m.awake, do: "on", else: "off"}", "k"}])
        %{tab: :agents} -> [{"↑", "", :up}, {"↓", "agent", :down}, {"enter", "connect", :enter}]
        %{tab: :folders, place: nil} -> [{"a", "add", "a"}, {"enter", "switch access", :enter}, {"s", "start here", "s"}, {"d", "remove", "d"}]
        %{tab: :folders} -> [{"enter", "open", :enter}, {"←", "up", :left}, {"s", "start here", "s"}, {"f", "add, full access", "f"}, {"o", "add, ask first", "o"}, {"esc", "cancel", :esc}]
      end

    manage = if m.place, do: [], else: [{"r", "restart", "r"}] ++ if(m.bridge, do: [{"x", "stop", "x"}], else: []) ++
      if(m.login == nil, do: [], else: [{"l", "start at login: #{if m.login, do: "on", else: "off"}", "l"}])
    mouse = {"m", if(m.mouse, do: "mouse off", else: "mouse on"), "m"}

    Enum.reduce(own ++ manage ++ [mouse, {"q", "quit", "q"}], [[]], fn b, [line | done] ->
      b = button(b)
      if line != [] and width(line) + width(b) > w, do: [b, line | done], else: [line ++ b | done]
    end)
    |> Enum.reverse()
  end

  defp press(key), do: %{click: {:key, key}}
  defp button({key, "", does}), do: on([{" " <> key, [:text, :bold]}], press(does))
  defp button({key, label, does}), do: on([{" " <> key, [:text, :bold]}, {" #{label} ", :muted}], press(does))
  # A button in the middle of a screen, where there is room to say it in full.
  defp big(label, does), do: on([{"[ #{label} ]", [:accent, :bold]}], press(does))

  # Screens

  defp screen(%{status: :starting} = m, _w, _h), do: [[], [{spin(m), :amber}, {" Starting the bridge…", :soft}]]

  defp screen(%{status: :lost} = m, _w, _h), do: [[], [{spin(m), :amber}, {" Looking for the bridge…", :soft}]]

  defp screen(%{status: :old}, w, _h),
    do: [[] | para("The bridge that is running is from before this app. Press r to restart it. Your phones stay signed in.", w, :soft)] ++ [[], big("restart the bridge", "r")]

  defp screen(%{bridge: nil} = m, w, _h) do
    [[]] ++ if(m.problem, do: para("▲ " <> m.problem, w, :red) ++ [[]], else: []) ++
      para("The bridge is stopped, so phones can’t reach this computer. Press enter to start it.", w, :soft) ++ [[], big("start the bridge", :enter)]
  end

  defp screen(%{tab: :activity} = m, w, h) when w >= 92 do
    left = 40
    side = sessions(m, left, max(4, h - 12)) ++ [[]] ++ decisions(m, left, max(4, min(10, h - 5)))
    main = session(m, w - left - 3, h)
    beside(side, main, left, h)
  end

  defp screen(%{tab: :activity} = m, w, h) do
    list = sessions(m, w, max(4, div(h, 3)))
    list ++ [[]] ++ session(m, w, h - length(list) - 1)
  end

  defp screen(%{tab: :phone} = m, w, h) do
    code = Model.code(m)
    qr = TinyAxe.CLI.qr_rows(code)
    seen = phones(m, w)
    say = para("In Tiny Axe on your phone, scan this, or tap paste code. Keep it private: anyone with it can run commands on this computer.", w, :soft)
    size = qr |> hd() |> String.length()

    cond do
      size + 34 <= w and length(qr) <= h ->
        side = para("In Tiny Axe on your phone, scan this, or press c and paste the code.", w - size - 4, :soft) ++ [[], big("copy code", "c"), []] ++
          para("Keep it private: anyone with it can run commands on this computer.", w - size - 4, :amber) ++ [[]] ++ phones(m, w - size - 4)
        beside(Enum.map(qr, &[{&1, :qr}]), side, size, h, " ")

      size <= w and length(qr) + length(say) + 1 <= h ->
        say ++ [[]] ++ Enum.map(qr, &[{&1, :qr}]) ++ [[]] ++ seen

      true ->
        para("This window is too small for the QR code. Make it at least #{size + 2} wide and #{length(qr) + length(say) + 6} tall, or press c to copy the code and paste it on your phone.", w, :soft) ++ [[]] ++ seen
    end
  end

  defp screen(%{tab: :agents, providers: nil} = m, _w, _h), do: [[], [{spin(m), :amber}, {" Checking the agents…", :soft}]]

  defp screen(%{tab: :agents} = m, w, _h) do
    rows =
      for {id, i} <- Enum.with_index(Model.agents()) do
        p = Enum.find(m.providers, &(&1["id"] == id)) || %{}
        {_, command} = Model.command(id, p)
        ready = p["signedIn"] == true
        line = [{if(ready, do: " ● ", else: " ○ "), if(ready, do: :green, else: :faint)}, {String.pad_trailing(id, 9), [@colors[id], :bold]},
                {to_string(p["detail"]), if(ready, do: :soft, else: :amber)}]
        [row(line, w, i == m.at.agents, {:pick, :agents, i})] ++ if(ready, do: [], else: [on([{"   $ " <> command, :muted}], %{click: {:enter, :agents, i}})]) ++ [[]]
      end

    Enum.concat(rows) ++ para("Each agent runs on your own plan, signed in through its own app. Tiny Axe never sees your sign-in. Enter, or a click on the command, runs it, then comes back here.", w, :muted)
  end

  defp screen(%{tab: :folders, place: %{} = place} = m, w, h) do
    top = [[{"choose a folder  ", :muted}, {clean(place["path"]), [:accent, :bold]}] ++ if(place["up"], do: ["  " | on([{" ← up ", :soft}], press(:left))], else: []), []]

    rows =
      for {f, i} <- Enum.with_index(place["folders"]),
          do: row([{" ▸ ", if(f["project"], do: :accent, else: :faint)}, {clean(f["name"]), :text}, {if(f["project"], do: "  project", else: ""), :muted}], w, i == m.at.place, {:enter, :place, i})

    top ++ if(rows == [], do: [[{" No folders in here.", :muted}]], else: window(rows, m.at.place, h - 2))
  end

  defp screen(%{tab: :folders, folders: nil} = m, _w, _h), do: [[], [{spin(m), :amber}, {" Loading…", :soft}]]

  defp screen(%{tab: :folders} = m, w, h) do
    rows =
      for {f, i} <- Enum.with_index(m.folders) do
        {how, color} = if f["ask"] == false, do: {"full access", :accent}, else: {"asks first ", :muted}
        # The access is a switch; the rest of the row picks it, for the buttons below.
        switch = on([{" ▸ ", color}, {how <> " ", color}], %{click: {:enter, :folders, i}})
        row(switch ++ [" ", {clean(f["name"]), [:text, :bold]}, {"  " <> clean(f["path"]), :muted}], w, i == m.at.folders, {:pick, :folders, i})
      end

    start = if m.start, do: [[{"New sessions start in ", :muted}, {clean(m.start["path"]), :blue}], []], else: []
    about = [[]] ++ para("Phones can start agents in these folders, and choose others in your home folder. Full access: agents run any command without asking. Asks first: each edit and command waits for your OK on the phone.", w, :muted)
    list = if rows == [], do: para("No folders yet. Press a to add one, or choose one on the phone.", w, :soft) ++ [[], big("add a folder", "a")], else: window(rows, m.at.folders, max(1, h - length(about) - length(start)))
    start ++ list ++ about
  end

  # Pieces of the activity screen

  defp sessions(%{sessions: []}, w, _h), do: [label("sessions", w)] ++ para("None open. Start one on your phone.", w, :soft)

  defp sessions(m, w, h) do
    now = Model.watched(m)
    at = Enum.find_index(m.sessions, &(&1 == now)) || 0

    rows =
      for s <- m.sessions do
        {glyph, color} = look(m, s)
        age = ago(s["updated"])
        # Sessions from every folder share this list, so each says where it works.
        folder = if s["folder"], do: clip(clean(s["folder"]), div(w, 3)) <> "  ", else: ""
        title = clip(clean(s["title"]) |> String.replace("\n", " "), w - 4 - width(age) - width(folder))
        row(fit([{" #{glyph} ", color}, {folder, :blue}, {title, if(s["state"] == "idle", do: :soft, else: :text)}], w - width(age) - 1) ++ [{age <> " ", :muted}], w, s == now, {:watch, s["id"]})
      end

    [label("sessions · #{length(rows)}", w) | window(rows, at, h - 1)] |> wheel(w, :list)
  end

  defp look(_m, %{"waiting" => true}), do: {"▲", :amber}
  defp look(m, %{"state" => "working"}), do: {spin(m), :amber}
  defp look(_m, %{"state" => "failed"}), do: {"▲", :red}
  defp look(_m, %{"state" => "done"}), do: {"●", :green}
  defp look(_m, _), do: {"○", :faint}

  defp session(%{sessions: []}, _w, _h), do: []
  defp session(%{session: nil}, _w, _h), do: [[{"…", :muted}]]

  defp session(%{session: s} = m, w, h) do
    where = if s["folder"], do: [{" · " <> clean(s["folder"]), :soft}], else: [{" · just chat", :muted}]
    title = s["title"] |> clean() |> String.replace("\n", " ")
    head = [[{clip(title, w), [:text, :bold]}], [{"● " <> (@names[s["provider"]] || s["provider"]), @colors[s["provider"]] || :soft} | where] ++ [{"  " <> state(s), :muted}], []]
    prompt = if s["prompt"], do: s["prompt"] |> para(w - 2, :text) |> Enum.take(4) |> hang("❯ ", :accent), else: []
    steps = for x <- Enum.take(s["steps"] || [], -6), do: [{"  ▸ ", :faint}, {clean(x), :soft}]
    error = if s["error"], do: para("▲ " <> s["error"], w, :red), else: []

    asking =
      case s["approval"] do
        %{"summary" => summary} ->
          [[], [{"▲ Waiting for your OK on the phone", [:amber, :bold]}]] ++ Enum.take(para(summary, w - 2, :text), 3) |> Enum.map(&["  " | &1])
        _ -> if s["state"] == "working", do: [[], [{spin(m), :amber}, {if(s["answer"], do: " writing…", else: " working…"), :muted}]], else: []
      end

    used = Enum.map([head, prompt, steps, error, asking], &length/1) |> Enum.sum()
    # The end of the reply is what's new, so that is the part that stays in view until you scroll.
    answer = if s["answer"] in [nil, ""], do: [], else: [[] | para(s["answer"], w, :soft)]
    room = max(0, h - used)
    max = max(0, length(answer) - room)
    top = min(m.scroll.reply || max, max)
    page = max(1, room - 2)

    more = fn glyph, text, to -> on([{glyph <> " " <> text, :accent}], %{click: {:scroll, :reply, to}}) end
    head = if top > 0 and room > 2, do: List.replace_at(head, 2, more.("↑", "earlier", max(0, top - page))), else: head
    shown = Enum.slice(answer, top, room)
    shown = if top < max and room > 2, do: List.replace_at(shown, -1, more.("↓", "latest", nil)), else: shown
    wheel(head ++ prompt ++ steps ++ shown ++ error ++ asking, w, {:reply, top, max}, h)
  end

  defp state(%{"approval" => %{}}), do: "waiting"
  defp state(%{"state" => "failed"}), do: "needs you"
  defp state(%{"state" => state}), do: state

  defp decisions(%{audit: []}, w, _h), do: [label("approvals", w), [{"Nothing yet.", :muted}]]

  defp decisions(m, w, h) do
    max = max(0, length(m.audit) - (h - 1))
    top = min(m.scroll.audit, max)

    rows =
      for a <- Enum.slice(m.audit, top, h - 1) do
        {glyph, color} = cond do
          !a["allowed"] -> {"✕", :red}
          a["auto"] -> {"›", :faint}
          true -> {"✓", :green}
        end

        age = ago(a["at"])
        text = a["summary"] |> clean() |> String.split("\n") |> hd()
        fit([{" #{glyph} ", color}, {clip(text, w - 5 - width(age)), :soft}], w - width(age) - 1) ++ [{age <> " ", :muted}]
      end

    wheel([label("approvals  ✓ you  › full access", w) | rows], w, {:audit, top, max})
  end

  defp phones(%{relay: %{} = relay} = m, w) do
    {mark, color, say} =
      case relay["state"] do
        "ready" -> {"●", :green, "ready"}
        "connecting" -> {spin(m), :amber, "connecting…"}
        "refused" -> {"▲", :amber, "not let in by the relay yet"}
        _ -> {"○", :faint, "off"}
      end

    phones(%{m | relay: nil}, w) ++ [[], label("away from home", w), on([{" #{mark} ", color}, {say, :text}], press("w"))] ++
      if(relay["state"] == "refused", do: para("On the computer that set the relay up, in the Tiny Axe folder: relay/allow #{relay["mailbox"]}", w, :muted), else: []) ++
      if(m.awake == nil, do: [], else: [on([{if(m.awake, do: " ● ", else: " ○ "), if(m.awake, do: :green, else: :faint)}, {if(m.awake, do: "stays awake while plugged in", else: "may fall asleep"), :text}], press("k"))])
  end

  defp phones(%{phones: []} = m, w), do: [label("phones", w), [{spin(m), :amber}, {" Waiting for a phone…", :muted}]]

  defp phones(m, w),
    do: [label("phones", w) | Enum.map(Enum.take(m.phones, 5), &[{" ● ", :green}, {&1["address"], :text}, {"  connected " <> since(&1["seen"]), :muted}])]

  # Helpers

  defp para(text, w, style), do: text |> wrap(w) |> Enum.map(&[{&1, style}])
  defp hang([first | rest], mark, style), do: [[{mark, style} | first] | Enum.map(rest, &["  " | &1])]

  # A row of a list: all of its width can be clicked.
  defp row(line, w, picked, click) do
    line = line |> fit(w) |> on(%{click: click})
    if picked, do: all(line, :selected), else: line
  end

  # What the wheel moves over these lines, and over the empty ones up to `h`.
  defp wheel(lines, w, target, h \\ 0),
    do: for(line <- lines ++ List.duplicate([], max(0, h - length(lines))), do: line |> fit(w) |> on(%{wheel: target}))

  # The part of a long list around the picked row.
  defp window(rows, at, h) do
    h = max(1, h)
    from = (at - div(h, 2)) |> min(length(rows) - h) |> max(0)
    Enum.slice(rows, from, h)
  end

  defp beside(left, right, w, h, line \\ "│") do
    at = fn list, i -> Enum.at(list, i) || [] end
    for i <- 0..(h - 1), do: fit(at.(left, i), w) ++ [{" #{line} ", :faint} | at.(right, i)]
  end

  defp spin(m), do: Enum.at(@spin, rem(m.spin, length(@spin)))

  defp ago(time) do
    minutes = div(System.system_time(:millisecond) - time, 60_000)

    cond do
      minutes < 1 -> "now"
      minutes < 60 -> "#{minutes}m"
      minutes < 1440 -> "#{div(minutes, 60)}h"
      true -> "#{div(minutes, 1440)}d"
    end
  end

  defp since(time), do: (case ago(time) do "now" -> "just now"; age -> age <> " ago" end)
end
