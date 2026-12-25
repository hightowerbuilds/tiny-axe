defmodule TinyAxe.Bridge do
  @moduledoc """
  One running bridge: its store, sessions, replay guard, provider checks and HTTP listener,
  under one supervisor. Tests start several side by side under different names.

  Children start in order and restart `:rest_for_one`: if the store goes down, everything that
  depends on it restarts after it, while a single crashed session restarts alone.
  """
  use Supervisor

  @doc """
  Options: `:name`, `:key` (64 hex), `:host` (name shown on the phone), `:ip` (tuple),
  `:port` (0 picks one), `:db` (path or ":memory:"), `:agents` (provider id => agent) and
  `:providers` (a zero-arity function returning statuses) and `:limits` (requests and failures
  allowed per address each minute, for tests).
  """
  def start_link(opts) do
    name = Keyword.fetch!(opts, :name)

    ctx = %{
      name: name,
      key: Keyword.fetch!(opts, :key),
      host: Keyword.fetch!(opts, :host),
      agents: Keyword.get(opts, :agents, %{"claude" => TinyAxe.Agents.Claude, "codex" => TinyAxe.Agents.Codex,
        "gemini" => TinyAxe.Agents.Google}),
      store: Module.concat(name, Store),
      registry: Module.concat(name, Registry),
      tasks: Module.concat(name, Tasks),
      sessions_sup: Module.concat(name, SessionSupervisor),
      replay: Module.concat(name, Replay),
      limiter: Module.concat(name, Limiter),
      providers: Module.concat(name, Providers),
      manager: Module.concat(name, Sessions)
    }

    :persistent_term.put({__MODULE__, name}, ctx)
    Supervisor.start_link(__MODULE__, {ctx, opts}, name: name)
  end

  def ctx(name), do: :persistent_term.get({__MODULE__, name})

  @doc "The port the listener is bound to."
  def port(name) do
    {_, pid, _, _} = name |> Supervisor.which_children() |> List.keyfind(:http, 0)
    {:ok, {_ip, port}} = ThousandIsland.listener_info(pid)
    port
  end

  @doc "The folder agent CLIs run in. It stays the same so CLI sessions can resume after restarts."
  def workdir do
    dir = Path.join(TinyAxe.Identity.home(), "scratch")

    unless File.dir?(dir) do
      File.mkdir_p!(dir)
      File.chmod(dir, 0o700)
    end

    dir
  end

  @impl true
  def init({ctx, opts}) do
    children = [
      {TinyAxe.Store, name: ctx.store, path: Keyword.get(opts, :db, ":memory:")},
      {Registry, keys: :unique, name: ctx.registry},
      {Task.Supervisor, name: ctx.tasks},
      {DynamicSupervisor, name: ctx.sessions_sup, strategy: :one_for_one, max_restarts: 50, max_seconds: 5},
      {TinyAxe.Replay, name: ctx.replay},
      {TinyAxe.Limiter, name: ctx.limiter, limits: Keyword.get(opts, :limits, %{})},
      {TinyAxe.Providers, name: ctx.providers, check: Keyword.get(opts, :providers, &TinyAxe.Providers.check/0)},
      {TinyAxe.Sessions, ctx},
      Supervisor.child_spec(
        {Bandit,
         plug: {TinyAxe.Router, ctx.name},
         ip: Keyword.get(opts, :ip, {127, 0, 0, 1}),
         port: Keyword.get(opts, :port, 0),
         startup_log: false,
         thousand_island_options: [read_timeout: 10_000]},
        id: :http
      )
    ]

    Supervisor.init(children, strategy: :rest_for_one)
  end
end
