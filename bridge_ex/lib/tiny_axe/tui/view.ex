defmodule TinyAxe.TUI.View do
  @moduledoc "Draws the model as exactly `h` lines of `w` columns. Pure, so the tests can read the screen."
  import TinyAxe.TUI.Text
  alias TinyAxe.TUI.Model

  @spin ~w(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)
  @names %{"claude" => "claude", "codex" => "codex", "gemini" => "gemini"}
  @colors %{"claude" => :orange, "codex" => :soft, "gemini" => :blue}

  def render(m, w, h) when w < 44 or h < 12,
    do: fill([["Make this window a little bigger."], [{"q quit", :muted}]] |> tap(fn _ -> m end), w, h)

  def render(m, w, h) do
    body = h - 5
    [header(m, w), tabs(m), rule(w)] ++ fill(screen(m, w - 2, body) |> Enum.map(&[" " | &1]), w, body) ++ [rule(w), foot(m)]
    |> fill(w, h)
  end

  defp fill(lines, w, h), do: (lines ++ List.duplicate([], max(0, h - length(lines)))) |> Enum.take(h) |> Enum.map(&fit(&1, w))
  defp rule(w), do: [{String.duplicate("─", w), :faint}]
  defp label(text, w), do: [{"── ", :faint}, {text, :muted}, {" " <> String.duplicate("─", max(0, w - width(text) - 4)), :faint}]

  defp header(m, w) do
    left = [{" tiny-axe", [:orange, :bold]}, {" ▸ ", :faint}] ++ if(m.bridge, do: [{m.bridge.name, :soft}, {"  #{m.bridge.address}:#{m.bridge.port}", :muted}], else: []) ++
      if(m.bridge && m.start, do: [{"  " <> clean(m.start["path"]), :blue}], else: [])

    right =
      case m.status do
        :up -> {"● running ", :green}
        :starting -> {"#{spin(m)} starting ", :amber}
        :old -> {"▲ needs a restart ", :amber}
        :stopped -> {"○ stopped ", :red}
      end

    left = fit(left, w - width([right]))
    left ++ [right]
  end

  defp tabs(m) do
    waiting = Enum.count(m.sessions, & &1["waiting"])

    m |> Map.get(:tab) |> then(fn tab ->
      Model.tabs() |> Enum.with_index(1) |> Enum.flat_map(fn {t, n} ->
        name = to_string(t)
        if(t == tab, do: [{" [ #{name} ]", [:text, :bold]}], else: [{"  #{n} ", :faint}, {name, :muted}]) ++
          if(t == :activity and waiting > 0, do: [{" ▲#{waiting}", :amber}], else: []) ++ [" "]
      end)
    end)
  end

  defp foot(%{confirm: {question, _}}), do: [{" ▲ " <> question, :amber}, {"  y", [:text, :bold]}, {" yes  ", :muted}, {"any other key", :text}, {" no", :muted}]
  defp foot(%{notice: notice}) when is_binary(notice), do: [{" " <> notice, :text}]

  defp foot(m) do
    own =
      case m do
        %{bridge: nil, status: :stopped} -> [{"enter", "start the bridge"}]
        %{bridge: nil} -> []
        %{tab: :activity} -> [{"↑↓", "session"}]
        %{tab: :phone} -> [{"c", "copy code"}, {"n", "new code"}]
        %{tab: :agents} -> [{"↑↓", "agent"}, {"enter", "connect"}]
        %{tab: :folders, place: nil} -> [{"a", "add"}, {"enter", "switch access"}, {"s", "start here"}, {"d", "remove"}]
        %{tab: :folders} -> [{"enter", "open"}, {"←", "up"}, {"s", "start here"}, {"f", "add, full access"}, {"o", "add, ask first"}, {"esc", "cancel"}]
      end

    manage = if m.place, do: [], else: [{"tab", "next"}, {"r", "restart"}] ++ if(m.bridge, do: [{"x", "stop"}], else: [])
    Enum.flat_map(own ++ manage ++ [{"q", "quit"}], fn {key, does} -> [{" " <> key, [:text, :bold]}, {" #{does} ", :muted}] end)
  end

  # Screens

  defp screen(%{status: :starting} = m, _w, _h), do: [[], [{spin(m), :amber}, {" Starting the bridge…", :soft}]]

  defp screen(%{status: :old}, w, _h),
    do: [[] | para("The bridge that is running is from before this app. Press r to restart it. Your phones stay signed in.", w, :soft)]

  defp screen(%{bridge: nil} = m, w, _h) do
    [[]] ++ if(m.problem, do: para("▲ " <> m.problem, w, :red) ++ [[]], else: []) ++
      para("The bridge is stopped, so phones can’t reach this computer. Press enter to start it.", w, :soft)
  end

  defp screen(%{tab: :activity} = m, w, h) when w >= 92 do
    left = 40
    side = sessions(m, left, max(4, h - 12)) ++ [[]] ++ decisions(m, left, 10)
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
        side = para("In Tiny Axe on your phone, scan this, or press c and paste the code.", w - size - 4, :soft) ++ [[]] ++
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
        [pick(line, w, i == m.at.agents)] ++ if(ready, do: [], else: [[{"   $ " <> command, :muted}]]) ++ [[]]
      end

    Enum.concat(rows) ++ para("Each agent runs on your own plan, signed in through its own app. Tiny Axe never sees your sign-in. Enter runs the command shown, then comes back here.", w, :muted)
  end

  defp screen(%{tab: :folders, place: %{} = place} = m, w, h) do
    top = [[{"choose a folder  ", :muted}, {clean(place["path"]), [:orange, :bold]}], []]

    rows =
      for {f, i} <- Enum.with_index(place["folders"]),
          do: pick([{" ▸ ", if(f["project"], do: :orange, else: :faint)}, {clean(f["name"]), :text}, {if(f["project"], do: "  project", else: ""), :muted}], w, i == m.at.place)

    top ++ if(rows == [], do: [[{" No folders in here.", :muted}]], else: window(rows, m.at.place, h - 2))
  end

  defp screen(%{tab: :folders, folders: nil} = m, _w, _h), do: [[], [{spin(m), :amber}, {" Loading…", :soft}]]

  defp screen(%{tab: :folders} = m, w, h) do
    rows =
      for {f, i} <- Enum.with_index(m.folders) do
        {how, color} = if f["ask"] == false, do: {"full access", :orange}, else: {"asks first ", :muted}
        pick([{" ▸ ", color}, {how <> "  ", color}, {clean(f["name"]), [:text, :bold]}, {"  " <> clean(f["path"]), :muted}], w, i == m.at.folders)
      end

    start = if m.start, do: [[{"New sessions start in ", :muted}, {clean(m.start["path"]), :blue}], []], else: []
    about = [[]] ++ para("Phones can start agents in these folders, and choose others in your home folder. Full access: agents run any command without asking. Asks first: each edit and command waits for your OK on the phone.", w, :muted)
    list = if rows == [], do: [[{"No folders yet. Press a to add one, or choose one on the phone.", :soft}]], else: window(rows, m.at.folders, max(1, h - length(about) - length(start)))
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
        pick(fit([{" #{glyph} ", color}, {folder, :blue}, {title, if(s["state"] == "idle", do: :soft, else: :text)}], w - width(age) - 1) ++ [{age <> " ", :muted}], w, s == now)
      end

    [label("sessions · #{length(rows)}", w) | window(rows, at, h - 1)]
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
    prompt = if s["prompt"], do: s["prompt"] |> para(w - 2, :text) |> Enum.take(4) |> hang("❯ ", :orange), else: []
    steps = for x <- Enum.take(s["steps"] || [], -6), do: [{"  ▸ ", :faint}, {clean(x), :soft}]
    error = if s["error"], do: para("▲ " <> s["error"], w, :red), else: []

    asking =
      case s["approval"] do
        %{"summary" => summary} ->
          [[], [{"▲ Waiting for your OK on the phone", [:amber, :bold]}]] ++ Enum.take(para(summary, w - 2, :text), 3) |> Enum.map(&["  " | &1])
        _ -> if s["state"] == "working", do: [[], [{spin(m), :amber}, {if(s["answer"], do: " writing…", else: " working…"), :muted}]], else: []
      end

    used = Enum.map([head, prompt, steps, error, asking], &length/1) |> Enum.sum()
    # The end of the reply is what's new, so that is the part that stays in view.
    answer = if s["answer"] in [nil, ""], do: [], else: [[] | para(s["answer"], w, :soft)]
    head ++ prompt ++ steps ++ Enum.take(answer, -max(0, h - used)) ++ error ++ asking
  end

  defp state(%{"approval" => %{}}), do: "waiting"
  defp state(%{"state" => "failed"}), do: "needs you"
  defp state(%{"state" => state}), do: state

  defp decisions(%{audit: []}, w, _h), do: [label("approvals", w), [{"Nothing yet.", :muted}]]

  defp decisions(m, w, h) do
    rows =
      for a <- Enum.take(m.audit, h - 1) do
        {glyph, color} = cond do
          !a["allowed"] -> {"✕", :red}
          a["auto"] -> {"›", :faint}
          true -> {"✓", :green}
        end

        age = ago(a["at"])
        text = a["summary"] |> clean() |> String.split("\n") |> hd()
        fit([{" #{glyph} ", color}, {clip(text, w - 5 - width(age)), :soft}], w - width(age) - 1) ++ [{age <> " ", :muted}]
      end

    [label("approvals  ✓ you  › full access", w) | rows]
  end

  defp phones(%{phones: []} = m, w), do: [label("phones", w), [{spin(m), :amber}, {" Waiting for a phone…", :muted}]]

  defp phones(m, w),
    do: [label("phones", w) | Enum.map(Enum.take(m.phones, 5), &[{" ● ", :green}, {&1["address"], :text}, {"  connected " <> since(&1["seen"]), :muted}])]

  # Helpers

  defp para(text, w, style), do: text |> wrap(w) |> Enum.map(&[{&1, style}])
  defp hang([first | rest], mark, style), do: [[{mark, style} | first] | Enum.map(rest, &["  " | &1])]
  defp pick(line, w, true), do: line |> fit(w) |> all(:selected)
  defp pick(line, _w, false), do: line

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
