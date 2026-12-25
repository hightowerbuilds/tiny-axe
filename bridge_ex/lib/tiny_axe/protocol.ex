defmodule TinyAxe.Protocol do
  @moduledoc """
  The phone's wire format, byte for byte the same as `src/protocol.ts`.

  A packet is JSON sealed with NaCl secretbox (XSalsa20-Poly1305, as in TweetNaCl) under the
  computer's 32-byte key. On the wire it is the 24-byte nonce in lowercase hex followed by the
  box in lowercase hex. Every message gets a fresh random nonce, and a reply carries the nonce
  of the request it answers.
  """

  @max_prompt 12_000
  @skew_ms 90_000

  def max_prompt, do: @max_prompt
  def skew_ms, do: @skew_ms

  @doc "Seals a packet (a map) for the wire."
  def seal(packet, key_hex, nonce \\ :crypto.strong_rand_bytes(24)) do
    key = Base.decode16!(key_hex, case: :lower)
    box = TinyAxe.Secretbox.seal(JSON.encode!(packet), nonce, key)
    Base.encode16(nonce, case: :lower) <> Base.encode16(box, case: :lower)
  end

  @doc "Opens a wire string. Returns `{:ok, nonce_hex, packet}` or `:error`, never raises."
  def open(wire, key_hex) when is_binary(wire) and is_binary(key_hex) do
    with <<nonce_hex::binary-size(48), box_hex::binary>> <- wire,
         {:ok, nonce} <- Base.decode16(nonce_hex, case: :lower),
         {:ok, box} when byte_size(box) >= 16 <- Base.decode16(box_hex, case: :lower),
         {:ok, key} when byte_size(key) == 32 <- Base.decode16(key_hex, case: :lower),
         data when is_binary(data) <- TinyAxe.Secretbox.open(box, nonce, key),
         {:ok, packet} when is_map(packet) <- JSON.decode(data) do
      {:ok, nonce_hex, packet}
    else
      _ -> :error
    end
  end

  def open(_, _), do: :error

  @doc "Private IPv4 hosts the phone may connect to: 10/8, 172.16/12, 192.168/16, Tailscale's 100.64/10 and loopback."
  def local_address?(host) when is_binary(host) do
    octets = String.split(host, ".")

    with 4 <- length(octets),
         true <- Enum.all?(octets, &Regex.match?(~r/^(0|[1-9]\d{0,2})$/, &1)),
         [a, b, _, _] = nums <- Enum.map(octets, &String.to_integer/1),
         true <- Enum.all?(nums, &(&1 < 256)) do
      a == 10 or (a == 192 and b == 168) or (a == 172 and b in 16..31) or
        (a == 100 and b in 64..127) or host == "127.0.0.1"
    else
      _ -> false
    end
  end

  def local_address?(_), do: false
end
