# Contributing to Yardstick

Thanks for helping. Yardstick is for engineering managers and project leads who get asked "are we on track?". Reports from real Jira sites are the most useful thing you can send: which kind of project (team-managed or company-managed), which estimate field, and what came out wrong.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Yardstick uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # the roll-ups and Jira sync, with a pretend Jira
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard and shared release pages. |
| `src/jira.js` | Jira Cloud's REST API: fields, projects, releases and issue search. |
| `src/rollup.js` | Adding up estimates on epics, releases, sprints and board columns, and whether a release is on track. |
| `src/core.js` | The connection, syncing, writing totals back to Jira, shared links and the dashboard's routes. |
| `src/sim.js` | A pretend Jira site, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner, with a pretend Jira. |

## Guidelines

- **Count once.** Epics are the totals of their issues; nothing is added up twice.
- **Read first.** Yardstick only writes to Jira when you pick fields for it to write.
- **Plain answers.** "On track", "at risk" or "behind", with the numbers that say why.
- **No dependencies.** Yardstick uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
