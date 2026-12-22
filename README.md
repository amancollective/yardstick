<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/yardstick-logo-on-light.svg">
    <img src="assets/brand/yardstick-logo.svg" alt="Yardstick" width="300">
  </picture>
</p>

<p align="center"><b>Is the release on track? Ask the estimates.</b><br>Yardstick adds up story points or hours across your Jira epics, releases, sprints and board columns, and says plainly whether each release will make its date. It can write the totals back onto your epics, and share a release with people who don't use Jira. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/yardstick/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#connect-jira">Connect Jira</a> ·
  <a href="#how-it-adds-up">How it adds up</a>
</p>

![Yardstick's Releases page: Release 4.2 is 58% done, 78 of 134 points, on track for its target date, with a marker showing where it should be by today, and three epics: Checkout redesign 34 of 48, Saved payment methods 18 of 52, Order history export 26 of 34.](docs/example.png)

## What it does

Every ticket has an estimate. But the moment someone asks "how much is left on this epic?" or "will 4.2 ship on the 28th?", you're exporting to a spreadsheet and doing sums, and the sheet is out of date as soon as a ticket moves. Yardstick does the sums, every 15 minutes:

- **Releases:** points (or hours) done, in progress and left, the share done by estimate (not by ticket count, which looks better than it is, because the big tickets are usually the ones left), where the release should be by today, and whether it's **on track**, **at risk** or **behind** at the recent pace.
- **Epics:** done and left on every epic, and how many of its tickets have no estimate.
- **Sprint and board:** the active sprint against where it should be by today, and a total at the top of every board column.
- **Totals in Jira (optional):** pick two number fields, such as "Points left" and "Points done", and Yardstick fills them in on each epic when the totals change, so people see them in Jira itself.
- **Shared links:** one release, read-only, for stakeholders without a Jira seat. Turn a link off any time.

**What it doesn't do.** Yardstick is its own dashboard next to Jira, not an app inside Jira: it isn't on the Atlassian Marketplace, and the only thing it shows inside Jira is the epic totals, if you turn that on. It works with Jira Cloud, not Jira Data Center. It reads issues that are open or were resolved in the last 180 days, up to 5,000, and adds up standard issues (stories, tasks, bugs); sub-tasks are left out so nothing is counted twice.

**Tested how.** The roll-ups and the Jira sync are tested in [test/](test/) against a pretend Jira site ([src/sim.js](src/sim.js)) that answers the same REST calls, including the newer issue search. **It hasn't been run against a real Jira site yet.** Try it on one project, and please [open an issue](https://github.com/amancollective/yardstick/issues) with what you find.

[Try the demo](https://amancollective.github.io/yardstick/app/). It runs the real code in your browser, against a made-up shop team's Jira project with two releases and an active sprint. Switch to hours, turn on the epic totals, and share a release.

## How it adds up

| | How |
| --- | --- |
| **Done, in progress, to do** | From each issue's status category in Jira, so your own status names all work. |
| **An epic** | The total of its issues, the ones whose parent is the epic. The epic's own estimate isn't added. |
| **A release** | The issues with that fix version. |
| **Pace** | What got done (by estimate) in the last 14 days, per day. |
| **On track** | At the recent pace, what's left is done by the release date. **At risk** means within a week after it; **behind** means later. With no pace yet, Yardstick compares done-so-far with where it should be by today, going in a straight line from the release's start date. |
| **Should be by today** | The release's total, times the share of time gone between its start and its date. It's the yellow mark on the bar. |

Releases need a start date and a release date in Jira to say where they should be; without them, Yardstick shows the totals and a forecast finish.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. Yardstick has no other dependencies.

**To try it on your own computer:**

```bash
git clone https://github.com/amancollective/yardstick.git
cd yardstick
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `YARDSTICK_PUBLIC_URL` to the address Render gives you (or your own domain), so shared links work. Sign in with the `YARDSTICK_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t yardstick .
docker run -d -p 8080:8080 -v yardstick-data:/data \
  -e YARDSTICK_PASSWORD='choose-a-long-password' \
  -e YARDSTICK_PUBLIC_URL='https://yardstick.yourcompany.com' \
  yardstick
```

Put it on `https` behind your usual proxy (set `YARDSTICK_TRUST_PROXY=1` if the proxy is on another machine).

## Connect Jira

1. Make an API token at [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens), under **Security**, then **API tokens**. Use an account that can see the projects you want; Yardstick sees exactly what it sees. A separate account just for Yardstick is tidiest.
2. In Yardstick, under **Jira and settings**, enter your Jira address (such as `yourteam.atlassian.net`), the account's email and the token.
3. Pick your projects, and story points or hours. Yardstick finds the story point field itself ("Story point estimate" in team-managed projects, "Story Points" in company-managed ones); hours come from each issue's original estimate.

**Totals on epics.** To show the totals in Jira, make two number fields (such as "Points left" and "Points done") in Jira's settings, add them to your epics' screen, and pick them in Yardstick. The account needs permission to edit epics. Yardstick only writes when an epic's totals change, and writes nothing to Jira unless you pick fields.

## Settings

| Setting | What it does |
| --- | --- |
| `YARDSTICK_PASSWORD` | Your dashboard password. Needed on any server. Without it, the dashboard only answers on the computer Yardstick runs on. |
| `YARDSTICK_PUBLIC_URL` | The `https` address of Yardstick, for shared links. |
| `YARDSTICK_SECRET` | Optional. Encrypts the API token and signs sign-ins. Set a long random value; without it Yardstick makes one and keeps it in the data folder. |
| `YARDSTICK_DATA_DIR` | Where the connection and the latest totals are kept. Default `./data`. |
| `YARDSTICK_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

**What's kept.** In the data folder, `yardstick.json` holds the Jira address and email, the API token (encrypted), your settings, the latest totals with each issue's key, summary, status and estimate, and your shared links. Keep the folder private.

## Making changes

```bash
npm test        # the roll-ups and Jira sync, against a pretend Jira
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md). If you've run Yardstick against a real Jira site, an issue saying what worked is very welcome.

## Want help?

Yardstick is made by **Aman Dudeja**. If you'd like it set up on your Jira, or a report your stakeholders keep asking for, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Yardstick is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's team, project and numbers are made up. Jira and Atlassian are trademarks of Atlassian; Yardstick isn't made by Atlassian or connected with it. The Yardstick name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
