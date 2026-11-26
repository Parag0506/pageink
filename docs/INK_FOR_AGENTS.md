# Show your coding agent what you mean, with ink

This guide is for people. It explains how to draw on a web page and have a coding agent act on the
drawing.

## What it is

You draw on your web page with PageInk: you circle a button, cross out a section, or write "blue"
next to a heading. Your coding agent reads those marks, with the page elements each one points at,
and changes your code to match. Then it reloads the page and clears the marks it handled.

There are two ways to do this:

- **pageink-mcp**, a small program in this repo that your coding agent starts on your computer. It
  opens its own browser window, where you draw, and the agent reads your marks when it asks.
- **Copy for agent**, an item in the bar's **More** menu. It puts a picture of the page with your
  ink, and a text description of the marks, on your clipboard. You paste them into a chat.

It was tried with Claude Code. Other tools that can start a local stdio MCP server should work,
but they have not been tried.

Tried with Claude Code 2.1.322 on 26 November 2026, on the demo page in this repo. A script drew
the marks with pen input, and Claude Code got only a short instruction: open the page, wait for my
ink, change the files to match, reload, and clear the marks. It read the marks through pageink-mcp
and made the right change in three trials out of three:

- a ring round a button with the word "blue" written next to it, and a section crossed out;
- a box drawn in a gap with "FAQ" written in it, and a heading underlined with "bigger" next to it;
- an arrow from one card to another, and a paragraph struck out.

What those trials showed, and what still holds:

- The ink says where and roughly what. The agent chose the details itself, such as the shade of
  blue and the questions in the FAQ, and said so. It made the FAQ full width, not the size of the
  box.
- An arrow can mean more than one thing. The agent read "move this card to the front" and said it
  could swap the two cards instead.
- The agent may change a little more than you drew, such as a menu link to a section it removed. It
  said so each time.
- The agent reads your marks once you have stopped drawing for a few seconds. If you pause for
  longer in the middle, it may read only the first part: draw the rest and ask it again.

The automated tests run the whole loop with a script that plays the agent: draw, read the marks,
change the page, reload, clear the marks, and bring them back with Undo. Codex CLI, Cursor, VS
Code, Gemini CLI, Claude Desktop and ChatGPT have not been tried. pageink-mcp is a standard local
MCP server over stdio, so a tool that can start such a server should be able to use it.

## What you need

- Node.js 22.12 or later on the 22 line, Node 24, or Node 26 or later.
- This repo, cloned, with its packages installed. pageink-mcp is not on npm yet.
- Chromium for Playwright. The repo's browser tests use the same one.
- The agent build of the extension, and pageink-mcp itself, both built from the repo.

From the root of your clone:

```sh
corepack enable
corepack pnpm install
corepack pnpm exec playwright install chromium
corepack pnpm --filter pageink-extension build:agent
corepack pnpm --filter pageink-mcp build
```

The agent build is written to `packages/extension/.output/chrome-mv3-agent`, where pageink-mcp
finds it by itself. The server is `packages/mcp/dist/cli.js`.

The agent build is a separate build of the extension. It is in no store. It has the same
permissions as the store build, and it adds the agent link (below). Store builds carry none of the
agent link's code, and a test checks that.

In the snippets below, replace `/path/to/pageink` with the folder of your clone.

## Add pageink-mcp to your coding agent

Each tool starts the server itself, as `node /path/to/pageink/packages/mcp/dist/cli.js`. You do
not start it by hand.

### Claude Code

```sh
claude mcp add --transport stdio pageink -- node /path/to/pageink/packages/mcp/dist/cli.js
```

This adds it for you in the current project. Add `--scope user` before `pageink` to have it in
every project, or `--scope project` to share it with the project in `.mcp.json`. That file looks
like this:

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

```sh
codex mcp add pageink -- node /path/to/pageink/packages/mcp/dist/cli.js
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.pageink]
command = "node"
args = ["/path/to/pageink/packages/mcp/dist/cli.js"]
tool_timeout_sec = 150
```

Codex stops a tool call after 60 seconds by default. `get_ink_brief` can wait up to 120 seconds
for you to finish drawing, so the snippet raises the limit for this server.

### Cursor

