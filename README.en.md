# knomi

[简体中文](README.md) · English

**Know me. Know my work.** knomi is a desktop coding agent that keeps project knowledge on your machine.

| Developer | Contact email |
| --- | --- |
| **caishiqian** | **[2509600157@qq.com](mailto:2509600157@qq.com)** |

On your first day in a repository, you ask, “Where does this program start?” A month later, the question is, “Why do we still support that old archive format?” You can trace the first answer through the code. The second often lives in the head of the person who made the decision. knomi gives both answers a place on the same workbench.

The name comes from *know me*. Our ambition is an agent that can build on the relationships you have verified, the investigations you have done, and the preferences you choose to keep. Pair with it to read code, delegate a scoped change under your team's rules, or ask it to teach you an unfamiliar module. Your notes, selected Skills and permissions shape the role.

![knomi inspecting its own TypeScript project, with the entry point and dependencies in the right pane](docs/images/readme-project-en.png)

*Desktop capture. Project conversations are on the left, the analysis is in the middle, and the graph is focused on knomi's main.ts entry point. Selecting a node reveals its description and evidence paths.*

## Get started

Install **Node.js 22.16 or later** and npm. From the source checkout, run the following commands in a graphical desktop session.

```sh
npm ci
npm start
```

### Start your first conversation

When you first open knomi, you can start chatting with the local **me** profile without signing up. Click **Choose workspace** in the message box and select the project folder you want to explore. For a first run, select **Local demo**, click **Map project**, then send the message. When the scan finishes, open **Project graph** to see where the program starts and how its components connect.

![The knomi chat screen with workspace and model selectors in the message box and the Project graph button below](docs/images/start-using.png)

### Connect a model API

To ask open-ended questions about the code, connect your own model API.

