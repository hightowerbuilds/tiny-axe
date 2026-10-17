defmodule TinyAxe.Remote.Files do
  @moduledoc """
  Images and files sent with a message on the site's Chat tab
  (lobsterattack's `relay-files`). The model reads text, so a text file
  (up to #{div(64 * 1024, 1024)} KB) is put into the message; an image or a PDF
  is named, with a line saying tiny-axe can't open it yet.
  """

  alias TinyAxe.Remote.Api

  @max_text 64 * 1024
  @text ~w(text/plain text/markdown text/csv application/json)

  @typedoc "A file as a message carries it."
  @type file :: %{optional(String.t()) => term()}

  @doc """
  The message with its files put into its body. `links` gives a signed url
  for each file id, and `download` a url's bytes (both default to the
  site's); a file that can't be fetched is named, saying so.
  """
  @spec fold(map(), [file()], keyword()) :: map()
  def fold(msg, files, opts \\ [])
  def fold(msg, [], _opts), do: msg

  def fold(msg, files, opts) do
    links = Keyword.get_lazy(opts, :links, fn -> fn _ids -> %{} end end)
    download = Keyword.get(opts, :download, &Api.download/2)
    urls = links.(Enum.map(files, & &1["id"]))

    parts = Enum.map(files, fn file -> part(file, Map.get(urls, file["id"]), download) end)
    section = "Files sent with this message:\n\n" <> Enum.join(parts, "\n\n")
    body = String.trim(msg.body || "")
    %{msg | body: if(body == "", do: section, else: body <> "\n\n---\n" <> section)}
  end

  @doc "The site's links for `ids`, with the session tiny-axe holds."
  @spec site_links(String.t(), String.t()) :: ([String.t()] -> %{String.t() => String.t()})
  def site_links(base, session) do
    fn ids ->
      case Api.files(base, session, ids) do
        {:ok, %{"files" => files}} -> Map.new(files, &{&1["id"], &1["url"]})
        _ -> %{}
      end
    end
  end

  defp part(file, url, download) do
    name = file["name"] || "file"
    type = file["type"] || ""
    head = "**#{name}** (#{type}, #{size(file["size"])})"

    cond do
      type in @text and (file["size"] || 0) > @max_text ->
        head <> ": too big to read here (over #{div(@max_text, 1024)} KB)."

      type in @text and not is_binary(url) ->
        head <> ": couldn't be fetched (no link from the site)."

      type in @text ->
        case download.(url, @max_text) do
          {:ok, text} -> head <> ":\n```\n" <> String.trim_trailing(text) <> "\n```"
          {:error, why} -> head <> ": couldn't be fetched (#{why})."
        end

      String.starts_with?(type, "image/") ->
        head <> ": an image. tiny-axe can't look at images yet."

      true ->
        head <> ": tiny-axe can't open this kind of file yet."
    end
  end

  defp size(bytes) when is_integer(bytes) and bytes < 1024, do: "#{bytes} B"
  defp size(bytes) when is_integer(bytes) and bytes < 1024 * 1024, do: "#{div(bytes, 1024)} KB"
  defp size(bytes) when is_integer(bytes), do: "#{Float.round(bytes / 1024 / 1024, 1)} MB"
  defp size(_), do: "?"
end
