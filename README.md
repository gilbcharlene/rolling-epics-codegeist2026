<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo/logo-dark.png">
  <img src="docs/logo/logo.png" alt="Rolling Epics" width="360">
</picture>

Weed your Jira backlog like a librarian.

Rolling Epics is an Atlassian Forge app for Jira. It renews an epic every period (monthly, quarterly, yearly or custom), and helps you decide which open issues roll over and which get closed. Built for [Codegeist 2026](https://codegeist2026.devpost.com/).

[Watch the demo](https://www.youtube.com/watch?v=6SuCJW582zA) (4:51) · [Privacy policy](https://charlenegilbert.me/rolling-epics/privacy-policy.html)

![The Weeding Cart on an epic, with the Weeding agent open beside it](docs/screenshots/1-cart-with-agent.jpg)

## How it works

1. Choose **Make rolling** from an epic's ••• menu.
2. When the period ends, the app creates the next epic. Finished issues stay in the old one, and open issues go into the **Weeding Cart**.
3. Each issue gets a recommendation (Roll over, Stay or Weed), with reasons.
4. You accept or override the recommendations, in the cart or by asking the **Weeding agent** in Rovo.
5. When the review window closes, undecided issues roll over and a **Weeding Report** is posted on the epic. Weeded issues can be restored.

Nothing is closed without a person's approval.

### MUSTIE

Librarians use the MUSTIE criteria to decide what leaves the shelves. Rolling Epics applies them to issues:

| | Criterion | In a backlog |
|---|---|---|
| **M** | Misleading | Outdated or wrong |
| **U** | Ugly | Missing a description, acceptance criteria or estimate |
| **S** | Superseded | Duplicate, or covered by another issue |
| **T** | Trivial | Lowest priority with no interest, or no clear benefit |
| **I** | Irrelevant | Untouched for several periods |
| **E** | Elsewhere | Owned by another team or tracked somewhere else |

Issues created this period, labelled `keep` or linked to active work are never recommended for weeding.

## Architecture

![Forge modules call the app logic, which uses the Jira REST API, Forge storage and Forge LLM](docs/architecture.png)

- **Pure core, thin shell.** `src/core` makes every decision: it takes a snapshot and returns a plan, with no Jira, storage or AI calls. `src/shell` reads Jira, runs the plan and journals each step, so an interrupted rollover can resume.
- **AI suggests, rules protect, people approve.** Rules check ages, empty fields and priority. Forge LLM reads issue text. Protected issues are never candidates, whatever the AI says.
- **Validated boundaries.** API responses, stored records and AI replies are checked with zod.
- **Runs on Atlassian.** Forge storage, Forge LLM and Rovo, with no external servers.

| Folder | Contents |
|---|---|
| `src/core` | Periods, eligibility, MUSTIE rules, recommendations, rollover plans |
| `src/shell` | Jira, storage and Forge LLM access |
| `src/frontend` | UI Kit screens |
| `src/resolvers` | Backend for the screens |
| `src/rovo` | Weeding agent prompt and actions |
| `src/triggers` | Daily check and queue consumers |
| `test` | Unit and property-based tests |
| `evals` | Evals for the weeding prompt |

## Tests

Property-based tests check these rules against generated backlogs:

- No issue is lost or duplicated.
- Finished issues never move.
- Nothing closes without an approved decision.
- Protected issues are never candidates.
- Planning a rollover twice changes nothing.

See [evals/README.md](evals/README.md) for how the AI prompt is evaluated.

## Development

You need Node 24.24 (see `.nvmrc`) and the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).

```bash
npm install
npm run check
```

`npm run check` runs the type check, linter, tests and `forge lint`.

To run your own copy, register it under your Atlassian account, then deploy and install it:

```bash
forge register
forge deploy --non-interactive -e development
forge install --non-interactive --site <your-site>.atlassian.net --product jira --environment development
```

### Try it with sample data

Jira admins get demo tools in the app:

1. Open **Rolling Epics** in a space and press **Seed demo backlog**.
2. Open the new epic and choose **Make rolling** from its ••• menu.
3. In the panel, press **Roll over now**, wait a minute, then press **Refresh**.
4. Review the cart, or press **Ask Weeding agent**.
5. Press **Close window now** to see the Weeding Report under **History**.
