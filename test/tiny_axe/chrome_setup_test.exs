defmodule TinyAxe.ChromeSetupTest do
  use ExUnit.Case, async: false

  alias ExRatatui.Event
  alias TinyAxe.{Chrome, TUI}

  setup do
    root =
      Path.join(System.tmp_dir!(), "tiny_axe_chrome_setup_#{System.unique_integer([:positive])}")

    old = Application.fetch_env(:tiny_axe, :chrome)

    Application.put_env(:tiny_axe, :chrome,
      enabled: true,
      settings_path: Path.join(root, "settings/chrome.json"),
      browser_config_dir: Path.join(root, "browser")
    )

    on_exit(fn ->
      case old do
        {:ok, value} -> Application.put_env(:tiny_axe, :chrome, value)
        :error -> Application.delete_env(:tiny_axe, :chrome)
      end

      File.rm_rf!(root)
    end)

    %{root: root}
  end

  defp command(state, text) do
    ExRatatui.textarea_set_value(state.input, text)
    {:noreply, state} = TUI.handle_event(%Event.Key{code: "enter", modifiers: []}, state)
    state
  end

  test "a saved off setting overrides the enabled default" do
    assert Chrome.on?()
    assert :ok = Chrome.set_on(false)
    refute Chrome.on?()
    assert :ok = Chrome.set_on(true)
    assert Chrome.on?()
  end

  test "status distinguishes installed setup from a live connection", %{root: root} do
    refute Chrome.setup().extension
    refute Chrome.setup().native_host

    extension =
      Path.join(
        root,
        "browser/Default/Extensions/fcoeoabgfenejglbffodgkkbkcdhcgfn/1/manifest.json"
      )

    host =
      Path.join(
        root,
        "browser/NativeMessagingHosts/com.anthropic.claude_code_browser_extension.json"
      )

    executable = Path.join(root, "native-host")
    File.mkdir_p!(Path.dirname(extension))
    File.mkdir_p!(Path.dirname(host))
    File.write!(extension, "{}")
    File.write!(executable, "")
    File.write!(host, JSON.encode!(%{"path" => executable}))

    assert Chrome.setup().extension
    assert Chrome.setup().native_host
    assert Chrome.status_text() =~ "A live connection is checked when the agent calls Chrome."
    refute Chrome.status_text() =~ "connected successfully"
  end

  test "provider commands configure Claude and explicitly leave Codex unsupported" do
    {:ok, state} = TUI.mount(test_mode: {80, 25})
    command(state, "/chrome off")
    refute Chrome.on?()
    state = command(state, "/chrome codex on")
    refute Chrome.on?()
    assert {:meta, message} = List.last(state.transcript)
    assert message =~ "does not enable Codex browser access"

    state = command(state, "/chrome claude on")
    assert Chrome.on?()
    assert {:meta, message} = List.last(state.transcript)
    assert message =~ "Claude in Chrome: enabled"
  end

  test "a failed settings write is reported instead of claiming Chrome was enabled", %{root: root} do
    File.mkdir_p!(root)
    File.write!(Path.join(root, "settings"), "not a directory")
    {:ok, state} = TUI.mount(test_mode: {80, 25})
    state = command(state, "/chrome on")
    assert {:meta, message} = List.last(state.transcript)
    assert message =~ "Couldn't save Chrome setting"
  end

  test "Claude Chrome tasks can retrieve the same Home Depot research guides" do
    alias TinyAxe.Tools.Gate
    {:ok, task} = Gate.open_task(fn _ -> :ok end, servers: [], chrome: true)

    try do
      Gate.driven_by(task.id, {:claude, "claude-haiku-5-5"})

      rpc = fn method, params ->
        Req.post!(task.url,
          json: %{jsonrpc: "2.0", id: 1, method: method, params: params},
          headers: %{"authorization" => "Bearer #{task.token}"},
          retry: false
        ).body["result"]
      end

      assert Enum.any?(rpc.("tools/list", %{})["tools"], &(&1["name"] == "browser_site_guide"))

      result =
        rpc.("tools/call", %{
          name: "browser_site_guide",
          arguments: %{"url" => "https://www.homedepot.com", "workflow" => "tool_reviews"}
        })

      refute result["isError"]
      assert Chrome.instructions() =~ "browser_site_guide"
    after
      Gate.close_task(task.id)
    end
  end
end
