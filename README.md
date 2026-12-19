# Council

English | [Azərbaycanca](README.az.md)

A group chat with your own team of AI specialists. You sit at the head of the table, everyone else is a subagent with its own profession, model, skills and character. They read each other, disagree, hand questions over, send you sketches and documents, and work in your project folder when you connect one.

It runs on your computer, on top of the Claude Code or Codex you already use. There is no account to create, no API key to paste and nothing to install with npm.

Made by Vugar Safarzada.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/chat-dark.png">
  <img alt="Three specialists work towards a goal for a coffee brand until it is reached" src="docs/chat.png">
</picture>

## Run it

You need:
- [Node.js](https://nodejs.org) 22 or newer
- At least one of these, signed in: [Claude Code](https://code.claude.com/docs) or [Codex](https://developers.openai.com/codex). Agents run on your own subscription, and every answer counts towards its limit.

```bash
# Install one of them or both, then start it once and sign in
npm install -g @anthropic-ai/claude-code
claude

npm install -g @openai/codex
codex

# Council
git clone https://github.com/vugarsafarzada/council.git
cd council
npm start
```

Open http://localhost:4950. On the first start it asks for your name, because agents will use it. You can change it later at the bottom of the sidebar.

The server runs as long as the terminal is open. Stop it with Ctrl+C. To update, run `git pull` and start it again.

Optional tools:
- Google Chrome, Edge, Brave or Chromium, so agents can make PDFs. Without one, documents arrive as `.md`.
- ffmpeg, so agents can look at videos as nine frames.
- poppler, so Codex agents can read PDFs.

Tested on macOS. It should work on Linux. Windows has not been tested.

## First steps

1. Press **New topic**, give it a name and choose who sits at the table. There are 24 specialties, and you can create your own from a description.
2. Each member finds skills that fit its profession, then the chat opens.
3. Write to everyone, or address people:

| You write | What happens |
| --- | --- |
| A plain message | Every member looks at it and speaks, reacts or stays silent |
| `@Maya` | Everyone sees it, only Maya answers |
| `@all` | Every member answers |
| `#Topic name` | Opens the conversation of another topic to this table, up to that moment |
| `/goal` and a text | The members keep working until that goal is reached |

![Choosing who sits at the table](docs/new-topic.png)

## What it can do

- **Real work in your project.** Connect a folder and members read it, change files and run commands there. Every change is shown under the message with its differences and an undo button.
- **Claude and Codex at one table.** Every agent has its own provider, model and effort, and you can change them at any time. A model either follows the newest version by itself or stays on the one you choose, such as Opus 4.8 or GPT-6 Sol.
- **One by one or in parallel.** One by one, each member hears the previous one. In parallel, everyone answers at once and reacts in the next round. Depth sets the number of rounds: 1, 2 or 4.
- **Fewer tokens.** A message for everybody wakes only the members it concerns: a cheap model (Haiku, or the cheapest Codex model of the room) picks one or two of them, and you can switch this to everybody in the panel. Each turn reads the latest 30 messages and a summary of the older ones, long older messages and long lists of changed files are shortened, and long skills are described and opened only when needed. The panel shows what every topic spent, by member, and every answer shows its own tokens.
- **Learning.** Agents keep what you teach them. When you criticise something, say what you liked or state a wish, the agent writes a lesson into its own `LEARNING_LOGS.md` and applies it in every topic from then on. Lessons you say are for everyone go into `GENERAL_LEARNING_LOGS.md`, which all agents follow. A mistake an agent only noticed itself is kept after you agree. You can read, add and delete lessons on the agent pages. Lessons are general rules, but they do carry what you said from one topic into the others.
- **Rewind.** Take back one of your messages: it and everything after it disappear, and its text and files return to the message box. Changes the members made to project files since then can be undone too.
- **Files both ways.** Drop, pick or paste images, PDFs, audio and video. Agents send PDFs, drawings, media from the web and media they saved on this computer, such as a screenshot in `.council/tmp/`. They cannot hear audio.
- **Separate rooms.** An agent in two topics does not carry anything from one to the other unless you open it with `#`. When you add someone to a running topic, you decide whether they see the earlier history.
- **Skills.** Agents reuse what is in `skills/`, download from [skills.sh](https://skills.sh), or write their own. You can also paste a GitHub, skills.sh or `.md` link.
- **MCP servers.** Connect one to a single agent by address or by command, and test it on the spot.
- **Portraits, custom instructions and temperaments** for each agent.
- **Azerbaijani, English and Russian** interface, light and dark themes, phone layout. Agents start in the interface language and follow you when you switch.

![The page of one agent](docs/agent.png)

## Goals

Without a goal a discussion ends after the rounds you chose. With one it goes on by itself. Type `/goal` and what you want to reach, or press the target button. Say what counts as finished, because that is what decides the end.

- Whenever the conversation pauses, a facilitator you do not see in the chat reads it and decides who takes the next step. It uses the model of one of the members at low effort.
- When only you can answer something, a member asks you and the work waits. Your answer starts it again, or let them go on without it.
- The goal ends when the chat shows proof: a finished file, a decision, a command that passed. Plans and promises do not count.
- The bar above the chat shows the current step. Pause, continue, change or delete the goal there, or with `/goal pause`, `/goal resume` and `/goal delete`. The stop button pauses it too.
- It pauses by itself after 40 steps without a word from you, when nobody has anything new to say, after an error, and when the server restarts.

A goal can use a lot of your Claude or Codex limit, since every step is at least two model calls. The panel shows how much.

## Working on a project

Press **Connect a folder** while creating a topic, or later in the panel on the right, and choose what members may do there:

| Access | What it allows |
| --- | --- |
| Read | Look through the files and search them |
| Write | Also create, change and delete files |
| Full work | Also run commands: tests, builds, git, scripts |

- **Commands run in a sandbox** on macOS. They write only inside the folder, have no internet, and cannot reach Council itself or your keys, documents and browser data. They can read other places on the disk and talk to programs on your own computer, such as a local database.
- **A command that needs more**, such as `npm install` or `git push`, shows a card in the chat with the command and the reason. You allow it once, always in this topic, or reject it. It then runs with your permissions. On Linux and Windows there is no sandbox, so every command asks.
- **Undo** puts a file back as it was before that message, unless it has changed again since. Very large projects (over 6000 files) and large files show only what was changed with the file tools, not what commands changed. Use git as well.
- Files with secrets (`.env`, private keys and similar) are closed to the file tools. Commands can still read the ones inside the project, because your program needs them to run.
- The folder belongs to the topic, so every member of that topic works in the same one. Other topics do not see it.

### Project knowledge

`.council/learned` in the folder holds what members learned about the project: how code is written there, where things are and why, how the team works. Council makes the folder when you connect a project.

- Files directly in `learned/` (such as `GENERAL_RULES.md`) are for everyone. Each specialty has its own folder, such as `frontend/` or `backend/`, with a `README.md` as its index.
- A member reads only the files for everyone and the folder of its own specialty, and opens the rest only when a task crosses into it. Read it before working, act by it, and look there first with a question.
- What a member learns about the project in its specialty goes into its folder, in English, so that any AI agent understands it.
- A member with no folder of its own asks you once, before its first real job, whether it should learn the project first. If you say yes, it studies how work has been done so far, writes its folder and asks the team lead (or you) to review it. If you say no, it goes on without.
- Unlike the log and the temporary files, `learned/` is not hidden from git, so the knowledge can be shared with the repository.

### Progress log

Everything that happens in a topic is written to `.council/logs` in its folder: every message in full, what each member read, changed, created and deleted, every command with its exit code and the end of its output, the permissions you gave or refused, the steps the facilitator chose and the settings you changed. Each line starts with the date, the time, the topic and who did it. Every topic has its own folder there (`INDEX.md` says which), and what was said is kept apart from what was done, one file a day:

- `<topic>/conversation/YYYY-MM-DD.log`: messages, decisions, questions and answers, the files each message changed. Members search here before they ask a question.
- `<topic>/activity/YYYY-MM-DD.log`: what members read and ran, commands with their output, permission requests.

A single `PROGRESS_LOG.log` of an older version is split into this layout the first time it is written to, and kept in `.council/backup`.

- Topics without a folder write the same log in the folder Council was started from (`COUNCIL_HOME` changes it).
- The log only grows. Deleting or resetting a topic leaves it, and members cannot change or delete it, not even with a command.
- Members keep their temporary files and folders in `.council` too, next to the log, instead of scattering them over the project.
- `.council/.gitignore` keeps the log and the temporary files out of git, because they hold whole conversations. Delete that file if you want to commit them too.

## Privacy and safety

- The server only accepts connections from your own computer. Your conversations go to Anthropic or OpenAI through the tool you signed in to, and nowhere else by design. Agents can also search the web, and skill searches go to skills.sh.
- Each agent can read only the messages and files it is allowed to see, plus its own skills. Your folders and the terminal stay closed until you connect a folder to a topic.
- What members read in a connected folder is sent to Anthropic or OpenAI, like the rest of the conversation. Look at changed code before you run it yourself.
- Only text files are kept from downloaded skills, never scripts.
- Keys of MCP servers are stored unencrypted in `data/agents/`, readable only by your user account, and are not sent back to the browser.
- An MCP server runs with your permissions and its agent uses it without asking each time. One with access to files can also read other topics. Connect only servers you know.
- Codex agents also see your `~/.codex/AGENTS.md`.

## Settings

Set these as environment variables, for example `PORT=4800 npm start`.

| Variable | Meaning |
| --- | --- |
| `PORT` | Port of the server, 4950 by default |
| `COUNCIL_USER` | Your name, so it is not asked for |
| `COUNCIL_DATA` | Folder for agents, topics and files, `data/` by default |
| `COUNCIL_SKILLS` | Folder for skills, `skills/` by default |
| `COUNCIL_HOME` | Where topics without a folder keep `.council/logs`, the folder Council was started from by default |
| `COUNCIL_CLAUDE`, `COUNCIL_CODEX`, `COUNCIL_CHROME` | Paths to the programs, if they are not found |

## If something does not work

- **"Port 4950 is busy"**: Council is probably already running, so just open the page. Otherwise choose another port.
- **"Claude Code: not found"** in the terminal: the `claude` or `codex` command is missing. One of them is enough.
- **An agent cannot answer**: the note in the chat says why, usually a missing sign-in or a reached limit. Fix it and press **Try again**.

## For developers

Plain HTML, CSS and JavaScript in the browser, plain Node.js on the server, no dependencies and no build step.

| Path | Content |
| --- | --- |
| `public/` | The interface. Texts in all languages are in `public/js/strings.js` |
| `server.js`, `lib/` | Server, turn taking, goals, Claude and Codex engines, skills, MCP and files. The project folder is in `lib/workspace.js`, the sandbox in `lib/sandbox.js` |
| `data/`, `skills/` | Created on your computer, never committed |
| `test/` | `npm test` |

`npm run dev` restarts the server when the code changes.

## Licence

[MIT](LICENSE), © 2026 Vugar Safarzada. The icons and the typeface keep their own licences, see below.

## Credits

Icons: [Lucide](https://lucide.dev) (ISC). Typeface: [Commissioner](https://github.com/kosbarts/Commissioner) (OFL). Their licences are in `public/`.
