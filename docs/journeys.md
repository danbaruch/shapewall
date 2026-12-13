# Journeys and links

Shapewall maps how screens connect across your app in two ways: automatic **Link arrows** discovered from real `<a href>` links during capture, and named **Journeys** you step through like a storyboard.

## Link arrows

Toggle **Links** in the board toolbar to draw arrows between every captured screen that links to another screen on the wall.

- Hover or select any screen to highlight its incoming and outgoing links.
- Broken links (same-site targets -- or external targets with `capture --check-external` -- that returned 4xx/5xx or failed to answer) are flagged in the board's broken-links badge so you can spot dead routes immediately.

## Named journeys <a id="journeys-made-on-the-board"></a>

A journey is an ordered path through key screens -- for example **Sign up -> Onboarding -> First project -> Billing**.

### Create a journey on the board

1. Open **Journeys** in the left sidebar and click **New journey** (works on both local boards and hosted team boards; board-authored journeys persist across pushes).
2. Name the journey, click screens on the wall in order to add steps (use **Fork here** to add branches or **Undo** to step back), and click **Save journey**.
3. Select the saved journey to open the journey bar at step 1 and walk the flow with **Next** or your keyboard arrow keys.

### Ask your coding agent to map journeys (AI-authored journeys)

Agents connected over local MCP (`shapewall mcp`), remote MCP (`shapewall mcp --remote`), or hosted **Agent Chat** (on owner turns) have **`save_journey`** and **`delete_journey`** tools alongside `list_pages`, `list_journeys`, and `whiteboard_manifest`. Ask your agent _"map out the main user journeys for this app"_ to inspect your captured pages and link graph and save structured journeys directly to the board -- you can refine or delete them in the UI anytime. Config-defined journeys remain read-only.

### Or define journeys in `shapewall.config.json`

```json
{
  "journeys": [
    {
      "id": "signup-flow",
      "name": "Sign up to first project",
      "steps": ["home", "signup", "welcome", "dashboard"]
    }
  ]
}
```

## Branches & CLI <a id="branches"></a>

A journey can include branch forks after any page step (2 to 6 branches, for example error states or alternative checkout paths) using `{ "branches": [{ "label": "Valid email", "steps": ["welcome"] }, { "label": "Invalid email", "steps": ["signup-error"], "end": true }] }`.

Inspect journeys from the terminal or hand them to a coding agent:

```sh
shapewall journeys          # list journeys and their steps
shapewall journeys --json   # JSON output for agents and scripts
```
