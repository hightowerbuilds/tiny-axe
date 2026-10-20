defmodule TinyAxe.TUI.MainTabs do
  @moduledoc "The application's primary destinations, above the conversation tabs."

  alias ExRatatui.Layout.Rect
  alias ExRatatui.Style
  alias TinyAxe.TUI.Control

  @height 1

  @sections [
    {:chat, "Chat", "Chat"},
    {:wallet, "Wallet", "Wallet"},
    {:search, "Gemma Search", "Search"},
    {:tokens, "Tokens", "Tokens"},
    {:remote, "Remote", "Remote"},
    {:explained, "Explained", "Help"}
  ]

  def height, do: @height

  @doc "Primary tab click regions, with the current section retained at any positive width."
  def layout(_state, width) when width <= 0, do: []

  def layout(state, width) do
    active = Map.get(state, :section, :chat)

    full =
      @sections
      |> Enum.map(fn {section, name, _short} -> item(section, Control.label(name), active) end)

    compact =
      Enum.map(@sections, fn {section, _name, short} ->
        item(section, Control.label(short), active)
      end)

    tabs =
      cond do
        total(full) <= width -> full
        total(compact) <= width -> compact
        true -> narrow(active, width)
      end

    {tabs, _} =
      Enum.map_reduce(tabs, 0, fn tab, x -> {Map.put(tab, :x, x), x + tab.width} end)

    tabs
  end

  @doc "Only the primary navigation is clickable; labels shorten to fit narrow terminals."
  def hit(%{size: {width, height}} = state, x, y)
      when y >= 0 and y < @height and y < height and x >= 0 and x < width do
    state
    |> layout(width)
    |> Enum.find_value(fn tab ->
      if x >= tab.x and x < tab.x + tab.width, do: tab.action
    end)
  end

  def hit(_state, _x, _y), do: nil

  def widgets(_state, %Rect{height: height}) when height <= 0, do: []

  def widgets(state, %Rect{} = area) do
    for tab <- layout(state, area.width) do
      style =
        if tab.active?,
          do: %Style{fg: :black, bg: {:rgb, 245, 163, 78}, modifiers: [:bold]},
          else: %Style{fg: :gray, modifiers: [:bold]}

      {Control.paragraph(state, tab.action, tab.label, style),
       %Rect{x: area.x + tab.x, y: area.y, width: tab.width, height: min(area.height, height())}}
    end
  end

  defp item(section, label, active) do
    %{
      action: {:section, section},
      label: label,
      width: String.length(label),
      active?: section == active
    }
  end

  defp total(tabs), do: Enum.sum(Enum.map(tabs, & &1.width))

  defp narrow(active, width) do
    slots = min(width, length(@sections))
    index = Enum.find_index(@sections, fn {section, _, _} -> section == active end) || 0
    first = (index - div(slots - 1, 2)) |> max(0) |> min(length(@sections) - slots)
    tab_width = div(width, slots)

    @sections
    |> Enum.slice(first, slots)
    |> Enum.map(fn {section, _name, short} ->
      item(section, Control.label(short, tab_width), active)
    end)
  end
end
