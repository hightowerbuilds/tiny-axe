defmodule TinyAxe.Folders do
  @moduledoc """
  Finding a project folder from the phone. The phone can walk the folders inside your home
  folder and open one for agents; the home folder itself, hidden folders (`.ssh`, `.tiny-axe`)
  and `~/Library` stay out of reach. Links are resolved first, so none leads outside.
  Paths go to the phone written from the home folder (`~/code/app`).
  """
  @max_shown 500

  @doc "The folders inside `path` (`~` when nil): `{:ok, %{path, up, folders}}` or `{:error, message}`."
  def browse(path) do
    with {:ok, dir} <- resolve(path || "~"),
         {:ok, names} <- File.ls(dir) do
      folders =
        for name <- Enum.sort_by(names, &String.downcase/1), String.valid?(name), visible?(dir, name),
            full = Path.join(dir, name), match?({:ok, %{type: :directory}}, File.lstat(full)) do
          %{name: name, path: tilde(full), project: project?(full)}
        end

      {:ok, %{path: tilde(dir), up: if(dir != home(), do: tilde(Path.dirname(dir))), folders: Enum.take(folders, @max_shown)}}
    else
      {:error, message} when is_binary(message) -> {:error, message}
      {:error, reason} when reason in [:eperm, :eacces] ->
        {:error, "This computer doesn’t let the bridge look in there. On a Mac, check Files & Folders in Privacy & Security."}
      _ -> {:error, "That folder isn’t there anymore."}
    end
  end

  @doc "The real path of a folder the phone may open for agents, or `{:error, message}`."
  def openable(path) do
    case resolve(path) do
      {:ok, dir} -> if dir == home(), do: {:error, "Choose a project folder, not your whole home folder."}, else: {:ok, dir}
      error -> error
    end
  end

  defp resolve(path) when is_binary(path) do
    home = home()
    dir = String.valid?(path) and not String.contains?(path, <<0>>) and real(expand(path))

    cond do
      dir in [nil, false] -> {:error, "That folder isn’t there anymore."}
      dir == home -> {:ok, dir}
      not String.starts_with?(dir, home <> "/") -> {:error, "Choose a folder inside your home folder."}
      hidden?(Path.relative_to(dir, home)) -> {:error, "Agents can’t work in that folder."}
      true -> {:ok, dir}
    end
  end

  defp resolve(_), do: {:error, "That folder isn’t there anymore."}

  defp expand("~"), do: home()
  defp expand("~/" <> rest), do: Path.expand(rest, home())
  defp expand(path), do: Path.expand(path, home())

  # Names compare without case: the usual Mac disk treats ~/library and ~/Library as one folder.
  defp hidden?(relative) do
    [first | _] = parts = Path.split(relative)
    String.downcase(first) == "library" or Enum.any?(parts, &String.starts_with?(&1, "."))
  end

  defp visible?(dir, name), do: not hidden?(Path.relative_to(Path.join(dir, name), home()))

  defp project?(dir),
    do: Enum.any?(~w(.git package.json mix.exs Cargo.toml go.mod pyproject.toml Package.swift Gemfile), &File.exists?(Path.join(dir, &1)))

  defp home, do: real(System.user_home!()) || System.user_home!()

  @doc "A folder's real location with links resolved, the way agents report their paths, or nil."
  def real(path) do
    case File.dir?(path) && System.cmd("pwd", ["-P"], cd: path, stderr_to_stdout: true) do
      {out, 0} -> String.trim_trailing(out, "\n")
      _ -> nil
    end
  rescue
    _ -> nil
  end

  @doc "A path written from the home folder."
  def tilde(path) do
    home = home()
    if path == home, do: "~", else: String.replace_prefix(path, home <> "/", "~/")
  end
end
