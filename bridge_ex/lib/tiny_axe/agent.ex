defmodule TinyAxe.Agent do
  @moduledoc """
  An agent answers one prompt. It runs inside a supervised task owned by the session, so a
  crash or a stop never reaches the rest of the bridge.

  `run/3` gets the prompt, the agent CLI's own session id to resume (or nil), and the session
  process, which it tells about any OS process it starts so a stop can end it.
  Agents are modules with `run/3` or, in tests, three-argument functions.
  """

  @callback run(prompt :: String.t(), cli :: String.t() | nil, session :: pid) ::
              {:ok, text :: String.t(), cli :: String.t()} | {:error, term}

  def run(agent, prompt, cli, session) when is_function(agent, 3), do: agent.(prompt, cli, session)
  def run(agent, prompt, cli, session) when is_atom(agent), do: agent.run(prompt, cli, session)
end
