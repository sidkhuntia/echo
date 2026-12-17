# echo decisions

> v2 (October 2026) is recorded in section 21, and later work (workspaces, the 0.2.0 to 0.8.0 changes) in sections 22 and after. Where an earlier section disagrees with a later one, the later section wins. Entries marked **Superseded**, **Done in v2** or **Not implemented** point at the section that replaced them.

This file is the complete decision log for echo. It records decisions chosen during requirements discovery and defaults chosen while implementing v1.

Status meanings:

- **Accepted** — required direction for the product.
- **v1** — implemented in the first version.
- **Deferred** — accepted direction, but not implemented in v1.
- **Default** — an implementation choice I made where no explicit answer was required.

## 1. Product purpose

- **Accepted:** echo is a personal code review and editing tool.
- **Accepted:** the primary workflow is reviewing working-tree and branch diffs.
- **Accepted:** editing files is a primary workflow, not an afterthought.
- **Accepted:** the product is for personal daily use, not a team platform.
- **Accepted:** echo is local-first. It operates on one repository at a time (a workspace, section 22, is a folder of repositories, each still worked on one at a time).
- **Accepted:** the tool should feel like a focused desk, not a general-purpose IDE clone.
- **Accepted:** echo's main job is reviewing code written by coding agents: seeing what changed, proofing it file by file, and accepting or rejecting it.
- **Accepted:** echo reviews agent output; it does not launch, drive, or talk to agents.
- **Default:** the tool focuses on the review loop instead of pull-request hosting or collaboration.

## 2. Platform and distribution

- **Accepted:** macOS only for v1. **Superseded in v2 (§21):** Linux is supported too; macOS binaries can be signed and notarized.
- **Accepted:** performance and small resource usage matter more than minimizing development time.
- **Accepted:** the app is launched from Terminal.
- **Accepted:** the app is not a double-click `.app` bundle in v1.
- **Accepted:** the app opens its interface in the default browser.
- **Accepted:** one repository is opened per process/session. **Superseded by §22:** a folder of repositories is one process with one `App` per child repository.
- **Accepted:** the app starts in the current Terminal directory every time.
- **Default:** the default port is `6030`. Without `-port`, echo takes the repository's last port, else the first free port in `6030`–`6049`, so several repositories can be open at once, each in its own process and browser tab. `-port N` binds exactly `N` or fails.
- **Accepted:** a repository keeps its port across restarts (`echo/ports.json` beside the config), because browser storage such as the saved theme is scoped to the origin, and so to the port.
- **Accepted:** running echo in a repository that is already open (auto port mode) opens the existing tab and exits instead of starting a second server.
- **Accepted:** the repository name in the title bar opens a switcher (`⌘⇧O`) listing running echo processes; `↑`/`↓` choose (starting on the first other repository, so `⌘⇧O` `Enter` hops away), `Enter` or click switches the current tab, `⌘Enter` or `⌘`-click opens a new tab. The server discovers siblings by asking each port in the range for `/api/instance`, so the page makes no cross-origin requests and the Host/Origin guard is unchanged.
- **Accepted:** the browser never starts echo processes; opening another repository is done from Terminal.
- **Accepted:** the browser may stop them. The switcher has a Stop button per running repository and a Quit all button, and both go through `POST /api/shutdown`, because ending a process is the opposite of taking over the machine: it is the safe direction, and it is what makes a dozen open repositories manageable. The request is answered before the server stops, so the tab can confirm it, and a stopped repository reopens with the usual Terminal command.
- **Default:** `POST /api/shutdown` takes an optional `port` (a sibling, stopped by this process asking it, so the page still makes no cross-origin request) or `all` (every running process, this one last, so the list the page is looking at is still there). A stop request that has already happened is not repeated.
- **Default:** a stop is graceful. The status stream ends first, because it waits on a tick and would otherwise hold the drain open; in-flight requests then get three seconds, which is far longer than a git call or a read, and anything still running is closed. `Ctrl-C` (`SIGINT`) and `SIGTERM` take the same path, so a Terminal interrupt and the page's Stop behave identically. Language servers (§8) are asked to `shutdown` then `exit` before the process ends, for every repository of a workspace.
- **Default:** the app binds to `127.0.0.1` only.
- **Default:** the app does not support LAN, remote, or container access in v1.

- **Accepted:** echo is distributed as prebuilt macOS binaries (arm64 and amd64; Linux builds too, §21), named `echo-desk` so the name never collides with the shell's `echo`. Channels: Homebrew tap (`brew install sidkhuntia/tap/echo-desk`), `install.sh` (curl), a GitHub Release tarball, and building from source. Releases are cut by pushing a `v*` tag; GoReleaser builds, archives, checksums and updates the tap.
- **Default:** `install.sh` downloads over HTTPS only and refuses an archive whose SHA-256 does not match the release's `checksums.txt`. It installs to `~/.local/bin` (no sudo) and prints a PATH hint instead of editing shell profiles.
- **Default:** release binaries are built `CGO_ENABLED=0 -trimpath -ldflags "-s -w"`, which takes the binary from 11.9 MB to 8.9 MB (about 4.7 MB as a tarball). UPX is not used: it breaks macOS code signing and slows start-up.
- **Default:** `-version` prints the release version (stamped by the build, or read from the module for `go install`).

## 3. Runtime architecture

- **Accepted:** use Go, not Swift or Rust.
- **Accepted:** build a clean, smaller application from scratch, not a fork of another project.
- **Accepted:** use a small Go HTTP server plus a browser UI.
- **Accepted:** use the system `git` CLI as the Git engine.
- **Accepted:** reuse existing Git credentials, SSH keys, and macOS Keychain helpers.
- **Accepted:** the app does not store Git credentials or tokens itself.
- **Accepted:** produce one self-contained binary with embedded web assets.
- **Accepted:** no Electron, Node, or frontend framework at runtime.
- **Accepted:** no frontend framework such as React.
- **Accepted:** use vanilla JavaScript modules.
- **Accepted:** do not add a frontend build step.
- **Default:** embed the `web/` directory with `go:embed`.
- **Default:** serve static assets directly from the embedded filesystem.
- **Default:** use the Go standard library for HTTP, JSON, and process execution.
- **Default:** do not add a database, ORM, or persistence layer.
- **Default:** do not add telemetry, analytics, or remote services.
- **Default:** use a global config file in the OS user config directory.

Chosen runtime shape:

```text
Terminal
  -> echo Go binary
    -> 127.0.0.1 HTTP server
      -> embedded vanilla JavaScript UI
        -> system git CLI
        -> local filesystem
```

## 4. Core Git scope

The following Git capabilities were accepted as part of the product direction:

- **Accepted:** inspect working-tree changes.
- **Accepted:** inspect staged changes.
- **Accepted:** inspect branch-versus-base diffs.
- **Accepted:** inspect arbitrary commit ranges.
- **Accepted:** browse commit history.
- **Accepted:** create commits with an editable message.
- **Accepted:** amend commits.
- **Accepted:** rebase.
- **Accepted:** pull.
- **Accepted:** push.
- **Accepted:** list local and remote branches.
- **Accepted:** create branches.
- **Accepted:** switch branches.
- **Accepted:** merge branches.
- **Accepted:** stage files.
- **Accepted:** unstage files.
- **Accepted:** discard changes.
- **Accepted:** stage and unstage individual hunks.
- **Accepted:** list stashes.
- **Accepted:** create stashes.
- **Accepted:** apply stashes.
- **Default:** stash pop and drop were added to the Git action API where inexpensive; drop is now also in the main UI, and list, create, and apply remain the primary flows.
- **Default:** `git restore` is used for stage, unstage, and discard operations.
- **Default:** `git add`, `git commit`, `git commit --amend`, `git rebase`, `git switch`, `git merge`, `git pull`, and `git push` are executed through the system CLI.
- **Default:** the app does not maintain a second Git database or reimplement Git object handling.

## 5. Diff behavior

- **Accepted:** support unified diffs.
- **Accepted:** support split diffs.
- **Accepted:** support word-level change highlighting.
- **Accepted:** support ignoring whitespace when comparing changes.
- **Accepted:** support working-tree, staged, branch/base, and arbitrary ref-range views.
- **Default:** the v1 API uses `git diff --unified=3`.
- **Accepted:** the default diff scope is "all changes": the working tree against `HEAD` (or the empty tree before the first commit), so staging a file never hides it from review.
- **Accepted:** untracked files appear in working-tree diffs as new-file diffs, because agents create files constantly.
- **Default:** untracked files larger than 1 MB are listed without their contents.
- **Default:** diffs use `--no-renames`, so every diff entry maps to exactly one path in the change list. **Superseded by §21:** rename detection is a setting (`renames`, on by default, which passes `-M`).
- **Default:** the review surface renders one section per file with old/new line numbers and a sticky file header.
- **Default:** lockfiles, generated files, and files with more than 1500 diff lines start folded.
- **Accepted:** clicking a commit in history shows that commit's diff (`git show`, first parent for merges). **Superseded by §21 (layout pass):** in History a click expands the commit, and its diff opens from one of its files. The Log still opens the diff on click.
- **Corrected decision:** clicking a commit no longer copies its id; browsing history would overwrite the clipboard on every click. The expanded commit has a Copy button for the full id instead.
- **Accepted:** history rows show the subject, short hash, the author's full name, and a relative time.
- **Default:** the author name uses `%aN`, so `.mailmap` maps it to the canonical full name.
- **Default:** the server sends the commit time as a Unix timestamp and the browser renders "2h ago", so the SSE status does not change just because time passed.
- **Default:** copying falls back to a hidden-textarea `execCommand('copy')` when the async Clipboard API is denied.
- **Accepted:** the diff has two layouts, "Stacked" (unified: old and new lines in one column) and "Split" (old on the left, new on the right), switched from the review toolbar.
- **Default:** the layout is saved in the global config as `diffMode` (`unified` or `split`); stacked is the default.
- **Default:** split view pairs a run of deletions with the additions that follow it row by row, pads the shorter side with empty cells, and wraps long lines so both sides stay visible.
- **Default:** the v1 UI supports the ignore-whitespace option using `--ignore-all-space`.
- **Default:** range diffs use Git ref syntax such as `from..to`.
- **Default:** the UI includes all-changes, unstaged, staged, ref-range, and single-commit scope selectors. **Superseded by §22c:** Review's scope is All, Unstaged or Staged; ranges and single commits are reached from the Log or History as a chip.
- **Deferred:** word-level diff rendering.

## 6. Files and navigation

