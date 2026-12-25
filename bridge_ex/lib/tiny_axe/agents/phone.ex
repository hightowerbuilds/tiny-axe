defmodule TinyAxe.Agents.Phone do
  @moduledoc """
  What each agent is told about where its reply is read, so it can hand over things to copy
  and links to open. Claude gets it as an addition to its system prompt. Codex and Antigravity
  have no such option in chat, so theirs goes above the first message of a conversation.
  """

  @note "Your reply is read on a phone, in the Tiny Axe app. When you give the user something to copy, " <>
          "put it alone in its own fenced code block: every block has a copy button. For ordinary text to " <>
          "copy, such as a message or an address, label the fence `copy` so its lines wrap. Give web links " <>
          "as full https:// addresses or Markdown links: tapping one opens it in Chrome."

  def note, do: @note

  @doc "The prompt for a CLI: with the note when `cli` is nil (a new conversation), as it is otherwise."
  def first(prompt, nil), do: "(Note from the app, not the user: " <> @note <> ")\n\n" <> prompt
  def first(prompt, _cli), do: prompt
end
