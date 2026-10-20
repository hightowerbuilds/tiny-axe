defmodule TinyAxe.TUI.Control do
  @moduledoc "Compact clickable labels with a shared hover highlight."

  alias ExRatatui.Widgets.Paragraph

  # These fixed toolbar names are single-cell text. Conversation titles use
  # TabBar's native Unicode cell measurements instead.
  def label(text, width \\ nil)
  def label(text, nil), do: " " <> text <> " "
  def label(text, width) when width >= 3, do: " " <> clip(text, width - 2) <> " "
  def label(text, width), do: clip(text, max(width, 0))

  def paragraph(state, action, label, style) do
    style =
      if Map.get(state, :hover) == action,
        do: %{style | fg: :black, bg: {:rgb, 168, 220, 238}, modifiers: [:bold]},
        else: style

    %Paragraph{text: label, style: style}
  end

  defp clip(text, width) do
    cond do
      String.length(text) <= width -> text
      width <= 2 -> String.slice(text, 0, width)
      true -> String.slice(text, 0, width - 1) <> "…"
    end
  end
end
