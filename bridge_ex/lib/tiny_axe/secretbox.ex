defmodule TinyAxe.Secretbox do
  @moduledoc """
  NaCl `crypto_secretbox` (XSalsa20-Poly1305), the box TweetNaCl makes on the phone.

  The Salsa20 core follows the reference code word for word, using small-integer arithmetic so
  the BEAM never needs bignums. Poly1305, the constant-time tag check and the XOR come from
  Erlang's `:crypto`. The tests check every output against TweetNaCl itself.
  """
  import Bitwise

  @m 0xFFFFFFFF
  # "expand 32-byte k"
  @c0 0x61707865
  @c1 0x3320646E
  @c2 0x79622D32
  @c3 0x6B206574

  @doc "Seals `msg` under a 32-byte key and 24-byte nonce. Returns the 16-byte tag followed by the ciphertext."
  def seal(msg, <<nonce16::binary-16, nonce8::binary-8>>, key) when byte_size(key) == 32 do
    sub = hsalsa20(key, nonce16)
    <<poly_key::binary-32, stream::binary>> = keystream(sub, nonce8, 32 + byte_size(msg))
    c = :crypto.exor(msg, stream)
    :crypto.mac(:poly1305, poly_key, c) <> c
  end

  @doc "Opens a box. Returns the message, or `:error` when the tag doesn't match."
  def open(<<tag::binary-16, c::binary>>, <<nonce16::binary-16, nonce8::binary-8>>, key) when byte_size(key) == 32 do
    sub = hsalsa20(key, nonce16)
    <<poly_key::binary-32, stream::binary>> = keystream(sub, nonce8, 32 + byte_size(c))

    if :crypto.hash_equals(:crypto.mac(:poly1305, poly_key, c), tag),
      do: :crypto.exor(c, stream),
      else: :error
  end

  def open(_, _, _), do: :error

  @doc false
  def hsalsa20(key, <<n0::little-32, n1::little-32, n2::little-32, n3::little-32>>) do
    <<k0::little-32, k1::little-32, k2::little-32, k3::little-32, k4::little-32, k5::little-32,
      k6::little-32, k7::little-32>> = key

    {x0, _, _, _, _, x5, x6, x7, x8, x9, x10, _, _, _, _, x15} =
      rounds(10, @c0, k0, k1, k2, k3, @c1, n0, n1, n2, n3, @c2, k4, k5, k6, k7, @c3)

    <<x0::little-32, x5::little-32, x10::little-32, x15::little-32, x6::little-32, x7::little-32,
      x8::little-32, x9::little-32>>
  end

  # Salsa20 blocks for counters 0, 1, 2, ... trimmed to `len` bytes.
  defp keystream(key, <<n0::little-32, n1::little-32>>, len) do
    <<k0::little-32, k1::little-32, k2::little-32, k3::little-32, k4::little-32, k5::little-32,
      k6::little-32, k7::little-32>> = key

    blocks = div(len + 63, 64)

    stream =
      for i <- 0..(blocks - 1)//1, into: <<>> do
        j = {@c0, k0, k1, k2, k3, @c1, n0, n1, band(i, @m), i >>> 32, @c2, k4, k5, k6, k7, @c3}

        {x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15} =
          rounds(10, @c0, k0, k1, k2, k3, @c1, n0, n1, band(i, @m), i >>> 32, @c2, k4, k5, k6, k7, @c3)

        add(j, {x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15})
      end

    binary_part(stream, 0, len)
  end

  defp add(j, x) do
    for i <- 0..15, into: <<>>, do: <<band(elem(j, i) + elem(x, i), @m)::little-32>>
  end

  defmacrop r(a, b, n) do
    quote do
      v = band(unquote(a) + unquote(b), @m)
      band(v <<< unquote(n), @m) ||| v >>> unquote(32 - n)
    end
  end

  # Ten double rounds: a column round then a row round, as in the reference implementation.
  defp rounds(0, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15),
    do: {x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15}

  defp rounds(n, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15) do
    x4 = bxor(x4, r(x0, x12, 7))
    x8 = bxor(x8, r(x4, x0, 9))
    x12 = bxor(x12, r(x8, x4, 13))
    x0 = bxor(x0, r(x12, x8, 18))
    x9 = bxor(x9, r(x5, x1, 7))
    x13 = bxor(x13, r(x9, x5, 9))
    x1 = bxor(x1, r(x13, x9, 13))
    x5 = bxor(x5, r(x1, x13, 18))
    x14 = bxor(x14, r(x10, x6, 7))
    x2 = bxor(x2, r(x14, x10, 9))
    x6 = bxor(x6, r(x2, x14, 13))
    x10 = bxor(x10, r(x6, x2, 18))
    x3 = bxor(x3, r(x15, x11, 7))
    x7 = bxor(x7, r(x3, x15, 9))
    x11 = bxor(x11, r(x7, x3, 13))
    x15 = bxor(x15, r(x11, x7, 18))

    x1 = bxor(x1, r(x0, x3, 7))
    x2 = bxor(x2, r(x1, x0, 9))
    x3 = bxor(x3, r(x2, x1, 13))
    x0 = bxor(x0, r(x3, x2, 18))
    x6 = bxor(x6, r(x5, x4, 7))
    x7 = bxor(x7, r(x6, x5, 9))
    x4 = bxor(x4, r(x7, x6, 13))
    x5 = bxor(x5, r(x4, x7, 18))
    x11 = bxor(x11, r(x10, x9, 7))
    x8 = bxor(x8, r(x11, x10, 9))
    x9 = bxor(x9, r(x8, x11, 13))
    x10 = bxor(x10, r(x9, x8, 18))
    x12 = bxor(x12, r(x15, x14, 7))
    x13 = bxor(x13, r(x12, x15, 9))
    x14 = bxor(x14, r(x13, x12, 13))
    x15 = bxor(x15, r(x14, x13, 18))

    rounds(n - 1, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15)
  end
end
