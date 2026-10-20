defmodule TinyAxe.TUIHoverTest do
  use ExUnit.Case, async: true

  alias ExRatatui.{CellSession, Event, Frame}
  alias ExRatatui.Layout.Rect
  alias TinyAxe.TUI
  alias TinyAxe.TUI.{Chats, FeaturePanels, MainTabs, SearchWorkspace, TabBar}

  @highlight {:rgb, 168, 220, 238}

  defp mounted do
    {:ok, state} = TUI.mount(test_mode: {100, 32})
    state
  end

  defp move(state, x, y),
    do: TUI.handle_event(%Event.Mouse{kind: "moved", button: "", x: x, y: y}, state)

  defp cells(state, widgets \\ nil) do
    {width, height} = state.size
    session = CellSession.new(width, height)

    try do
      widgets = widgets || TUI.render(state, %Frame{width: width, height: height})
      :ok = CellSession.draw(session, widgets)
      CellSession.take_cells(session).cells
    after
      CellSession.close(session)
    end
  end

  defp cell(cells, x, y), do: Enum.find(cells, &(&1.col == x and &1.row == y))

  test "hover brightens the whole tab without activating it or changing its layout" do
    state = mounted()
    ExRatatui.textarea_set_value(state.input, "keep my draft")
    tabs = MainTabs.layout(state, 100)
    plain = cells(state)

    for tab <- tabs do
      {:noreply, hovered, render?: true} = move(state, tab.x, 0)
      assert hovered.hover == tab.action
      assert Map.drop(hovered, [:pointer, :hover]) == Map.drop(state, [:pointer, :hover])
      assert MainTabs.layout(hovered, 100) == tabs

      rendered = cells(hovered)

      for x <- tab.x..(tab.x + tab.width - 1) do
        assert cell(rendered, x, 0).bg == @highlight
        assert cell(rendered, x, 0).fg == :black
      end

      assert Enum.map(rendered, & &1.symbol) == Enum.map(plain, & &1.symbol)
    end

    assert ExRatatui.textarea_get_value(state.input) == "keep my draft"
    assert MainTabs.height() == 1
    assert TabBar.height() == 2
    refute Enum.map_join(plain, & &1.symbol) =~ "/|\\"

    wallet = Enum.find(tabs, &(&1.action == {:section, :wallet}))
    {:noreply, hovered, _} = move(state, wallet.x, 0)

    {:noreply, clicked} =
      TUI.handle_event(%Event.Mouse{kind: "down", button: "left", x: wallet.x, y: 0}, hovered)

    assert clicked.section == :wallet
  end

  test "chat tabs, overflow arrows and new-chat use the same regions for hover and click" do
    state = Enum.reduce(1..5, mounted(), fn _, state -> Chats.create(state) end)

    for width <- [1, 3, 20, 40, 100] do
      state = %{state | size: {width, 32}}
      tabs = TabBar.layout(state, width)

      for tab <- tabs, x <- tab.x..(tab.x + tab.width - 1) do
        {:noreply, hovered, render?: true} = move(state, x, MainTabs.height())
        assert TabBar.hit(state, x, MainTabs.height()) == tab.action
        assert hovered.hover == {:chat_tab, tab.action}
        assert hovered.chats == state.chats
      end

      tab = List.last(tabs)
      {:noreply, hovered, _} = move(state, tab.x, MainTabs.height())
      assert cell(cells(hovered), tab.x, MainTabs.height()).bg == @highlight
    end
  end

  test "search and panel buttons highlight without running their actions" do
    state = mounted()
    search = %{state | section: :search}

    for item <- SearchWorkspace.layout(search, 100) do
      y = MainTabs.height() + item.y
      {:noreply, hovered, render?: true} = move(search, item.x, y)
      assert hovered.hover == {:search, item.action}
      assert Map.drop(hovered, [:pointer, :hover]) == Map.drop(search, [:pointer, :hover])
      assert SearchWorkspace.hit(search, item.x, y) == item.action
      assert cell(cells(hovered), item.x, y).bg == @highlight
    end

    for section <- [:wallet, :tokens, :remote] do
      panel = %{state | section: section}

      for item <- FeaturePanels.toolbar(panel, 100) do
        {:noreply, hovered, render?: true} = move(panel, item.x, MainTabs.height())
        assert hovered.hover == {section, item.action}
        assert FeaturePanels.hit(panel, item.x, MainTabs.height()) == item.action
        assert Map.drop(hovered, [:pointer, :hover]) == Map.drop(panel, [:pointer, :hover])

        widgets = FeaturePanels.widgets(hovered, %Rect{x: 0, y: 1, width: 100, height: 1})
        assert cell(cells(hovered, widgets), item.x, 1).bg == @highlight
      end
    end
  end

  test "moving away, focus loss, typing and resizing clear hover; redundant movement skips rendering" do
    state = mounted()
    {:noreply, hovered, render?: true} = move(state, 0, 0)
    {:noreply, hovered, render?: false} = move(hovered, 1, 0)
    {:noreply, away, render?: true} = move(hovered, 99, 15)
    assert away.hover == nil
    assert cells(away) == cells(state)
    assert {:noreply, _, render?: false} = move(away, 98, 15)

    for event <- [
          %Event.FocusLost{},
          %Event.Key{code: "x", kind: "press", modifiers: []},
          %Event.Resize{width: 40, height: 20}
        ] do
      cleared = TUI.handle_event(event, hovered) |> elem(1)
      assert cleared.hover == nil
      assert cleared.pointer == nil
    end
  end

  test "blocked controls do not light up and a new overlay clears an existing highlight" do
    state = mounted()

    for field <- [:account_flow, :card_flow, :pin_flow, :pending_plan, :token_dash] do
      blocked = Map.put(state, field, %{})
      assert {:noreply, %{hover: nil}, render?: false} = move(blocked, 0, 0)
    end

    {:noreply, hovered, _} = move(state, 0, 0)
    blocked = %{hovered | account_flow: %{}}
    assert {:noreply, %{hover: nil}, render?: true} = TUI.handle_info(:tick, blocked)

    search = %{state | section: :search, run: {make_ref(), self()}}
    status = Enum.find(SearchWorkspace.layout(search, 100), &(&1.action == {:command, :status}))
    assert {:noreply, %{hover: nil}, render?: false} = move(search, status.x, 1 + status.y)
    assert {:noreply, %{hover: {:search, {:mode, :words}}}, _} = move(search, 0, 1)

    wallet = %{state | section: :wallet, asking: %{}}
    assert {:noreply, %{hover: nil}, render?: false} = move(wallet, 0, 1)
  end
end
