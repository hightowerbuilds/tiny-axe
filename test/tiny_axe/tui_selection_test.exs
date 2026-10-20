defmodule TinyAxe.TUISelectionTest do
  use ExUnit.Case, async: true

  alias ExRatatui.{CellSession, Event, Frame}
  alias TinyAxe.TUI
  alias TinyAxe.TUI.{Selection, View}

  defp mounted(transcript, opts \\ []) do
    me = self()

    {:ok, state} =
      TUI.mount(
        Keyword.merge(
          [
            test_mode: {60, 24},
            clipboard: fn text -> send(me, {:copied, text}) && :ok end,
            clipboard_read: fn -> {:ok, "pasted\n  text\n"} end
          ],
          opts
        )
      )

    %{state | transcript: transcript, scroll: 0, sidebar: false}
  end

  defp event(state, event), do: TUI.handle_event(event, state) |> elem(1)

  defp mouse(state, kind, {x, y}, button \\ "left"),
    do: event(state, %Event.Mouse{kind: kind, button: button, x: x, y: y})

  defp key(state, code, modifiers \\ []),
    do: event(state, %Event.Key{code: code, modifiers: modifiers})

  defp cells(state) do
    {width, height} = state.size
    session = CellSession.new(width, height)

    try do
      :ok = CellSession.draw(session, TUI.render(state, %Frame{width: width, height: height}))
      CellSession.take_cells(session).cells
    after
      CellSession.close(session)
    end
  end

  defp locate(state, text) do
    {area, _} = View.transcript_geometry(state)

    cells(state)
    |> Enum.filter(&(&1.row >= area.y and &1.row < area.y + area.height))
    |> Enum.chunk_by(& &1.row)
    |> Enum.find_value(fn row ->
      rendered = Enum.map_join(row, & &1.symbol)

      case :binary.match(rendered, text) do
        {offset, _} ->
          {String.length(binary_part(rendered, 0, offset)), hd(row).row}

        :nomatch ->
          nil
      end
    end)
  end

  test "drag selects part of a message, highlights it and copies on release" do
    state = mounted([{:user, "alpha beta gamma"}, {:assistant, "delta epsilon"}])
    ExRatatui.textarea_set_value(state.input, "draft stays")
    {x, y} = locate(state, "alpha beta gamma")
    state = state |> mouse("down", {x + 2, y}) |> mouse("drag", {x + 8, y})

    assert Selection.text(state.selection) == "pha bet"
    assert state.selection.dragging
    refute_received {:copied, _}
    cell = Enum.find(cells(state), &(&1.col == x + 2 and &1.row == y))
    assert cell.bg == {:rgb, 168, 220, 238}

    state = mouse(state, "up", {x + 8, y})
    assert_received {:copied, "pha bet"}
    refute state.selection.dragging
    assert ExRatatui.textarea_get_value(state.input) == "draft stays"
    assert state.history == []

    assert {:noreply, _} =
             TUI.handle_event(%Event.Key{code: "c", modifiers: ["ctrl"]}, state)

    assert_received {:copied, "pha bet"}
    state = key(state, "esc")
    assert state.selection == nil
    assert state.run == nil
  end

  test "reverse drags cross messages and copy their rendered text" do
    state = mounted([{:user, "first words"}, {:assistant, "last words"}])
    {first_x, first_y} = locate(state, "first words")
    {last_x, last_y} = locate(state, "last words")

    state =
      state
      |> mouse("down", {last_x + 3, last_y})
      |> mouse("drag", {first_x + 6, first_y})
      |> mouse("up", {first_x + 6, first_y})

    assert_received {:copied, copied}
    assert String.starts_with?(copied, "words\n")
    assert String.ends_with?(copied, "last")
    assert copied =~ "tiny-axe"
    assert Selection.text(state.selection) == copied
  end

  test "wide glyph continuation cells select the complete Unicode characters once" do
    state = mounted([{:assistant, "a中🙂éz"}])
    {area, _} = View.transcript_geometry(state)
    y = Enum.find(cells(state), &(&1.symbol == "中")).row

    state =
      state
      |> mouse("down", {area.x + 2, y})
      |> mouse("drag", {area.x + 4, y})
      |> mouse("up", {area.x + 4, y})

    assert_received {:copied, "中🙂"}
    drawn = cells(state)
    assert Enum.find(drawn, &(&1.symbol == "中")).bg == {:rgb, 168, 220, 238}
    assert Enum.find(drawn, &(&1.symbol == "🙂")).bg == {:rgb, 168, 220, 238}
    assert Selection.text(state.selection) == "中🙂"
  end

  test "copy preserves code indentation as ordinary spaces and paste preserves newlines" do
    state = mounted([{:assistant, "```text\n    first\n      second\n```"}])
    {x, y} = locate(state, "first")
    {last_x, last_y} = locate(state, "second")

    state =
      state
      |> mouse("down", {x - 4, y})
      |> mouse("drag", {last_x + 5, last_y})
      |> mouse("up", {last_x + 5, last_y})

    assert_received {:copied, "    first\n      second"}
    state = key(state, "v", ["ctrl"])
    assert state.selection == nil
    assert ExRatatui.textarea_get_value(state.input) == "pasted\n  text\n"
    assert state.history == []

    state = event(state, %Event.Paste{content: "terminal paste"})
    assert ExRatatui.textarea_get_value(state.input) =~ "terminal paste"
  end

  test "scrolling during a drag extends selection beyond the initial viewport" do
    lines = Enum.map_join(1..50, "\n", &"row #{&1}")
    state = mounted([{:assistant, "```text\n#{lines}\n```"}])
    {x, y} = locate(state, "row 1")
    {area, _} = View.transcript_geometry(state)
    edge = {x, area.y + area.height - 1}

    state =
      state
      |> mouse("down", {x, y})
      |> mouse("drag", edge)
      |> mouse("scroll_down", edge, "")
      |> mouse("scroll_down", edge, "")
      |> mouse("up", edge)

    assert_received {:copied, text}
    assert text =~ "row 14"
    assert String.starts_with?(text, "row 1\n")
    assert is_integer(state.scroll) and state.scroll > 0
  end

  test "streaming cannot replace selected text; resize and navigation clear the snapshot" do
    state = mounted([{:assistant, "stable text"}])
    {x, y} = locate(state, "stable text")
    state = state |> mouse("down", {x, y}) |> mouse("drag", {x + 5, y})
    changed = %{state | transcript: [{:assistant, "different text"}], streaming: "more"}
    assert Selection.content(changed) =~ "stable text"
    refute Selection.content(changed) =~ "different"
    assert Selection.text(changed.selection) == "stable"

    resized = event(changed, %Event.Resize{width: 40, height: 24})
    assert resized.selection == nil
    assert Selection.content(resized) =~ "different text"

    switched = key(state, "o", ["ctrl"])
    assert switched.selection == nil
  end

  test "modals, borders and single clicks do not copy; clipboard failures are visible" do
    state = mounted([{:assistant, "some text"}])
    {x, y} = locate(state, "some text")
    assert mouse(state, "down", {0, y}).selection == nil
    state = state |> mouse("down", {x, y}) |> mouse("up", {x, y})
    assert state.selection == nil
    refute_received {:copied, _}

    blocked = %{state | pending_plan: %{steps: []}}
    assert mouse(blocked, "down", {x, y}).selection == nil

    state = %{state | clipboard: fn _ -> {:error, :no_clipboard_tool} end}
    state = state |> mouse("down", {x, y}) |> mouse("drag", {x + 3, y}) |> mouse("up", {x + 3, y})
    assert state.status =~ "couldn't copy selection"
    assert Selection.text(state.selection) == "some"
  end

  test "wrapped paragraphs copy all selected words in order" do
    text = "alpha beta gamma delta epsilon zeta eta theta"
    state = mounted([{:assistant, text}], test_mode: {24, 24})
    {x, y} = locate(state, "alpha")
    {end_x, end_y} = locate(state, "theta")
    assert end_y > y

    state
    |> mouse("down", {x, y})
    |> mouse("drag", {end_x + 4, end_y})
    |> mouse("up", {end_x + 4, end_y})

    assert_received {:copied, copied}
    assert String.split(copied) == String.split(text)
    assert copied =~ "\n"
  end

  test "selection follows the search toolbar and a visible context sidebar" do
    for {section, sidebar} <- [{:search, false}, {:chat, true}] do
      state = mounted([{:assistant, "pick me"}], test_mode: {120, 24})
      state = %{state | section: section, sidebar: sidebar}
      {x, y} = locate(state, "pick me")

      state
      |> mouse("down", {x, y})
      |> mouse("drag", {x + 6, y})
      |> mouse("up", {x + 6, y})

      assert_received {:copied, "pick me"}
    end
  end
end
