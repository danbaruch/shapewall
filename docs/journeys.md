# Journeys and links

Shapewall maps how screens connect across your app in two ways: automatic **Link arrows** discovered from real `<a href>` links during capture, and named **Journeys** you step through like a storyboard.

## Link arrows

Toggle **Links** in the board toolbar to draw arrows between every captured screen that links to another screen on the wall.

- Hover or select any screen to highlight its incoming and outgoing links.
- Broken links (targets that returned 404 or are missing from the wall) are flagged in the board's broken-links badge so you can spot dead routes immediately.

## Named journeys <a id="journeys-made-on-the-board"></a>

A journey is an ordered path through key screens -- for example **Sign up -> Onboarding -> First project -> Billing**.

### Create a journey on the board

1. Open **Journeys** in the left sidebar and click **New journey**.
2. Name the journey and click screens on the wall in order to add steps (you can reorder steps or add a short note to each step).
3. Click **Play / Step through** to walk the flow screen-by-screen with keyboard arrows.

### Or define journeys in `shapewall.config.json`

```json
{
  "journeys": [
    {
      "id": "signup-flow",
      "title": "Sign up to first project",
      "steps": ["home", "signup", "welcome", "dashboard"]
    }
  ]
}
```

## Branches & CLI <a id="branches"></a>

A journey can include optional branch steps (for example error states or alternative checkout paths) using `{ "page": "signup-error", "branch": "Invalid email" }`.

Inspect journeys from the terminal or hand them to a coding agent:

```sh
shapewall journeys          # list journeys and their steps
shapewall journeys --json   # JSON output for agents and scripts
```
