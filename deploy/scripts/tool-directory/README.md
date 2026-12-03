# Tool directory and on-demand tools

Agents that are given every connection's tools up front can overflow the model's
context window. A Reliora run with about 420 tools carried about 477 KB of schemas and
failed with "maximum context length 204800" before doing any work.

Paperclip already has on-demand loading per connection (`config.onDemandTools`). An
on-demand connection's tools are left out of the agent's tool list. The agent sees two
virtual tools instead, `search_tools` and `run_tool`. `run_tool` applies the target tool's
own policy, approvals and rate limits.

The company skill `tool-directory` tells agents how to use them. It lists the exact tool
names of every on-demand connection, plus the connection tag that tells two connections'
same-named tools apart.

## Steps

```sh
export PAPERCLIP_BOARD_KEY_FILE=~/.paperclip-board-key   # 0600
# 1. Generate the skill from the live catalog (one argument per on-demand connection).
node generate-skill.mjs <companyId> /tmp/tool-directory.md "Loc-OpenProject" "TryPost" ...
# 2. Create the skill and add it to every agent with a skill list.
node install-skill.mjs <companyId> /tmp/tool-directory.md        # dry run
node install-skill.mjs <companyId> /tmp/tool-directory.md go
# 3. Switch the connections (connection id prefixes). "off" reverts. "check" only reads.
node set-on-demand.mjs on <id8> <id8> ...
```

Rerun step 1 and update the skill whenever a connection's tools change.

## What stays loaded directly

- Connect Hub. All Google access goes through it, and its router tools are already a
  search-and-execute pattern.
- Composio, which is small.
- The main GitHub connection used by engineers.

## Choosing connections

Before switching a connection, search the company skills, AGENTS.md files and routines for
its tool names. Connections that nothing names are safe to switch first. Connections that
skills name directly (TryPost, Ghost, Apify, image tools) work too: the skill says to
search a tool's exact name when it is missing from the tool list.

## Caveats

- A run that started before a switch keeps the old, full tool list until it ends.
- A connection UI edit or reconnect may rewrite the config and drop the flag. Run
  `set-on-demand.mjs check` afterwards.
- Schemas returned by `search_tools` stay in the run's context, so agents should search for
  one exact tool name at a time.
