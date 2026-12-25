defmodule TinyAxe.Client do
  @moduledoc """
  Talks to a running bridge the way a phone does, with the key saved on this computer. The
  terminal app uses it, so it works the same whether it started the bridge or found one.
  """
  alias TinyAxe.Protocol

  @doc "Sends one request. Returns `{:ok, reply}` or `{:error, message}`."
  def request(%{address: ip, port: port, key: key}, body, timeout \\ 5_000) do
    body = Map.put(body, :from, "computer")
    wire = Protocol.seal(%{type: "request", time: System.system_time(:millisecond), body: body}, key)
    url = ~c"http://#{ip}:#{port}/v1/chat"

    case :httpc.request(:post, {url, [], ~c"text/plain", wire}, [timeout: timeout, connect_timeout: 2_000], body_format: :binary) do
      {:ok, {{_, 200, _}, _, reply}} ->
        nonce = binary_part(wire, 0, 48)

        case Protocol.open(reply, key) do
          {:ok, _, %{"requestId" => ^nonce, "body" => %{"kind" => "error", "message" => message}}} -> {:error, message}
          {:ok, _, %{"requestId" => ^nonce, "body" => body}} -> {:ok, body}
          _ -> {:error, "Something else is answering on #{ip}:#{port}."}
        end

      {:ok, {{_, 401, _}, _, _}} -> {:error, "The running bridge uses a different code. Restart it."}
      {:ok, {{_, status, _}, _, _}} -> {:error, "The bridge answered with an error (#{status})."}
      _ -> {:error, :down}
    end
  end
end
