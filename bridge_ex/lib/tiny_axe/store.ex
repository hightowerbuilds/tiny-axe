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
  @doc """
  Saves a finished turn together with the session as it stands after it: both or neither.
  Returns `:ok`, or `{:error, reason}` with nothing changed.
  """
  def finish(store, session, turn), do: GenServer.call(store, {:finish, session, turn})
  def delete(store, id), do: GenServer.call(store, {:delete, id})

  @doc "Folders the phone may start sessions in, chosen on this computer. `ask: false` means agents there act without asking."
  def folders(store), do: GenServer.call(store, :folders)
  def add_folder(store, path, ask \\ true), do: GenServer.call(store, {:add_folder, path, ask})
  def remove_folder(store, path), do: GenServer.call(store, {:remove_folder, path})

  @doc "The folder new sessions start in unless you pick another: where the terminal app was last opened, or nil."
  def start_folder(store), do: setting(store, "start_folder")
  def set_start_folder(store, path), do: put_setting(store, "start_folder", path)

  @doc "A saved choice, or nil."
  def setting(store, name), do: GenServer.call(store, {:setting, name})
  def put_setting(store, name, value), do: GenServer.call(store, {:put_setting, name, value})

  @doc "Records a decision on a tool call: who allowed or denied what, and when."
  def audit(store, entry), do: GenServer.call(store, {:audit, entry})
  def audit_log(store, session), do: GenServer.call(store, {:audit_log, session})
  @doc "The latest decisions in every session, newest first."
  def recent_audit(store, count), do: GenServer.call(store, {:recent_audit, count})

  @max_dogears 500

  @doc """
  Dog ears: pieces of chats saved from the phone, and the headings that group them into an
  outline, in the order you gave them. Each keeps its own text, so it outlives its session;
  `thread` is set while that session still exists.
  """
  def dogears(store), do: GenServer.call(store, :dogears)
  @doc "Adds one at the top. Returns `:ok` (also when it is already there) or `{:error, message}`."
  def add_dogear(store, dogear), do: GenServer.call(store, {:add_dogear, dogear})
  def remove_dogear(store, id), do: GenServer.call(store, {:remove_dogear, id})
  @doc "Puts them in the order of `ids`. Any not named (saved in the meantime) stay on top."
  def order_dogears(store, ids), do: GenServer.call(store, {:order_dogears, ids})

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
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, added INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (
        at INTEGER NOT NULL, session TEXT NOT NULL, folder TEXT, tool TEXT NOT NULL,
        summary TEXT NOT NULL, allowed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dogears (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, session TEXT, title TEXT,
        provider TEXT, created INTEGER NOT NULL, pos INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      """)

    # Databases from before agent access have no folder column yet.
    columns = all(db, "PRAGMA table_info(sessions)", []) |> Enum.map(&Enum.at(&1, 1))
    unless "folder" in columns, do: :ok = Sqlite3.execute(db, "ALTER TABLE sessions ADD COLUMN folder TEXT")
    # Nor the per-folder approval setting, nor the mark for calls the setting allowed.
    add_column(db, "folders", "ask", "INTEGER NOT NULL DEFAULT 1")
    # When a session started, and when it went to History (empty while it is open).
    add_column(db, "sessions", "created", "INTEGER")
    add_column(db, "sessions", "archived", "INTEGER")
    add_column(db, "audit", "auto", "INTEGER NOT NULL DEFAULT 0")
    # A message whose agent failed or was cut off, kept so it can be sent again.
    add_column(db, "sessions", "unsent", "TEXT")

    # Messages waiting for their turn, as JSON, in the order they will be sent.
    add_column(db, "sessions", "queue", "TEXT")

    add_column(db, "turns", "source_lines", "TEXT")
    add_column(db, "dogears", "source_line", "INTEGER")

    {:ok, db}
  end

  @impl true
  def handle_call(:ids, _from, db) do
    {:reply, db |> all("SELECT id FROM sessions ORDER BY updated, rowid", []) |> Enum.map(&hd/1), db}
  end

  def handle_call({:load, id}, _from, db) do
    reply =
      case all(db, "SELECT id, provider, cli, title, updated, state, pending, error, folder, created, archived, unsent, queue FROM sessions WHERE id = ?1", [id]) do
        [[id, provider, cli, title, updated, state, pending, error, folder, created, archived, unsent, queue]] ->
          turns =
            db
            |> all("SELECT prompt, answer, source_lines FROM turns WHERE session = ?1 ORDER BY n", [id])
            |> Enum.map(fn [prompt, answer, lines] ->
              turn = %{prompt: prompt, answer: answer}
              if lines, do: Map.put(turn, :sourceLines, JSON.decode!(lines)), else: turn
            end)

          [[last]] = all(db, "SELECT COALESCE(MAX(n), 0) FROM turns WHERE session = ?1", [id])

          %{id: id, provider: provider, cli: cli, title: title, updated: updated, state: state,
            pending: pending, error: error, unsent: unsent, folder: folder, queue: unpack(queue),
            # `last` counts every turn there ever was; the oldest are trimmed from `turns`.
            turns: turns, last: last,
            # Sessions saved before start times were kept use their last activity.
            created: created || updated, archived: archived}

        [] ->
          nil
      end

    {:reply, reply, db}
  end

  def handle_call({:put, s}, _from, db) do
    save(db, s)
    {:reply, :ok, db}
  end

  def handle_call({:finish, s, turn}, _from, db) do
    reply =
      together(db, fn ->
        [[n]] = all(db, "SELECT COALESCE(MAX(n), 0) + 1 FROM turns WHERE session = ?1", [s.id])
        lines = turn[:sourceLines] && JSON.encode!(turn.sourceLines)
        run(db, "INSERT INTO turns (session, n, prompt, answer, source_lines) VALUES (?1, ?2, ?3, ?4, ?5)",
          [s.id, n, turn.prompt, turn.answer, lines])
        run(db, "DELETE FROM turns WHERE session = ?1 AND n <= ?2", [s.id, n - @max_turns])
        save(db, s)
      end)

    {:reply, reply, db}
  end

  def handle_call({:delete, id}, _from, db) do
    run(db, "DELETE FROM turns WHERE session = ?1", [id])
    run(db, "DELETE FROM sessions WHERE id = ?1", [id])
    {:reply, :ok, db}
  end

  def handle_call(:folders, _from, db) do
    rows = all(db, "SELECT id, path, name, ask FROM folders ORDER BY name, path", [])
    {:reply, Enum.map(rows, fn [id, path, name, ask] -> %{id: id, path: path, name: name, ask: ask == 1} end), db}
  end

  def handle_call({:setting, name}, _from, db) do
    {:reply, db |> all("SELECT value FROM settings WHERE name = ?1", [name]) |> List.flatten() |> List.first(), db}
  end

  def handle_call({:put_setting, name, value}, _from, db) do
    run(db, "INSERT INTO settings (name, value) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET value = ?2", [name, value])
    {:reply, :ok, db}
  end

  # Adding a folder that is already there just changes whether agents ask first.
  def handle_call({:add_folder, path, ask}, _from, db) do
    case all(db, "SELECT id, path, name FROM folders WHERE path = ?1", [path]) do
      [[id, path, name]] ->
        run(db, "UPDATE folders SET ask = ?2 WHERE id = ?1", [id, if(ask, do: 1, else: 0)])
        {:reply, %{id: id, path: path, name: name, ask: ask}, db}

      [] ->
        folder = %{id: Base.encode16(:crypto.strong_rand_bytes(6), case: :lower), path: path, name: Path.basename(path), ask: ask}
        run(db, "INSERT INTO folders (id, path, name, added, ask) VALUES (?1, ?2, ?3, ?4, ?5)",
          [folder.id, path, folder.name, System.system_time(:millisecond), if(ask, do: 1, else: 0)])
        {:reply, folder, db}
    end
  end

  def handle_call({:remove_folder, path}, _from, db) do
    found = all(db, "SELECT id FROM folders WHERE path = ?1", [path]) != []
    run(db, "DELETE FROM folders WHERE path = ?1", [path])
    {:reply, found, db}
  end

  def handle_call({:audit, e}, _from, db) do
    run(db, "INSERT INTO audit (at, session, folder, tool, summary, allowed, auto) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      [System.system_time(:millisecond), e.session, e.folder, e.tool, e.summary, if(e.allowed, do: 1, else: 0),
       if(Map.get(e, :auto), do: 1, else: 0)])
    {:reply, :ok, db}
  end

  def handle_call({:audit_log, session}, _from, db) do
    rows = all(db, "SELECT tool, summary, allowed, auto FROM audit WHERE session = ?1 ORDER BY at, rowid", [session])

    {:reply, Enum.map(rows, fn [tool, summary, allowed, auto] ->
      %{tool: tool, summary: summary, allowed: allowed == 1, auto: auto == 1} end), db}
  end

  # A session's current name wins over the one saved with the dog ear.
  def handle_call(:dogears, _from, db) do
    rows = all(db, """
    SELECT d.id, d.kind, d.text, s.id, COALESCE(s.title, d.title), d.provider, d.created, s.archived, d.source_line
    FROM dogears d LEFT JOIN sessions s ON s.id = d.session ORDER BY d.pos, d.rowid
    """, [])

    {:reply, Enum.map(rows, fn [id, kind, text, thread, title, provider, created, archived, line] ->
      %{id: id, kind: kind, text: text, thread: thread, title: title, provider: provider, created: created,
        archived: archived != nil, sourceLine: line} end), db}
  end

  def handle_call({:add_dogear, d}, _from, db) do
    [[count, top]] = all(db, "SELECT COUNT(*), COALESCE(MIN(pos), 0) FROM dogears", [])
    same = all(db, "SELECT id FROM dogears WHERE kind = 'clip' AND session = ?1 AND text = ?2", [d[:session], d.text])

    cond do
      same != [] ->
        {:reply, :ok, db}

      count >= @max_dogears ->
        {:reply, {:error, "You have #{@max_dogears} dog ears. Remove some first."}, db}

      true ->
        run(db, "INSERT INTO dogears (id, kind, text, session, title, provider, created, pos, source_line) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
          [Base.encode16(:crypto.strong_rand_bytes(8), case: :lower), d.kind, d.text, d[:session], d[:title], d[:provider],
           System.system_time(:millisecond), top - 1, d[:sourceLine]])
        {:reply, :ok, db}
    end
  end

  def handle_call({:remove_dogear, id}, _from, db) do
    run(db, "DELETE FROM dogears WHERE id = ?1", [id])
    {:reply, :ok, db}
  end

  def handle_call({:order_dogears, ids}, _from, db) do
    saved = db |> all("SELECT id FROM dogears ORDER BY pos, rowid", []) |> Enum.map(&hd/1)
    named = ids |> Enum.uniq() |> Enum.filter(&(&1 in saved))
    :ok = Sqlite3.execute(db, "BEGIN")
    for {id, n} <- Enum.with_index((saved -- named) ++ named), do: run(db, "UPDATE dogears SET pos = ?2 WHERE id = ?1", [id, n])
    :ok = Sqlite3.execute(db, "COMMIT")
    {:reply, :ok, db}
  end

  def handle_call({:recent_audit, count}, _from, db) do
    rows = all(db, "SELECT at, session, tool, summary, allowed, auto FROM audit ORDER BY at DESC, rowid DESC LIMIT ?1", [count])

    {:reply, Enum.map(rows, fn [at, session, tool, summary, allowed, auto] ->
      %{at: at, thread: session, tool: tool, summary: summary, allowed: allowed == 1, auto: auto == 1} end), db}
  end

  defp save(db, s) do
    run(db, """
    INSERT INTO sessions (id, provider, cli, title, updated, state, pending, error, folder, created, archived, unsent, queue)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
    ON CONFLICT (id) DO UPDATE SET provider = ?2, cli = ?3, title = ?4, updated = ?5,
      state = ?6, pending = ?7, error = ?8, folder = ?9, created = ?10, archived = ?11, unsent = ?12, queue = ?13
    """, [s.id, s.provider, s.cli, s.title, s.updated, s.state, s.pending, s.error, Map.get(s, :folder),
          Map.get(s, :created) || s.updated, Map.get(s, :archived), Map.get(s, :unsent), pack(Map.get(s, :queue))])
  end

  defp pack(queue) when queue in [nil, []], do: nil
  defp pack(queue), do: JSON.encode!(queue)
  defp unpack(nil), do: []
  defp unpack(json), do: for(%{"id" => id, "text" => text} <- JSON.decode!(json), do: %{id: id, text: text})

  # Every write in `fun` is saved, or none is.
  defp together(db, fun) do
    with :ok <- Sqlite3.execute(db, "BEGIN IMMEDIATE") do
      try do
        fun.()
        :ok = Sqlite3.execute(db, "COMMIT")
      rescue
        error ->
          Sqlite3.execute(db, "ROLLBACK")
          {:error, error}
      end
    end
  end

  defp add_column(db, table, column, type) do
    columns = all(db, "PRAGMA table_info(#{table})", []) |> Enum.map(&Enum.at(&1, 1))
    unless column in columns, do: :ok = Sqlite3.execute(db, "ALTER TABLE #{table} ADD COLUMN #{column} #{type}")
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
