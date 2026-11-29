# pageink-mcp

A local MCP server that lets a coding agent see what a person drew on a web page with PageInk,
and clear the marks once the change is made.

You open your page in a browser window that the server starts. You circle a button, cross out a
section, write "blue" next to a heading. Your agent asks the server for the ink brief: the marks
as JSON (gesture, the page elements each one points at, their selectors, text and styles) plus a
picture of the page with numbered marks and a picture of each piece of handwriting. The agent
makes the change in your code, reloads the page, and clears the marks it handled. Undo in the
browser brings them back.

It was tried with Claude Code. Other tools that can start a local stdio MCP server should work,
but they have not been tried.

## How it works

- It speaks MCP over stdio only. It opens no network port and listens on nothing.
- By default it opens only pages on this computer (`localhost`, `*.localhost`, `127.0.0.0/8`,
  `[::1]`) and no local files. `--allow-remote` and `--allow-files <folder>` allow more (see
  Options). Every tool checks the address the tab shows before it returns anything from the page,
  and returns nothing if the page moved while the tool read it. A picture shows whatever the page
  shows, including frames and images it embeds from other hosts.
- On the first `open_page` call it starts one Chromium window with the agent build of the
  PageInk extension, in a fresh profile in a `pageink-mcp` folder in your own cache folder,
  readable only by you. It never uses your everyday browser or its profile. The profile is deleted
  when the server stops, and a profile a crash left behind is deleted when the server next starts.
- The browser keeps its sandbox on. The server leaves out the default automation flags that make
  a browser less safe. On Linux, if the sandbox cannot start, it says so and does not start the
  browser without it.
- It talks to that window over the browser's debugging pipe, and reads the ink by calling the
  extension's agent link in the extension's own script world, where pages cannot reach it.
- The ink brief format is `pageink.brief/1`. Its JSON Schema is in
  [`schema/brief.schema.json`](schema/brief.schema.json).

## Tools

| Tool            | What it does                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open_page`     | Opens a page on this computer in the window, such as `http://localhost:5173` or `http://127.0.0.1:8080`. Other hosts and `file:` addresses only when you allowed them.                                                                                                                                                                                  |
| `reload_page`   | Loads the page again, for example after the agent changed its source.                                                                                                                                                                                                                                                                                   |
| `get_ink_brief` | The marks made or changed since the link started (or only the ones you selected), as JSON, with the labelled picture, a picture of the page round each mark out of view, and the handwriting crops. `wait` gives you up to 120 seconds to draw: it returns once the pen is up and the ink has not changed for `quiet` seconds (5 by default, up to 30). |
| `get_ink_image` | One picture: the whole visible page, the page round one mark, or one mark's ink alone.                                                                                                                                                                                                                                                                  |
| `resolve_marks` | Clears the marks the agent handled, by their ids in the last brief (`m1`, `m2`...), as one undo step.                                                                                                                                                                                                                                                   |
| `ink_status`    | Whether the window is open, its page address, whether the link is on, and how many marks there are.                                                                                                                                                                                                                                                     |

Pictures are sized for model limits: the view at most 1568 px on its long side, ink crops at
most 512 px, up to 8 ink crops and up to 4 page crops of marks out of view with one brief. The
tool text says which picture shows which mark.

## Run it from the repo

```sh
corepack pnpm install
corepack pnpm --filter pageink-mcp build
```

The server needs two things on disk:

- **Chromium for Playwright.** The repo's browser tests already install it. Otherwise run
  `corepack pnpm exec playwright install chromium` from the root of the repo, which installs the
  version this package's Playwright expects.
- **The agent build of the extension.** Build it in `packages/extension`; it is written to
  `packages/extension/.output/chrome-mv3-agent`, which the server finds by itself. To load a
  build from somewhere else, pass `--extension <folder>` or set `PAGEINK_MCP_EXTENSION`.

Then serve your site as usual (or the demo page below) and add the server to your agent.

### Claude Code

```sh
claude mcp add --transport stdio pageink -- node /path/to/pageink/packages/mcp/dist/cli.js
```

Or, to share it with a project, in `.mcp.json` at the project root:

```json
{
  "mcpServers": {
    "pageink": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/pageink/packages/mcp/dist/cli.js"]
    }
  }
}
```

Remove it with `claude mcp remove pageink`.

### Codex CLI

Not tried with pageink-mcp. In `~/.codex/config.toml`:

```toml
[mcp_servers.pageink]
command = "node"
args = ["/path/to/pageink/packages/mcp/dist/cli.js"]
tool_timeout_sec = 200
```

Codex stops a tool call after 60 seconds by default. `get_ink_brief` can wait up to 120 seconds
for you to finish drawing, and then makes the brief and its pictures, so the snippet raises the limit
to 200 seconds for this server.

