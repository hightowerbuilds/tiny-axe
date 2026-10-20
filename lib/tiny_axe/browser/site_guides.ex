defmodule TinyAxe.Browser.SiteGuides do
  @moduledoc """
  Versioned, source-backed site guides for the browser driver. The first
  guide is Home Depot's US store. A guide describes capabilities, evidence
  to collect, proposed decision questions, and checks for a result.

  These are planning references, not observed page state or validated
  lessons. They never enter the policy, purchase, choice or completion
  deciders. Reading one cannot navigate, execute an action, or approve it.
  In particular, documenting a workflow does not certify it: live browser
  runs and independent outcome checks are recorded separately.

  `browser_site_guide` retrieves an overview, one capability, or a complete
  research workflow in one call. Only bundled files and exact registered
  HTTPS hosts are accepted; URL paths, queries and credentials cannot
  select a local file.
  """

  @name "browser_site_guide"
  @guides %{
    "homedepot.com" => "home_depot_us.json",
    "www.homedepot.com" => "home_depot_us.json"
  }

  def name, do: @name

  def definition do
    %{
      "name" => @name,
      "description" =>
        "Read tiny-axe's site guide before working on a supported website (currently Home " <>
          "Depot US). Give its HTTPS URL for the index. Use workflow repair_solution, " <>
          "price_comparison or tool_reviews to load a complete research plan in one call, " <>
          "or capability for one operation's evidence requirements and checks. Local reference only; " <>
          "does not inspect the site, run a model or execute actions. Check validation " <>
          "status and collect fresh evidence before using a documented workflow.",
      "inputSchema" => %{
        "type" => "object",
        "properties" => %{
          "url" => %{"type" => "string", "description" => "The website's HTTPS URL."},
          "capability" => %{
            "type" => "string",
            "description" => "An id from the capability index; omit for the overview."
          },
          "workflow" => %{
            "type" => "string",
            "description" =>
              "repair_solution, price_comparison or tool_reviews. Mutually exclusive with capability."
          }
        },
        "required" => ["url"],
        "additionalProperties" => false
      },
      "annotations" => %{"readOnlyHint" => true, "openWorldHint" => false}
    }
  end

  def instructions do
    "For Home Depot US tasks, consult browser_site_guide with https://www.homedepot.com. " <>
      "For repairs, price comparisons or tool reviews, pass workflow repair_solution, " <>
      "price_comparison or tool_reviews to retrieve the relevant operations together. " <>
      location_instructions() <>
      "Use text specifications, manufacturer manuals and review evidence; image analysis " <>
      "is not integrated. Guides are planning " <>
      "references: documented steps and proposed questions are not live evidence or " <>
      "proof that a workflow has passed. Reinspect the current page, honor the user's " <>
      "constraints, and use the ordinary action and outcome checks."
  end

  @doc "The bundled guide for an exact supported host. Does no network or model work."
  @spec fetch(term()) :: {:ok, map()} | {:error, String.t()}
  def fetch(url) when is_binary(url) and byte_size(url) <= 8_192 do
    with %URI{scheme: "https", userinfo: nil, host: host, port: 443} when is_binary(host) <-
           URI.parse(url),
         file when is_binary(file) <- Map.get(@guides, String.downcase(host)) do
      load(file)
    else
      _ -> {:error, "No site guide for this URL. Supported: https://www.homedepot.com (US)."}
    end
  rescue
    ArgumentError -> {:error, "The site URL is invalid."}
  end

  def fetch(_), do: {:error, "url must be an HTTPS URL, as text."}

  defp load(file) do
    with {:ok, text} <- File.read(Application.app_dir(:tiny_axe, "priv/browser/sites/" <> file)),
         {:ok, %{"schema" => "browser-site-guide/1", "capabilities" => items} = guide}
         when is_list(items) <- JSON.decode(text) do
      {:ok, guide}
    else
      _ -> {:error, "The bundled site guide is unavailable or invalid."}
    end
  end

  @doc "An MCP reference result. URL and capability arguments are never executed."
  def run(args) do
    with {:ok, guide} <- fetch(args["url"]),
         {:ok, view} <- select(guide, args["capability"], args["workflow"]) do
      result(Map.put(view, "local_context", local_context()), false)
    else
      {:error, why} -> result(%{"error" => why}, true)
    end
  end

  @doc "A local default, separate from shared site knowledge; task instructions take precedence."
  def local_context do
    zip = Application.get_env(:tiny_axe, :shopping_zip)

    if is_binary(zip) and Regex.match?(~r/\A[0-9]{5}\z/, zip) do
      %{
        "zip" => zip,
        "source" => "local_user_setting",
        "scope" => "Default research location; an explicit task location takes precedence.",
        "store_confirmed_in_browser" => false
      }
    else
      %{"zip" => nil, "store_confirmed_in_browser" => false}
    end
  end

  defp location_instructions do
    case local_context()["zip"] do
      nil -> ""
      zip -> "The user's default shopping ZIP is #{zip}; use any task-specific location instead. "
    end
  end

  defp select(_guide, capability, workflow) when capability != nil and workflow != nil,
    do: {:error, "Choose either capability or workflow, not both."}

  defp select(guide, nil, nil) do
    index =
      Enum.map(guide["capabilities"], fn item ->
        Map.take(item, ["id", "title", "validation", "requires"])
      end)

    {:ok,
     reference(guide)
     |> Map.put("capabilities", index)
     |> Map.put(
       "workflows",
       Enum.map(guide["workflows"], &Map.take(&1, ["id", "title", "capabilities", "validation"]))
     )}
  end

  defp select(guide, id, nil) when is_binary(id) do
    case Enum.find(guide["capabilities"], &(&1["id"] == id)) do
      nil ->
        {:error, "Unknown capability. Read the site guide without capability for its index."}

      item ->
        {:ok,
         reference(guide)
         |> Map.put("capability", item)
         |> Map.put(
           "questions",
           Enum.filter(guide["questions"], &(&1["id"] in item["questions"]))
         )
         |> Map.put(
           "acceptance_cases",
           Enum.filter(guide["acceptance_cases"], &(id in &1["capabilities"]))
         )}
    end
  end

  defp select(guide, nil, id) when is_binary(id) do
    case Enum.find(guide["workflows"], &(&1["id"] == id)) do
      nil ->
        {:error, "Unknown workflow. Read the guide without workflow for its index."}

      workflow ->
        # Preserve the planned order and send each operation and question once.
        by_id = Map.new(guide["capabilities"], &{&1["id"], &1})
        capabilities = Enum.map(Enum.uniq(workflow["capabilities"]), &Map.fetch!(by_id, &1))
        questions = capabilities |> Enum.flat_map(& &1["questions"]) |> Enum.uniq()

        {:ok,
         reference(guide)
         |> Map.put("workflow", workflow)
         |> Map.put("capabilities", capabilities)
         |> Map.put("questions", Enum.filter(guide["questions"], &(&1["id"] in questions)))}
    end
  end

  defp select(_, _, _),
    do: {:error, "capability or workflow must be an id from the index, as text."}

  defp reference(guide),
    do: Map.drop(guide, ["capabilities", "questions", "acceptance_cases", "workflows"])

  defp result(value, error?),
    do: %{"content" => [%{"type" => "text", "text" => JSON.encode!(value)}], "isError" => error?}
end
