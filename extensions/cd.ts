import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { CustomEditor, SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const keepFlag = /^-k(?:\s+|$)/;
const command = /^[ \t]*\/cd[ \t]+/;

class DirectoryEditor extends CustomEditor {
  protected override confirmAutocomplete(): "none" | "applied" | "submit" {
    const text = this.getText();
    const isDirectoryMenu = command.test(text) && !text.includes("\n");
    const result = super.confirmAutocomplete();
    // Let Pi submit the completed path in the same keypress. Tab bypasses this hook.
    return isDirectoryMenu && result === "applied" ? "submit" : result;
  }
}

function directory(base: string, path: string) {
  if (/^~(?:[\\/]|$)/.test(path)) path = homedir() + path.slice(1);
  if (process.platform === "win32" && /^[a-z]:$/i.test(path)) path += "\\";
  return resolve(base, path);
}

async function complete(base: string, prefix: string) {
  const flag = prefix.match(keepFlag)?.[0] ?? "";
  const raw = prefix.slice(flag.length);
  const quote = /^["']/.test(raw) ? raw[0] : "";
  let path = raw.slice(quote.length);
  if (quote && path.endsWith(quote)) path = path.slice(0, -1);
  if (path === "~" || (process.platform === "win32" && /^[a-z]:$/i.test(path))) path += "/";
  const split = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  const parent = path.slice(0, split);
  const leaf = path.slice(split).toLowerCase();
  const sep = parent.endsWith("\\") ? "\\" : "/";
  const folder = directory(base, parent);
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      if (!entry.name.toLowerCase().startsWith(leaf)) continue;
      if (!entry.isDirectory() && !(entry.isSymbolicLink() &&
        await stat(resolve(folder, entry.name)).then(s => s.isDirectory(), () => false))) continue;
      const value = `${flag ? "-k " : ""}${quote}${parent}${entry.name}${sep}${quote}`;
      items.push({ value, label: `${entry.name}/` });
    }
    return items.length ? { prefix, items: items.sort((a, b) => a.label.localeCompare(b.label)) } : null;
  } catch {
    return null;
  }
}

// Pi adds these setup entries even before the first conversation turn.
function isSetup(entry: { type: string }) {
  return entry.type === "model_change" || entry.type === "thinking_level_change";
}

export default function (pi: ExtensionAPI) {
  pi.on("session_shutdown", async (event, ctx) => {
    if (event.reason === "reload") return;
    const sm = ctx.sessionManager;
    const file = sm.getSessionFile();
    const header = sm.getHeader();
    if (!file || !header || !("cdPlaceholder" in header) || header.cdPlaceholder !== header.id) return;
    if (event.targetSessionFile && resolve(event.targetSessionFile).toLowerCase() === resolve(file).toLowerCase()) return;
    if (sm.getSessionName() || !sm.getEntries().every(isSetup)) return;

    // Never remove a file that another window has changed or renamed.
    if (!file.endsWith(`_${header.id}.jsonl`)) return;
    try {
      const lines = (await readFile(file, "utf8")).trimEnd().split("\n");
      if (lines[0] !== JSON.stringify(header) || !lines.slice(1).every(line => isSetup(JSON.parse(line)))) return;
      await unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        ctx.ui.notify(`Could not clean up empty session: ${String(error)}`, "warning");
      }
    }
  });

  // Explicit Tab normally bypasses command argument completions and includes files.
  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;
    // Do not replace an editor installed by another extension.
    if (!ctx.ui.getEditorComponent()) {
      ctx.ui.setEditorComponent((tui, theme, keys) =>
        new DirectoryEditor(tui, theme, keys, { embedWorkingStatus: true }));
    }
    ctx.ui.addAutocompleteProvider(current => ({
      triggerCharacters: current.triggerCharacters,
      async getSuggestions(lines, row, col, options) {
        const text = lines[row].slice(0, col);
        if (!command.test(text)) return current.getSuggestions(lines, row, col, options);
        return options.force ? complete(ctx.cwd, text.replace(command, "")) : null;
      },
      shouldTriggerFileCompletion(lines, row, col) {
        return command.test(lines[row].slice(0, col)) || (current.shouldTriggerFileCompletion?.(lines, row, col) ?? true);
      },
      applyCompletion(lines, row, col, item, prefix) {
        return current.applyCompletion(lines, row, col, item, prefix);
      },
    }));
  });

  pi.registerCommand("cd", {
    description: "Show cwd or start a session: /cd [-k] <directory> (Tab to complete, -k to keep context)",
    async handler(args, ctx) {
      const input = args.trim();
      if (!input) return ctx.ui.notify(`Current directory: ${ctx.cwd}`, "info");
      const keep = keepFlag.test(input);
      const path = input.replace(keepFlag, "").replace(/^(["'])(.*)\1$/, "$2");
      if (!path) return ctx.ui.notify("Usage: /cd [-k] <directory>", "warning");
      if (!ctx.isIdle() || ctx.hasPendingMessages()) {
        return ctx.ui.notify("Wait for the current task to finish before switching directories.", "warning");
      }
      const source = ctx.sessionManager.getSessionFile();
      if (!source) {
        return ctx.ui.notify("Directory switching requires a persistent session. Restart Pi without --no-session.", "warning");
      }
      const cwd = directory(ctx.cwd, path);
      let file: string;
      try {
        if (!(await stat(cwd)).isDirectory()) {
          return ctx.ui.notify(`Not a directory: ${cwd}`, "error");
        }
        // Preserve a custom session store, but regroup default sessions by target cwd.
        const store = ctx.sessionManager.getSessionDir();
        const defaultStore = SessionManager.create(ctx.cwd).getSessionDir();
        // Copy the live branch only, including compaction summaries and tool results.
        const entries = keep ? ctx.sessionManager.getBranch() : [];
        const empty = entries.every(isSetup);
        const session = SessionManager.create(cwd, store === defaultStore ? undefined : store,
          keep && !empty ? { parentSession: source } : undefined);
        const target = session.getSessionFile();
        const header = session.getHeader();
        if (!target || !header) throw new Error("Could not create a session file");
        // Bind the marker to this session ID so forks cannot inherit cleanup eligibility.
        const first = empty ? { ...header, cdPlaceholder: header.id } : header;
        const data = [first, ...entries].map(entry => JSON.stringify(entry)).join("\n") + "\n";
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, data, { flag: "wx", mode: 0o600 });
        file = target;
      } catch (error) {
        const reason = (error as NodeJS.ErrnoException).code === "ENOENT" ? "Directory not found" : String(error);
        return ctx.ui.notify(`Cannot switch to ${cwd}: ${reason}`, "error");
      }
      const result = await ctx.switchSession(file, {
        async withSession(next) {
          next.ui.notify(`${keep ? "Context preserved" : "New session"}: ${next.cwd}`, "info");
        },
      });
      if (result.cancelled) {
        await unlink(file);
        ctx.ui.notify("Directory switch cancelled.", "info");
      }
    },
  });
}
