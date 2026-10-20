defmodule TinyAxe.TUI.Selection do
  @moduledoc """
  Mouse selection of rendered transcript text, including wrapped and wide
  characters. The displayed transcript is held while selected so streaming
  output cannot change the text underneath a drag. No selection is persisted.
  """

  alias ExRatatui.{CellSession, Event, Style}
  alias ExRatatui.Layout.Rect
  alias ExRatatui.Widgets.{Markdown, Paragraph}
  alias TinyAxe.TUI.{TabBar, Transcript, View}

  @cache {__MODULE__, :viewport}
  @highlight %Style{fg: :black, bg: {:rgb, 168, 220, 238}}

  def clear(state) do
    Process.delete(@cache)
    %{state | selection: nil}
  end

  def active?(state), do: state.selection != nil

  def content(%{selection: %{content: content}}), do: content
  def content(state), do: Enum.join(Transcript.entries_markdown(state), "\n\n")

  def height(%{selection: %{height: height, width: width}}, width), do: height
  def height(state, width), do: Transcript.height(state, width)

  def event(%Event.Mouse{kind: "down", button: "left", x: x, y: y}, state) do
    {area, top} = View.transcript_geometry(state)

    if inside?(area, x, y) and height(state, area.width) > 0 do
      point = point(area, top, x, y, height(state, area.width))

      selection = %{
        anchor: point,
        focus: point,
        dragging: true,
        moved: false,
        content: content(state),
        height: height(state, area.width),
        width: area.width
      }

      {:noreply, %{state | selection: selection, scroll: top, hover: nil}}
    end
  end

  def event(%Event.Mouse{kind: kind, button: button, x: x, y: y}, state)
      when kind in ["drag", "up"] and button == "left" do
    case state.selection do
      %{dragging: true} = selection ->
        {area, top} = View.transcript_geometry(state)

        top =
          cond do
            y < area.y -> max(top - 1, 0)
            y >= area.y + area.height -> min(top + 1, max(selection.height - area.height, 0))
            true -> top
          end

        focus = point(area, top, x, y, selection.height)
        moved = selection.moved or focus != selection.anchor
        selection = %{selection | focus: focus, moved: moved, dragging: kind != "up"}
        state = %{state | selection: selection, scroll: top, hover: nil}

        state =
          cond do
            kind != "up" -> state
            moved -> copy(state)
            true -> clear(state)
          end

        {:noreply, state}

      _ ->
        nil
    end
  end

  def event(%Event.Mouse{kind: kind, x: x, y: y}, %{selection: %{dragging: true}} = state)
      when kind in ["scroll_up", "scroll_down"] do
    {area, top} = View.transcript_geometry(state)
    delta = if kind == "scroll_up", do: -3, else: 3
    top = max(0, min(top + delta, max(state.selection.height - area.height, 0)))
    focus = point(area, top, x, y, state.selection.height)
    selection = %{state.selection | focus: focus, moved: true}
    {:noreply, %{state | selection: selection, scroll: top}}
  end

  def event(%Event.FocusLost{}, %{selection: %{} = selection} = state),
    do: {:noreply, %{state | selection: %{selection | dragging: false}, pointer: nil, hover: nil}}

  def event(%Event.Key{kind: "release"}, _state), do: nil

  def event(%Event.Key{code: "esc"}, %{selection: selection} = state)
      when selection != nil,
      do: {:noreply, clear(state)}

  def event(%Event.Key{code: code, modifiers: modifiers}, %{selection: selection} = state)
      when selection != nil and code in ["c", "y"] do
    if modifiers in [["ctrl"], ["ctrl", "shift"], ["shift", "ctrl"]],
      do: {:noreply, copy(state)}
  end

  def event(_event, _state), do: nil

  def copy(state) do
    case text(state.selection) do
      "" ->
        clear(state)

      text ->
        case state.clipboard.(text) do
          :ok -> %{state | status: "copied selection · esc clears · ctrl+v pastes"}
          {:error, reason} -> %{state | status: "couldn't copy selection: #{inspect(reason)}"}
        end
    end
  end

  def text(nil), do: ""
  def text(%{moved: false}), do: ""

  def text(selection) do
    {{first, _}, {last, _}} = bounds(selection)

    # Render bounded chunks; a selection may span a long scrolled conversation.
    first..last//128
    |> Enum.flat_map(fn top ->
      rows(selection, top, min(128, last - top + 1))
      |> Enum.map(fn {row, cells} ->
        selected_cells(selection, row, cells)
        |> Enum.map_join(& &1.symbol)
        |> String.replace("\u00A0", " ")
        |> String.trim_trailing()
      end)
    end)
    |> Enum.join("\n")
  end

  def widgets(%{selection: %{moved: true} = selection}, area, top) do
    rows(selection, top, area.height)
    |> Enum.flat_map(fn {row, cells} ->
      case selected_cells(selection, row, cells) do
        [] ->
          []

        [first | _] = cells ->
          text = Enum.map_join(cells, & &1.symbol)
          last = List.last(cells)
          width = last.col + glyph_width(last.symbol) - first.col

          [
            {%Paragraph{text: text, style: @highlight},
             %Rect{x: area.x + first.col, y: area.y + row - top, width: width, height: 1}}
          ]
      end
    end)
  end

  def widgets(_state, _area, _top), do: []

  defp rows(_selection, _top, height) when height <= 0, do: []

  defp rows(selection, top, height) do
    key = {selection.content, selection.width, top, height}

    case Process.get(@cache) do
      {^key, rows} ->
        rows

      _ ->
        session = CellSession.new(selection.width, height)

        try do
          :ok =
            CellSession.draw(session, [
              {%Markdown{content: selection.content, scroll: {top, 0}},
               %Rect{x: 0, y: 0, width: selection.width, height: height}}
            ])

          rows =
            session
            |> CellSession.take_cells()
            |> Map.fetch!(:cells)
            |> Enum.chunk_by(& &1.row)
            |> Enum.map(fn cells -> {hd(cells).row + top, glyphs(cells)} end)

          Process.put(@cache, {key, rows})
          rows
        after
          CellSession.close(session)
        end
    end
  end

  defp glyphs(cells) do
    {glyphs, _} =
      Enum.reduce(cells, {[], 0}, fn cell, {out, covered} ->
        if cell.col < covered,
          do: {out, covered},
          else: {[cell | out], cell.col + glyph_width(cell.symbol)}
      end)

    Enum.reverse(glyphs)
  end

  defp glyph_width(symbol) when byte_size(symbol) == 1, do: 1
  defp glyph_width(symbol), do: max(TabBar.display_width(symbol), 1)

  defp selected_cells(selection, row, cells) do
    {{first_row, first_col}, {last_row, last_col}} = bounds(selection)
    left = if row == first_row, do: first_col, else: 0
    right = if row == last_row, do: last_col, else: selection.width - 1

    if row in first_row..last_row,
      do: Enum.filter(cells, &(&1.col <= right and &1.col + glyph_width(&1.symbol) > left)),
      else: []
  end

  defp bounds(selection), do: Enum.min_max([selection.anchor, selection.focus])

  defp inside?(area, x, y),
    do:
      area.width > 0 and area.height > 0 and x >= area.x and y >= area.y and
        x < area.x + area.width and y < area.y + area.height

  defp point(area, top, x, y, height),
    do:
      {min(top + max(0, min(y - area.y, area.height - 1)), max(height - 1, 0)),
       max(0, min(x - area.x, area.width - 1))}
end