1. Open **Settings → Model configuration**. Choose a DeepSeek preset or add an OpenAI-compatible Chat Completions endpoint.
2. Enter the API base URL, model ID and your own API key. For DeepSeek, use `https://api.deepseek.com` with a model such as `deepseek-flash`. Include a `/v1` prefix if your gateway requires it.
3. Choose **Save and use** and check the model selector in the composer. The official DeepSeek endpoint can also use `DEEPSEEK_API_KEY` from the environment that starts knomi. [Example configuration](config.example.json) · [DeepSeek documentation](https://api-docs.deepseek.com/)

knomi currently runs locally. SQLite holds conversations and profiles, and model credentials are stored in your local user-data directory. A remote model receives the context, attachments and tool results needed for the request you send. The online sign-in, cloud sync and Skill marketplace services are pending.

## A project graph for people and agents

**Map project** reads manifests, declared entry points and module references. It distinguishes containment, entry points, imports and external dependencies. A developer can pan, zoom and follow neighbors in the canvas. The agent can consult the same graph during an ordinary conversation. Ask “What uses this component?” and then “Add the migration decision to its notes.”

The graph gives a new teammate a starting point with evidence they can check. Follow a relationship back to source. Take the component Markdown into a handoff or an architecture archive.

| Design | How it works |
| --- | --- |
| One graph per checkout | The canonical workspace path determines a stable project ID. All conversations for that checkout share one `graph.json` in knomi's project library |
| Evidence-backed edits | Nodes and directed edges have stable identities. Updates carry a `baseRevision`; stale writes require a fresh read. Rescans preserve manually maintained nodes and recorded removals |
| Two ways to read | The canvas, the agent's lookup tools and `components.md` share one graph. The Markdown carries a revision marker and can be rebuilt from the committed graph after interruption |
| Companion files | **Project files** opens a file tree above the toolbar and a reader on the right. Imported files and project notes live under the library's `files/` directory outside the source checkout |

Explore the shipped example: 19 nodes and 43 relationships from an actual local analysis of the Claude Code reference repository, with original descriptions and relative evidence paths. The extensions directory also contains the Skill that knomi loads at runtime. [Extensions and installation](extensions/README.md) · [Example graph](extensions/graphs/claude-code/graph.json) · [Component notes](extensions/graphs/claude-code/components.md)

![The diff component, its registration entry and evidence in the shipped graph](docs/images/readme-graph-detail-en.png)

### Graph roadmap

The baseline scanner bounds the number of files and sampled modules. It labels filename-based entry points as candidates. Manifests and selected JS/TS module relationships are covered; cross-language calls can require source inspection and additional evidence.

- [ ] Expand language and resolver support, starting with TypeScript path aliases, dynamic imports and common monorepo layouts.
- [ ] Refresh affected nodes from file changes and relocate evidence when files move.
- [ ] Add revision comparison, edit history and reviewable merges for human annotations.

## What knomi remembers

| Layer | Who supplies it | When it is used |
| --- | --- | --- |
| Personal project memory | You edit conventions, preferences and lessons in **Memory**. They are stored by profile and workspace | Reloaded when the same profile returns to the same project, across chats and restarts |
| Team instructions | A version-controlled `KNOMI.md` at the project root | Read on each turn for shared commands, directory boundaries and team practices |
| Project knowledge | The graph, generated component notes and companion files | The model sees a short index and can retrieve relevant nodes, notes and source files when helpful |
| Conversation history | Original messages, tool outcomes and completed steps | Stored by turn. Older complete turns can be summarized as the input approaches its budget. The original transcript remains readable and exportable |

For instance, save “When adding an archive field, verify that older conversations still import.” The next time you ask for an archive change in this project, knomi can use that convention alongside the code. Today you explicitly maintain long-term preferences. Proposing lessons from past work for your approval is a direction for future development.

![A project convention stored for a local profile](docs/images/readme-memory-en.png)

## Conversations you can hand off

Hover over a chat in **Projects**, **Pinned** or **Recent chats** to reveal its pin and **…** buttons. Hover over or click **…** and choose **Share chat → Save Markdown** to share that conversation as a file that knomi can import again. The same menu lets you rename or delete the chat. The deletion dialog names the chat and requires a separate **Confirm deletion** action.

Export one message below its bubble, one conversation from the top bar, or a profile or entire device from **Chat history**. The Markdown contains a human-readable transcript and a plaintext data section for re-import. JSON works well for programmatic migration. Native knomi archives preserve message IDs, attachments and activity. Merges deduplicate messages; importing a separate copy preserves conflicting versions.

The same import dialog accepts **text conversations** from other applications. Unzip the downloaded export and select the JSON file.

| Input | What is imported |
| --- | --- |
| ChatGPT `conversations.json` | The branch ending at `current_node`, followed through parent links. Alternative branches stay separate from the imported transcript |
| Claude export JSON | Human and assistant text in `chat_messages`, including text content blocks |
| Portable message JSON | A `{ "messages": [...] }` object or an array of `role/content` messages. Foreign media and credentials are not fetched. System prompts do not become executable instructions |

A teammate can merge a knomi archive into their own local profile, select their checkout and continue. Conversations and project files travel separately, so you can choose which chat, graph or notes to share. Archives are plaintext and contain the selected transcript and any included native attachments.

![Markdown export and history import options in knomi](docs/images/readme-history-en.png)

## Desktop features

- **Optional project binding.** A global **New chat** starts without a project and appears in **Recent chats** after sending. A chat started from a project row preselects its directory. Before sending, hover over the workspace picker and use **×** to detach it. Choosing a different folder from a bound conversation opens a new chat with your unsent draft; the previous conversation stays with its original project.
- **Sidebar project management.** Use **…** on a project row to change its display name for this profile. The composer continues to show the actual directory name. The deletion dialog shows the directory and number of linked chats. Confirmation removes the project and its chats from this profile while keeping source files, project knowledge and memory.
- **Context at a glance.** The default window is **300,000 tokens**. In **Settings → General**, set model steps per turn (default **2,000**) and output tokens per ordinary call (default **20,000**). The ring next to the model selector distinguishes API-reported usage from estimates. The provider determines the actual window and output capabilities.
- **Tool results in long tasks.** The newest tool batch is sent in full when it fits. Earlier batches use bounded receipts, and the agent can retrieve exact ranges from the local conversation. Oversized fresh results can also be paged. [Design and references](docs/tool-context.md)
- **A readable transcript.** Tool calls, intermediate step notes and displayable reasoning supplied by the provider share a bounded, scrollable activity area. It collapses when the final answer is ready and can be reopened.
- **Resizable workbench.** Drag the dividers on either side of the conversation. Use `⌘ +`, `⌘ −` and `⌘ 0` to zoom in, zoom out and reset on macOS. Use `Ctrl` on Windows and Linux. These shortcuts also work while the embedded webpage has focus.
- **Scoped work.** Preview file changes, choose one of three permission modes, attach a Markdown Skill, and select, drop or paste files and images. File tools operate inside the selected workspace and its project library.
- **Web and scheduled work.** Search public sources and read them in a right-hand pane. Scheduled tasks use their saved model and permissions and write to separate result conversations. The desktop process runs the schedule and can catch up once per overdue task on restart.

## Source map

```text
src/main.ts, preload.cts    Electron windows, IPC and native dialogs
src/ui/                    React chat, project graph, browser and settings
src/agent.ts, provider.ts  Agent loop, streaming responses and tool calls
src/context.ts, store.ts   Context budgeting, compaction and local history
src/project-scan.ts        Evidence from manifests and module references
src/library.ts             Project files, graph revisions and Markdown notes
extensions/                The built-in Skill and portable graph example
tests/                     Core regression and desktop end-to-end tests
scripts/, docs/            Build, distribution, design notes and screenshots
```

| Command | Purpose |
| --- | --- |
| `npm test` | Type-check, build and run core regression tests |
| `npm run test:desktop` | Run Electron end-to-end checks in temporary profiles on a graphical desktop |
| `npm run package` | Package the current OS and architecture. Targets also accept `win32 x64`, `linux x64` or `darwin arm64` |

The main process owns SQLite, model connections, file tools and scheduling. The renderer accesses them through an isolated preload bridge. Set `KNOMI_HOME` to use a separate data directory for study or testing. The repository includes design notes in Chinese on [architecture and storage](docs/knomi-v1.md), [the project workbench](docs/knomi-v0.2-design.md) and [settings and web tools](docs/knomi-v0.3.md).

Original knomi work is available under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies and reference material.
