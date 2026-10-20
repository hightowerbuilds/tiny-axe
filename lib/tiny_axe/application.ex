defmodule TinyAxe.Application do
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    # Before the TUI takes over the terminal: make sure Ollama is up.
    if Application.get_env(:tiny_axe, :start_tui, false), do: prepare_ollama()

    # rest_for_one: if the Journal restarts, the Runner restarts after it, so
    # it never writes to a journal that isn't there.
    ops = [
      TinyAxe.Ops.Journal,
      {Task.Supervisor, name: TinyAxe.Ops.TaskSupervisor},
      TinyAxe.Ops.Runner
    ]

    children =
      [
        {Task.Supervisor, name: TinyAxe.TaskSupervisor},
        # Holds the conversation, so the TUI can crash and restart without losing it.
        TinyAxe.Session,
        TinyAxe.History,
        TinyAxe.Memory,
        TinyAxe.Memory.Inference,
        TinyAxe.Memory.Review,
        # The current folder, so it too survives a TUI crash.
        TinyAxe.Location,
        # Counts calls that leave the machine and keeps the subscriptions' usage.
        TinyAxe.Escalation,
        # The card vault (/credit-card): card details live only here and in the keyring.
        TinyAxe.Cards,
        # Token use by Haiku, Jev and the local model, for /token.
        TinyAxe.Usage,
        # The site account: its password, while it's being typed, lives only here.
        TinyAxe.Account,
        # The approval PIN for the Chat tab (/remote pin): while it's typed, it lives only here.
        TinyAxe.Remote.Approvals,
        # The user's MCP servers, one supervised connection each (TinyAxe.MCP).
        {Registry, keys: :unique, name: TinyAxe.MCP.Registry},
        {DynamicSupervisor, name: TinyAxe.MCP.Supervisor, strategy: :one_for_one},
        # Sends the chats to the user's page of the site.
        TinyAxe.Sync,
        # Remote chat: a websocket out to Supabase Realtime, for the site's Chat tab.
        TinyAxe.Remote,
        # The tool gate, and its MCP endpoint on 127.0.0.1 (a port the OS picks).
        # Paths that didn't work, per site (TinyAxe.Browser.DeadEnds).
        TinyAxe.Browser.DeadEnds,
        TinyAxe.Tools.Gate,
        {Bandit,
         plug: TinyAxe.Tools.GatePlug,
         ip: {127, 0, 0, 1},
         port: 0,
         startup_log: false,
         thousand_island_options: [supervisor_options: [name: TinyAxe.Tools.GateHTTP]]},
        %{
          id: TinyAxe.Ops.Supervisor,
          type: :supervisor,
          start:
            {Supervisor, :start_link,
             [ops, [strategy: :rest_for_one, name: TinyAxe.Ops.Supervisor]]}
        }
      ] ++
        if Application.get_env(:tiny_axe, :start_tui, false),
          do: [{TinyAxe.TUI, halt_on_exit: true, mouse_capture: true, focus_events: true}],
          else: []

    result = Supervisor.start_link(children, strategy: :one_for_one, name: TinyAxe.Supervisor)

    # Connecting to MCP servers can take a while; the TUI doesn't wait for it.
    if Application.get_env(:tiny_axe, :start_tui, false),
      do:
        Task.start(fn ->
          TinyAxe.MCP.start_configured()
          if TinyAxe.Browser.available?(), do: TinyAxe.Browser.start()
          if TinyAxe.Site.available?(), do: TinyAxe.Site.start()
        end)

    result
  end

  # Starts Ollama if it isn't running, and checks the model is downloaded. What
  # happened is left in :startup_notes for the TUI to show once it's open.
  defp prepare_ollama do
    url = Application.get_env(:tiny_axe, :ollama_url, "http://localhost:11434")

    unless TinyAxe.OllamaServer.up?(url),
      do: IO.puts(:stderr, "tiny-axe: Ollama isn't running, so starting it…")

    notes =
      case TinyAxe.OllamaServer.ensure_running() do
        {:ok, :already_running} ->
          model_notes(url)

        {:ok, {:started, how, ms}} ->
          [
            "Ollama wasn't running, so tiny-axe started it (#{how}, ready in #{Float.round(ms / 1000, 1)}s)"
            | model_notes(url)
          ]

        {:error, reason} ->
          IO.puts(:stderr, "tiny-axe: #{reason}")
          ["✗ #{reason}. Requests will fail until Ollama is running (try `ollama serve`)."]
      end

    # Orders that may have gone through while tiny-axe wasn't watching, and
    # cards whose time to be remembered is up.
    # Remembered cards live in the keyring and purchases.json, so this needs no
    # running vault: those past their time are wiped now (and are skipped
    # before any use, too).
    notes = notes ++ TinyAxe.Purchases.uncertain() ++ TinyAxe.Cards.expire_due()

    Application.put_env(:tiny_axe, :startup_notes, notes)
  end

  defp model_notes(url) do
    models =
      [Application.get_env(:tiny_axe, :model), Application.get_env(:tiny_axe, :decider_model)]
      |> Enum.reject(&is_nil/1)
      |> Enum.uniq()

    for model <- models,
        TinyAxe.OllamaServer.has_model?(url, model) == false,
        do: "✗ the model #{model} isn't downloaded; run `ollama pull #{model}`"
  end
end
