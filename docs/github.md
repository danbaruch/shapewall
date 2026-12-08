# GitHub connect

Connect Shapewall to GitHub to turn board comments into issues, sync resolved status, and let agents open **Draft PRs** straight from fix branches.

## Personal setup (token or `gh` CLI)

Point Shapewall at your repository in `shapewall.config.json` (or via `SHAPEWALL_GITHUB_REPO=owner/repo`):

```json
{
  "github": {
    "repo": "owner/repo",
    "draftPr": true
  }
}
```

Shapewall uses `SHAPEWALL_GITHUB_TOKEN` (a fine-grained token with `Issues` and `Pull requests` read/write) or falls back to your signed-in `gh` CLI.

```sh
shapewall github issue 12                     # create a GitHub issue from comment #12
shapewall github link 12 https://github.com/owner/repo/pull/45
shapewall github sync                         # sync closed issues/PRs back to the board
```

## Self-hosted GitHub App (recommended for teams)

For team agents opening PRs without borrowing a personal token, run the guided setup:

```sh
npx shapewall github app-setup
```

This creates a private GitHub App owned by your account or org, stores the private key outside git (`0600`), and prints the two environment variables to export on the machine running your agent:

- `SHAPEWALL_GITHUB_APP_ID`
- `SHAPEWALL_GITHUB_APP_PRIVATE_KEY_FILE`

(`SHAPEWALL_GITHUB_APP_INSTALLATION_ID` is optional -- Shapewall auto-discovers the installation ID per repository by default.)

The agent mints short-lived 1-hour repo-scoped installation tokens in memory, commits as `<slug>[bot]`, and pushes over HTTPS without modifying `.git/config` -- leaving human engineers unblocked to review and approve PRs.

## Draft PRs & provenance

Agent-opened pull requests default to **Draft PRs** (`draftPr: true` in config, `SHAPEWALL_GITHUB_DRAFT_PR=0` to open ready for review, or toggle **Open agent pull requests as drafts** in Project Console). Every agent PR includes a provenance summary naming the agent, requester, approver, screen/viewport, and board comment link.

## Syncing merged PRs <a id="webhook"></a>

Run `shapewall github sync` (manually or on a schedule in CI) to scan pull requests on GitHub, link PRs that reference board comments (`shapewall#12` or `Fixes shapewall:12`) or close a linked issue, and resolve comments whose linked PR has merged.
