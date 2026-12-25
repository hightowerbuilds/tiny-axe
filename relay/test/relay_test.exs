defmodule TinyAxeRelayTest do
  use ExUnit.Case, async: true

  defp relay(opts \\ []) do
    name = Module.concat(__MODULE__, "R#{System.unique_integer([:positive])}")
    start_supervised!({TinyAxeRelay, [name: name] ++ opts}, id: name)
    TinyAxeRelay.port(name)
  end

  defp token, do: :crypto.strong_rand_bytes(32) |> Base.encode16(case: :lower)

  # A bare WebSocket client, so this project needs no library for it.
  defp connect(port, token, extra \\ "") do
    {:ok, socket} = :gen_tcp.connect(~c"127.0.0.1", port, [:binary, active: false, packet: :raw])
    :gen_tcp.send(socket, "GET /v1/bridge HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: #{Base.encode64(:crypto.strong_rand_bytes(16))}\r\nAuthorization: Bearer #{token}\r\n#{extra}\r\n")
    {:ok, "HTTP/1.1 " <> <<status::binary-size(3), _::binary>>} = :gen_tcp.recv(socket, 0, 2_000)
    Process.sleep(30)
    {String.to_integer(status), socket}
  end

  defp heard(socket) do
    {:ok, <<_, size>>} = :gen_tcp.recv(socket, 2, 2_000)
    size = if size == 126, do: ({:ok, <<n::16>>} = :gen_tcp.recv(socket, 2); n), else: size
    {:ok, text} = :gen_tcp.recv(socket, size)
    text
  end

  defp say(socket, text) when byte_size(text) < 126, do: :gen_tcp.send(socket, [<<0x81, 1::1, byte_size(text)::7, 0::32>>, text])

  defp post(port, box, body, headers \\ []) do
    {:ok, {{_, status, _}, _, answer}} = :httpc.request(:post, {~c"http://127.0.0.1:#{port}/v1/m/#{box}", headers, ~c"text/plain", body}, [], body_format: :binary)
    {status, answer}
  end

  setup_all do
    {:ok, _} = Application.ensure_all_started(:inets)
    :ok
  end

  test "messages reach the right bridge and answers the right phone, in any order" do
    port = relay()
    [a, b] = [token(), token()]
    {101, first} = connect(port, a)
    {101, other} = connect(port, b)
    phones = for text <- ["aa", "bb"], do: (t = Task.async(fn -> post(port, TinyAxeRelay.mailbox(a), text) end); Process.sleep(50); t)
    assert heard(first) == "1 aa" and heard(first) == "2 bb"
    say(first, "2 200 b2")
    say(first, "1 401 ")
    assert Enum.map(phones, &Task.await/1) == [{401, ""}, {200, "b2"}]
    assert {:error, :timeout} = :gen_tcp.recv(other, 0, 50)
  end

  test "no bridge, a silent one and one that leaves are told apart" do
    port = relay(wait: 150)
    t = token()
    assert post(port, TinyAxeRelay.mailbox(t), "aa") == {503, ""}
    {101, socket} = connect(port, t)
    assert post(port, TinyAxeRelay.mailbox(t), "aa") == {504, ""}
    heard(socket)
    phone = Task.async(fn -> post(port, TinyAxeRelay.mailbox(t), "bb") end)
    assert heard(socket) == "2 bb"
    :gen_tcp.close(socket)
    assert Task.await(phone) == {503, ""}
  end

  test "a bridge that connects again takes over from its old connection" do
    port = relay()
    t = token()
    {101, _old} = connect(port, t)
    {101, new} = connect(port, t)
    phone = Task.async(fn -> post(port, TinyAxeRelay.mailbox(t), "aa") end)
    assert heard(new) == "1 aa"
    say(new, "1 200 cc")
    assert Task.await(phone) == {200, "cc"}
  end

  test "knowing a mailbox isn't enough to take it, and only allowed bridges get in" do
    t = token()
    box = TinyAxeRelay.mailbox(t)
    port = relay(allow: [box])
    # Showing the mailbox's name as the token opens some other mailbox, which isn't on the list.
    assert {403, _} = connect(port, box)
    assert {404, _} = connect(port, "short")
    assert {404, _} = connect(port, t, "Origin: https://example.com\r\n")
    assert {101, _} = connect(port, t)
  end

  test "browsers, other paths, plain text and floods are turned away" do
    port = relay(limits: %{mailbox: 3, message: 100, waiting: 1}, wait: 300)
    t = token()
    box = TinyAxeRelay.mailbox(t)
    {101, _} = connect(port, t)
    assert {404, ""} = post(port, box, "aa", [{~c"origin", ~c"https://example.com"}])
    assert {404, ""} = post(port, "nope", "aa")
    assert {413, ""} = post(port, box, String.duplicate("a", 200))
    assert {400, ""} = post(port, box, "hello there")
    assert {504, ""} = post(port, box, "aa")
    assert {429, ""} = post(port, box, "aa")
    busy = relay(limits: %{waiting: 1}, wait: 300)
    {101, _} = connect(busy, t)
    answers = for(_ <- 1..2, do: Task.async(fn -> post(busy, box, "aa") end)) |> Enum.map(&elem(Task.await(&1), 0))
    assert Enum.sort(answers) == [429, 504]
  end
end
