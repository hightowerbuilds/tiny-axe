defmodule Mix.Tasks.TinyAxe.Tui do
  @shortdoc "The Tiny Axe terminal app (start it with bin/tiny-axe-tui)"
  @moduledoc "Runs `TinyAxe.TUI`. `bin/tiny-axe-tui` puts the terminal in raw mode first."
  use Mix.Task

  @impl true
  def run(_args) do
    Mix.Task.run("app.start")
    TinyAxe.TUI.main()
  end
end