- **Accepted:** use a full file tree rather than a changed-files-only view.
- **Accepted:** show Git status badges in the file tree.
- **Accepted:** the `⌘K` file finder matches paths; content search is the separate Search tab below.
- **Accepted:** changed files should be easy to find while reviewing.
- **Accepted:** support creating files.
- **Accepted:** support deleting files.
- **Accepted:** support renaming files.
- **Accepted:** create, delete, and rename should be Git-aware where possible.
- **Accepted:** file mutations should be available from a context menu and toolbar.
- **Accepted:** the Files view in the sidebar is a folder tree built in the browser from the flat `/api/tree` path list, with change counts on folders and status badges on files.
- **Default:** folders start open when they contain a change or the open file; toggles are kept in memory for the session; filtering shows matches with every folder open.
- **Default:** the v1 file index filters paths as the user types.
- **Accepted:** the Files rail can fold and unfold the whole tree. One button beside the filter sets every folder at once, in the same map a folder opened on its own uses, so a fold survives the tree reloading; the button's icon and tooltip say which of the two it will do, which is the only state it needs since the tree is open by default wherever it holds a change.
- **Default:** the fold button steps aside while a path filter is typed. A filter already opens every folder to show the matches, so folding would look broken rather than do nothing quietly.
- **Accepted:** the file index has two views: the changed files (the default) and all files.
- **Corrected decision:** the Changes view is grouped like VS Code's Source Control instead of a review queue: "Merge changes" (conflicts), "Staged changes" (HEAD to index), and "Changes" (index to working tree, untracked included). A partly staged file is listed in both groups, each with that side's own +/− counts and status letter.
- **Accepted:** each row stages with a `+` icon or unstages with a `−` icon, shown on hover; the group headers carry Stage all (`+`) and Unstage all (`−`), limited to the paths the filter shows. A conflicted row's `+` stages it, which marks it resolved.
- **Accepted:** discarding a row in "Changes" restores only the working tree from the index, so staged work survives; the untracked-file case still deletes the file. The diff header's Discard does the same in the Unstaged view and returns the file to HEAD in the others.
- **Default:** there is no "Discard all" in the group header; a one-click, unconfirmed discard of every file is too easy to hit. **Superseded by §12b:** the Changes group header has a Discard all that asks first.
- **Default:** clicking a row while the diff shows Unstaged or Staged switches to that row's side; All changes stays as it is. Groups fold from their header for the session.
- **Default:** the status API carries each change's staged side as `index` and unstaged side as `work` (`added`, `deleted`, `binary`), from `git diff --cached --numstat` and `git diff --numstat`.
- **Accepted:** group headers total the lines added and deleted across the group, beside the file count. The total is summed in the browser from the per-side counts the status already carries, so no new Git call is made and the number can never disagree with the rows above it. Each group totals its own side, so a partly staged file is counted once per group it appears in.
- **Default:** the group total follows the path filter, like the file count beside it and the bulk actions, so the header always describes what is actually listed.
- **Default:** a binary file has no line counts to sum, so a group holding one says `bin` instead of counting it as zero lines.
- **Default:** the Merge changes group carries no total; a conflicted file has no meaningful line count on either side.
- **Default:** hovering a group header swaps its total for that group's Stage all or Unstage all button, matching how a row's own counts give way to its actions, so the header never shifts under the pointer.
- **Accepted:** `⌘K`/`⌘P` open a fuzzy path finder instead of a browser prompt.
- **Default:** the initial implementation skips `.git`, hidden directories, `node_modules`, `dist`, `build`, `.cache`, and `.next` from the tree.
- **Accepted:** in a Git repository the tree comes from `git ls-files --cached --others --exclude-standard`, so ignored files stay out; the same skip rules still apply. Outside Git it walks the directory. **Superseded by §22d:** ignored files and folders are listed dimmed, and an ignored folder's contents load when it is opened.
- **Default:** file create, rename, and delete use the local filesystem directly in the first version; Git-aware rename behavior can be tightened later.
- **Default:** file delete removes the selected file without a confirmation dialog.
- **Default:** file create and rename use browser prompts for the path input, not confirmation dialogs. **Superseded by §20:** no browser prompt or confirm remains; path input uses the in-app `ask()` dialog.
- **Deferred:** richer context menus.
- **Corrected decision:** content search was deferred, then added: a fourth sidebar tab, **Search** (a magnifier icon, `⌘⇧F`), like VS Code's search view. **Superseded by §21:** Search is no longer a tab; the magnifier sits in the filter row and searches the text typed there. Clicking a result opens the Files editor at that line.
- **Accepted:** the server runs `git grep -n --column -I -z`, with `--untracked` in a repository so files an agent just created are included, and `--no-index --exclude-standard` in a plain folder. Ignored and binary files are never searched, and there is no option to include them.
- **Accepted:** the options are match case, whole word, and regular expression (`-i` off, `-w`, `-E`; otherwise `-F`). There are no include/exclude globs and no Replace; Replace would be a multi-file write outside the editor's stale-save check. **Superseded by §21:** find and replace across files is built (`web/replace.js`). It lists the files and asks first, and skips files with unsaved edits in an open tab.
- **Accepted:** results are grouped by file, with match counts, groups that fold, and the matches marked. git grep reports only where a line matched, so the browser rebuilds the query as a JavaScript regular expression to mark them.
- **Accepted:** search runs as you type, 250 ms after the last key, once the query has two characters. A new query aborts the request in flight, and the server's request context kills that git grep.
- **Default:** results stop at 2,000 matches and say "2,000+ results — refine your search", with no paging; lines are trimmed to about 200 bytes around the match. Results rerun when the repository status changes, so line numbers follow the agent's edits.

## 7. Editor behavior