In `.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for every project:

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

### VS Code

In `.vscode/mcp.json` in your project:

```json
{
  "servers": {
    "pageink": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/pageink/packages/mcp/dist/cli.js"]
    }
  }
}
```

### Gemini CLI

```sh
gemini mcp add pageink node /path/to/pageink/packages/mcp/dist/cli.js
```

This writes to `.gemini/settings.json` in your project. Add `--scope user` to write to
`~/.gemini/settings.json` instead. The entry looks like this:

```json
{
  "mcpServers": {
    "pageink": {
      "command": "node",
      "args": ["/path/to/pageink/packages/mcp/dist/cli.js"]
    }
  }
}
```

### Other tools

Start `node /path/to/pageink/packages/mcp/dist/cli.js` as a local stdio server.
`node packages/mcp/dist/cli.js --help` lists the options.

## Your first session

- Serve your site as you always do, for example on `http://localhost:5173`. To try it first on a
  small demo page that comes with the repo, run `corepack pnpm --filter pageink-mcp demo`. It
  serves the page at `http://127.0.0.1:5173/`.
- Ask your agent to open the page in PageInk. For example: "Open http://localhost:5173 in
  PageInk." The agent calls `open_page`, and a Chromium window opens with your page.
- Draw on the page in that window. Turn on **Draw** from the bar on the page, or press
  **Alt+Shift+D**, then draw with the mouse. Or hold **Alt** and drag. A pen draws with no switch.
- Tell the agent to apply the ink. For example: "Do what I drew." It reads your marks with
  `get_ink_brief`, and it sees a picture of the page with a number next to each mark.
- The agent changes your code. Then it reloads the page with `reload_page`, looks at the result,
  and clears the marks it handled with `resolve_marks`.
- If a mark was cleared too soon, press **Undo** on the bar. The marks come back.

You can also ask the agent to wait while you draw. `get_ink_brief` can wait up to 120 seconds. It
answers once you have stopped: the pen is up and nothing has changed in your ink for 5 seconds.
The agent can ask for a longer pause, up to 30 seconds. You can keep drawing after it answers, and
ask it to read again.

To send only some of your marks, select them with the lasso, then ask the agent to read only the
selected marks.

## What the marks mean

PageInk names the shape of each mark and finds the page elements it points at. The agent gets the
name, the elements and the picture. It decides what to do, and it can ask you when a mark is
unclear. The brief tells it what each shape usually means:

| You draw                            | It usually means                                 |
| ----------------------------------- | ------------------------------------------------ |
| A ring round something              | This element                                     |
| A box drawn round one element       | This element                                     |
| A frame round empty space or blocks | Add a new region here                            |
| A line under words                  | Emphasise or change this text                    |
| A line through words (strike)       | Remove                                           |
| A cross over something              | Remove                                           |
| A scribble over something           | Remove                                           |
| An arrow                            | Move this there, or point at something           |
| Handwriting                         | Your words, which the agent reads from a picture |

PageInk does not read handwriting itself. The agent's model reads it from a picture of your ink
alone on white.

A word written next to a shape belongs to that shape. "blue" written beside a ringed button is one
request: make this button blue. An arrow from a word to an element works the same way, and so does
a word written inside a frame.

Tips:

- Leave a short pause between drawing a shape and writing its word. Strokes drawn within about 1.5
  seconds of each other, and close together, join one note. A pause, or a little space, keeps the
  shape and the word apart, and the brief still joins them as one request.
- Write the word near its shape, and soon after it. A word joins a shape when it is within about
  120 pixels and 30 seconds of it.
- Write in clear space. Words written over a block of the page may not be read as handwriting.
- Draw a ring or a box with a little room round the element. A box that fits one element points at
  that element.
- When a mark is unclear, the agent should ask. The pictures go with every brief, so it can check
  the shape for itself.

## Copy for agent, for a chat

**Copy for agent** in the bar's **More** menu puts two things on your clipboard: a picture of the
visible page with your ink and a number next to each mark, and a text brief that describes each
mark and the page elements it points at. Paste them into a chat with an AI assistant. When you
have marks selected with the lasso, it copies only those.

It needs no helper program and no network. If the browser cannot put the picture and the text on
the clipboard together, it copies the text and saves the picture as a file, and the bar says so.
Add the file to the chat too.

Copy for agent is in version 0.2.0 ([changelog](../CHANGELOG.md)). Which chat sites take a pasted
picture and text together has not been tested.

## What the agent can read, and what it cannot

Through pageink-mcp, and only when it asks, the agent can read:

- the marks you made or changed on the page open in the helper's window since the agent link
  started, or the marks you selected;
- the words under them, the page elements they point at, and the page address and title;
- a picture of the visible part of the page, a picture of the page round each mark that is out of
  view, and pictures of your ink.

It cannot read:

- your everyday browser, its tabs or its notes. The helper's window has its own new, empty
  profile;
- other tabs or other pages in the helper's window;
- marks not made or changed since the agent link started. The brief says only how many it left
  out;
- anything at all while the agent link is off.

The link starts when the agent opens its first page in a session. **Start fresh** on the agent
chip starts it again from now.

