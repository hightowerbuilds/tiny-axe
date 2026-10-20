defmodule TinyAxe.BrowserSiteGuidesTest do
  use ExUnit.Case, async: true

  alias TinyAxe.Browser.SiteGuides

  defp decoded(result) do
    [%{"text" => text}] = result["content"]
    JSON.decode!(text)
  end

  test "matches only the registered HTTPS storefront, independently of path and query" do
    for url <- [
          "https://homedepot.com",
          "https://www.homedepot.com/",
          "https://WWW.HOMEDEPOT.COM:443/p/example/123?token=must_not_echo_guide_query#variant"
        ] do
      assert {:ok, guide} = SiteGuides.fetch(url)
      assert guide["id"] == "home_depot_us"
      refute JSON.encode!(guide) =~ "must_not_echo_guide_query"
    end
  end

  test "unrelated hosts, userinfo, unsupported regions and malformed inputs have no guide" do
    for url <- [
          "https://homedepot.com.evil.test",
          "https://other.test/?url=https://www.homedepot.com",
          "https://homedepot.com@other.test",
          "https://user@www.homedepot.com",
          "https://secure2.homedepot.com",
          "https://www.homedepot.ca",
          "https://www.homedepot.com.mx",
          "https://www.homedepot.com:8443",
          "http://www.homedepot.com",
          "file:///etc/passwd",
          "https://[invalid",
          "../sites/home_depot_us.json",
          "homedepot.com",
          String.duplicate("x", 8_193),
          nil,
          42,
          %{}
        ] do
      assert {:error, _} = SiteGuides.fetch(url), inspect(url)
    end
  end

  test "overview reports coverage honestly and retrieves only the capability index" do
    result = SiteGuides.run(%{"url" => "https://www.homedepot.com"})
    refute result["isError"]
    guide = decoded(result)
    assert guide["status"] == "documentation_seed"
    assert guide["validation"]["live_workflows_passed"] == 0
    assert guide["validation"]["live_runs"] == []
    assert length(guide["capabilities"]) == 13

    assert Enum.map(guide["workflows"], & &1["id"]) ==
             ~w(repair_solution price_comparison tool_reviews)

    refute Map.has_key?(guide, "questions")
    refute Map.has_key?(guide, "acceptance_cases")
    refute Enum.any?(guide["capabilities"], &Map.has_key?(&1, "steps"))
    assert byte_size(JSON.encode!(guide)) < 12_000
  end

  test "a capability retrieves its evidence, relevant questions and unrun acceptance cases" do
    result =
      SiteGuides.run(%{
        "url" => "https://www.homedepot.com/p/example",
        "capability" => "prepare_cart"
      })

    refute result["isError"]
    guide = decoded(result)
    assert guide["capability"]["id"] == "prepare_cart"
    assert guide["capability"]["validation"] == "not_run"

    assert Enum.map(guide["questions"], & &1["id"]) ==
             ~w(product_matches control_matches result_matches)

    assert Enum.any?(guide["acceptance_cases"], &(&1["id"] == "uncertain_cart_update"))
    assert Enum.all?(guide["acceptance_cases"], &(&1["status"] == "not_run"))
    refute Map.has_key?(guide, "capabilities")
    assert byte_size(JSON.encode!(guide)) < 16_000
  end

  test "workflow bundles preserve operation order, deduplicate questions and reduce repeated context" do
    {:ok, full} = SiteGuides.fetch("https://www.homedepot.com")

    for workflow <- full["workflows"] do
      args = %{"url" => full["entry_url"], "workflow" => workflow["id"]}
      result = SiteGuides.run(args)
      refute result["isError"]
      guide = decoded(result)
      assert guide["workflow"]["validation"] == "not_run"
      assert Enum.map(guide["capabilities"], & &1["id"]) == workflow["capabilities"]
      questions = Enum.map(guide["questions"], & &1["id"])
      assert length(questions) == length(Enum.uniq(questions))

      needed =
        guide["capabilities"] |> Enum.flat_map(& &1["questions"]) |> Enum.uniq() |> Enum.sort()

      assert Enum.sort(questions) == needed
      refute Map.has_key?(guide, "acceptance_cases")

      separate_bytes =
        Enum.sum(
          for id <- workflow["capabilities"] do
            full["entry_url"]
            |> then(&SiteGuides.run(%{"url" => &1, "capability" => id}))
            |> decoded()
            |> JSON.encode!()
            |> byte_size()
          end
        )

      assert byte_size(JSON.encode!(guide)) < separate_bytes
      assert byte_size(JSON.encode!(guide)) < 25_000
    end
  end

  test "missing URL and invalid capability values return errors, never the whole corpus" do
    for args <- [
          %{},
          %{"url" => "https://other.test"},
          %{"url" => "https://www.homedepot.com", "capability" => "../secret"},
          %{"url" => "https://www.homedepot.com", "capability" => 1},
          %{"url" => "https://www.homedepot.com", "capability" => ["prepare_cart"]},
          %{"url" => "https://www.homedepot.com", "workflow" => "invented"},
          %{"url" => "https://www.homedepot.com", "workflow" => 7},
          %{
            "url" => "https://www.homedepot.com",
            "workflow" => "tool_reviews",
            "capability" => "inspect_product"
          }
        ] do
      result = SiteGuides.run(args)
      assert result["isError"]
      assert is_binary(decoded(result)["error"])
      refute Map.has_key?(decoded(result), "capabilities")
    end
  end

  test "the bundled guide has traceable sources, resolvable references and no false run labels" do
    {:ok, guide} = SiteGuides.fetch("https://www.homedepot.com")
    ids = Enum.map(guide["capabilities"], & &1["id"])
    sources = Enum.map(guide["sources"], & &1["id"])
    questions = Enum.map(guide["questions"], & &1["id"])
    assert length(ids) == length(Enum.uniq(ids))
    assert length(questions) == length(Enum.uniq(questions))

    for source <- guide["sources"] do
      assert {:ok, _} = Date.from_iso8601(source["reviewed_on"])
      assert URI.parse(source["url"]).host == "www.homedepot.com"
      assert source["method"] in ["public_page_read", "search_index_excerpt_only"]
    end

    for capability <- guide["capabilities"] do
      assert capability["validation"] == "not_run"
      assert capability["evidence"] != []
      assert capability["checks"] != []
      assert capability["recovery"] != []
      assert Enum.all?(capability["requires"], &(&1 in ids))
      assert Enum.all?(capability["questions"], &(&1 in questions))
      assert Enum.all?(capability["sources"], &(&1 in sources))
      assert Enum.any?(guide["acceptance_cases"], &(capability["id"] in &1["capabilities"]))
    end

    for example <- guide["acceptance_cases"] do
      assert example["status"] == "not_run"
      assert Enum.all?(example["capabilities"], &(&1 in ids))
    end

    for workflow <- guide["workflows"] do
      assert workflow["validation"] == "not_run"
      assert Enum.all?(workflow["capabilities"], &(&1 in ids))
    end
  end
end