- **Accepted:** the editor should be a lightweight browser editor, not a full IDE.
- **Accepted:** the first editor choice was a basic textarea/CodeMirror-style editor.
- **Accepted:** the final v1 editor choice is a plain textarea.
- **Corrected decision:** a separate read-only view is not needed; the plain textarea is always editable.
- **Accepted:** saving writes the file to disk.
- **Accepted:** editing happens in the Files editor, not inside the diff. The diff is fragments of a file, typing would reflow it, and review keys would collide with a text cursor. A short-lived in-diff hunk editor was retired for this reason.
- **Accepted:** double-clicking any diff line (in either layout) or pressing `e` opens the file in the editor with the caret on that line; a deleted line opens where it used to be. `Esc` in the editor returns to the review, at the diff line nearest the caret.
- **Default:** the jump uses the diff's line numbers only where the new side is the working tree (All changes, Unstaged); other scopes open the file at the top.
- **Accepted:** the Files editor is always editable; there is no separate view/edit toggle.
- **Accepted:** the editor gutter shows line numbers and change bars: green for added lines, blue for modified lines, a red wedge where lines were deleted.
- **Accepted:** a setting chooses what the bars compare against. HEAD (the default) shows every change since the last commit, with staged lines drawn hollow and unstaged lines solid. Index shows only unstaged changes, like most editors.
- **Default:** the setting lives under Settings in the `?` card and is saved in the global config as `gutterBase` (`head` or `index`).
- **Default:** the bars are computed in the browser with a Myers line diff against the file at HEAD and in the index (`GET /api/file?path=…&rev=head|index`), update as you type, and refetch their bases when the Git status changes. Past 2000 edits the changed region is simply marked modified.
- **Default:** files that are in neither HEAD nor the index and are not in the change set (ignored files) get no bars.
- **Default:** only visible gutter rows are drawn, so large files cost the same as small ones.
- **Accepted:** word wrap is a checkbox in the Settings section of the `?` card, beside the other view preferences. It is a preference about how code is read rather than a control for one view, and it covers two surfaces, which is why it is not a button in the file bar.
- **Default:** wrap is off by default, so the editor keeps the fixed-pitch layout it has always had, and it lasts for the session, like the per-line blame column rather than like the saved gutter base. A line too long to break is broken mid-token, which is what a soft-wrapped textarea does, so the color and the caret never disagree about where the text is.
- **Corrected decision:** the editor's geometry is not a fixed 20px pitch. With wrap on, a line is as tall as it needs to be, so the gutter, the change bars, the syntax layer and the inline blame note are placed from measured line heights. The measurement is a hidden mirror, one block per line, given exactly the textarea's content box, because that is the only way to agree with the browser about tabs, wide characters and words too long to fit; heights are kept as a running offset and measured in batches, so a jump into a large file doubles a batch at a time instead of measuring it twice. The content box is read off the textarea rather than derived from the stage, since the textarea's own scrollbar makes it narrower than the stage behind it, and that same width is published to the syntax layer.
- **Default:** wrapping a stacked diff gives up the hunk's max-content width so the text column can wrap, and the line-number columns stay put. The split layout already wraps both sides and is left alone.
- **Default:** the textarea turns CRLF into LF, so tabs hold LF text and a file whose line endings are all CRLF is saved back with CRLF. A file with mixed endings is saved with LF.
- **Default:** status updates that arrive while the editor is showing mark the diff stale instead of re-rendering it hidden; returning to Review reloads it first and keeps the Review scroll position.
- **Default:** the diff shows the file on disk, so a file with unsaved editor changes is labelled "unsaved edits" in its diff header.
- **Accepted:** saving does not automatically stage the file.
- **Accepted:** staging remains an explicit Git action.
- **Accepted:** unsaved edits stay in memory per tab.
- **Accepted:** switching tabs preserves unsaved edits.
- **Accepted:** only explicit save writes to disk.
- **Accepted:** the interface should behave like a normal editor for basic navigation and file viewing.
- **Superseded by §8 (highlight.js):** the editor was highlighted from language-server semantic tokens. The textarea keeps doing all editing; its text turns transparent and a layer behind it draws only the visible lines in color, so large files cost the same as small ones.
- **Default:** while typing, lines above and below the edit keep their last tokens (shifted by the lines added or removed) and the edited lines stay plain until the server answers again, 250 ms after typing stops.
- **Accepted:** Markdown files (`.md`, `.markdown`) open rendered, like a GitHub preview, with a Preview / Edit switch in the file bar (`⌘⇧V`). Jumping to a line from the review opens the source instead.
- **Default:** the Markdown renderer is a small vanilla module (`web/markdown.js`) covering GitHub-flavored Markdown: headings, emphasis, code, fenced blocks, nested and task lists, quotes, `[!NOTE]`-style alerts, tables, reference links, autolinks, and front matter.
- **Default:** raw HTML in Markdown is allowed for layout (centered logos, `<details>`), but everything is parsed inertly and passed through an allowlist of tags and attributes; scripts, event handlers, frames, SVG, and non-web URL schemes are removed, and ids and classes survive only with an `md-` prefix so a document cannot clobber echo's own elements.
- **Default:** relative images load through `/api/raw`, which serves repository files with a `sandbox` Content-Security-Policy and `nosniff`. Remote `https` images (badges) load as in any Markdown preview. Relative links open the file in echo, `#anchors` scroll, and web links open a new browser tab.
- **Default:** a fenced code block in the preview is colored by the language named in the fence, using the same highlighter as the editor and diffs (§8), so a block looks like the same code in the editor. A language it does not know stays plain text, and a block over 200,000 characters is left alone rather than building a large DOM for a document to scroll past.
- **Rejected:** chroma (or goldmark) for the preview, which is the usual choice. It is the better answer for a full renderer — ~250 lexers and complete GFM — but it adds 5.7 MB of Go dependency to a binary that currently has none, and its token types are a second vocabulary that has to be mapped onto the editor's semantic tokens anyway. What it buys is breadth; what it costs is the standard-library-only rule and the shared token colors. Reconsider if the preview's languages become a complaint.
- **Default:** a ` ```mermaid ` fence renders as a diagram. mermaid's own ESM build (v12) ships in the binary as one 1.6 MB zip, `vendor/mermaid.zip`, served straight out of the archive at `/vendor/mermaid/`, and is imported only when a document actually has a diagram: 5.4 MB of loose module files compress to 1.6 MB, and the zip lives outside `web/` so it is embedded once rather than twice. The page keeps working with no network, and mermaid draws in `securityLevel: 'strict'`, which is what stops a label in a diagram from becoming markup. A fence mermaid cannot parse keeps its source, and diagrams are redrawn when the theme changes because their colors are baked into the SVG.
- **Default:** to move to another mermaid release, replace `vendor/mermaid.zip` with the new `dist` (`mermaid.esm.min.mjs` and `chunks/mermaid.esm.min/`, plus `LICENSE` and `package.json`) zipped with `zip -X -9 -r ../../vendor/mermaid.zip mermaid.esm.min.mjs chunks LICENSE package.json`. `TestMermaidServedFromZip` fails if the entry's imports are not all in the archive.
- **Default:** a diagram carries an expand button and opens in a card over the page. Expanding moves the drawn svg rather than drawing it twice, so there is one copy and no flicker; closing puts it back where it was. It opens at the width in the svg's viewBox, because mermaid's `width="100%"` otherwise stretches a small diagram to the column and blurs a large one on a wide screen, and `Fit` is the mode that fills the window instead. The card takes its height from the diagram and scrolls when the diagram is taller than the window.
- **Default:** file changes are held in browser memory and marked as dirty in the tab.
- **Accepted:** saving sends the hash of the content that was opened; the server refuses the save with `409` if the file changed on disk since, so an agent's edit is never silently overwritten.
- **Accepted:** clean tabs reload automatically when their file changes on disk; dirty tabs show a banner offering the disk version or an explicit overwrite.
- **Default:** tabs can be closed; closing a dirty tab asks first because the unsaved edits exist nowhere else.
- **Default:** binary files are detected (NUL bytes in the first 8000 bytes) and not shown or saved.
- **Deferred:** split editor panes. A read-only side view is built (§21); it is the one split view.
- **Deferred:** editor undo/redo features beyond native textarea behavior.

## 8. Syntax highlighting

- **Accepted (supersedes language servers):** highlighting runs in the browser on a vendored copy of highlight.js (`web/vendor/hljs.js`, v11.11.1 "common" build, BSD-3, byte-identical to `@highlightjs/cdn-assets` on npm; license beside it). `web/highlight.js` is a thin wrapper. It colors the editor, both diff layouts (stacked and split) and Markdown fences the same way, using `.hljs-*` rules in `style.css` built from theme colors.
- **Why not language servers:** the only LSP feature echo used was semantic tokens. That needed per-language installs, a background process each, a status chip and a popover. Go-to-definition, hover and diagnostics were never built.
- **Why not chroma/goldmark:** goldmark is a Markdown parser, not a highlighter. Chroma runs server-side, so the editor would pay a round trip per keystroke, and it is a Go dependency. A vendored browser library keeps highlighting local and instant, with the precedent of the vendored mermaid.
- **Default:** the language comes from the file name (extension or `Makefile`). An unknown language or a buffer over 200,000 characters stays plain text (`web/highlight.js`, `MAX`). The common build has no Dockerfile grammar; Dockerfiles stay plain. To add a language, re-vendor a build that includes it.
- **Default:** a diff hunk is colored as two streams, old (context + deleted) and new (context + added), so multi-line comments and strings color correctly inside a hunk. A token opened above the hunk is not seen.
- **Accepted (language servers return, narrowly):** go-to-definition and semantic coloring, both on top of highlight.js, which stays the base and the only highlighter for diffs. `lsp.go` starts a server lazily the first time a file of its language is asked about, one process per repository and server, speaking LSP over stdio. Servers are the ones already on the user's machine (`gopls`, `typescript-language-server`, `basedpyright`/`pyright`, `rust-analyzer`, `clangd`); echo never installs one. The earlier install banner, status chip and popover stay removed: with no server for a file, ⌘-click says so in the status line and the file keeps its hljs colors.
- **Default:** positions are UTF-16 offsets end to end (the LSP default and the browser's string offsets); the browser computes line and character and Go passes them through. Before every request the editor's buffer is synced with `didOpen`/`didChange`, so unsaved edits line up.
- **Default:** go-to-definition is ⌘-click (Ctrl-click) and `F12` on the word at the caret; `⌃-` goes back. A definition inside the repository opens in the editor at that line; one outside it (GOROOT, a module cache, `node_modules`) is named in the status line and not opened, because the file API is confined to the repository.
- **Default:** semantic tokens are requested for the active tab only, debounced, and the previous request is aborted. They are merged over highlight.js per line and only while that line's text is unchanged, so typing never shows misplaced colors and never waits on a server still indexing.
- **Default:** servers do not watch the disk, and an agent edits files echo never opened, so before a request echo sends `workspace/didChangeWatchedFiles` for the working tree's uncommitted files whose size or time moved since the last look (one `git status`, at most once a second; the first look only records). Only the document being asked about is held open, the others are closed, so the server reads them from disk again. A checkout or commit that rewrites many files is not noticed until the server restarts.
- **Default:** jdtls (`.java`) needs Java 21 or newer, but shells often pin `JAVA_HOME` to a project's older JDK. When the inherited `JAVA_HOME` is older, echo gives the jdtls process (only) a newer JDK from `/usr/libexec/java_home -v 21+` or Homebrew's `openjdk`; the project still builds against the JDK it configures. A server that fails to start reports the last line of its stderr as the reason, instead of "language server exited".
- **Deferred:** semantic coloring in diffs (hljs only), hover, diagnostics, completion, references, rename, and opening definitions outside the repository.

## 9. Tabs and workspace model

- **Accepted:** support multiple file tabs.
- **Accepted:** do not restore closed tabs in v1. **Superseded by §18 (struck) and §21:** Reopen closed tab (`⌘⌥T`) brings the last one back.
- **Accepted:** one repository per session. **Superseded by §22.**
- **Accepted:** no multi-repository workspace in v1. **Superseded by §22.**
- **Default:** each tab stores `path`, current content, last-saved content, and editor mode.
- **Default:** the active tab is the only tab rendered in the editor surface.
- **Default:** a dirty tab is indicated visually.
- **Accepted (2026-10-01):** the session is restored when a page loads (§19b). Closed tabs are still not reopened.
- **Deferred:** split tab groups.
- **Deferred:** recent-repository list.

## 9a. Review marks

- **Corrected decision:** per-file review marks were removed. Staged versus unstaged, shown as separate groups in the Changes view (§6), replaces them: stage what you have checked, and what is left is still to look at. Marks left in browser storage from earlier versions are ignored.

## 10. Conflicts

- **Accepted:** merge and rebase conflicts should be visible while reviewing.
- **Accepted:** the first direction considered a visual conflict-resolution interface.
- **Corrected decision:** a dedicated conflict-resolution UI is not required in v1. The editor assists manual resolution instead of replacing it: a conflict bar over the open file (count, position, side labels with excerpts, prev/next, Accept current/incoming/both, More for all-at-once, reverse order and base), gutter ticks on marker lines, and kind-aware actions for conflicts without markers (deleted-by-us/them, both-added via `GET /api/conflict`, with `base`/`ours`/`theirs` file revisions for comparison). Review shows a conflict notice pointing to the editor. Whole-file Ours/Theirs and staging with markers left ask first; whole-file resolution snapshots before `checkout`/`add`/`rm` so Restore brings it back. `resolve:ours/theirs` handles delete conflicts (keep stages, drop removes) instead of only content conflicts.
- **Accepted:** conflict markers should be shown for manual editing.
- **Accepted:** the user is responsible for resolving the file contents manually.
- **Default:** Git conflict markers remain in the file until the user edits and saves them.
- **Default:** markers of seven or more characters parse (git's `conflict-marker-size`), with labels, trailing space and CRLF tolerated; an unterminated start marker is reported rather than silently ignored.
- **Deferred:** a full three-way side-by-side editor; guided “mark resolved” beyond the existing Continue/Abort bar.

## 11. Stash behavior

- **Accepted:** list stashes.
- **Accepted:** create stashes.
- **Accepted:** apply stashes.
- **Accepted:** drop stashes. The API already had `stash:drop`; the inspector now exposes it as a Drop button per row, using the ref the status reported, so a drop after another drop cannot land on the wrong stash.
- **Default:** stash drop is unconfirmed, following the rule that destructive actions in echo do not ask first. The button's tooltip carries the consequence instead.
- **Default:** stash creation includes untracked files with `git stash push -u`.
- **Default:** stash messages are optional in the API, with a fallback message used by the UI.
- **Default:** stash entries are shown with Git’s stash ref and subject.
- **Deferred:** stash pop from the main UI. **Done in v2 (§19 item 9):** stash pop is in the Git panel.
- **Deferred:** stash diff previews. **Done in v2 (§19 item 9):** stash show previews a stash's diff.

## 12. Git refresh and live updates

- **Accepted:** detect repository changes made outside the app.
- **Accepted:** detect filesystem and Git changes made from Terminal or another editor.
- **Accepted:** do not require a manual refresh for normal external Git operations.
- **Accepted:** use Server-Sent Events for live updates.
- **Default:** the server polls Git status every two seconds and only sends an SSE event when the status changed.
- **Default:** status includes each changed file's content hash, cached by size and mtime, so edits to an already-modified file are still detected.
- **Default:** every Git command runs with `--no-optional-locks`, so echo's polling never contends for `index.lock` with an agent's Git commands.
- **Default:** Git commands run with `GIT_TERMINAL_PROMPT=0`, so a push that needs credentials fails instead of hanging.
- **Default:** the implementation keeps the refresh loop deliberately simple rather than using native filesystem event libraries.
- **Default:** the UI also performs an explicit refresh after app actions.
- **Default:** the status carries a build id (a hash of the embedded web assets). A page whose build differs from the server's reloads itself, since EventSource reconnects old pages to a restarted server; with unsaved editor edits it asks you to save and reload instead. Static files are served with `Cache-Control: no-cache`.
- **Default:** the endpoint is `/api/history`, not `/api/log`, because browser ad and tracker blockers block `/api/log?…` requests (`net::ERR_BLOCKED_BY_CLIENT`), which left the History tab empty.
- **Default:** History and the Log reload after the live connection drops and reconnects. A failed History load keeps the last list on screen and retries every three seconds, instead of showing an empty list until the next ref change.
- **Default:** status updates include the working-tree status map, staged state, branch, recent commits, branches, and stashes.
- **Deferred:** native macOS filesystem event APIs.
- **Deferred:** fine-grained event deduplication and per-file invalidation.

## 12b. Discard all and Stage all & Commit

- The Changes group header has a Discard all button. It runs the same worktree discard as the per-row button over the visible rows (untracked files are deleted, staged work stays) but confirms first, because it is many files at once.
- Setting `commitAll` (off by default) makes Commit mean "stage everything, then commit". Any stage-all commit, whether from the setting or the split-button menu, asks first with a warning that staged and unstaged changes will both be committed. Committing staged only never asks.
- `commit:all` runs `git add -A -- .` then `git commit`, and refuses while `git ls-files -u` shows conflicts, so a conflict cannot be marked resolved by accident.

## 12c. Reset and Revert

- **Accepted:** Reset branch here (soft only) and Revert are actions on a commit, shown in the commit details of the History tab and the Log. Mixed and hard reset are not offered: hard fits badly with the rule that echo's destructive actions are immediate, and soft loses no work. **Superseded by §21:** reset soft, mixed and hard are all offered (`reset:mixed`, `reset:hard` in `gitops.go`).
- **Default:** `reset:soft` asks first (unlike discard, it rewrites history), listing up to ten commits it will undo and counting those already on the upstream. It warns about pushed commits; pushing them afterwards is a force push (section 12d). Recovery is the reflog, and the success message names the old tip.
- **Default:** the server allows a soft reset only to a strict ancestor of HEAD on a checked-out branch, with no merge, revert, cherry-pick, or rebase in progress (`/api/reset/preview` runs the same check for the dialog).
- **Default:** `revert` runs `git revert --no-edit` with no confirmation, since it only adds a commit that can be reverted in turn. A merge commit needs a mainline `parent` (1-based, `-m`); the dialog asks, defaulting to 1, and the server rejects a missing or out-of-range parent.
- **Default:** a revert that stops on conflicts leaves Git's `REVERT_HEAD`; the status reports `reverting` and the Commit card shows Continue (`revert --continue`, editor disabled) and Abort (`revert --abort`). This is the one exception to §10's "no continue/abort UI", because a stuck revert has no other exit in the app.

## 12a. Git window (IntelliJ / GitLens direction)

- **Accepted:** the Git experience follows IntelliJ IDEA's Git tool window, with GitLens-style extras.
- **Accepted:** the title bar shows the current branch with incoming (↓) and outgoing (↑) commit counts against its upstream, next to Fetch and Sync buttons.
- **Accepted:** ahead/behind counts are only as fresh as the last fetch, so the Fetch button shows how long ago the repository was fetched (the mtime of `FETCH_HEAD`).
- **Accepted:** fetching is manual only; echo never touches the network unprompted. Fetch runs `git fetch --all --prune`.
- **Accepted:** Sync pulls, then pushes if the branch is still ahead. It stops if the pull fails. The pull respects the user's `pull.rebase` / `pull.ff` config, so a diverged branch with no config stops with Git's own message.
- **Accepted:** a branch with no upstream shows Publish instead of Sync (`git push -u <remote> <branch>`, preferring `origin`).
- **Default:** ahead/behind for every local branch comes from one `git for-each-ref` call with `%(upstream:track)`; the branch list shows the counts too.
- **Default:** network actions (fetch, pull, push, sync, publish) run one at a time with a timeout; a second request while one is running gets `409`.
- **Accepted:** the full commit log is a third main-surface mode, "Log" (Review · Files · Log): a filter bar (text/hash, branch, author, path), a graph table (lanes, ref chips, subject, author, date), and a details pane.
- **Accepted:** the right panel's History tab stays as a compact log with the same graph lanes; a commit row expands in place to show its details and changed files.
- **Accepted:** commit details show the subject and full body, author and committer, a copyable hash, parents, the branches and tags that contain the commit, and a collapsible folder tree of changed files with +/− counts. Clicking a file opens Review scoped to that commit at that file; `Esc` returns to the log.
- **Default:** in the History tab, clicking a commit expands it in place (one at a time) and shows its diff in Review; clicking it again folds it. Single-child folder chains in the file tree collapse into one row.
- **Default:** details come from a lazy `GET /api/commit?hash=`; `--contains` lookups load after the rest because they can be slow on large repositories.
- **Default:** commits move out of the SSE status into `GET /api/history` (paged, 200 at a time); the status carries a refs signature so the browser refetches the log only when refs change.
- **Default:** graph lanes are computed in the browser from `%H %P %D` in topological order and drawn as SVG, without a library. Lanes keep their column (no compaction), colors follow the lane, merge commits are hollow dots, and the graph is capped at 16 lanes wide.
- **Default:** "All branches" means `--branches --remotes --tags HEAD`, not `--all`, so stashes and echo's own refs never appear in the graph.
- **Default:** the Log search matches commit messages as literal, case-insensitive text; a 4–40 character hex string that names a commit jumps to that commit instead. Author and path filters work like `git log --author` and `git log -- <path>`.
- **Default:** the History tab shows the current branch (100 commits) with the same graph; the lanes continue through an expanded commit.
- **Default:** in Log, `↑`/`↓` or `j`/`k` move the selection, `Enter` or a double-click opens the diff in Review, and `Esc` in Review returns to the Log with the selection kept.
- **Accepted:** in Log mode the sidebar shows a Branches tree (local, remote, tags) that filters the log; the branch pill opens an IntelliJ-style branches popup with checkout, merge, rebase, compare, and delete.
- **Default:** the sidebar has a third rail, Branches: "All branches", "Current branch", then Local, Remote, and Tags, with names grouped into folders by their `/` prefixes and local branches showing ↓/↑. Clicking an entry shows it in the Log. Entering the Log switches the sidebar to Branches and leaving it restores the previous rail. The sidebar filter box filters branches on this rail.
- **Default:** every branch or tag has one action menu, opened from ⋯ or right-click in the sidebar or from a row in the branches popup: Checkout (a remote branch checks out its local branch, creating a tracking one if needed; a tag checks out detached), New branch from here, Merge into the current branch, Rebase the current branch onto it, Compare with the current branch, Show in Log, and Delete for local branches.
- **Default:** Delete uses `git branch -d`, so Git refuses to delete unmerged work; there is no force delete and no remote branch delete in the UI.
- **Default:** new branch names are asked with a browser prompt, like file paths. **Superseded by §20:** the in-app `ask()` dialog is used.
- **Default:** in the branches popup, typing filters; Enter on a single match opens its menu, and Enter again runs the first action (usually Checkout).
- **Default:** the Log adapts to its own width (a container query), not the window's: below 860px the details pane moves under the graph, and below 620px the author column hides.
- **Accepted:** GitLens extras in scope: file history (`git log --follow` for a file), inline blame on the editor's caret line with a blame gutter toggle, and compare branches (commits only in A / only in B plus the combined diff).
- **Default:** file history is the Log filtered to one path on the current branch, following renames (`git log --follow`, used when the path is a file rather than a folder). It opens from History in the editor's file bar or a diff file header; Enter or View diff jumps to that file in the commit.
- **Default:** blame runs on the editor's text (`git blame --porcelain --contents -`), so unsaved edits line up and show as "not committed yet". It refetches 600 ms after typing stops and when a ref moves; stale blame is hidden rather than shown on the wrong lines.
- **Default:** inline blame (author, age, and subject after the caret line, GitLens-style) is on by default; Settings turns it off, saved in the config as `blame` (`line` or `off`). The Blame button in the file bar adds a per-line column for the session; clicking an entry opens that commit in the Log.
- **Default:** Compare with the current branch shows two lists in the Log, "Only in <other>" and "Only in <current>" (`a..b` and `b..a`, up to 500 each), with a swap button. "Files changed" opens the merge-base diff (`a...b`, what a pull request shows); Esc returns to the comparison.
- **Default:** the Compare refs scope has a `..` / `...` toggle: two dots compare the tips, three dots compare from the merge base.
- **Default:** delivery order: A) ahead/behind, Fetch, Sync/Publish; B) commit details and files; C) `/api/history`, graph, Log mode; D) branches sidebar and popup; E) file history, blame, compare.

## 12d. Force push

- **Accepted:** Push has a caret menu with **Force push with lease** and **Force push (no lease)**. The plain Push button never forces.
- **Accepted:** both ask first, unlike discard: they rewrite shared history. The lease dialog is `warn`, the no-lease dialog is `danger`, and the menu lists the lease first.
- **Default:** actions are `push:lease` and `push:force`, run through the network path (single-flight, timeout, `409` when busy).
- **Default:** the server pushes `<remote> HEAD:<upstream ref>` taken from the current branch's upstream, never a bare `git push --force`, so `push.default=matching` cannot widen the blast radius. No upstream, an upstream of `.`, or a detached HEAD is refused.
- **Default:** the lease is Git's own `--force-with-lease` against the remote-tracking ref, so it only protects as well as the last fetch (a background fetch elsewhere can move that ref). `--force-if-includes` is not used, as it needs Git 2.30.
- **Default:** Sync and Publish never force.

## 13. Non-Git directories

- **Accepted:** the app should still open directories that are not Git repositories.
- **Accepted:** file browsing, reading, editing, and path search should still work.
- **Accepted:** Git actions should be disabled or hidden.
- **Default:** the Git status response reports `git: false` with a non-fatal message.
- **Default:** the rest of the interface remains usable as a lightweight editor.

## 14. Configuration and layout

- **Accepted:** preferences should be available in memory and persisted locally.
- **Accepted:** configuration is global, not separate per repository.
- **Accepted:** panel visibility should be configurable.
- **Accepted:** panel sizes should be configurable.
- **Accepted:** panel order should be configurable.
- **Default:** the config file is stored under the OS user config directory as `echo/config.json`.
- **Default:** the config contains vim mode, theme, diff mode, gutter base, inline blame, panel list, and panel sizes.
- **Default:** panel visibility toggles are available in the v1 header.
- **Corrected decision:** draggable panel resizing was deferred, then added; the sidebar and the Git panel are dragged to a width and the width is saved (see section 16). Panel order is still fixed.
- **Deferred:** drag-to-reorder panel layout.
- **Deferred:** per-project layout profiles.
- **Default:** recent repositories are not listed because the app always starts in the current Terminal directory; `ports.json` records roots only to keep each one's port.
- **Accepted:** every echo process shares one config file, so a config POST is a patch applied to the file as it is on disk, and GET reads the file, so one repository's tab does not undo settings changed in another. Writes are atomic (temp file and rename).

## 15. Keyboard and navigation

- **Accepted:** use fixed shortcuts rather than user-configurable keybindings.
- **Accepted:** support vim-style navigation.
- **Accepted:** vim mode is opt-in, not enabled by default.
- **Accepted:** use familiar editor shortcuts where they fit the smaller scope.
- **Default:** include shortcuts for file search, tree toggle, Git panel toggle, diff toggle, save, help, and escape.
- **Default:** `e` opens the current hunk in the editor; `Esc` in the editor goes back to the review.
- **Default:** use `⌘⇧O` for the repository switcher, `⌘K`/`⌘P` for file search, `⌘⇧F` for content search, `⌘B` for the sidebar, `⌘J` for the Git panel (`web/app.js`), `⌘D` for diff, and `⌘S` for save on macOS.
- **Default:** `?` opens the shortcut card.
- **Deferred:** full vim modal navigation and command language. **Partly done (§19 item 7, §21):** a practical Vim subset is built.
- **Accepted (2026-10-08):** overlays keep keyboard focus. The command palette and `openModal` dialogs return focus to the opening control on close, and Tab cycles inside an open dialog (`nextInDialog` in `web/focus.js`). This is focus management only; the wider accessibility pass (ARIA roles on the palette, listbox and tabs) stays in section 21's declined list.
- **Deferred:** user-remappable shortcuts.

## 16. Visual design

- **Accepted:** the interface must not look like a clone of another tool.
- **Accepted:** echo should have its own visual identity.
- **Accepted:** the interface should feel focused, fast, personal, and review-oriented.
- **Corrected decision (2026-09-30 revamp, "Signal"):** the look is an instrument: dense, dark first, keyboard-first. Geist for the interface and Geist Mono for code, paths, counts and hashes, both embedded in the binary (`web/fonts/`, SIL OFL, about 140 KB as two variable woff2 files) and served locally, so no font is fetched from the network. Sentence-case labels and no grain or grid texture still hold.
- **Accepted:** colour is for change. Add, delete, and the accent are the only saturated colours; chrome stays neutral. The accent (Ember amber in echo ink) marks focus only: the current file, the current hunk, and the primary action.
- **Accepted:** the change trace. The title bar shows the whole diff in the current scope as one strip: a segment per file and a tick per hunk, with additions rising above a baseline and deletions dropping below it. The current hunk is the playhead and follows `j`/`k` and scrolling. In All changes, a file with nothing left unstaged fades. Clicking a tick opens Review at that hunk, unfolding the file if needed. Around the strip are the file count with +/− totals and "n/m staged".
- **Default:** a trace segment's width grows with the square root of its changed lines, so one huge file cannot squeeze the rest to nothing. A tick's height grows with the square root of its hunk's lines, capped at 30. File names show under segments that are at least 44px wide (a container query); every segment and tick has a tooltip.
- **Accepted:** hunk headers read as places, not Git's `@@` line: a pill with "n/m" and the enclosing function Git found, then the hunk's +/− size and the lines it covers in the new version. The raw `@@` range stays as the tooltip. The current hunk's pill turns accent.
- **Accepted (2026-09-30):** the hunk heading names where the change sits, and shows nothing rather than a wrong guess. Git only uses a language's heading rule for files whose `diff` attribute names a driver; otherwise it takes the nearest line above that starts with a letter (the neighbouring CSS rule, a random Markdown bullet). echo's own diff calls turn Git's built-in drivers on by extension (Go, CSS/SCSS/Less, HTML, Markdown, Python, Rust, Java, Kotlin, Ruby, PHP, C/C++, C#, Objective-C, Perl, shell, Elixir, TeX, and more). They add a JavaScript/TypeScript rule Git lacks (function declarations, named arrow functions, classes) and give data files (JSON, YAML, TOML, lockfiles, SVG, XML, plain text, licences) no heading. They do this with `-c core.attributesFile=<echo's file>` and `-c diff.<driver>.xfuncname=…` on that one command, so neither the repository nor the user's Git config changes.
- **Default:** the attributes file is `diff.gitattributes` beside the config, written once per process. The user's global attributes (their `core.attributesFile`, or Git's XDG default) are copied in after echo's lines, and the repository's own `.gitattributes` outranks both, so the user's drivers always win. An edit to the global attributes file applies from the next start. If the file cannot be written, diffs keep Git's own headings.
- **Default:** the browser shortens the heading line to its name: a Go func with its receiver (`(a *App) network`), a JS function or named arrow (`clampWidth`), `class`/`type`/`struct` names, Python `def` and Rust `fn` names, and Markdown or HTML heading text. Anything else (a CSS rule, a C function) is kept up to its opening brace. The label is dimmer than the hunk count, the full `@@` line and heading are the tooltip, and trace tooltips use the same label.
- **Default:** the current hunk is the last hunk of the current file whose header has reached the top of the diff, which is also where `j`/`k` leave it. The status bar shows "file i/n · hunk j/m".
- **Corrected decision:** review marks ("Reviewed", "Mark reviewed", the check circle, the reviewed tally, and the `x` key) are removed; staging is the record of what has been looked at.
- **Accepted:** three panes: sidebar (Changes / Files / Branches), main surface (Review / Files), and a Git panel. The Git panel has tabs (Commit, History) so later views can be added as tabs without changing the layout. **Superseded by §21 (layout pass):** the left column is Changes, Files, Branches and Notes; the middle is Review, Editor and Log; the right is Git (History, Sync, Tools).
- **Corrected decision (2026-09-30):** the Git panel is a drawer over the right side of the review, opened from a 46px rail (Commit, History, Branches) or `⌘J`, and closed with `⌘J`, `Esc`, or its ✕. The diff keeps its full width until you ask for Git. The rail shows badges for staged files and commits to push. Opening on Commit with something staged puts the caret in the message. Clicking outside does not close it, so you can scroll the diff while writing the message.
- **Accepted (2026-09-30):** the Git panel can be pinned: the pin in its header, or Settings › Layout, docks it as an ordinary column beside the review, open by default. Pinned, `⌘J` still hides and shows it, and `Esc` leaves it alone. The choice is saved in the config as `gitPinned`.
- **Accepted (2026-09-30):** Settings › Layout › Panel sides swaps the sides: the file sidebar goes to the right, and the Git rail and panel go to the left. It is saved as `swapPanels`. The grips move to the panels' inner edges and drag the right way round. The drawer then opens from the left rail.
- **Corrected decision (2026-09-30):** the Git rail is hidden by default. The title bar's Git button and `⌘J` open the panel. The button shows the staged-file badge and turns accent while the panel is open. History is a tab inside the panel, and Branches is the branch pill. Settings › Layout › Git rail › Shown brings the rail back (`showRail`); with the rail shown, the badge moves back to it, so it is never shown twice.
- **Default:** the desk grid is four columns (sidebar, review, pinned Git panel, rail), and each is sized by a variable (`--tree-c`, `--git-c`, `--rail-c`), so drawer, pinned, and swapped are one class each on the desk. Swap reverses the column order.
- **Default:** the review toolbar sheds the diff summary, then the whitespace toggle, as the review column narrows. It uses a container query on the column rather than a media query on the window, because a wide sidebar or a pinned Git panel narrows it just as a small window does.
- **Accepted (2026-09-30):** settings live on their own Settings page (the gear in the title bar, or `⌘,`), with categories down the side: Appearance (a theme grid with swatches), Layout (Git panel, panel sides), Review (diff layout, wrap), Editor (change-bar base, inline blame, vim keys), and Commit (stage everything). The shortcuts card lists only shortcuts and links to Settings.
- **Default:** the chrome follows the Carbon mockup. Sidebar rails, review modes, and Git tabs are underline tabs. Group labels are small uppercase mono. A changed-file row is the status letter, the name, and a churn bar (the square root of its share of the biggest change, added and deleted), with the counts in its tooltip. Files in the diff are flat full-width sections with a sticky header, not cards. The branch is a bordered mono pill. The drawer floats as a card inset from the edges.
- **Default:** the change trace fades fully staged files only while some files are still unstaged; once everything is staged, the strip shows at full strength.
- **Corrected decision:** draggable panel resizing was deferred, then added. Each side panel is sized by a CSS custom property on the desk (`--tree-w`, `--git-w`) rather than a track size in the stylesheet, so a drag is one property write and the collapse classes stay the only place that decides whether a panel is shown. The grab strip is a 9px band on the panel's inner edge, where the border already invites a drag, so it collapses away with the panel and needs no separate state.
- **Default:** the sidebar runs 180–560px and the Git panel 220–640px, and a drag stops at whichever comes first: the range, the editor's 360px floor (`CENTER_MIN`, `clampWidth` in `web/app.js`). **Not implemented:** an earlier draft also capped a drag at 42% of the desk. The code has no such cap; the 360px floor is what keeps the editor from being pushed out. The floor wins over the range, because a panel at its minimum is still usable.
- **Accepted:** a focused grab strip resizes with the arrow keys (12px, 40px with `Shift`), because a layout you can only reach with a mouse is not a layout.
- **Default:** widths are saved in the global config's `panelSizes`, sent as one patch with both keys since the server replaces the map, and a width in the file that no longer fits the range is ignored rather than clamped, so an old or hand-edited config degrades to the default instead of to a surprise.
- **Default:** below 1100px the tracks are fixed by the breakpoint and the grab strips are hidden, since a handle that cannot move anything is worse than no handle.
- **Corrected decision (2026-09-30):** the title bar carries the logo mark (an "e" sending out a sound wave), the repository, the branch, the change trace in the centre, a compact `⌘K` Go to file button, panel toggles, the theme picker, and help. The status bar shows the live-connection dot, the status, the review position, and key hints as keycaps.
- **Accepted:** support multiple open-source themes, chosen one at a time. The default "System" follows macOS appearance: echo paper when light, echo ink when dark.
- **Accepted:** the theme set is hand-curated rather than generated: echo ink/paper, GitHub light/dark, Solarized light/dark, Catppuccin Latte/Mocha, Rosé Pine/Dawn, Nord, Gruvbox Dark, Tokyo Night, and Dracula (all MIT-licensed palettes).
- **Accepted (2026-09-30):** the curated set grows to 32 popular themes, 12 light and 20 dark, adding GitHub Dark Dimmed, One Dark/Light, Ayu Dark/Mirage/Light, Everforest Dark/Light, Kanagawa Wave/Lotus, Gruvbox Light, Tokyo Night Day, Catppuccin Frappé/Macchiato, Rosé Pine Moon, Night Owl/Light Owl, and Poimandres. Each is still one block of the same 16 tokens, and the picker's search matches the family name as well as the theme name.
- **Default:** echo ink is cool graphite with the Ember amber accent (`#f5a94e`), and echo paper is its light counterpart (`#b5660a` accent).
- **Default:** each theme is one block of about 16 tokens in `web/themes.css`; `style.css` only reads tokens and derives soft/strong tints with `color-mix`.
- **Default:** the chosen theme is saved in the global config and mirrored to `localStorage` so a small script (`web/theme-init.js`) can apply it before first paint.
- **Default:** no remote font service is required at runtime.
- **Default:** the app mark is one hand-written SVG (`web/favicon.svg`) using the echo ink accent, so tabs and bookmarks are recognizable; the page head carries a description, `color-scheme`, and that icon. `app.js` still owns the title, which is `repository — branch`.

