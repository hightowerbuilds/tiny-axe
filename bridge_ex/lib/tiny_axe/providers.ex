defmodule TinyAxe.Providers do
  @moduledoc """
  Which agent CLIs are installed and signed in on this computer, the same checks as the Node
  bridge. Only short status commands are run and only the sign-in method is read. Tokens are
  never read, stored or sent; for Gemini the credentials file is only checked for existence.

  Results are cached for 15 seconds in one process, so a phone refreshing often doesn't start
  a crowd of CLIs.
  """
  use GenServer

  @ids ~w(claude codex gemini)
  @cache_ms 15_000
  @timeout 8_000

  def ids, do: @ids

  def start_link(opts) do
    GenServer.start_link(__MODULE__, Keyword.fetch!(opts, :check), name: Keyword.fetch!(opts, :name))
  end

  @doc "Statuses for every provider. `chat` lists the providers that have an adapter here."
  def get(providers, chat), do: GenServer.call(providers, {:get, chat}, 3 * @timeout)

  @impl true
  def init(check), do: {:ok, %{check: check, at: nil, value: nil}}

  @impl true
  def handle_call({:get, chat}, _from, s) do
    now = System.monotonic_time(:millisecond)

    s =
      if s.at && now - s.at <= @cache_ms,
        do: s,
        else: %{s | at: now, value: s.check.()}

    {:reply, Enum.map(s.value, &Map.put(&1, :chat, &1.id in chat)), s}
  end

  @doc "The real checks, run side by side."
  def check do
    [&claude/0, &codex/0, &gemini/0]
    |> Enum.map(&Task.async/1)
    |> Task.await_many(3 * @timeout)
  end

  def claude_executable do
    local = Path.join(System.user_home!(), ".local/bin/claude")
    if File.exists?(local), do: local, else: System.find_executable("claude")
  end

  defp claude do
    case run(claude_executable(), ["auth", "status"]) do
      :missing ->
        status("claude", false, false, "Not installed")

      {_, out} ->
        with [json] <- Regex.run(~r/\{.*\}/s, out),
             {:ok, %{} = info} <- JSON.decode(json) do
          cond do
            !info["loggedIn"] -> status("claude", true, false, "Not signed in")
            info["authMethod"] == "claude.ai" -> status("claude", true, true, "Signed in with your Claude plan")
            true -> status("claude", true, true, "Signed in")
          end
        else
          _ -> status("claude", true, false, "Couldn’t read sign-in status")
        end
    end
  end

  defp codex do
    case run(System.find_executable("codex"), ["login", "status"]) do
      :missing -> status("codex", false, false, "Not installed")
      {ok, out} ->
        cond do
          !ok or out =~ ~r/not logged in/i -> status("codex", true, false, "Not signed in")
          out =~ ~r/chatgpt/i -> status("codex", true, true, "Signed in with ChatGPT")
          true -> status("codex", true, true, "Signed in")
        end
    end
  end

  defp gemini do
    case run(System.find_executable("gemini"), ["--version"]) do
      :missing ->
        status("gemini", false, false, "Not installed")

      _ ->
        dir = Path.join(System.user_home!(), ".gemini")

        type =
          with {:ok, raw} <- File.read(Path.join(dir, "settings.json")),
               {:ok, %{} = settings} <- JSON.decode(raw) do
            get_in(settings, ["security", "auth", "selectedType"]) || settings["selectedAuthType"] || ""
          else
            _ -> ""
          end

        cond do
          type == "oauth-personal" and File.exists?(Path.join(dir, "oauth_creds.json")) ->
            status("gemini", true, true, "Signed in with Google")

          type == "gemini-api-key" and System.get_env("GEMINI_API_KEY") not in [nil, ""] ->
            status("gemini", true, true, "Using an API key")

          true ->
            status("gemini", true, false, "Not signed in")
        end
    end
  end

  # Some CLIs print their status to stderr, so both are read, for these short commands only.
  defp run(nil, _args), do: :missing

  defp run(exe, args) do
    task = Task.async(fn -> System.cmd(exe, args, stderr_to_stdout: true) end)

    case Task.yield(task, @timeout) || Task.shutdown(task, :brutal_kill) do
      {:ok, {out, code}} -> {code == 0, out}
      _ -> {false, ""}
    end
  rescue
    _ -> :missing
  end

  defp status(id, installed, signed_in, detail),
    do: %{id: id, installed: installed, signedIn: signed_in, detail: detail}

  @doc "What the phone tests expect to see."
  def fake do
    [
      status("claude", true, true, "Signed in with your Claude plan"),
      status("codex", true, true, "Signed in with ChatGPT"),
      status("gemini", false, false, "Not installed")
    ]
  end
end
