defmodule TinyAxe.Identity do
  @moduledoc """
  One secret key per computer, so a phone signs in once and reconnects after restarts.

  It lives in `~/.tiny-axe/bridge-key` (or `$TINY_AXE_HOME`), the same file the Node bridge
  used, readable only by this user on macOS and Linux.
  """

  def home, do: System.get_env("TINY_AXE_HOME") || Path.join(System.user_home!(), ".tiny-axe")

  def bridge_key(fresh \\ false, dir \\ home()) do
    file = Path.join(dir, "bridge-key")

    case !fresh && File.read(file) do
      {:ok, saved} ->
        saved = String.trim(saved)
        if Regex.match?(~r/^[a-f0-9]{64}$/, saved), do: %{key: saved, file: file, created: false}, else: create(dir, file)

      _ ->
        create(dir, file)
    end
  end

  defp create(dir, file) do
    unless File.dir?(dir) do
      File.mkdir_p!(dir)
      File.chmod(dir, 0o700)
    end

    key = :crypto.strong_rand_bytes(32) |> Base.encode16(case: :lower)
    # Write beside the real file with private permissions first, then swap it in.
    tmp = file <> ".new"
    File.write!(tmp, "")
    File.chmod(tmp, 0o600)
    File.write!(tmp, key <> "\n")
    File.rename!(tmp, file)
    %{key: key, file: file, created: true}
  end
end
