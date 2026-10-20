defmodule TinyAxe.Remote.Api do
  @moduledoc """
  The remote chat's edge functions on Supabase (this repository's
  `web/supabase/functions/ta-remote-*`), each a JSON POST with
  `Authorization: Bearer …`: tiny-axe's site key for `token/3`, the session
  it gives for the rest. Errors never carry the key or the session.
  """

  @type result :: {:ok, map()} | {:error, String.t()}

  @doc "The site key → a session of its owner: `access_token`, `expires_at`, `topic`, `apikey`."
  @spec token(String.t(), String.t(), String.t() | nil) :: result()
  def token(base, key, previous \\ nil),
    do: post(base, "ta-remote-token", key, if(previous, do: %{previous: previous}, else: %{}))

  @doc "The messages tiny-axe hasn't finished, oldest first."
  @spec pending(String.t(), String.t()) :: result()
  def pending(base, session), do: post(base, "ta-remote-pending", session, %{})

  @doc "Where a message stands (`working`, `answered`, `failed`), with the reply if there is one."
  @spec reply(String.t(), String.t(), String.t(), String.t(), String.t() | nil) :: result()
  def reply(base, session, id, status, body \\ nil),
    do: post(base, "ta-remote-reply", session, %{id: id, status: status, body: body})

  @doc """
  Approvals on the Chat tab (`ta-remote-approval`), with tiny-axe's site
  key: `%{action: "open" | "get" | "close", …}` → `{:ok, %{"approval" => …}}`.
  """
  @spec approval(String.t(), String.t(), map()) :: result()
  def approval(base, key, params), do: post(base, "ta-remote-approval", key, params)

  @doc """
  Links to files sent with messages (`ta-remote-file`): `ids` → `{:ok,
  %{"files" => [%{"id", "name", "type", "size", "url"}]}}`, each url signed
  for an hour.
  """
  @spec files(String.t(), String.t(), [String.t()]) :: result()
  def files(base, session, ids), do: post(base, "ta-remote-file", session, %{ids: ids})

  @doc """
  A file's bytes, from a signed link; at most `max` of them. It stops
  downloading past `max`, whatever size the site said the file was.
  """
  @spec download(String.t(), pos_integer()) :: {:ok, binary()} | {:error, String.t()}
  def download(url, max) do
    case Req.get(url,
           retry: false,
           receive_timeout: 15_000,
           decode_body: false,
           into: &capped(&1, &2, max)
         ) do
      {:ok, %{status: 200} = resp} ->
        if Req.Response.get_private(resp, :size, 0) > max,
          do: {:error, "too big"},
          else: {:ok, resp |> Req.Response.get_private(:body, []) |> IO.iodata_to_binary()}

      {:ok, %{status: status}} ->
        {:error, "#{status}"}

      {:error, exception} ->
        {:error, Exception.message(exception)}
    end
  end

  defp capped({:data, data}, {req, resp}, max) do
    size = Req.Response.get_private(resp, :size, 0) + byte_size(data)

    resp =
      resp
      |> Req.Response.put_private(:body, [Req.Response.get_private(resp, :body, []) | data])
      |> Req.Response.put_private(:size, size)

    if size > max, do: {:halt, {req, resp}}, else: {:cont, {req, resp}}
  end

  defp post(base, function, bearer, body) do
    case Req.post("#{base}/functions/v1/#{function}",
           json: body,
           headers: [{"authorization", "Bearer " <> bearer}],
           retry: false,
           receive_timeout: 15_000
         ) do
      {:ok, %{status: 200, body: %{} = body}} ->
        {:ok, body}

      {:ok, %{status: status, body: %{"error" => error}}} ->
        {:error, "#{function}: #{status} #{error}"}

      {:ok, %{status: status}} ->
        {:error, "#{function}: #{status}"}

      {:error, exception} ->
        {:error, "#{function}: #{Exception.message(exception)}"}
    end
  end
end
