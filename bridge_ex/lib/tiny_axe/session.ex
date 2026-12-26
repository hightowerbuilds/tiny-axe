defmodule TinyAxe.Session do
  @moduledoc """
  One process per chat session. It owns the session's state, runs its agent in a supervised
  task and writes every change to the store, so a crash here restarts just this session from
  disk and never touches the others or the bridge.

  Its registry entry carries the summary the session list shows, so listing never has to wait
  on a busy session.

  Messages sent while the agent works wait in `queue`, and `TinyAxe.Sessions` starts the next one
  when this session and the computer have room. After a failure, a stop or a restart the queue is
  `held`: what is left was written expecting the message before it to work out, so it waits for you.
  """
  use GenServer, restart: :transient
  alias TinyAxe.Store

  @failed "The agent could not answer. Check it on this computer before retrying."
  @interrupted "The bridge stopped while this agent was working. Send your message again."
  @unsaved "The agent finished, but its answer couldn’t be saved on this computer. Check its work before sending this again."
  @max_turns 200
  @max_queue 10

  def failed, do: @failed

  def start_link({ctx, id}), do: GenServer.start_link(__MODULE__, {ctx, id}, name: via(ctx, id))

  def via(ctx, id), do: {:via, Registry, {ctx.registry, id}}

  def info(pid), do: GenServer.call(pid, :info)
  @doc "Shows a session and counts as having looked at it, for phones too old to say so with `seen`."
  def view(pid), do: GenServer.call(pid, :view)
  @doc "The same as `view`, changing nothing, so asking twice is safe."
  def peek(pid), do: GenServer.call(pid, :peek)
  @doc "Someone saw how the session ended at `updated`. Anything newer than that stays unseen."
  def seen(pid, updated), do: GenServer.call(pid, {:seen, updated})
  def start_job(pid, text, waiter, folder \\ nil), do: GenServer.call(pid, {:start, text, waiter, folder})
  @doc """
  Adds a message to the queue. `:next` puts it after everything there and leaves a held queue
  held; `:now` puts it first and lets the queue go. Returns `:ok` or `{:error, message}`.
  """
  def enqueue(pid, text, place), do: GenServer.call(pid, {:enqueue, text, place})
  @doc "Whether the last message failed and is still waiting to be dealt with."
  def stuck?(x), do: x.state == "failed" or (x.state == "idle" and x.unsent != nil)
  @doc "Starts the first message in the queue. Returns `:ok` or `:none`."
  def start_next(pid, folder), do: GenServer.call(pid, {:start_next, folder})
  @doc "Takes a message out of the queue. Returns `{:ok, text}`, or `:gone` when it was already sent or removed."
  def unqueue(pid, id), do: GenServer.call(pid, {:unqueue, id})
  @doc "Lets a held queue go on."
  def resume(pid), do: GenServer.call(pid, :resume)
  @doc "Holds the queue because its next message can't be sent, and says why."
  def hold(pid, message), do: GenServer.call(pid, {:hold, message})
  @doc "Answers the agent's waiting tool call. Returns `:ok` or `{:error, message}`."
  def answer(pid, call, allow), do: GenServer.call(pid, {:answer, call, allow})
  def stop_job(pid), do: GenServer.call(pid, :stop)
  def delete(pid), do: GenServer.call(pid, :delete)
  @doc "Moves the session to History, or back. Go through `Sessions.move`, which keeps both within their limits."
  def archive(pid), do: GenServer.call(pid, :archive)
  def restore(pid), do: GenServer.call(pid, :restore)
  def rename(pid, title), do: GenServer.call(pid, {:rename, title})

  # A crash report prints the state; the bridge's key stays out of it.
  @impl true
  def format_status(status), do: Map.update(status, :state, nil, &TinyAxe.Sessions.hide_key/1)

  @impl true
  def init({ctx, id}) do
    Process.flag(:trap_exit, true)

    case Store.load(ctx.store, id) do
      nil ->
        :ignore

      session ->
        # A session that was working when the bridge (or this process) went down has lost its
        # agent. Say so plainly instead of showing it working forever.
        session =
          if session.state == "working",
            do: %{session | state: "failed", pending: nil, unsent: session.pending, error: @interrupted},
            else: session

        # Nothing starts by itself after a restart.
        session = Map.put(session, :held, session.queue != [])
        s = %{ctx: ctx, session: session, job: nil}
        if session.error == @interrupted do
          persist(s)
          # Its agent's place is free again.
          TinyAxe.Sessions.next(ctx)
        end

        publish(s)
        {:ok, s}
    end
  end

  @impl true
  def handle_call(:info, _from, s), do: {:reply, s.session, s}

  # The reply written so far rides along while the agent works. It is kept in memory only:
  # the saved turn is the finished answer.
  def handle_call(:view, _from, s) do
    shown = shown(s)

    {:reply, shown, looked(s)}
  end

  def handle_call(:peek, _from, s), do: {:reply, shown(s), s}

  def handle_call({:seen, updated}, _from, s),
    do: {:reply, :ok, if(s.session.updated == updated, do: looked(s), else: s)}

  def handle_call({:start, _text, _waiter, _folder}, _from, %{job: job} = s) when job != nil,
    do: {:reply, {:error, "This session is still working."}, s}

  def handle_call({:start, text, waiter, folder}, _from, s),
    do: {:reply, :ok, begin(s, text, waiter, folder, %{unsent: nil})}

  def handle_call({:start_next, folder}, _from, %{job: nil, session: %{queue: [next | rest], held: false}} = s),
    do: {:reply, :ok, begin(s, next.text, nil, folder, %{queue: rest})}

  def handle_call({:start_next, _folder}, _from, s), do: {:reply, :none, s}

  def handle_call({:enqueue, _text, _place}, _from, %{session: %{queue: queue}} = s) when length(queue) >= @max_queue,
    do: {:reply, {:error, "#{@max_queue} messages are already waiting. Remove one, or send this later."}, s}

  # The phone thought the agent was still working. If it failed in the meantime this waits as well.
  def handle_call({:enqueue, text, :next}, _from, %{session: x} = s) do
    held = s.job == nil and (x.held or stuck?(x))
    {:reply, :ok, change(s, %{queue: x.queue ++ [%{id: name(), text: text}], held: held})}
  end

  def handle_call({:enqueue, text, :now}, _from, %{session: x} = s),
    do: {:reply, :ok, change(s, %{queue: [%{id: name(), text: text} | x.queue], held: false, state: calm(x.state), unsent: nil, error: nil})}

  def handle_call({:unqueue, id}, _from, %{session: x} = s) do
    case Enum.split_with(x.queue, &(&1.id == id)) do
      {[found], rest} -> {:reply, {:ok, found.text}, change(s, %{queue: rest, held: x.held and rest != []})}
      _ -> {:reply, :gone, s}
    end
  end

  def handle_call(:resume, _from, s),
    do: {:reply, :ok, change(s, %{held: false, state: calm(s.session.state), error: nil})}

  def handle_call({:hold, message}, _from, s),
    do: {:reply, :ok, change(s, %{held: true, state: "failed", error: message, updated: now()})}

  def handle_call({:answer, call, allow}, _from, s) do
    case s.job && Enum.find(s.job.approvals, &(&1.id == call)) do
      nil ->
        {:reply, {:error, "That request was already answered."}, s}

      request ->
        send(request.reply, {:approval_answer, request.id, allow == true, if(allow != true, do: "Denied on the phone.")})

        Store.audit(s.ctx.store, %{session: s.session.id, folder: s.job.folder, tool: request.tool,
          summary: request.summary, allowed: allow == true})

        s = %{s | job: %{s.job | approvals: List.delete(s.job.approvals, request)}}
        publish(s)
        {:reply, :ok, s}
    end
  end

  def handle_call(:stop, _from, %{job: nil} = s), do: {:reply, :ok, s}

  def handle_call(:stop, _from, s) do
    case s |> end_job() |> finish(:stopped) do
      {:stop, reason, s} -> {:stop, reason, :ok, s}
      {:noreply, s} -> {:reply, :ok, s}
    end
  end

  def handle_call(:archive, _from, %{job: job} = s) when job != nil,
    do: {:reply, {:error, "Stop the agent before moving this session to History."}, s}

  def handle_call(:archive, _from, s) do
    {:reply, :ok, change(s, %{archived: now(), state: calm(s.session.state), error: nil, held: s.session.queue != []})}
  end

  def handle_call(:restore, _from, s), do: {:reply, :ok, change(s, %{archived: nil, updated: now()})}

  def handle_call({:rename, title}, _from, s), do: {:reply, :ok, change(s, %{title: title})}

  def handle_call(:delete, _from, s) do
    s = end_job(s)
    Store.delete(s.ctx.store, s.session.id)
    TinyAxe.Sessions.next(s.ctx)
    {:stop, :normal, :ok, s}
  end

  @impl true
  def handle_info({:agent_os_pid, pid, os_pid}, %{job: %{task: %{pid: pid}} = job} = s),
    do: {:noreply, %{s | job: %{job | os_pid: os_pid}}}

  def handle_info({:agent_partial, pid, text}, %{job: %{task: %{pid: pid}} = job} = s) when is_binary(text) do
    # Phones fetch only what was added since they last asked. A reply that starts over gets a new
    # name, so they start over too.
    writing = if job.writing && String.starts_with?(text, job.partial), do: job.writing, else: name()
    {:noreply, %{s | job: %{job | partial: text, writing: writing}}}
  end

  # Something the agent is doing, for the list the phone shows while it works (the last 40).
  def handle_info({:agent_step, pid, tool, input}, %{job: %{task: %{pid: pid}} = job} = s) do
    line = TinyAxe.Agents.Approvals.step(tool, input, job.folder)
    {:noreply, %{s | job: %{job | steps: Enum.take(job.steps ++ [line], -40)}}}
  end

  # Something an agent with full access did without asking.
  def handle_info({:agent_did, pid, tool, input}, %{job: %{task: %{pid: pid}} = job} = s) do
    Store.audit(s.ctx.store, %{session: s.session.id, folder: job.folder, tool: tool,
      summary: TinyAxe.Agents.Approvals.describe(tool, input, job.folder).summary, allowed: true, auto: true})
    {:noreply, s}
  end

  # Nobody answered in time, so the Runner denied it.
  def handle_info({:agent_approval_closed, pid, id}, %{job: %{task: %{pid: pid}} = job} = s) do
    s = %{s | job: %{job | approvals: Enum.reject(job.approvals, &(&1.id == id))}}
    publish(s)
    {:noreply, s}
  end

  # The agent wants to use a tool and waits until the phone answers.
  def handle_info({:agent_approval, pid, request}, %{job: %{task: %{pid: pid}} = job} = s) do
    request = Map.merge(request, TinyAxe.Agents.Approvals.describe(request.tool, request.input, job.folder))

    if full_access?(s) do
      # Agents have full access to this folder; the call is still logged.
      send(request.reply, {:approval_answer, request.id, true, nil})
      Store.audit(s.ctx.store, %{session: s.session.id, folder: job.folder, tool: request.tool,
        summary: request.summary, allowed: true, auto: true})
      {:noreply, s}
    else
      s = %{s | job: %{job | approvals: job.approvals ++ [request]}}
      publish(s)
      {:noreply, s}
    end
  end

  def handle_info({ref, result}, %{job: %{task: %{ref: ref}}} = s) do
    Process.demonitor(ref, [:flush])

    case result do
      {:ok, text, cli} when is_binary(text) and is_binary(cli) -> finish(s, {:ok, text, cli})
      _ -> finish(s, :failed)
    end
  end

  # The agent's task crashed. The session itself carries on.
  def handle_info({:DOWN, ref, :process, _, _}, %{job: %{task: %{ref: ref}}} = s),
    do: finish(s, :failed)

  def handle_info(_late, s), do: {:noreply, s}

  @impl true
  def terminate(_reason, s), do: end_job(s)

  defp begin(s, text, waiter, folder, fields) do
    me = self()
    %{agents: agents, tasks: tasks} = s.ctx
    agent = Map.fetch!(agents, s.session.provider)
    cli = s.session.cli
    opts = %{folder: folder, full: folder != nil and full_access?(s)}
    task = Task.Supervisor.async_nolink(tasks, fn -> TinyAxe.Agent.run(agent, text, cli, me, opts) end)
    s = %{s | job: %{task: task, os_pid: nil, text: text, waiter: waiter, partial: nil, writing: nil, folder: folder, approvals: [], steps: []}}
    change(s, Map.merge(%{state: "working", pending: text, held: false, error: nil, updated: now()}, fields))
  end

  # Records how a job ended, and lets the next waiting message in this or another session start.
  defp finish(s, result) do
    ended = ended(s, result)
    TinyAxe.Sessions.next(s.ctx)
    ended
  end

  # Tells a phone that was waiting on the job, and returns the GenServer result.
  defp ended(%{job: job} = s, result) do
    s = %{s | job: nil}
    waited = job.waiter != nil

    cond do
      match?({:ok, _, _}, result) ->
        {:ok, text, cli} = result
        source_lines = TinyAxe.Excerpts.source_lines(text, job.folder)
        turn = %{prompt: job.text, answer: text}
        turn = if map_size(source_lines) > 0, do: Map.put(turn, :sourceLines, source_lines), else: turn
        # A phone that waited for the answer has already seen it, so it isn't left "done".
        done = %{s.session | cli: cli, turns: Enum.take(s.session.turns ++ [turn], -@max_turns), last: s.session.last + 1,
          state: if(waited, do: "idle", else: "done"), pending: nil, updated: now()}

        # Nobody hears it is finished before the answer and everything that goes with it are saved.
        s =
          case Store.finish(s.ctx.store, done, turn) do
            :ok -> publish(%{s | session: done})
            {:error, _} -> change(s, %{state: "failed", pending: nil, unsent: job.text, error: @unsaved, held: s.session.queue != [], updated: now()})
          end

        notify(job, s, result)
        {:noreply, s}

      # An older phone that waited and never got an answer doesn't keep an empty session around.
      waited and s.session.turns == [] and s.session.queue == [] ->
        Store.delete(s.ctx.store, s.session.id)
        Registry.unregister(s.ctx.registry, s.session.id)
        notify(job, s, result)
        {:stop, :normal, s}

      true ->
        failed = result == :failed and not waited
        s = change(s, %{state: if(failed, do: "failed", else: "idle"), pending: nil,
          unsent: if(failed, do: job.text), error: if(failed, do: @failed), held: s.session.queue != [], updated: now()})
        notify(job, s, result)
        {:noreply, s}
    end
  end

  defp notify(%{waiter: nil}, _s, _result), do: :ok
  defp notify(%{waiter: waiter}, s, result), do: send(waiter, {:tiny_axe_job, s.session.id, result})

  defp end_job(%{job: nil} = s), do: s

  defp end_job(%{job: job} = s) do
    if job.os_pid, do: System.cmd("kill", ["-TERM", Integer.to_string(job.os_pid)], stderr_to_stdout: true)
    Task.Supervisor.terminate_child(s.ctx.tasks, job.task.pid)
    Process.demonitor(job.task.ref, [:flush])
    s
  end

  defp full_access?(s) do
    folder = Enum.find(Store.folders(s.ctx.store), &(&1.id == Map.get(s.session, :folder)))
    folder != nil and folder.ask == false
  end

  defp change(s, fields) do
    s = %{s | session: Map.merge(s.session, fields)}
    persist(s)
    publish(s)
  end

  # Looking at a finished session is what clears it from "done" and "needs you". The message it
  # couldn't answer is kept until the next one is sent.
  defp looked(%{session: %{state: state}} = s) when state in ["done", "failed"], do: change(s, %{state: "idle", error: nil})
  defp looked(s), do: s

  defp calm(state), do: if(state in ["done", "failed"], do: "idle", else: state)

  defp persist(s), do: Store.put(s.ctx.store, s.session)

  defp publish(s) do
    x = s.session

    Registry.update_value(s.ctx.registry, x.id, fn _ ->
      # `order` breaks ties between changes in the same millisecond.
      %{title: x.title, provider: x.provider, updated: x.updated, turns: length(x.turns), state: x.state,
        folder: Map.get(x, :folder), waiting: s.job != nil and s.job.approvals != [],
        queued: length(x.queue), held: x.held,
        created: Map.get(x, :created) || x.updated, archived: Map.get(x, :archived),
        order: {x.updated, System.unique_integer([:monotonic])}}
    end)

    s
  end

  defp shown(s) do
    s.session
    |> Map.put(:partial, s.job && s.job.partial)
    |> Map.put(:writing, s.job && s.job.writing)
    |> Map.put(:approval, s.job && List.first(s.job.approvals) |> shown_approval())
    |> Map.put(:steps, (s.job && s.job.steps) || [])
  end

  defp shown_approval(nil), do: nil
  defp shown_approval(r), do: %{call: r.id, tool: r.tool, summary: r.summary, detail: r.detail}

  defp name, do: Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)
  defp now, do: System.system_time(:millisecond)
end
