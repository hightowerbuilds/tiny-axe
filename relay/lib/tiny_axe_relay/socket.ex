defmodule TinyAxeRelay.Socket do
  @moduledoc """
  One connected bridge. A phone's message goes out as `<number> <sealed message>` and comes
  back as `<number> <status> <sealed answer>`, in any order.
  """
  @behaviour WebSock

  @doc "Hands a message to the bridge and waits for `{status, answer}`."
  def ask(socket, wire, wait) do
    ref = Process.monitor(socket)
    send(socket, {:ask, self(), ref, wire})

    receive do
      {^ref, status, answer} -> Process.demonitor(ref, [:flush]); {status, answer}
      {:DOWN, ^ref, _, _, _} -> {503, ""}
    after
      wait ->
        Process.demonitor(ref, [:flush])
        send(socket, {:gave_up, ref})
        {504, ""}
    end
  end

  @impl true
  def init({ctx, box}), do: {:ok, claim(%{ctx: ctx, box: box, next: 1, waiting: %{}})}

  # A bridge that lost its network connects again before its old connection is known to be dead.
  # Only that bridge has the token, so the new connection wins.
  defp claim(s) do
    case Registry.register(s.ctx.boxes, s.box, nil) do
      {:ok, _} ->
        s

      {:error, {:already_registered, old}} ->
        ref = Process.monitor(old)
        send(old, {:replaced, self(), ref})

        receive do
          {:given_up, ^ref} -> :ok
          {:DOWN, ^ref, _, _, _} -> :ok
        after
          2_000 -> Process.exit(old, :kill); Process.sleep(10)
        end

        Process.demonitor(ref, [:flush])
        claim(s)
    end
  end

  @impl true
  def handle_info({:ask, from, ref, _}, s) when map_size(s.waiting) >= s.ctx.limits.waiting, do: (send(from, {ref, 429, ""}); {:ok, s})

  def handle_info({:ask, from, ref, wire}, s),
    do: {:push, {:text, "#{s.next} #{wire}"}, %{s | next: s.next + 1, waiting: Map.put(s.waiting, s.next, {from, ref})}}

  def handle_info({:gave_up, ref}, s), do: {:ok, %{s | waiting: Map.reject(s.waiting, fn {_, {_, r}} -> r == ref end)}}

  # It gives up its place first: closing a dead connection can take a while.
  def handle_info({:replaced, by, ref}, s) do
    Registry.unregister(s.ctx.boxes, s.box)
    send(by, {:given_up, ref})
    {:stop, :normal, s}
  end

  def handle_info(_, s), do: {:ok, s}

  @impl true
  def handle_in({text, [opcode: :text]}, s) do
    with [n, status, answer] <- String.split(text, " ", parts: 3),
         {n, ""} <- Integer.parse(n), {status, ""} when status in 200..599 <- Integer.parse(status) do
      {asked, waiting} = Map.pop(s.waiting, n)
      with {from, ref} <- asked, do: send(from, {ref, status, answer})
      {:ok, %{s | waiting: waiting}}
    else
      _ -> {:stop, :normal, s}
    end
  end

  def handle_in(_, s), do: {:stop, :normal, s}
end