## 17. Safety and security

- **Accepted:** do not store secrets in the application config.
- **Accepted:** reuse system Git authentication.
- **Accepted:** destructive actions do not require confirmation dialogs. **Limited by §20:** the listed exceptions ask first (Discard all, committing everything, discarding unsaved edits, stopping echo), and §21 and §22 add more.
- **Accepted:** the user accepts that delete, discard, and other destructive operations can happen immediately.
- **Default:** the server rejects absolute paths.
- **Default:** the server rejects paths that escape the repository root.
- **Default:** file reads and writes are constrained to the current workspace.
- **Default:** the server binds to localhost only.
- **Accepted:** the server rejects requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding), whose `Origin` is another site, and writes that are not `application/json` (cross-site form posts).
- **Accepted:** user-supplied refs and branch names that start with `-` or contain whitespace or control characters are rejected, so they cannot become Git options.
- **Accepted:** symlinks cannot be used to leave the repository. Reading or writing a file resolves symlinks first and refuses a target outside the repository's real path; Git actions, delete and rename act on a link itself, so a link to outside can still be staged or removed. Git status also reads each changed file for its hash and line count, and goes through the same check, so a link to outside gets no hash or line count.
- **Accepted:** the page cannot create, change, rename or delete anything inside a `.git` directory, so a compromised page cannot plant a hook that Git later runs.
- **Accepted:** every response carries a Content-Security-Policy (same-origin only, no inline script, no `eval`, no framing), `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Cross-Origin-Resource-Policy: same-origin`. Request bodies are capped at 64 MB and the server has header and idle timeouts.
- **Default:** Git runs with `core.fsmonitor=false`, so a hostile repository cannot start a daemon through its own config just by being browsed. Hooks still run on commit, as in any Git client; open only repositories you trust.
- **Default:** discard deletes untracked files (`git clean -f -- <path>`) and restores tracked ones, so agent-created files can be rejected.
- **Default:** no remote host flag is implemented.
- **Default:** no embedded credential store exists.
- **Default:** no telemetry or analytics data is collected.
- **Default:** browser prompts are used only to collect path input where a custom dialog has not been built. **Superseded by §20:** no browser prompt, confirm or alert remains; `ask()` replaces them all.

