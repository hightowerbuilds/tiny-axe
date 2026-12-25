defmodule TinyAxe.TUI.Text do
  @moduledoc """
  Styled terminal text. A line is a list of pieces, each a string or `{string, style}`; a style
  is an atom from `@styles` or a list of them. A piece can also say what the mouse does there:
  `{string, style, %{click: action, wheel: target}}`. Everything is measured in terminal columns.
  """

  # 256-color codes, which every common terminal has. The accent is close to the phone app's.
  @styles %{accent: "38;5;114", green: "38;5;114", amber: "38;5;179", red: "38;5;203", blue: "38;5;110",
            text: "38;5;254", soft: "38;5;250", muted: "38;5;245", faint: "38;5;240", bold: "1",
            selected: "48;5;237", hover: "48;5;239", qr: "38;5;16;48;5;231"}

  @doc "Makes text from agents safe to print: no escape codes, control characters or direction tricks."
  def clean(text) do
    text
    |> to_string()
    |> String.replace("\t", "  ")
    |> String.replace(~r/\e\[[0-9;?]*[ -\/]*[@-~]/u, "")
    |> String.replace(~r/[\x{00}-\x{09}\x{0B}-\x{1F}\x{7F}-\x{9F}\x{200E}\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u, "")
  end

  @doc "How many columns text takes up."
  def width(text) when is_binary(text), do: text |> String.graphemes() |> Enum.reduce(0, &(columns(&1) + &2))
  def width(line) when is_list(line), do: line |> Enum.map(&width(elem(piece(&1), 0))) |> Enum.sum()

  defp columns(<<c, _::binary>> = g) when c < 0x80 and byte_size(g) == 1, do: 1

  defp columns(grapheme) do
    [c | rest] = String.to_charlist(grapheme)

    cond do
      0xFE0F in rest -> 2
      c in 0x1100..0x115F or c in 0x2E80..0xA4CF or c in 0xAC00..0xD7A3 or c in 0xF900..0xFAFF -> 2
      c in 0xFE30..0xFE6F or c in 0xFF00..0xFF60 or c in 0x1F300..0x1FAFF or c in 0x20000..0x3FFFD -> 2
      c in 0x0300..0x036F or c in 0x200B..0x200D -> 0
      true -> 1
    end
  end

  @doc "Cuts a string to `max` columns, ending in … when something was cut."
  def clip(text, max) when max <= 0, do: if(text == "", do: "", else: "")

  def clip(text, max) do
    if width(text) <= max, do: text, else: take(String.graphemes(text), max - 1, "") <> "…"
  end

  defp take([], _left, acc), do: acc
  defp take([g | rest], left, acc), do: if(columns(g) <= left, do: take(rest, left - columns(g), acc <> g), else: acc)

  @doc "Wraps text to `max` columns, at spaces where it can, keeping its own line breaks."
  def wrap(text, max) do
    max = max(max, 4)
    text |> clean() |> String.split("\n") |> Enum.flat_map(&wrap_line(&1, max))
  end

  defp wrap_line(line, max) do
    [indent] = Regex.run(~r/^ */, line)
    indent = String.slice(indent, 0, div(max, 2))

    {lines, last} =
      line
      |> String.trim_leading()
      |> String.split(" ")
      |> Enum.reduce({[], nil}, fn word, {lines, now} ->
        joined = if now == nil, do: indent <> word, else: now <> " " <> word

        cond do
          width(joined) <= max -> {lines, joined}
          true ->
            # A word longer than a line is cut into pieces.
            lines = if now == nil, do: lines, else: [now | lines]
            {full, rest} = pieces(indent <> word, max)
            {Enum.reverse(full) ++ lines, rest}
        end
      end)

    Enum.reverse([last || "" | lines])
  end

  defp pieces(word, max) do
    if width(word) <= max do
      {[], word}
    else
      part = take(String.graphemes(word), max, "")
      {rest, last} = pieces(String.replace_prefix(word, part, ""), max)
      {[part | rest], last}
    end
  end

  @doc "Exactly `width` columns: longer lines are cut, shorter ones filled with spaces."
  def fit(line, width) do
    {pieces, left} =
      Enum.reduce(line, {[], width}, fn p, {done, left} ->
        {text, style, on} = piece(p)
        text = clip(text, left)
        {[{text, style, on} | done], left - width(text)}
      end)

    Enum.reverse(if left > 0, do: [{String.duplicate(" ", left), []} | pieces], else: pieces)
  end

  @doc "Adds a style, such as `:selected`, to every piece of a line."
  def all(line, style), do: Enum.map(line, fn p -> {text, own, on} = piece(p); {text, List.wrap(own) ++ [style], on} end)

  @doc "Says what the mouse does on a line. Pieces that already say keep their own."
  def on(line, does), do: Enum.map(line, fn p -> {text, style, own} = piece(p); {text, style, Map.merge(does, own)} end)

  @doc "What the mouse does at column `x` of a line, counted from 0."
  def at(line, x) do
    Enum.reduce_while(line, x, fn p, left ->
      {text, _, on} = piece(p)
      if left < width(text), do: {:halt, on}, else: {:cont, left - width(text)}
    end)
    |> then(&if(is_map(&1), do: &1, else: %{}))
  end

  @doc "Lights up what a click at column `x` would press."
  def hover(line, x) do
    case at(line, x) do
      %{click: click} -> Enum.map(line, fn p -> if match?({_, _, %{click: ^click}}, p), do: hd(all([p], :hover)), else: p end)
      _ -> line
    end
  end

  @doc "A line as terminal codes."
  def paint(line) do
    Enum.map(line, fn p ->
      case piece(p) do
        {"", _, _} -> ""
        {text, [], _} -> text
        {text, style, _} -> ["\e[", style |> List.wrap() |> Enum.map_join(";", &Map.fetch!(@styles, &1)), "m", text, "\e[0m"]
      end
    end)
  end

  @doc "A line without its styles, for tests."
  def plain(line), do: Enum.map_join(line, &elem(piece(&1), 0))

  defp piece({_, _, _} = piece), do: piece
  defp piece({text, style}), do: {text, style, %{}}
  defp piece(text) when is_binary(text), do: {text, [], %{}}
end
