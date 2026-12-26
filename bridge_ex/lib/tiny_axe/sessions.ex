defmodule TinyAxe.Sessions do
  @moduledoc """
  Starts session processes and decides whether a new message may run. New messages, and moves to
  History and back, go through this one process, so the three-agent limit and the caps on open
  and past sessions can't race. Reading, viewing and stopping go straight to the session.
  """
  use GenServer
  alias TinyAxe.{Session, Store}

  @max_sessions 50
  @max_history 200
  @max_jobs 3
  @expired "This session expired. Start a new one."

  def max_jobs, do: @max_jobs
  def expired, do: @expired

  def start_link(ctx), do: GenServer.start_link(__MODULE__, ctx, name: ctx.manager)

  @doc """
  Sends a message. Returns `{:started, thread}` or `{:error, message}`. With `"queue"` it may
  also wait its turn, and then this returns `{:queued, thread}`: `"next"` goes after what the
  agent is doing and whatever waits already, `"now"` waits only when the computer is full.
  """
  def chat(ctx, body, waiter), do: GenServer.call(ctx.manager, {:chat, body, waiter}, 15_000)

  @doc "Starts whatever waiting messages there is room for."
  def next(ctx), do: GenServer.cast(ctx.manager, :next)

  @doc "Moves a session to History (`:archive`) or back (`:restore`). Returns `:ok` or `{:error, message}`."
  def move(ctx, where, thread), do: GenServer.call(ctx.manager, {:move, where, thread}, 15_000)

  @doc "The session process for a phone's thread handle, started from disk if needed."
  def find(ctx, id) when is_binary(id) do
    case Registry.lookup(ctx.registry, id) do
      [{pid, _}] ->
        pid

      [] ->
        case DynamicSupervisor.start_child(ctx.sessions_sup, {Session, {ctx, id}}) do
          {:ok, pid} -> pid
          {:error, {:already_started, pid}} -> pid
          _ -> nil
        end
    end
  end

  def find(_ctx, _id), do: nil

  @doc "Summaries of the open sessions, newest activity first."
  def list(ctx), do: ctx |> everything() |> Enum.filter(&(&1.archived == nil))

  @doc "Sessions moved to History, the most recently moved first."
  def history(ctx), do: ctx |> everything() |> Enum.filter(&(&1.archived != nil)) |> Enum.sort_by(& &1.archived, :desc)

  defp everything(ctx) do
    ctx.registry
    |> Registry.select([{{:"$1", :_, :"$2"}, [], [{{:"$1", :"$2"}}]}])
    |> Enum.filter(fn {_, v} -> is_map(v) end)
    |> Enum.sort_by(fn {_, v} -> v.order end, :desc)
    |> Enum.map(fn {id, v} -> Map.merge(Map.drop(v, [:order]), %{id: id}) end)
  end

  @impl true
  def format_status(status), do: Map.update(status, :state, nil, &hide_key/1)

  @doc false
  def hide_key(%{key: _} = ctx), do: %{ctx | key: "(hidden)"}
  def hide_key(%{ctx: ctx} = state), do: %{state | ctx: hide_key(ctx)}
  def hide_key(state), do: state

  @impl true
  def init(ctx) do
    for id <- Store.ids(ctx.store), do: find(ctx, id)
    {:ok, ctx}
  end

  @impl true
  def handle_call({:chat, body, waiter}, _from, ctx), do: {:reply, start(ctx, body, waiter), ctx}

  def handle_call({:move, where, thread}, _from, ctx) do
    moved =
      case find(ctx, thread) do
        nil -> {:error, @expired}
        pid -> if where == :archive, do: Session.archive(pid), else: Session.restore(pid)
      end

    if moved == :ok, do: evict(ctx, thread)
    {:reply, moved, ctx}
  end

  @impl true
  def handle_cast(:next, ctx) do
    # The one that has waited longest goes first.
    waiting = list(ctx) |> Enum.reverse() |> Enum.filter(&(&1.queued > 0 and not &1.held and &1.state != "working"))

    Enum.reduce(waiting, working(ctx), fn %{id: id} = x, working ->
      with true <- working < @max_jobs, pid when is_pid(pid) <- find(ctx, id) do
        case usable(ctx, x.provider, x.folder) do
          {:ok, path} -> if Session.start_next(pid, path) == :ok, do: working + 1, else: working
          {:error, message} -> Session.hold(pid, message); working
        end
      else
        _ -> working
      end
    end)

    {:noreply, ctx}
  end

  defp working(ctx), do: Enum.count(list(ctx), &(&1.state == "working"))

  # Whether an agent can start in this folder now: `{:ok, path or nil}` or `{:error, message}`.
  defp usable(ctx, provider, folder_id) do
    folder = folder_id && Enum.find(Store.folders(ctx.store), &(&1.id == folder_id))

    cond do
      provider not in TinyAxe.Providers.ids() or not Map.has_key?(ctx.agents, provider) ->
        {:error, "Chat with this agent isn’t available on this computer yet."}

      folder_id != nil and not is_binary(folder_id) ->
        {:error, "Update the Tiny Axe bridge on this computer."}

      folder_id != nil and folder == nil ->
        {:error, "This folder isn’t allowed on this computer anymore."}

      folder != nil and not File.dir?(folder.path) ->
        {:error, "This folder is missing on this computer."}

      true ->
        {:ok, folder && folder.path}
    end
  end

  defp start(ctx, body, waiter) do
    text = body["text"]
    thread = body["thread"]
    existing = if thread != nil, do: find(ctx, thread)
    info = existing && Session.info(existing)
    provider = (info && info.provider) || body["provider"] || "claude"
    # A session keeps the folder it was started in. It must still be allowed and still exist.
    folder_id = if info, do: Map.get(info, :folder), else: body["folder"]
    usable = usable(ctx, provider, folder_id)
    place = if waiter == nil, do: %{"next" => :next, "now" => :now}[body["queue"]]
    busy = info != nil and info.state == "working"
    # Behind the message being answered, those already waiting, or one that failed unseen.
    behind = info != nil and place == :next and (busy or info.queue != [] or Session.stuck?(info))

    cond do
      not is_binary(text) or String.trim(text) == "" or utf16_length(text) > TinyAxe.Protocol.max_prompt() ->
        {:error, "Check the length of your draft."}

      thread != nil and existing == nil ->
        {:error, @expired}

      busy and place == nil ->
        {:error, "This session is still working."}

      info && Map.get(info, :archived) != nil ->
        {:error, "This session is in History. Reopen it to keep going."}

      match?({:error, _}, usable) ->
        usable

      behind or busy ->
        queue(ctx, existing, String.trim(text), :next)

      working(ctx) >= @max_jobs and place != nil ->
        text = String.trim(text)
        queue(ctx, existing || create(ctx, provider, text, folder_id), text, :now)

      working(ctx) >= @max_jobs ->
        {:error, "This computer is already running #{@max_jobs} agents. Try again when one finishes."}

      true ->
        text = String.trim(text)
        pid = existing || create(ctx, provider, text, folder_id)
        {:ok, path} = usable

        case Session.start_job(pid, text, waiter, path) do
          :ok -> {:started, Map.get(info || %{}, :id) || Session.info(pid).id}
          error -> error
        end
    end
  end

  defp queue(ctx, pid, text, place) do
    with :ok <- Session.enqueue(pid, text, place) do
      # The agent may have finished since this looked.
      next(ctx)
      {:queued, Session.info(pid).id}
    end
  end

  defp create(ctx, provider, text, folder) do
    id = uuid()
    title = text |> String.split(~r/\s+/u, trim: true) |> Enum.join(" ") |> String.slice(0, 80)

    Store.put(ctx.store, %{id: id, provider: provider, cli: nil, title: title, updated: now(),
      state: "idle", pending: nil, error: nil, folder: folder, created: now(), archived: nil})

    pid = find(ctx, id)
    evict(ctx, id)
    pid
  end

  # Over the cap, the sessions idle the longest move to History (never one that is working or has
  # a message about to be sent), and past History's own cap the ones moved there longest ago are
  # deleted. `keep` is the session this is making room for.
  defp evict(ctx, keep) do
    open = list(ctx)
    idle = open |> Enum.reverse() |> Enum.reject(&(&1.state == "working" or (&1.queued > 0 and not &1.held) or &1.id == keep))
    for %{id: id} <- Enum.take(idle, max(length(open) - @max_sessions, 0)), pid = find(ctx, id), do: Session.archive(pid)

    past = history(ctx)
    old = past |> Enum.reverse() |> Enum.reject(&(&1.id == keep))
    for %{id: id} <- Enum.take(old, max(length(past) - @max_history, 0)), pid = find(ctx, id), do: Session.delete(pid)
  end

  defp utf16_length(text), do: byte_size(:unicode.characters_to_binary(text, :utf8, :utf16)) |> div(2)

  defp uuid do
    <<a::48, _::4, b::12, _::2, c::62>> = :crypto.strong_rand_bytes(16)
    <<a::48, 4::4, b::12, 2::2, c::62>> |> Base.encode16(case: :lower) |> format_uuid()
  end

  defp format_uuid(<<a::binary-8, b::binary-4, c::binary-4, d::binary-4, e::binary-12>>),
    do: Enum.join([a, b, c, d, e], "-")

  defp now, do: System.system_time(:millisecond)
end
