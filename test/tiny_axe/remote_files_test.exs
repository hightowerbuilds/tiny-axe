defmodule TinyAxe.Remote.FilesTest do
  use ExUnit.Case, async: true

  alias TinyAxe.Remote.Files

  defp msg(body), do: %{id: "m1", body: body, created_at: "2026-10-15T00:00:00Z"}

  defp file(id, name, type, size),
    do: %{"id" => id, "name" => name, "type" => type, "size" => size}

  defp links(map), do: fn _ids -> map end

  test "a message without files is left as it is" do
    assert Files.fold(msg("hi"), []) == msg("hi")
  end

  test "a text file goes into the message, after its text" do
    got =
      Files.fold(msg("what's in this?"), [file("f1", "notes.md", "text/markdown", 12)],
        links: links(%{"f1" => "https://x/f1"}),
        download: fn "https://x/f1", _max -> {:ok, "# Notes\nhello\n"} end
      )

    assert got.body =~ ~r/\Awhat's in this\?\n\n---\nFiles sent with this message:/
    assert got.body =~ "**notes.md** (text/markdown, 12 B):\n```\n# Notes\nhello\n```"
  end

  test "images and PDFs are named, saying tiny-axe can't open them yet" do
    got =
      Files.fold(
        msg(""),
        [
          file("i", "shot.png", "image/png", 2048),
          file("p", "a.pdf", "application/pdf", 5 * 1024 * 1024)
        ],
        links: links(%{"i" => "u", "p" => "u"}),
        download: fn _, _ -> flunk("nothing to download") end
      )

    assert got.body =~ ~r/\AFiles sent with this message:/

    assert got.body =~
             "**shot.png** (image/png, 2 KB): an image. tiny-axe can't look at images yet."

    assert got.body =~
             "**a.pdf** (application/pdf, 5.0 MB): tiny-axe can't open this kind of file yet."
  end

  test "a text file that's too big, or can't be fetched, is named and says why" do
    got =
      Files.fold(
        msg("x"),
        [file("big", "big.csv", "text/csv", 100_000), file("gone", "g.txt", "text/plain", 10)],
        links: links(%{"big" => "u1", "gone" => "u2"}),
        download: fn "u2", _ -> {:error, "404"} end
      )

    assert got.body =~ "**big.csv** (text/csv, 97 KB): too big to read here (over 64 KB)."
    assert got.body =~ "**g.txt** (text/plain, 10 B): couldn't be fetched (404)."
  end

  test "a file the site gives no link for isn't downloaded" do
    got =
      Files.fold(msg("x"), [file("f", "a.txt", "text/plain", 3)],
        links: links(%{}),
        download: fn _, _ -> flunk("no link, no download") end
      )

    assert got.body =~ "**a.txt** (text/plain, 3 B): couldn't be fetched (no link from the site)."
  end
end