## 18. Deliberate simplifications

These are YAGNI decisions for v1:

- Find in file matches within a line only (no multi-line regex), stops at 5,000 matches, and does not scroll sideways to a match off-screen to the right. Its marks are a transparent-text layer above the textarea, not part of the syntax layer.
- The file tree's context menu (new file, copy name/relative/absolute path) is client-only: the absolute path is the status `root` plus the path, and there is no new endpoint. New-file shortcut is `⌘⌥N` because browsers reserve `⌘N`.
- No database.
- No Git library.
- No Electron.
- No React.
- No frontend bundler.
- No TypeScript build pipeline.
- ~~No multi-repository workspace.~~ Built in v2 (§22).
- No pull-request hosting or GitHub API integration.
- No AI agent integration (echo reviews agent output; it does not run agents).
- No collaboration or presence features.
- No theme marketplace or user-imported themes; the theme list is curated in `web/themes.css`.
- No plugin system.
- No native file-picker dependency.
- ~~No conflict-resolution workflow UI.~~ Built in v2 (§21).
- No virtualized editor.
- ~~No language servers; highlighting is lexical.~~ Language servers are back for go-to-definition and semantic coloring (§8); the base highlighting is still lexical.
- No per-repository configuration.
- ~~No closed-tab restore.~~ Built in v2 (§21).
- No custom keybinding editor.

## 19. Deferred roadmap

These are not rejected. They are waiting until the basic review loop is proven:

2. ~~Hunk-level stage and unstage controls.~~ Done in v2.
4. ~~Word-level diff highlighting.~~ Done in v2.
5. Native file picker and richer context menus.
6. Drag-to-reorder panel layout. (Panel sizing is done, see section 16; tabs reorder within their strip, section 22b. Moving a tab to another panel is still deferred.)
7. ~~Full vim mode.~~ A practical subset is built in v2.
8. ~~Conflict continue/abort controls.~~ Done in v2.
9. ~~Stash pop UI and stash diffs.~~ Done in v2.
10. Large-file truncation and streaming improvements.
11. Native macOS filesystem events instead of polling.
12. Better handling of Git rename/delete metadata in the file tree.

## 19a. Changes multi-select, Publish Branch, stop hop (2026-09-30)

- Changes rows select like a file manager (click, ⌘/Ctrl-click, Shift-click), one group at a time; bulk actions are Stage and Unstage only. Bulk discard stays behind the existing Discard all dialog.
- A branch without an upstream offers Publish Branch instead of Pull. The pull request link comes from the host's own push output, with a built GitHub link as the only fallback; other hosts get no link rather than a guessed one.
- Stopping the current repository navigates to another open echo, else tries `window.close()`.

## 19b. Session restore (2026-10-01)

- **Accepted:** switching repositories navigates the tab to another port and the page reloads, so echo saves what was on screen and puts it back. Each repository is its own origin, so `localStorage` (`echo:session`) is already one store per repository; no server state, no new endpoint.
- **Accepted:** restored: mode (Review, Files, Log), sidebar rail, Git drawer tab (but never open: the panel always starts collapsed and only an explicit open shows it), diff scope with its ref inputs and whitespace toggle, the diff position (a file and an offset inside it, so edits above do not shift it), open tabs with caret, scroll and preview mode, **unsaved editor buffers**, the commit message draft, the Changes/Files/Branches filter and folded groups, the content-search query and options, and the Log's filters and selected commit.
- **Accepted:** the saved root must equal the running repository's root, so a port later given to another repository starts fresh.
- **Accepted:** an unsaved buffer keeps the disk hash it was edited from. If the file changed on disk meanwhile, the tab comes back with the usual conflict banner and saving asks before overwriting; a file deleted meanwhile comes back with the deleted banner.
- **Accepted:** because edits are kept, the browser's "Leave site?" prompt and the stale-build reload refusal apply only when the buffers could not be stored (storage blocked or over the 1 MB draft budget).
- **Default:** saved on `pagehide`, when the tab is hidden, and 400 ms after input, clicks, keys or scrolling. Status updates that arrive while restoring wait until it finishes.
- **Accepted:** two browser tabs on the same repository share one session; the last to save wins.
- **Accepted:** the editor remembers each tab's caret and scroll when switching tabs within a session, using the same fields.

## 19c. Review-loop UX pass (2026-10-01)

- **Accepted:** a stage or unstage shows its result before Git answers. The client moves the file between groups, updates the commit button and re-renders its diff section from a guess; the next status replaces the guess, so a refused `git add` corrects itself.
- **Accepted:** staging a file from the review (the Stage button or `s`) jumps to the next file that still has unstaged work, in All changes only. Staging from the sidebar never moves the view, because that is often a batch. `u` unstages the current file.
- **Accepted:** the commit button names its contents. Staged files present: it commits them, and the menu offers "Stage n more & Commit". Nothing staged: it stages everything if "Commit stages everything" is on (after the usual confirmation), otherwise it is disabled with a hint. This corrects the earlier rule that the setting always staged everything.
- **Accepted:** discarding one file asks, as Discard all does. The file header's Discard is an icon, away from Stage.
- **Default:** the Git panel's Commit tab shows the commit box; Branch & sync (switch, create, pull, push, merge, rebase) and Stash are folded `<details>` sections with a one-line summary.
- **Default:** the review sorts files by path, matching the sidebar; Git lists untracked files last.
- **Default:** the clean-tree message also shows the last commit, tracking state and, when commits are waiting, a Push button that presses the title bar's Sync.

## 20. Implementation rules

- Keep the Go server small and explicit.
- Prefer the standard library over new dependencies.
- Keep `web/` framework-free and build-step-free.
- Use the system `git` CLI for all Git state changes.
- Keep destructive behavior fast and unconfirmed, as chosen, with these exceptions, which ask in an in-app dialog: Discard all in the Changes group, committing with everything staged first, discarding unsaved edits when closing a tab, and stopping echo processes.
- Never use the browser's `alert`, `confirm` or `prompt`; use `ask()` in `web/app.js`.
- Never weaken path validation or local-only binding.
- Update `changelog.md` when behavior changes.
- Update this file when a decision changes.
- Update `agents.md` when repository rules change.
- Run `gofmt -w *.go`, `go vet ./...`, `go test -race ./...` and `node --test web/*.test.mjs` before handoff.

## 21. v2: hardening, review notes, Git and editor depth (2026-10)

Everything below was proposed in a review of the v1 code and accepted item by item. Items the owner declined are listed at the end so they are not re-proposed by accident.

### Safety and correctness

- **Accepted:** every path from the page reaches Git as a literal name (`GIT_LITERAL_PATHSPECS=1`). A file called `[id].tsx` is not a glob, and discarding it never touches `i.tsx` or `d.tsx`.
- **Accepted:** `create` and `rename` refuse to replace an existing file (409). A save needs the hash the file was opened with, or an explicit `force`; it is written to a temporary file and renamed, so an agent never sees half a file, and the file's mode is kept. Saves are serialized per process.
- **Accepted:** every discard (a file, a hunk, a hard reset, a restore over a file) is first written to a snapshot commit under `refs/echo/discards/` (newest 20 kept) from a private index, so nothing the page throws away is unrecoverable. "Restore the last discard" in the command palette (`⌘⇧P`) puts the last one back; there is no banner in the Changes list.
- **Accepted:** the editor loads files up to 10 MB; larger ones show a notice with "Open in default app". Reading anything under `.git` through the page is refused, as writing it already was.
- **Accepted:** the API needs a per-user secret. It lives in `<config dir>/echo/token` (`0600`), is created on first run and shared by every echo process of the user. The printed link carries it once (`/?t=`), which becomes an `HttpOnly`, `SameSite=Strict` cookie; sibling processes send it as `X-Echo-Token`. The Host and Origin checks stay, and run first.
- **Accepted:** ssh gets `BatchMode=yes` for network commands unless the user configured their own ssh command, so a passphrase prompt cannot hang a request until the timeout. `/api/config` validates what it stores.
- **Accepted:** one status poller per process, however many tabs, and only while a tab is connected. The slow half of the status (refs, branches, stashes, remotes, tags, discard snapshots) is recomputed only when a cheap fingerprint of the git directory changes. The file-hash cache is pruned to the changed files.
- **Accepted:** the Go code is split by concern (`main.go`, `files.go`, `git.go`, `gitops.go`, `endpoints.go`, `status.go`, `snapshot.go`, `parse.go`, `diffattrs.go`). The browser code is native ES modules: `app.js` holds the original core, and each feature is its own module sharing state through `ctx.js`. Pure logic (diff parsing, patch building, word diff, notes and prompt, conflicts, editing, Vim, CSV) has no DOM and is tested with `node --test`.
- **Accepted:** CI runs gofmt, vet, `-race` tests and the JS tests on macOS and Linux; the tools and actions are pinned (actions by commit SHA, `govulncheck` by version); a release tag ships only if the same suite passes on it. The installer finds the latest release by following the `/releases/latest` redirect. macOS binaries are signed and notarized when the Apple secrets exist. Linux builds are released.
- **Accepted:** a smoke test builds the real binary and drives the token handshake, status, tree, a Git action, the session store and shutdown.