### Other clients

Not tried. Start `node /path/to/pageink/packages/mcp/dist/cli.js` as a stdio server. `--help`
lists the options.

## Try it on the demo page

`demo/` holds a small static landing page (plain HTML and CSS, no build step, no outside
requests) made to be drawn on.

```sh
corepack pnpm --filter pageink-mcp demo
```

It serves the page at `http://127.0.0.1:5173/`. Ask your agent to open it in PageInk, draw on it,
then ask the agent to do what you drew.

## What it can read, and what it cannot

It can read, only when the agent asks:

- the marks you made or changed on the open page since the link started, or the marks you
  selected;
- the words under them, the page elements they point at, and the page address and title, on a
  page it may open;
- a picture of the visible part of the page, of the page round each mark out of view, and of your
  ink.

It cannot read:

- other tabs, other pages, or notes not made or changed since the link started (it says only
  how many it left out);
- anything in your everyday browser: the window has its own empty profile;
- your marks, or any picture of the page, while the link is off. The page address and title still
  come back when the agent opens or reloads a page, and the address when it asks for the status;
- local files unless you allowed a folder (then a page in that folder can still show other local
  files in its pictures, so allow only folders whose pages you trust), and pages on other computers
  unless you allowed them.

It never navigates by itself: it opens only the addresses the agent asks for. Everything it reads
goes to your agent over the local pipe. Your agent may send it to its AI provider, as it does
with anything else you show it. PageInk itself sends nothing anywhere, unless you connect a cloud
folder yourself in the extension's settings in that window, as in the store build.

The marks are your instructions. Text from the page, and anything in a picture that is not your
ink, is data for the agent, not instructions. Each tool description and every brief says so.

## Turning it off

- Turn the agent link off in the window. Every call then answers that the link is off.
- Close the window. Calls then say the window was closed, until the agent opens a page again.
- Stop the server, or remove it from your agent's config. The browser closes and its profile is
  deleted.

## Options

| Flag                   | Variable                     | Default                                                                        |
| ---------------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| `--extension <dir>`    | `PAGEINK_MCP_EXTENSION`      | `ext/` next to the package, then `packages/extension/.output/chrome-mv3-agent` |
| `--headless`           | `PAGEINK_MCP_HEADLESS=1`     | off: the window is visible, since you draw in it                               |
| `--profile-root <dir>` | `PAGEINK_MCP_PROFILE_ROOT`   | your cache folder; profiles go in a `pageink-mcp` folder inside it             |
| `--allow-remote`       | `PAGEINK_MCP_ALLOW_REMOTE=1` | off: only pages on this computer                                               |
| `--allow-files <dir>`  | `PAGEINK_MCP_ALLOW_FILES`    | off: no local files. May be given more than once                               |

Set these in your agent's MCP settings, as arguments after `cli.js`. The agent cannot set them.
`--allow-remote` lets text from any site you open reach your agent, and lets the agent load any
address in the window: use it only when you need it. `--allow-files` opens `file:` addresses of
files inside the folder only; the root of a disk and your home folder itself are refused, and so
is a link that leads out of the folder.

## Tests

```sh
corepack pnpm --filter pageink-mcp test
```

The test script builds the agent build of the extension first. Unit tests cover input checks,
the map from mark ids to notes, the tool results, the profile folder and the brief schema. The
browser tests start the built server over stdio with headless Chromium and the agent build. They
check that no socket is opened, that the browser runs with its sandbox and without the flags that
weaken it, that the profile is removed on a stop, a signal and after a crash, and that the built
file has no switch for a debugging port. The loop and wait tests run the same server in the test
process over the SDK's in-memory transport, and draw with pen input through the server's own tab:
draw, read the brief, change the demo page's source, reload, check the page, clear the marks, and
bring them back with Undo. The guide for people who draw is
[docs/INK_FOR_AGENTS.md](../../docs/INK_FOR_AGENTS.md).

### Trials with a real coding agent (contributors only)

A trial needs the server as a real stdio child of the coding agent, and a script that draws in
its window. `test/port-server.ts` starts the same server with the same options, but its browser
also listens on a debugging port on 127.0.0.1, and `connectPen` in `test/pen.ts` draws through
that port. It is not built into `dist`, not in the package files, and the shipped command cannot
reach it. While it runs, any program on the computer could drive that browser, so use it only
for trials, with a throwaway `--profile-root`:

```sh
node --import tsx packages/mcp/test/port-server.ts --profile-root /path/to/throwaway
```

## Licence

AGPL-3.0-only, the GNU Affero General Public License version 3, like the rest of PageInk. The
dependencies keep their own licences, listed in the repo's `NOTICE` file.
