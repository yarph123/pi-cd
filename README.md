# pi-cd

Switch working directories without leaving [Pi](https://pi.dev/). Start a fresh session or take the current conversation with you.

```text
/cd ~/projects/frontend
/cd -k ../backend
```

The first command starts fresh in `frontend`. The second opens `backend` with the conversation you just had about the frontend. Neither command changes the directory of your parent shell.

## Install

```sh
pi install git:github.com/yarph123/pi-cd
```

Run `/reload` in an open Pi session, or restart Pi. If you already have a standalone `cd.ts` in `~/.pi/agent/extensions/`, move it outside that directory first to avoid registering `/cd` twice.

Tested with Pi 1.10.0 on Windows. Pi loads the TypeScript source directly; no build step is needed.

## Usage

| Command | Result |
| --- | --- |
| `/cd` | Show the current session's working directory. |
| `/cd src` | Start fresh in a subdirectory. |
| `/cd -k ..` | Move to the parent directory and keep the active conversation. |
| `/cd ~/projects` | Resolve a path relative to your home directory. |
| `/cd -k "D:\Work Projects\api"` | Switch drives and keep context. |
| `/cd .` | Start fresh in the same directory. |

The destination must already exist. Wait for running tasks and queued messages to finish before switching. Directory switching requires persistent sessions, so it is unavailable with `--no-session`.

### Keyboard shortcuts

Type `/cd ` or `/cd -k ` followed by part of a path, then press **Tab**. Only directories are suggested.

- **↑ / ↓** select a directory.
- **Tab** fills in the selection so you can continue into a subdirectory.
- **Enter** accepts the selection and switches in one step.
- **Esc** dismisses the menu.

If another extension provides a custom editor, its Enter behavior may take precedence.

## What happens to my history?

Pi ties each session to one working directory. `pi-cd` creates a session file for the destination and opens it through Pi's session switcher. Use `/resume` to reopen an earlier saved conversation.

- By default, the new session has no conversation history.
- `-k` copies the active branch, including tool results and compaction summaries, not sibling branches. **Use it only when the previous conversation is appropriate for the destination project.** Old paths in messages are not rewritten.
- When you switch sessions or quit normally, `pi-cd` removes its own unnamed placeholders if they contain only startup settings. Named sessions and sessions with messages are retained. A forced exit can leave an empty entry in `/resume`.

## Local development

From a checkout, run `pi -e .` to try the package without installing it. Run `npm test` with `pi` on your PATH to exercise session switching in an isolated Pi agent directory. The test does not send prompts to a model.

## Uninstall

```sh
pi remove git:github.com/yarph123/pi-cd
```

Run `/reload` or restart Pi. Removing the extension does not delete your saved conversations.

## License

This project is licensed under the [MIT License](LICENSE).