### Review

- **Accepted:** a hunk, or selected lines of it, can be staged, unstaged or discarded. The browser builds a patch from the parsed diff and the server runs `git apply` (`--cached`, `--reverse`, `--recount`) after checking every path in it. In "All changes" a hunk is actionable when its file has changes on one side only; otherwise the hunk says "partly staged" and the Unstaged and Staged views do it. Line selection: click line numbers (Shift for a range).
- **Accepted:** notes belong to a place in the working tree: a line, a run of lines (a diff selection or an editor selection), or a whole file (a to-do). They are stored per repository in the config directory (`review/<hash of root>.json`), never in the repository, and can only be written while the diff shows the working tree (All changes or Unstaged), because a commit or comparison shows other versions of the file. A dot in the editor gutter marks a note; clicking it edits it. **Accept/reject marks were built and then removed**: they added a second kind of state without changing what the agent is told (a rejected hunk is a note; an unwanted hunk is Discard).
- **Accepted:** "Copy for agent" produces: one sentence on what was reviewed, how to work (take the comments in order, find the quoted code if lines moved, change only what a comment asks, answer questions instead of changing code, ask rather than guess, do not commit, stage, unstage or discard, report each comment afterwards), the open notes by file and line with their quoted code, "Copy notes" is the list alone.
- **Accepted:** changed words inside a changed line are marked; "show more context" per file (3, 12, whole file) re-asks Git for that file; the review filters by name, content, extension and decision state; images are shown before and after; renames and mode changes are shown (rename detection is a setting). A diff over 6,000 lines draws file bodies only near the viewport.

### Git

