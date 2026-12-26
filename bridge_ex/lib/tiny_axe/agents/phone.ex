defmodule TinyAxe.Agents.Phone do
  @moduledoc """
  What each agent is told about where its reply is read, so it can hand over things to copy
  and links to open. Claude gets it as an addition to its system prompt. Codex and Antigravity
  have no such option in chat, so theirs goes above the first chat message and each project prompt.
  """

  @note "Your reply is read on a phone, in the Tiny Axe app. When you give the user something to copy, " <>
          "put it alone in its own fenced code block: every block has a copy button. For ordinary text to " <>
          "copy, such as a message or an address, label the fence `copy` so its lines wrap. Give web links " <>
          "as full https:// addresses or Markdown links: tapping one opens it in Chrome. When explaining code you read in the session’s project, " <>
          "use a fence labelled `explain`. Inside it put the project-relative file path on the first line, " <>
          "a one-line explanation of why the code matters on the second, then a blank line and a short " <>
          "verbatim excerpt of complete source lines with their original indentation. Use enough lines " <>
          "for a unique match. For hypothetical code use an ordinary language fence."

  def note, do: @note

  def with_note(prompt), do: "(Note from the app, not the user: " <> @note <> ")\n\n" <> prompt

  @doc "The prompt for a CLI: with the note when `cli` is nil (a new conversation), as it is otherwise."
  def first(prompt, nil), do: with_note(prompt)
  def first(prompt, _cli), do: prompt
end
