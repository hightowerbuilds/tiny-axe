defmodule TinyAxe.Store do
  @moduledoc """
  Sessions on disk, in SQLite, so chats survive restarts, reboots and crashes.

  One process owns the database connection. Session processes write through it whenever their
  state changes and read from it when they (re)start.
  """
  use GenServer
  alias Exqlite.Sqlite3

  @max_turns 200

  def start_link(opts), do: GenServer.start_link(__MODULE__, Keyword.fetch!(opts, :path), name: Keyword.fetch!(opts, :name))

  @doc "Session ids, oldest activity first."
  def ids(store), do: GenServer.call(store, :ids)
  def load(store, id), do: GenServer.call(store, {:load, id})
  def put(store, session), do: GenServer.call(store, {:put, session})
  def add_turn(store, id, turn), do: GenServer.call(store, {:add_turn, id, turn})
  def delete(store, id), do: GenServer.call(store, {:delete, id})

  @impl true
  def init(path) do
    if path != ":memory:", do: File.mkdir_p!(Path.dirname(path))
    {:ok, db} = Sqlite3.open(path)
    if path != ":memory:", do: File.chmod(path, 0o600)

    :ok =
      Sqlite3.execute(db, """
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, provider TEXT NOT NULL, cli TEXT, title TEXT NOT NULL,
        updated INTEGER NOT NULL, state TEXT NOT NULL, pending TEXT, error TEXT);
      CREATE TABLE IF NOT EXISTS turns (
        session TEXT NOT NULL, n INTEGER NOT NULL, prompt TEXT NOT NULL, answer TEXT NOT NULL,
        PRIMARY KEY (session, n));
      """)

    {:ok, db}
  end

  @impl true
  def handle_call(:ids, _from, db) do
    {:reply, db |> all("SELECT id FROM sessions ORDER BY updated, rowid", []) |> Enum.map(&hd/1), db}
  end

  def handle_call({:load, id}, _from, db) do
    reply =
      case all(db, "SELECT id, provider, cli, title, updated, state, pending, error FROM sessions WHERE id = ?1", [id]) do
        [[id, provider, cli, title, updated, state, pending, error]] ->
          turns =
            db
            |> all("SELECT prompt, answer FROM turns WHERE session = ?1 ORDER BY n", [id])
            |> Enum.map(fn [prompt, answer] -> %{prompt: prompt, answer: answer} end)

          %{id: id, provider: provider, cli: cli, title: title, updated: updated, state: state,
            pending: pending, error: error, turns: turns}

        [] ->
          nil
      end

    {:reply, reply, db}
  end

  def handle_call({:put, s}, _from, db) do
    run(db, """
    INSERT INTO sessions (id, provider, cli, title, updated, state, pending, error)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    ON CONFLICT (id) DO UPDATE SET provider = ?2, cli = ?3, title = ?4, updated = ?5,
      state = ?6, pending = ?7, error = ?8
    """, [s.id, s.provider, s.cli, s.title, s.updated, s.state, s.pending, s.error])

    {:reply, :ok, db}
  end

  def handle_call({:add_turn, id, turn}, _from, db) do
    [[n]] = all(db, "SELECT COALESCE(MAX(n), 0) + 1 FROM turns WHERE session = ?1", [id])
    run(db, "INSERT INTO turns (session, n, prompt, answer) VALUES (?1, ?2, ?3, ?4)", [id, n, turn.prompt, turn.answer])
    run(db, "DELETE FROM turns WHERE session = ?1 AND n <= ?2", [id, n - @max_turns])
    {:reply, :ok, db}
  end

  def handle_call({:delete, id}, _from, db) do
    run(db, "DELETE FROM turns WHERE session = ?1", [id])
    run(db, "DELETE FROM sessions WHERE id = ?1", [id])
    {:reply, :ok, db}
  end

  defp all(db, sql, args) do
    {:ok, stmt} = Sqlite3.prepare(db, sql)

    try do
      :ok = Sqlite3.bind(stmt, args)
      {:ok, rows} = Sqlite3.fetch_all(db, stmt)
      rows
    after
      Sqlite3.release(db, stmt)
    end
  end

  defp run(db, sql, args), do: all(db, sql, args)
end
