defmodule Mix.Tasks.TinyAxe.Bridge do
  @shortdoc "Runs the Tiny Axe bridge on this computer"
  @moduledoc "Runs the bridge. See `TinyAxe.CLI` for flags and settings."
  use Mix.Task

  @impl true
  def run(args) do
    Mix.Task.run("app.start")
    TinyAxe.CLI.main(args)
  end
end
