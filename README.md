# Pi Agents

Run a focused task in a separate Pi session. The parent receives the final report and a count of tool calls. The child has its own instructions and sees the delegated task. It does not receive the parent transcript or load user extensions.

## Installation

With Pi installed, run the following command.

~~~sh
pi install git:github.com/svjszn/pi-agents
~~~

Restart Pi or run `/reload`. To uninstall, run `pi remove git:github.com/svjszn/pi-agents`.

## Commands

| Command | Action |
| --- | --- |
| `/agents` | Browse agents and their instructions with Tab. Press N to create, E to edit or D to delete an override. |
| `/agents list` | List available agents. |
| `/scout <task>` | Trace code and report findings with file references. |
| `/lens [task]` | Review a specified scope or the current working tree. |
| `/agents run <name> <task>` | Run an agent by name. |
| `/agents stop` | Stop active child runs. Esc also cancels a manual run. |

Manual commands send the final report to the parent for a response. The parent model can also delegate through the `task` tool. Both child and parent requests can use provider credits. Child transcripts stay in memory. The report becomes part of the parent session.

Scout uses read, find, grep and ls. Lens also has Bash for inspecting changes when allowed. To restrict shell access, use Pi Permissions or Pi Modes. Under Ask, review child actions in the parent window. Choose Deny, Allow once or Allow for this run. Plan and Deny restrict the child to read and search. Changing the policy or plan cancels active runs.

## Custom agents

Use `/agents new` and save with Ctrl+S. The first line selects global or project scope. Global files live in `<agent-dir>/agents/`. Trusted project files in `.pi/agents/` take precedence. Editing a built-in creates an override. Deleting the override reveals the underlying definition.

The Markdown body contains the instructions. Frontmatter sets the name, description, optional model ID and optional tools. An empty tools array disables all tools. Without a model override, children use the current model. Each run has a budget of 100 tool calls.

## Development

Use Node.js 22.19.0 or later. Pi loads the TypeScript entry point directly. The tests exercise the compiled output.

~~~sh
npm ci
npm run check
npm test
~~~

To include integration tests, clone and build [pi-modes](https://github.com/svjszn/pi-modes) and [pi-permissions](https://github.com/svjszn/pi-permissions) alongside this repository. Set `PI_PACKAGES_TEST_ROOT` to the absolute path of their parent directory before running `npm test`.
