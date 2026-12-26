defmodule TinyAxe.Excerpts do
  @moduledoc "Finds the starting line of uniquely quoted project code when a reply finishes."

  @max_file 1_048_576
  @max_blocks 8
  @fence ~r/^ {0,3}(```|~~~)[ \t]*([\w+#.-]*)[ \t]*$/

  def source_lines(_answer, nil), do: %{}

  def source_lines(answer, folder) do
    if String.contains?(answer, "explain") do
      answer
      |> String.replace(["\r\n", "\r"], "\n")
      |> String.split("\n")
      |> scan(folder, @max_blocks, %{})
    else
      %{}
    end
  end

  # Skip other fenced blocks, including examples of the annotation format inside them.
  defp scan([], _, _, found), do: found
  defp scan(_, _, 0, found), do: found

  defp scan([line | rest], folder, left, found) do
    case Regex.run(@fence, line) do
      [_, marker, language] ->
        {body, tail} =
          Enum.split_while(rest, &(not String.starts_with?(String.trim_leading(&1), marker)))

        case tail do
          [] ->
            found

          [close | more] when language == "explain" ->
            found =
              case locate(folder, body) do
                nil -> found
                first -> Map.put(found, Enum.join([line | body] ++ [close], "\n"), first)
              end

            scan(more, folder, left - 1, found)

          [_ | more] ->
            scan(more, folder, left, found)
        end

      _ ->
        scan(rest, folder, left, found)
    end
  end

  defp locate(folder, [path, note, "" | lines]) do
    quote = Enum.join(lines, "\n")
    relative = String.replace_prefix(path, "./", "")

    with true <- byte_size(path) in 1..512 and byte_size(note) <= 2048 and String.trim(note) != "",
         true <- byte_size(quote) in 1..8192 and String.trim(quote) != "",
         false <- String.contains?(path, <<0>>),
         ^relative <- :filelib.safe_relative_path(relative, folder),
         file = Path.join(folder, relative),
         {:ok, %{type: :regular, size: size}} when size <= @max_file <- File.lstat(file),
         {:ok, data} when is_binary(data) and byte_size(data) <= @max_file <-
           File.open(file, [:read, :binary], &IO.binread(&1, @max_file + 1)),
         ^relative <- :filelib.safe_relative_path(relative, folder),
         true <- String.valid?(data) do
      unique_line(String.replace(data, ["\r\n", "\r"], "\n"), quote)
    else
      _ -> nil
    end
  end

  defp locate(_, _), do: nil

  defp unique_line(data, quote) do
    # Include both line boundaries. Search again one byte later so overlapping matches count.
    haystack = "\n" <> data <> "\n"
    needle = "\n" <> quote <> "\n"

    with {pos, _} <- :binary.match(haystack, needle),
         :nomatch <-
           :binary.match(haystack, needle, scope: {pos + 1, byte_size(haystack) - pos - 1}) do
      1 + length(:binary.matches(binary_part(haystack, 0, pos), "\n"))
    else
      _ -> nil
    end
  end
end
