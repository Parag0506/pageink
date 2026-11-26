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
- On the first `open_page` call it starts one Chromium window with the agent build of the
  PageInk extension, in a fresh profile in your temp folder. It never uses your everyday browser
  or its profile. The profile is deleted when the server stops.
- It talks to that window over the browser's debugging pipe, and reads the ink by calling the
  extension's agent link in the extension's own script world, where pages cannot reach it.
- The ink brief format is `pageink.brief/1`. Its JSON Schema is in
  [`schema/brief.schema.json`](schema/brief.schema.json).

## Tools

| Tool            | What it does                                                                                                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open_page`     | Opens an address in the window: `http://localhost:5173`, `127.0.0.1`, `file:` or any http or https address you ask for.                                                                                                            |
| `reload_page`   | Loads the page again, for example after the agent changed its source.                                                                                                                                                              |
| `get_ink_brief` | The marks made since the link started (or only the ones you selected), as JSON, with the labelled picture and the handwriting crops. `wait` gives you up to 120 seconds to finish drawing: it returns once you stop for 2 seconds. |
| `get_ink_image` | One picture: the whole visible page, the page round one mark, or one mark's ink alone.                                                                                                                                             |
| `resolve_marks` | Clears the marks the agent handled, by their ids in the last brief (`m1`, `m2`...), as one undo step.                                                                                                                              |
| `ink_status`    | Whether the window is open, which page it shows, whether the link is on, and how many marks there are.                                                                                                                             |

Pictures are sized for model limits: the view at most 1568 px on its long side, ink crops at
most 512 px, and up to 8 crops with one brief.

## Run it from the repo

```sh
corepack pnpm install
corepack pnpm --filter pageink-mcp build
```

The server needs two things on disk:

- **Chromium for Playwright.** The repo's browser tests already install it. Otherwise run
  `npx playwright install chromium`.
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

In `~/.codex/config.toml`:

```toml
[mcp_servers.pageink]
command = "node"
args = ["/path/to/pageink/packages/mcp/dist/cli.js"]
```

Codex stops a tool call after 60 seconds by default, so keep `wait` under that, or raise
`tool_timeout_sec` for this server.

### Other clients

Start `node /path/to/pageink/packages/mcp/dist/cli.js` as a stdio server. `--help` lists the
options.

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

- the marks you made on the open page since the link started, or the marks you selected;
- the words under them, the page elements they point at, and the page address and title;
- a picture of the visible part of the page, and pictures of your ink.

It cannot read:

- other tabs, other pages, or notes made before the link started (it says only how many it
  left out);
- anything in your everyday browser: the window has its own empty profile;
- anything at all while the link is off.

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

| Flag                   | Variable                   | Default                                                                        |
| ---------------------- | -------------------------- | ------------------------------------------------------------------------------ |
| `--extension <dir>`    | `PAGEINK_MCP_EXTENSION`    | `ext/` next to the package, then `packages/extension/.output/chrome-mv3-agent` |
| `--headless`           | `PAGEINK_MCP_HEADLESS=1`   | off: the window is visible, since you draw in it                               |
| `--profile-root <dir>` | `PAGEINK_MCP_PROFILE_ROOT` | `pageink-mcp` in the temp folder                                               |

## Tests

```sh
corepack pnpm --filter pageink-mcp test
```

The test script builds the agent build of the extension first. Unit tests cover input checks,
the map from mark ids to notes, the tool results and the brief schema. The browser tests start
the built server over stdio with headless Chromium and the agent build, check that no socket is
opened, and run the whole loop with pen input: draw, read the brief, change the demo page's
source, reload, check the page, clear the marks, and bring them back with Undo. For drawing, the
loop test starts the server with `PAGEINK_MCP_TEST_PORT=1`, which makes its browser also listen
on a debugging port on 127.0.0.1. Any program on the computer could then drive that browser, so
the variable is for tests only: do not set it when you use the server. The guide for people who
draw is [docs/AGENTS.md](../../docs/AGENTS.md).

## Licence

MIT, like the rest of PageInk. The dependencies and their licences are listed in the repo's
`NOTICE` file.