- **Accepted:** merge options (fast-forward, no-ff, squash), abort and continue; rebase, cherry-pick and revert continue, skip and abort from one bar; conflict resolution in the editor (per conflict, or a whole side) and `resolve:ours|theirs` for a file; interactive rebase through a todo file (reword becomes a pick plus an amend; the range may not contain merges); branch rename, force delete behind a list of the commits it would lose, delete on the remote; stash of chosen files, show, pop, branch; reset soft, mixed and hard; remotes (URLs starting with `-` or using `ext::`/`fd::` are refused), worktrees, submodules, reflog, compare; pull strategy and single-remote fetch; push tags and set-upstream; `.gitignore` from a menu; intent-to-add; restore a file from a commit; undo last commit; amend without editing; the commit template.
- **Accepted:** Log filters by date and merges; a right-click menu on commits and on files within a commit.
- **Accepted:** what the last Git command printed stays in the commit card (open on failure, so a hook's complaint is readable).

### Editor

- **Accepted:** the editor stays a textarea with layers over it. Edits that need a computed change go through `execCommand`, so the browser's undo keeps working. Tab indents (Ctrl-M turns that off so Tab can leave the editor).
- **Accepted:** multi-cursor keeps the extra carets in a layer and applies each edit to all of them as one replacement.
- **Accepted:** Vim mode is a pure engine (motions, operators, counts, visual, `.`, `/`, `:w :q :wq :N`) applied to the textarea; insert mode is the browser's own typing.
- **Accepted:** the file tree draws only the rows in view; it is no longer capped at 3,000 files.
- **Accepted:** the side view is read-only (Swap makes it the main file). Folding is not built: hiding lines inside a textarea would need an editor of our own, and a wrong guess would corrupt a file.
- **Accepted:** settings are plain config keys with a validated range (`/api/config`), edited in Settings › Editor. Opening a file in another app uses a fixed list of editors (`code`, `cursor`, `zed`, `subl`), never a command from the page.
- **Accepted:** unsaved edits and the rest of the session are also mirrored to the server per repository (`drafts/`), and boot takes the newer of the browser's and the server's copy, so a repository that returns on another port, a cleared browser or another browser still restores them.

### Layout pass (from the "echo Layout Pass" design: changes 1, 2, 3 and commit option B)

- **Accepted:** the title bar is `repo / branch ↑n`, the change trace, one **Sync** button, ⌘K, a joined sidebar/Git-panel toggle pair and a **⋯** menu (theme, settings, shortcuts, command palette, switch repository, fetch). Fetch lives behind Sync's caret with pull and push; Sync turns amber and shows `2↑`/`1↓` only when something is waiting.
- **Accepted:** one vocabulary. The left column is *where things are* (Changes, Files, Branches, Notes), the middle is *what you are doing* (Review, **Editor**, Log; the old second "Files" is renamed, `⌘D` unchanged), the right is Git (History, Sync, Tools). The search icon is no longer a tab: it sits in the filter field's row and searches file contents for the text typed there (`⌘⇧F` as before; a Search tab appears while it is open).
- **Accepted:** the review toolbar keeps the scope picker and the summary; layout is an icon pair (stacked, split) and a gear **View** menu holds hide whitespace, wrap, changed-word marks, rename detection and collapse-all.
- **Accepted (option B):** the commit box sits under the Changes list in the left column, so staging and committing are one column. The Git panel is History, Sync (branch, pull and push, stash) and Tools, and can stay closed. The rail's Commit button and the "Write a commit message" command focus the box.
- **Accepted:** in History, clicking a commit only expands its details; the diff opens when one of its files is clicked. (The Log view still opens a commit's diff on click, as before.)
- **Accepted:** History and Log mark which commits are on a remote: an amber **↑** and a hollow graph node for a commit no remote-tracking branch contains, a quiet **✓** for a pushed one. Nothing is marked in a repository with no remote. The server computes it with one `git rev-list --branches --not --remotes`.

### Declined (do not re-propose without asking)

Server-side timeouts on commit, revert and reset; a server cap on the file list; renaming `vendor/`; artifact attestation; creating tags (later accepted in §22m); bisect; checkpoints; patch export/import; code symbols and go to symbol; an agent activity feed; the accessibility pass (the Ctrl-M Tab escape is the one concession).

## 22. Workspaces: several repositories in one folder (2026-10-03)

The trigger: a folder such as `EH-Provider-Portal` that is not a repository but holds nine, which one wants to watch together, as Cursor's multi-root workspace does.

- **Accepted:** `echo-desk` in a folder that has no `.git` of its own but has repositories as direct children starts a workspace. Anything else (a repository, or a folder with no repositories) behaves exactly as before. `-depth` is not a flag: the search is one level deep (`wsDepth`), skipping hidden folders, `node_modules`, `dist` and `build`, and not following links.
- **Accepted:** one process, one `App` per child repository. An `App` already holds everything per repository (root, locks, status cache, notes), so the workspace only owns the list. The folder itself is one more `App` with `noGit` set, served as "Files": its own loose files and folders, without the child repositories' trees. This reverses "one repository per process" (sections 2, 9 and 18, and the rule in `agents.md`) to "one repository per `App`".
- **Accepted:** a repository is served under `/r/<id>/` and the request is passed on with the prefix stripped, so its handlers are unchanged. `<id>` is the path under the workspace with `/` written as `~`, and must be in the discovered list: a request cannot name a folder of its own. The host/origin/token guard runs once, outside. `shutdown`, `instance` and `instances` belong to the process and are refused under a repository prefix.
- **Accepted:** `/ws/...` holds the workspace's own endpoints: `repos` (one summary per repository: branch, ahead/behind, staged, unstaged, untracked, conflicts, from one `git status --branch` each), `stream` (the same as server-sent events), `changes` (every changed file with line counts), `fetch` and `pull` (all repositories), `rescan`. At most three Git processes run at once. The stream polls every 5 seconds and only while a page is subscribed; an open repository still polls its own status every 2 seconds.
- **Accepted:** the home page (`/`) shows the repositories as a table and every changed file grouped by repository; a row opens the repository, a file opens its diff (`/r/<id>/#diff=<path>`). Fetch all runs `git fetch --all --prune`. Pull all fast-forwards only a repository that is behind, ahead of nothing, and has no staged, unstaged or conflicted files; everything else is skipped and said so. There is no commit-all or push-all: those stay per repository.
- **Accepted:** switching repositories navigates the tab to another `/r/<id>/` and the page reloads, which the session restore of section 19b already handles. One origin now holds every repository, so the session and recent-file keys in `localStorage` carry the id (`storeKey`). The page was not turned into per-repository state in memory; that would mean rewriting most of `app.js`.
- **Accepted:** a repository page shows a bar of chips (name, branch, ↑↓, change count) that polls `/ws/repos` every 5 seconds while the tab is visible. It does not hold a stream: a browser allows about six connections to one origin, and every tab already holds one for its own status.
- **Accepted:** the repository switcher (`⌘⇧O`) lists the workspace's repositories instead of the echo processes; a workspace is one entry in another echo's switcher, and `echo-desk` started inside one of its repositories opens that repository's page there instead of starting a second process.
- **Deferred:** cross-repository search, a combined "Copy for agent" note export, and nesting deeper than one level.

### 22a. Quieter chrome (2026-10-04)

- **Accepted:** transient status messages clear themselves (4 s, 8 s for errors); only the lost-connection message is sticky. The idle status bar is empty, not "Ready".
- **Accepted:** secondary controls move behind menus, not away: the review's status filter and Collapse all live in the view menu (the filter returns beside the search box while one is active); the shortcut strip is the `?` sheet; refresh is live already. The commit box's Sign off and Co-author controls were removed; commits go without trailers.
- **Accepted:** the workspace bar shows names only, with a count where there are changes; branch, ahead/behind and errors are in each chip's tooltip and the title bar.
- **Accepted:** pickers (repository, theme) are keyboard lists with one highlighted row; the repository switcher matches every typed word against name and branch, never the folder path.

### 22b. Log, draggable tabs, hunk actions (2026-10-04)

- **Accepted:** the Log and History behave alike: a click on a commit only selects it; a click on one of its files opens the diff. Opening the Log closes an open History or Log drawer. While a commit's diff from the Log is shown, the Log's commits live in the right Git panel (a `Log` tab beside History, same rows as History), so the left Changes rail stays put, and Esc returns to the Log.
- **Accepted:** tab strips (sidebar, view switch, Git panel) reorder by dragging and the order is saved in the config (`tabOrder`, validated: at most 8 strips, 16 ids each); open-file tabs reorder in the session. The first icon tab takes the free space so icons stay at the end. Moving a tab into a different panel is deferred.
- **Accepted:** a hunk's actions are quiet icons (note, discard) plus one tinted primary (Stage/Unstage), last. Choosing lines turns the discard icon back into words, because it then says how many lines.
- **Accepted:** after a hunk is staged, unstaged or discarded, the current hunk moves to the hunk that takes its place (the list shrank: Unstaged, Staged) or to the next hunk (All changes, where the acted hunk stays listed). Scroll alone kept the old position, which left the current hunk on the one above. The rule is `hunkAfterAction` in `web/hunkfocus.js`.
- **Accepted:** the repository bar can be turned off (`workspaceBar` in the config, default on, Settings → Layout). Off also stops its polling. Its chips are plain names with a count where something changed and an accent underline on the open repository (the pill look and the shared-prefix labels were dropped); the tooltip has the folder, branch and sync state.
- **Accepted:** the switcher inside a workspace shows two groups, the workspace's repositories (`ws:<id>`) and the other echo processes (`p:<port>`, a workspace is one row), from `/ws/instances` (the host's instance scan, which a repository prefix cannot reach). Leaving the workspace for another process navigates to its port; the access token cookie is shared across ports on 127.0.0.1.

### 22c. Review compares with HEAD (2026-10-04)

- **Accepted:** Review's scope is All (HEAD to working tree, the default), Unstaged or Staged, as a switch. "Compare refs" and "One commit" are no longer choices: they are reached from the Log, History and Compare, and show as a chip with a way back. The hidden `#diff-scope` select still holds the value, so session restore and every caller work as before.
- **Accepted:** the review's filter box lives in the toolbar row, not a second row of its own, to give the diff the height. The editor's secondary actions are one menu; Save shows only when there is something to save.

### 22d. Files tree shows everything on disk (2026-10-04)

- **Accepted:** the tree shows dotfiles and empty folders, and orders names numerically (`Intl.Collator` with `numeric`), because migration scripts (`V2` before `V10`) were unreadable in byte order. Only `.git` is hidden.
- **Accepted:** ignored files and folders are listed, dimmed, and never descended. `/api/tree` marks them `ignored`; an ignored folder's entries come from `/api/tree?dir=` when the user opens it (cap 5,000 entries, symlinked folders skipped, `.git` refused). This is px0's approach (list ignored, index only what Git tracks, load a folder on demand). Search, quick open and the review keep using plain files only.
- **Accepted:** empty folders are found by one walk that skips `.git`, symlinks and ignored folders, bounded at 100,000 folders. Outside Git, the old skip list (`node_modules`, `dist`, `build`, `.cache`, `.next`) becomes ignored folders the same way.
- **Not taken from px0:** a per-folder index for the whole tree. echo's flat file list already feeds filter, quick open and file operations, and the rows are windowed.

### 22e. Review: Files view (2026-10-04)

- **Accepted:** the review has two views, Hunks (every file as hunks, as before) and Files (one file at a time). Files fetches the file with the whole file as context (`/api/diff?path=&context=100000`, the same request "show more context" makes) and hides `.hunk-head` with CSS, so nothing about hunks shows. Staging in this view is per file. It is a view of the same diff, not a new endpoint or mode of the page.
- **Accepted:** only one file is in the DOM, so a huge diff costs one file; large and generated files open unfolded because the user asked for that file.
- **Deferred:** staging selected lines in Files view (line selection still works where the gutter offers it).


### 22f. Merge and Rebase ask first (2026-10-04)

- **Accepted:** the sidebar's Merge and Rebase buttons and the branch menu entries open one dialog (`integrate` in `gitui.js`) rather than running `git merge` / `git rebase` on whatever the branch dropdown held. The dialog states the direction (the source branch comes into the checked-out branch), offers Merge or Rebase, and previews from `/api/git/relation` (`HEAD...ref` counts, `merge-base --is-ancestor` for fast-forward, up to eight incoming subjects, a count of files with uncommitted changes). Nothing runs until the confirm button, which names what it will do. The preview is advisory: Git still decides, and its conflicts go to the existing banner.
- **Not changed:** interactive rebase keeps its own screen; Abort / Continue / Skip behave as before.

### 22g. The workspace snapshot is coalesced (2026-10-04)

Every repository page asks `/ws/repos` on load for the chip bar, and that runs `git status` in every repository. Switching quickly stacked those runs. `/ws/repos` now shares one computation between concurrent callers and reuses the answer for `wsFresh` (2s); fetch, pull and rescan invalidate it. The overview's stream (`/ws/stream`) still computes its own fresh snapshot. The cost is a chip count up to two seconds old.

### 22h. Independent Git calls run together (2026-10-04)

`gitStatus` runs `branch`, `status` and the three `diff --numstat` calls concurrently, and `gitTree` runs its two `ls-files` calls concurrently. Each call is a separate read-only process and none reads another's output, so results and error precedence (branch error, then status error) are unchanged. Most of the time was two numstat diffs of about 80 ms each, run one after the other.


### 22i. Subcommands for running servers (2026-10-04)

- **Accepted:** `ls`, `open`, `stop`, `stop --all` and `update` (`cli.go`). They reuse the instance scan and `/api/shutdown` the switcher already uses, so there is no new server surface. A target is a port or a repository path; no argument means the current folder.
- **Accepted:** `update` compares the latest release tag (read from the `/releases/latest` redirect, as `install.sh` does) with the running version. A binary under a Homebrew `Cellar` is upgraded with `brew upgrade`; any other is replaced by `install.sh` run with `INSTALL_DIR` set to the binary's folder. No in-process binary replacement.
- **Not taken:** a version check on every launch.

### 22j. Merged branches are marked (2026-10-04)

Local branches reachable from `HEAD` (`for-each-ref --merged HEAD`) get `merged: true` and a "merged" chip in the Branches rail and picker, so stale ones are easy to spot. The checked-out branch is never marked. A branch with no commits of its own also counts as merged, which matches what `git branch -d` allows.

### 22k. Merged remote branches, and a setting for the change trace (2026-10-05)

- **Accepted:** `for-each-ref --merged HEAD refs/remotes` feeds `remoteMerged` in the status (a list of names beside `remote`, so `remote` stays plain strings), and the Branches rail and picker show the same "merged" chip on those rows. It is computed with the rest of `refsPart`, so it costs nothing on a poll that moved no ref, and it is as fresh as the last fetch. This reverses the "local only" line in 22j: the marker only informs; the delete is still a confirmed push (`git push <remote> --delete`).
- **Default:** never marked, because they are merged into almost any branch and deleting them is not cleanup: each remote's HEAD alias and the branch it points to (the default branch), and the checked-out branch's upstream (`@{upstream}`). Squash-merged branches are not detected, as with local ones.
- **Accepted:** `trace` in the config (default on) hides the change trace from the title bar; Settings → Review has the toggle. Off, the strip, the file count and +/− totals, and the staged count are not drawn; the title bar keeps its layout (the right-hand buttons stay in their column).

### 22l. Copy branch names; Sync sections remember their fold state (2026-10-05)

- **Accepted:** a `copyBtn` on every ref row (rail and picker) and a `#branch-copy` button in the title bar, all handled by one `copyRef` over the existing `copyText`. The title-bar button is a sibling of `#branch`, not a child, because it is a button inside a button otherwise.
- **Accepted:** `<details data-fold="…">` sections open by default; the last open/closed state is stored under `echo:folds` (keyed per repository in a workspace, like `echo:fileView`).
- **Not taken:** the Tools tab's sections keep their in-memory state; only the Sync tab was asked for.

### 22m. Tag and push a tag (2026-10-05)

- **Accepted:** `tag:create` (`git tag -a <name> -m <message> [<start>]`; message defaults to the name, start to `HEAD`) and `push:tag` (`git push <remote> refs/tags/<name>:refs/tags/<name>`, a network action like the others). They are separate steps on purpose: creating a tag publishes nothing, and the push is the irreversible one.
- **Accepted:** names are checked with `git check-ref-format refs/tags/<name>`. A name already in use fails (no `-f`), and the push is never forced, so a tag the remote holds at another commit is refused by Git.
- **Accepted:** the push asks first and says it may start a release. Echo does not know about release workflows; whether a tag push releases is the repository's business.
- **Not taken:** `--tags` (it pushes every local tag), deleting tags, a one-step "tag and push", and a message field in the dialog (the API takes `message`; the dialog only asks for the name).

### 22n. Lazy diff follows folding; the discard banner is gone (2026-10-06)

- **Fixed:** folding (or expanding) a file in a lazily-drawn diff left the next file blank until the next scroll. Huge diffs draw bodies only near the viewport, and folding shifts files without firing a scroll event, so the placeholder that moved into view stayed empty. `rerenderFile` now draws what is visible after replacing the file, which also covers unfold-on-jump, show-more-context and the optimistic stage/unstage repaint.
- **Accepted:** the "Discarded N files … · Restore" banner in the Changes list is removed. It lingered for hours after the discard it described. Snapshots are still kept and `discard:restore` still works; the way back is `⌘⇧P` → "Restore the last discard", and the discard dialogs say so.

### 22o. Server flags work before or after the path (2026-10-07)

- **Fixed:** `echo-desk /repo -no-open` opened a browser anyway, and `echo-desk /repo -port N` ignored the port. Go's `flag` package stops at the first positional arg, so anything after the path never parsed. `parseGlobalArgs` (`cli.go`) now hoists `-no-open`, `-port`, `-version` and `-h/--help` (both dash forms, `=value` forms, `--` terminator) wherever they appear, leaving subcommand flags like `stop --all` in place.
- **Default:** in serve mode an unknown `-flag` or more than one path fails with usage (exit 2) instead of being silently ignored; a path starting with `-` stays reachable as `./-foo` or after `--`. `open` respects `-no-open` (prints the URL, does not launch). No new dependencies.

### 22p. Update shows progress; CLI flags are stricter (2026-10-07)

- **Fixed:** `echo-desk update` looked hung: the release check (up to 10 s) and the silent `curl` downloads printed nothing until done. It now shows a braille spinner on stderr while checking the release and while the install script downloads. The Homebrew path keeps brew's own output instead of a spinner, since the two would garble each other; off a terminal the steps print as plain lines. Still standard library only.
- **Default:** ports must be 1–65535 with a clear error; extra arguments to `ls`, `update` (none take any) and `open`, `stop` (at most one) fail with usage (exit 2) instead of being silently ignored. Usage documents the `--` forms.

### 22r. Status runs numstat only where a side has changes (2026-10-08)

- **Accepted (refines §22h):** the status poll runs in two rounds. Round one is `branch --show-current` and `status --porcelain=v1` together. Round two runs `diff --numstat` against HEAD only if a tracked change exists, `diff --cached --numstat` only if something is staged, and `diff --numstat` only if an unstaged tracked change exists. Untracked files are sized from the file-hash cache, as before, so they need no diff.
- **Accepted:** the base is `HEAD`. `rev-parse` runs only when that diff fails, to tell an unborn branch (compare with the empty tree) from a real error (empty stats, as before). Measured on this repository in a clean state, a status request went from 6 Git processes to 2 (about 65 ms to 28 ms warm); with staged, unstaged and untracked changes, from 6 to 5.
- **Not taken:** caching the status between polls. Working-tree edits change no file Git watches cheaply (only the index moves when something is staged), so a cache keyed on `.git` files would show stale unstaged numbers. Folding `branch` into `status --branch` would save one more process on an idle poll, at the cost of parsing the header's edge cases (detached, unborn).

### 22q. The switcher lists every repository, grouped under its workspace (2026-10-07)

- **Accepted (supersedes the "a workspace is one row" lines in §22 and §22b):** `⌘⇧O` no longer collapses a workspace process to one row. It lists one row per repository the workspace serves, grouped under a heading with the workspace's name, port and Stop button. A single-repository process is still one row with its own Stop button. Stopping is still per process (the heading's Stop stops the whole workspace), and `Quit all echo processes` is unchanged.
- **Default:** `/api/instance` for a workspace returns `details` (one `RepoSummary` per repository: id, root, branch, change counts) alongside the existing `repos` map and total `changes`, reusing the same `summaries()` call so there is no extra Git work. The page never fetches another port directly: the switcher expands `details` from `/api/instances` (or `/ws/instances` inside a workspace) into `pr:<port>:<id>` rows that navigate to `http://127.0.0.1:<port>/r/<id>/`. When `details` is missing the `repos` map is the fallback. Search matches repository name, branch and workspace name, never the folder path. The workspace overview's "Open elsewhere" section groups the same way.

### 22s. CSS polish from good-css.com (2026-10-08)

- **Accepted:** `web/style.css` takes the portable parts of good-css: a shared reset (`min-width: 0` on everything, `interpolate-size: allow-keywords`, `scrollbar-gutter: stable`, `text-wrap: pretty` with `balance` on headings, `overflow-wrap: break-word`, `font-synthesis: none`), `overflow: clip` on containers that only cut off paint (`.pane`, `.trace`, `.t-strip`, `.gutter`, `.syntax`, cards, tables) so sticky file/hunk headers keep their scroll container, and `color-mix(in oklch, …)` for every soft/hover mix so hues do not drift toward gray.
- **Accepted:** one visible focus ring (`:focus-visible` in accent, `max(2px, .08em)`, offset 2px); the menu and resize grip no longer use `outline: none` (the grip keeps its bar plus a transparent outline for forced-colors). Small press targets (`.btn.icon`, `.tab .x`, Git rail) grow to 44px with an `::after` expansion; `.btn:active` scales to 0.97 with the shared `--ease-out`/`--ease-in-out` tokens.
- **Default:** scroll lists get `overscroll-behavior: contain` with `scrollbar-gutter: stable`; the page sets `overscroll-behavior-y: none` (touch pointers keep the default) and `scroll-padding-block-start`. The commit box uses `field-sizing: content` (3–12 lines, fixed fallback where unsupported) and invalid inputs use `:user-invalid`; counts use `tabular-nums`.
- **Not taken:** fluid `clamp()` type/space scales, content-grid breakouts, wrap-on-its-own sidebar, carousel scroll-snap, cross-document view transitions, and notch safe-areas. The desk is a fixed app shell with its own container queries (`review`, `stage`); icons stay at drawn px sizes because the 12px instrument layout needs larger-than-cap glyphs.

## 23. Surface roles in themes