Your marks are your instructions. Text from the page, and anything in a picture that is not your
ink, is data for the agent, not instructions. Every brief and every tool description says so. A
page cannot add marks: PageInk draws only from real input, and ignores input a page script makes
up.

Everything pageink-mcp reads goes to your agent over the pipe it was started with. Your agent may
send it to its AI provider, as it does with anything else you show it. PageInk itself sends nothing
anywhere, unless you connect a cloud folder yourself in the extension's settings in that window, as
in the store build. [PRIVACY.md](../PRIVACY.md) has the details.

## How to turn it off

- **Turn the link off in the window.** The agent chip on the bar says "Agent link on since" and a
  time. Click it, then **Turn agent link off**. Every call then answers that the link is off.
  Only you can turn it on again, from the same menu.
- **Turn ink off for the site** from the bar's **More** menu. The agent then reads nothing there.
- **Close the window.** Calls then say the window was closed, until the agent opens a page again.
- **Stop the helper, or remove it from your agent's settings.** The window closes, and its profile
  is deleted, with the notes made in it. The profile is in your own cache folder. If the helper
  crashes, the profile it leaves is deleted the next time it starts.

## Limits

- **Its own window.** pageink-mcp draws only in the Chromium window it starts, in a new profile. It
  cannot use your own browser or your own profile. Sign-ins and cookies from your everyday browser
  are not there.
- **Store versions.** The extension from a store has no agent link, so pageink-mcp cannot read ink
  from it. Copy for agent, from version 0.2.0, is the way to share ink from your own browser.
- **Frames.** pageink-mcp reads the top page only. Ink drawn inside a frame, such as a page from
  another site shown inside yours, is not in its brief.
- **Canvas apps.** On a page drawn on one canvas, such as some design and whiteboard apps, there
  are no page elements to point at. The brief can name only the canvas and where you drew on it.
- **`file:` pages.** The agent can open a `file:` address. The extension runs there only when
  file access is allowed for it, which is the case for the window pageink-mcp starts. If the agent
  says the page has no agent link, serve the file over http and open that address instead.
- **One window, one tab.** The helper drives one tab. It never navigates by itself: it opens only
  the addresses the agent asks for.
- **Big pages.** The main picture shows the visible part of the page. Each mark outside it comes
  with a picture of the page round it, up to four, and the agent can ask for a picture round any
  other mark.
- **Arrows.** When an arrow starts or ends on text inside a card, a list item, a table row or a
  section, the brief names both the text and the card, so the agent can tell which you meant. It
  still has to choose between "move" and "swap" itself.

## Troubleshooting

These are the messages the tools give, and what to do.

- **"The extension folder has no build in it."** Run
  `corepack pnpm --filter pageink-extension build:agent`, or point pageink-mcp at the build with
  `--extension <folder>` or `PAGEINK_MCP_EXTENSION`.
- **"Chromium did not start: ..."** Install it from the root of the repo with
  `corepack pnpm exec playwright install chromium`, then ask the agent to open the page again.
  This installs the Chromium that matches the Playwright version of the repo.
- **"Chromium could not start its sandbox on this Linux system ..."** pageink-mcp keeps the browser's
  sandbox on. Allow unprivileged user namespaces, as the message says, then try again.
- **"This page has no agent link."** The window must load the agent build, not a store build, and
  the page must be an http or https page, or a `file:` page with file access allowed. Check that
  `--extension` or `PAGEINK_MCP_EXTENSION`, if you set one, names the agent build.
- **"The person has turned the agent link off in the browser window."** Turn it on with the agent
  chip on the bar, if you want the agent to read your marks.
- **"No marks on this page since the link started."** Draw on the page in the helper's window,
  not in your everyday browser. Marks not made or changed since the link started, or since **Start
  fresh**, are left out.
- **"The page is still loading, so its marks are not counted yet."** Ask again in a moment.
- **"The browser window was closed. Call open_page to open it again."** Ask the agent to open the
  page again. A new window starts, with no marks.
- **"The page did not load: ..."** Check that your site is running at that address.
- **"The last brief has no mark m4."** Mark ids are numbered again in every brief. The agent should
  read the brief again and use its ids.
- **"Mark m2 is not on the page now: ..."** The element the mark pointed at is gone, often because the
  agent's own change removed it. The note waits in the **Moved notes** tray on the bar.
- **A tool call stops after 60 seconds in Codex CLI.** Raise `tool_timeout_sec` for the server, as
  in the snippet above, or ask the agent to wait for less time.
- **"Could not reach the clipboard."** after **Copy for agent**: the brief and its picture are
  saved as files instead. Add both to the chat.

More about the server, its options and its tests: [packages/mcp/README.md](../packages/mcp/README.md).
The brief format: [docs/CONTRACT.md](CONTRACT.md) section 7.
