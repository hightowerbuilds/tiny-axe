defmodule TinyAxe.Agent do
  @moduledoc """
  An agent answers one prompt. It runs inside a supervised task owned by the session, so a
  crash or a stop never reaches the rest of the bridge.

  `run/4` gets the prompt, the agent CLI's own session id to resume (or nil), the session
  process, which it tells about any OS process it starts so a stop can end it, and options:
  `folder` is the project folder the session works in, or nil for plain chat, and `full` is true
  when agents have full access there: every tool, without asking.
  Agents are modules with `run/4` or, in tests, functions of three or four arguments.
  """

  @callback run(prompt :: String.t(), cli :: String.t() | nil, session :: pid, opts :: map) ::
              {:ok, text :: String.t(), cli :: String.t()} | {:error, term}

  def run(agent, prompt, cli, session, _opts) when is_function(agent, 3), do: agent.(prompt, cli, session)
  def run(agent, prompt, cli, session, opts) when is_function(agent, 4), do: agent.(prompt, cli, session, opts)
  def run(agent, prompt, cli, session, opts) when is_atom(agent), do: agent.run(prompt, cli, session, opts)
end