- **Accepted:** every theme gives the same two surface roles, derived in `style.css` from the theme's tokens rather than hand-picked per theme: `--canvas` (the editor, the diff and the log: the theme's `--sunk`) and `--chrome` (the side panel, Git rail, title bar, toolbars, status bar and file headers: the canvas mixed 9% toward `--fg`). They differ by at least 4 on the OKLab scale in all 32 themes, light or dark, which the old hand-picked `--surface`, `--sunk` and `--bg` did not (six themes used one value for two of them).
- **Default:** floating things (menus, dialogs, popups, fields) keep `--surface`, `--surface-2` and `--sunk`, so they read as raised or inset against either role.
- **Why derived:** a new theme only has to give a good editor color and text color to get a distinct side panel; the ordering "chrome is a step toward the text" cannot be broken by a palette's own quirks.


## 24. Comments for the agent: where they can be written

- **Accepted:** a note can be started from a speech bubble that appears when the pointer is over a line number (editor, both diff layouts) or over a block of the Markdown preview. This adds entry points only; the notes, their storage (`.git/echo`, `/api/review`) and the prompt export are unchanged (§§ on review notes).
- **Default:** the Markdown renderer marks each top-level block, and each list item, with `data-src="a-b"`, the 1-based lines of the file it was drawn from (link reference definitions and front matter are accounted for). The sanitizer keeps the attribute only when it is two numbers, and it is the only way the preview maps a block back to the file. Blocks nested in a list item or a quote carry no mark of their own: the note goes on the enclosing item or quote.
- **Default:** a block that has an open note shows that note's bubble in the margin instead of the add bubble (one bubble per block, editing the first note), so a second note on the same block is written from the editor.
- **Deferred:** notes on CSV/table previews (no source lines), and on a block inside a list item.

## 25. Policies from the 0.11.0 audit

- **Accepted:** an action that discards work asks first and says what is lost: deleting files (unsaved edits and ignored files are named), dropping a stash, aborting or skipping a merge, rebase or revert, and removing a worktree. Undo-able actions (staging, a discard that snapshots) do not ask.
- **Accepted:** a file whose bytes are not valid UTF-8 opens read-only, because the editor's JSON round trip would rewrite the invalid bytes as U+FFFD.
- **Accepted:** a save through a symlink writes the target and keeps the link, and a path is checked for `.git` after its symlinks are resolved, not only by its name.
- **Accepted:** a failed save stops whatever was about to act on the saved file (Mark resolved, Keep, stage), and a notes load that failed is reported and blocks saving notes, so a transient error never turns into an overwrite.
- **Default:** the audit's 281 low-severity findings were not worked through; its findings were checked against the code before any change, and about a quarter were skipped as not real.

## 26. Review continuity and guided setup

- **Accepted:** a Changes row opens its diff even when a review filter hides it. Reveal the target by clearing conflicting review filters. The separate Open action still goes to Editor.
- **Accepted:** preserve a line pick only for the same comparison and unchanged hunk. Discard stale picks before they can affect a different patch. Prefer file-relative positioning for live updates.
- **Accepted:** share work within a tree generation, retry failed reads, retire obsolete diff requests and bound Git work for new files. Keep diff order deterministic.
- **Accepted:** keep local Geist, share the configured code size between editor and review and default new installations to 13 px. Favor legibility, keyboard focus and access to controls when the workspace narrows.
- **Accepted:** guide language server setup with explicit status, install instructions and a recheck. Installation remains a deliberate user action outside the app. No automatic package downloads or additional service.
- **Accepted:** use a shared release toolchain version in `.go-version` for CI and GoReleaser. The minimum version for building from source remains in `go.mod`.
- **Accepted:** below 981 px pinned Git floats without changing the saved preference. At 700 px and below the sidebar and review share one pane. Ink and Paper use a 6% chrome tint, with a separate metadata token in every theme. Theme samples use the same CSS tokens as the work area.

## 27. Visual system revamp (2026-12-13)

- **Corrected decision:** echo ink and echo paper drop the Ember amber accent (sections 10 and 13). Chrome is near-monochrome.
  - The primary action is an inverted neutral, set through `--primary`.
  - The accent is a muted blue (`#6e9cd2` ink, `#36679e` paper), used for focus rings, the current item and links.
  - The amber app mark stays as the brand.
  - The other 31 themes keep their own palettes and render through the same components.
- **Accepted:** one token layer at the top of `style.css` sets type (`--fs-1/2/3` = 13/14/16 px), 4 px spacing (`--sp-*`), radii (`--r-*`), control heights (`--h-*`), one elevation and motion durations. No font size outside the three tokens except the code size (`--ed-fs`). Nothing under 13 px.
- **Accepted:** Geist with tabular figures for numbers in the chrome; Geist Mono only for code, paths, line numbers and hashes.
- **Accepted:** one title bar replaces the stacked toolbars, and the diff summary appears once in the review toolbar. The change trace stays in the title bar but is quieter: the current file is a tint, not a filled box.
- **Accepted:** diff rows are a 9% tint of add/delete, gutters 6%, word highlights 22%. Hunk headers drop the repeated +/− size. Hunk actions show on hover, `:focus-within` and the current hunk, and always under `(hover: none)`.
- **Accepted:** the clean-tree state drops the "Watching for changes" pulse, since a decorative live dot says nothing the app does not already do. It offers one action: push when ahead, otherwise the log.
- **Accepted:** loading shows skeleton rows, and errors show an inline message (`.inline-err`), in place of blank panes and raw text.
- **Accepted:** the palette groups results (Recent, Changed, Files; Commands after `>`), and its footer names the Enter action. It fades in and out over 160 ms, and a palette that is fading out is inert and counts as closed, so ⌘K reopens it and typed keys never land in it.
- **Default:** sidebar rows are 28 px, and the sidebar is 248 px at 820 px and below. Under `(pointer: coarse)` the title bar is 52 px and interactive targets are at least 40 px.

## 28. Watrian hardening pass (2026-12-16)

- **Accepted:** CI proves the `go.mod` minimum as well as the release toolchain. §26 kept the two versions apart on purpose (release builds pin `.go-version`; source builders may use the older `go.mod` version), but only the newer one was ever tested, so a standard-library call added after the minimum would pass CI and break a source build. The matrix gains an Ubuntu leg on the `go.mod` version; keep the leg's version in step with `go.mod` when the minimum moves.
- **Default:** `install.sh` fails early naming a missing `curl` or `tar`, applies the same HTTPS/TLS floor to the latest-release redirect lookup as to the downloads, validates an explicit `VERSION=` before building URLs from it, and hashes with `sha256sum` when present (the Linux standard) instead of assuming macOS's `shasum`. CI runs `sh -n install.sh`.
- **Default:** local GoReleaser snapshots run the same `go vet` the CI gate does, before `go test`, so a snapshot cannot publish what CI would refuse.
- **Default:** the web tests may use jsdom as a devDependency (`package.json`, `npm ci` in CI) purely to give `sanitize()` a DOM under Node. It is test-only: nothing in `web/` imports it in the browser, and the shipped binary still embeds no npm code. Without it installed the sanitize test skips, as it did before; CI always installs it.
- **Accepted:** viewing a diff executes nothing from the repository's config. Every patch-producing diff (review, untracked files, stash show) passes `--no-textconv` beside the existing `--no-ext-diff`, extending §17's fsmonitor rule: a supplied folder's `diff.<driver>.textconv` is a command, and browsing must not run it. Non-patch diffs (numstat, name-status) never ran it and are unchanged.
- **Accepted:** writes on the page's behalf stay inside the repository, including the Ignore action's `.gitignore` (now through `safeContent`, so an outward symlink is refused; an inward one still works) and the commit template: a template whose effective config scope is the repository's (`local` or `worktree` per `git config --show-scope`, which is what an `include.path` in the local config and a per-worktree `config.worktree` report — checking `--local` presence alone misses both) must resolve inside the root, while global/system/command-scope templates — the user's own config — remain readable from wherever they point. Unrecognized scopes confine (fail closed).
- **Default:** mutating handlers are POST-only (`/api/git`, `/api/open`, the JSON stores), the body cap applies regardless of method, LSP frames are capped at 64 MiB with a bounded header, and `withinRoot` fails closed when an existing root cannot be resolved (a root that does not exist keeps the permissive path bare test Apps rely on).
- **Accepted:** sibling discovery proves knowledge of the token without sending it. The scan (and a stop probe) presents `HMAC(token, "echo-instance-discovery-v1")`, which admits only `GET /api/instance`; the reply carries `HMAC(token, "echo-instance-proof-v1:"+nonce+":"+port+":"+root)` for the scan's random nonce **and the identity it claims**, and unverifiable replies are dropped (with no token set, as in tests, verification is skipped). The identity binding is load-bearing: an unbound proof can be relayed — a listener on a scan port forwards the scan's nonce to a genuine echo, copies its proof, and is then sent the real token by `stopInstance`. Bound to (port, root), a relayed proof verifies only for the genuine echo's identity, which fails the port check on the listener's port. The real token is sent only to a port that passed the probe for its own claimed identity. This closes the hole where any local process bound to a free scan port — or spoofing an instance reply — harvested the per-user token §21 added. The scan client uses unpooled connections, like the stop client already did. Transition cost, accepted: servers from before this scheme do not answer the new scan and are invisible/unstoppable by the new binary until restarted (the reverse direction still works: an old scan's token header is admitted, and old instances accept the new replies). `echo-desk update`'s advice says so instead of promising `stop --all`.

## 29. 0.14 interface overhaul (2026-12-17)

- **Corrected decision:** the title bar is identity and navigation only (supersedes §21's title bar, §12a's Sync/Fetch in the title bar with "Fetch shows its age", and §27's change trace in the title bar). Remote actions, ahead/behind and the last-fetch age live in the branch popover; ahead/behind also shows in the status bar's branch item. The popover's Enter checks out (asking first on a dirty tree); `⌘Enter` opens the row's menu.
- **Accepted:** persistent repository states are banners above the review (`banner.js`: at most three actions, each may be disabled with a reason). The sidebar operation bar is removed. `/api/git/status` gains `opDetail` (`opstate.go`: source, onto, step/total, subject) so the banner can name the step.
- **Accepted:** the Git panel docks when the review keeps 760 px, or 480 px when pinned; "pinned" lowers the threshold instead of being the only way to dock. Otherwise it floats with a click-away scrim.
- **Accepted:** one overlay stack (`overlay.js`) for menus, dialogs and adopted static layers (Help, Settings, palette, repository switcher, theme picker, branch popover). Lower layers and the page are `inert`; toasts and live regions are exempt. The dialog "kicker" tag is dropped; `tone: 'danger'` means a destructive primary, and any tone starts focus on Cancel.
- **Corrected decision:** results are toasts (`notify.js`); the status bar is no longer the notification channel. Errors are sticky and carry Git's output; staging, unstaging and discarding are silent on success. The status bar is an item API (`statusbar.js`) with no permanent status dot; being offline is a banner plus a "Reconnecting…" item. Mutating actions run through one in-flight guard (`run()`), so a second click cannot start the same action twice.
- **Accepted:** one command registry (`web/commands.js`, `{id, title, group, kbd, keywords, when, run}`) drives the palette, the ⋯ menu and the generated shortcuts sheet. The palette's mode is a Files / Commands token rather than a typed `>` (supersedes the palette part of §27). Settings are searchable rows rather than one pane per setting.
- **Accepted:** review keys: `s` / `u` / `d` stage, unstage and discard the current hunk and move on; `e` expands context around it (was "edit"); `o` opens the editor at its first changed line; `c` notes it. Hunk commands press the hunk's own buttons, so the palette and the diff cannot disagree. Hunk actions are always visible, dimmer until current (supersedes §27's hover-only actions).
- **Accepted:** context expansion splices unchanged lines from one full-context read per diff source and never merges hunks, so staging stays per hunk. A partly staged file in All changes is drawn from its staged and unstaged diffs, and each hunk records its source so patches apply to the right one.
- **Corrected decision:** change groups are Staged / Unstaged / Conflicts (supersedes §12's names). Status pairs staged renames (`--cached -M` on the index read only; worktree reads stay `--no-renames`), and actions on a rename row send both paths. The commit message stays one string: the summary input and description join and split through `commitbox.js`.
- **Accepted:** the line-ending toggle lives in the editor status bar, not the file bar. The editor font floor is 13 px, and `loadConfig` raises a saved smaller size.
- **Default:** chrome density is 36 px bars and 28 px rows, weights are 400/500/600, and the fast motion tier is 140 ms. Each theme defines its own `--primary` / `--primary-fg` and `--syn-keyword`; the `:root` fallback no longer carries echo ink's values. `--faint` meets 3:1 on the chrome in every theme (tested).
- **Default:** Esc order: an open layer closes first, then a floating Git panel, then a scoped review returns to where it came from, then a docked Git panel closes unless it is pinned.
- **Accepted:** discarding to HEAD restores every path HEAD has, including ones the index no longer lists (a staged deletion, the old half of a staged rename), instead of treating them as untracked.
