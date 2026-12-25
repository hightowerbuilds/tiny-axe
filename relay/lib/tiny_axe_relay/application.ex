defmodule TinyAxeRelay.Application do
  @moduledoc """
  Starts the relay when `RELAY_PORT` is set, as it is when hosted. `RELAY_ALLOW` can list the only
  mailboxes that may connect, separated by commas.
  """
  use Application

  @impl true
  def start(_type, _args) do
    children =
      case System.get_env("RELAY_PORT") do
        nil -> []
        port ->
          fly = System.get_env("FLY_APP_NAME") != nil
          allow = with text when is_binary(text) <- System.get_env("RELAY_ALLOW"), do: String.split(text, ",", trim: true)
          ip = if fly, do: {0, 0, 0, 0, 0, 0, 0, 0}, else: {127, 0, 0, 1}
          [{TinyAxeRelay, port: String.to_integer(port), ip: ip, proxied: fly, allow: allow}]
      end

    Supervisor.start_link(children, strategy: :one_for_one)
  end
end
