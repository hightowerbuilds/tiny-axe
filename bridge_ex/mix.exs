defmodule TinyAxe.MixProject do
  use Mix.Project

  def project do
    [
      app: :tiny_axe,
      version: "0.1.0",
      elixir: "~> 1.19",
      start_permanent: Mix.env() == :prod,
      deps: deps()
    ]
  end

  # Bridges are started by `mix tiny_axe.bridge` or by the tests, not when the app boots.
  def application do
    [extra_applications: [:logger, :crypto, :inets]]
  end

  defp deps do
    [
      {:bandit, "~> 1.16"},
      {:exqlite, "~> 0.44"},
      {:eqrcode, "~> 0.3"},
      {:mint_web_socket, "~> 1.0"},
      # The real relay, for the tests that go through it.
      {:tiny_axe_relay, path: "../relay", only: :test}
    ]
  end
end
