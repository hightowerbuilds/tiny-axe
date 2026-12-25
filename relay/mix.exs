defmodule TinyAxeRelay.MixProject do
  use Mix.Project

  def project do
    [app: :tiny_axe_relay, version: "0.1.0", elixir: "~> 1.19", start_permanent: Mix.env() == :prod, deps: deps()]
  end

  def application, do: [extra_applications: [:logger, :crypto] ++ if(Mix.env() == :test, do: [:inets], else: []), mod: {TinyAxeRelay.Application, []}]

  defp deps, do: [{:bandit, "~> 1.16"}]
end
