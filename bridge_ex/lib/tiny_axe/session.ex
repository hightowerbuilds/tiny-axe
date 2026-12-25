defmodule TinyAxe.Session do
  @moduledoc """
  One process per chat session. It owns the session's state, runs its agent in a supervised
  task and writes every change to the store, so a crash here restarts just this session from
  disk and never touches the others or the bridge.

  Its registry entry carries the summary the session list shows, so listing never has to wait
  on a busy session.
  """
  use GenServer, restart: :transient
  alias TinyAxe.Store

  @failed "The agent could not answer. Check it on this computer before retrying."
  @interrupted "The bridge stopped while this agent was working. Send your message again."
  @max_turns 200

  def failed, do: @failed

  def start_link({ctx, id}), do: GenServer.start_link(__MODULE__, {ctx, id}, name: via(ctx, id))

  def via(ctx, id), do: {:via, Registry, {ctx.registry, id}}

  def info(pid), do: GenServer.call(pid, :info)
  def view(pid), do: GenServer.call(pid, :view)
  def start_job(pid, text, waiter), do: GenServer.call(pid, {:start, text, waiter})
  def stop_job(pid), do: GenServer.call(pid, :stop)
  def delete(pid), do: GenServer.call(pid, :delete)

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
            do: %{session | state: "failed", pending: nil, error: @interrupted},
            else: session

        s = %{ctx: ctx, session: session, job: nil}
        if session.error == @interrupted, do: persist(s)
        publish(s)
        {:ok, s}
    end
  end

  @impl true
  def handle_call(:info, _from, s), do: {:reply, s.session, s}

  # Looking at a finished session is what clears it from "done" and "needs you".
  # The reply written so far rides along while the agent works. It is kept in memory only:
  # the saved turn is the finished answer.
  def handle_call(:view, _from, s) do
    shown = Map.put(s.session, :partial, s.job && s.job.partial)

    s =
      if shown.state in ["done", "failed"],
        do: change(s, %{state: "idle", error: nil}),
        else: s

    {:reply, shown, s}
  end

  def handle_call({:start, _text, _waiter}, _from, %{job: job} = s) when job != nil,
    do: {:reply, {:error, "This session is still working."}, s}

  def handle_call({:start, text, waiter}, _from, s) do
    me = self()
    %{agents: agents, tasks: tasks} = s.ctx
    agent = Map.fetch!(agents, s.session.provider)
    cli = s.session.cli
    task = Task.Supervisor.async_nolink(tasks, fn -> TinyAxe.Agent.run(agent, text, cli, me) end)
    s = %{s | job: %{task: task, os_pid: nil, text: text, waiter: waiter, partial: nil}}
    {:reply, :ok, change(s, %{state: "working", pending: text, error: nil, updated: now()})}
  end

  def handle_call(:stop, _from, %{job: nil} = s), do: {:reply, :ok, s}

  def handle_call(:stop, _from, s) do
    case s |> end_job() |> finish(:stopped) do
      {:stop, reason, s} -> {:stop, reason, :ok, s}
      {:noreply, s} -> {:reply, :ok, s}
    end
  end

  def handle_call(:delete, _from, s) do
    s = end_job(s)
    Store.delete(s.ctx.store, s.session.id)
    {:stop, :normal, :ok, s}
  end

  @impl true
  def handle_info({:agent_os_pid, pid, os_pid}, %{job: %{task: %{pid: pid}} = job} = s),
    do: {:noreply, %{s | job: %{job | os_pid: os_pid}}}

  def handle_info({:agent_partial, pid, text}, %{job: %{task: %{pid: pid}} = job} = s) when is_binary(text),
    do: {:noreply, %{s | job: %{job | partial: text}}}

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

  # Records how a job ended, tells a phone that was waiting on it, and returns the GenServer result.
  defp finish(%{job: job} = s, result) do
    s = %{s | job: nil}
    waited = job.waiter != nil

    cond do
      match?({:ok, _, _}, result) ->
        {:ok, text, cli} = result
        turn = %{prompt: job.text, answer: text}
        Store.add_turn(s.ctx.store, s.session.id, turn)
        # A phone that waited for the answer has already seen it, so it isn't left "done".
        s = change(s, %{cli: cli, turns: Enum.take(s.session.turns ++ [turn], -@max_turns),
          state: if(waited, do: "idle", else: "done"), pending: nil, updated: now()})
        notify(job, s, result)
        {:noreply, s}

      # An older phone that waited and never got an answer doesn't keep an empty session around.
      waited and s.session.turns == [] ->
        Store.delete(s.ctx.store, s.session.id)
        Registry.unregister(s.ctx.registry, s.session.id)
        notify(job, s, result)
        {:stop, :normal, s}

      true ->
        failed = result == :failed and not waited
        s = change(s, %{state: if(failed, do: "failed", else: "idle"), pending: nil,
          error: if(failed, do: @failed), updated: now()})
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

  defp change(s, fields) do
    s = %{s | session: Map.merge(s.session, fields)}
    persist(s)
    publish(s)
    s
  end

  defp persist(s), do: Store.put(s.ctx.store, s.session)

  defp publish(s) do
    x = s.session

    Registry.update_value(s.ctx.registry, x.id, fn _ ->
      # `order` breaks ties between changes in the same millisecond.
      %{title: x.title, provider: x.provider, updated: x.updated, turns: length(x.turns), state: x.state,
        order: {x.updated, System.unique_integer([:monotonic])}}
    end)
  end

  defp now, do: System.system_time(:millisecond)
end
