# Changelog

## 0.14.1 (2026-12-17)

- Source builds need Go 1.26.12 or newer (was 1.26.9). The 0.14.0 tag never published: CI's vulnerability scan on the Go minimum reported five standard-library issues (`net/http`, `crypto/x509`) fixed in Go 1.26.12. Release binaries are still built with Go 1.27.5. Everything else is the 0.14.0 below.

## 0.14.0 (2026-12-17)

- **The title bar is for finding your place.** It holds the logo, repository, branch, Review / Editor / Log, ⌘K, the sidebar and Git panel toggles and ⋯. Fetch, Pull, Push, Sync, Publish, ahead/behind, the copy-branch button and "n/m staged" moved out of it; nothing was removed from the app.
  - The branch button opens a branch popover that carries the remote: the branch with Copy, the upstream with ↑/↓, "Last fetched 3 min ago" (or "Never fetched"), Fetch / Pull / Push / Sync / Publish with spinners, then the filterable branch and tag list. `↑`/`↓` move, Enter switches (a dirty tree asks first), `⌘Enter` opens the row's actions, Esc returns focus.
  - The status bar shows the branch with ↑a ↓b on the left (click opens the popover; the tooltip has the last fetch) and a `?` button on the right. Detached HEAD reads "Detached at 9208b4c"; during a rebase it names the branch being rebased.
  - Persistent states are banners above the review: detached HEAD with "Create branch here…"; a merge, rebase, cherry-pick or revert in progress, naming source, target and step ("Rebasing feature/checkout onto main · step 2 of 5") with Continue / Skip / Abort and, when Continue is disabled, the reason as text; not a Git repository; no commits yet. The sidebar's operation bar is gone. If echo fails to start there is an error with Retry instead of endless skeletons.
  - The Git panel docks as a column when the review keeps 760 px (480 px when pinned), and otherwise floats under the review toolbar with a click-away scrim. Closing it returns focus to what opened it.
  - Phones (390 px): the branch stays visible in the title bar; the sidebar and Git panel are full-height sheets with a close button, a focus trap and an inert page behind.
- **Review.**
  - File headers show a status chip (A/M/D, R with `old → new`), the path with a dim folder and a strong file name that keeps the name when room runs out, +/− counts with the 5-block bar, "1 of 2 hunks staged" (or "Staged"), and always-visible Note, Stage file / Unstage file, discard and ⋯.
  - Hunk headers read "2/3 · lines 30–45 · applyDiscount()", with a Staged chip on staged hunks. The current hunk has a soft accent background. Hunk actions are always visible (dimmer until current, hovered or focused) and show their keys.
  - `s`, `u` and `d` stage, unstage and discard the current hunk and move to the next hunk that can still be acted on; focus stays in the diff after any action and after a note is saved or cancelled. `e` expands context around the current hunk; `o` (or double-click) opens it in the editor at its first changed line. `c` notes the hunk. A file with no hunks (binary, rename) is staged whole by `s` / `u`.
  - A partly staged file is fully workable in All changes: its staged hunks (Unstage) come first, then the unstaged ones (Stage, Discard), under "Staged · n hunks" / "Unstaged · n hunks".
  - "↕ 38 unchanged lines" rows between hunks and at the ends of a file offer Expand 20 ↑ / 20 ↓ / Show all; ⋯ › Expand all context does every file. Expanded lines stay through refreshes until that file's diff changes.
  - Picking lines shows a checkbox in the gutter on hover and a bar "3 lines · Stage · Discard · Note · Esc"; Esc clears the pick.
  - The toolbar is regrouped (scope and summary with "2 of 9 staged" · filter · Hunks/Files and layout · previous/next file, collapse all · a View options menu with real checkbox and radio items). The diff always stacks at 700 px and below, and the toolbar fits 390 px.
  - The change trace left the title bar. It is now a 20 px change map under the review toolbar (View options › Change map, on by default), one Tab stop where ←/→/Home/End move between ticks and Enter jumps; each tick is labelled like "src/api/cart.ts, hunk 2 of 3".
  - The status bar shows "file 1/9 · hunk 3/14" and "2 of 9 files staged"; `j`/`k`/`n`/`p` moves are announced to screen readers.
  - Discarding a hunk shows "Discarded hunk · Restore"; the discard dialog names the hunk and previews its first changed lines. Binary files show their size and Open file. Empty scopes offer one action ("All 9 files are staged — Commit them", "Stage all changes", "Clear filter"). Folded generated or large files read "generated · 1,840 lines" with Show diff.
- **Changes and commit.**
  - The Changes list is one keyboard widget: one Tab stop, `↑`/`↓`/Home/End, Shift+`↑`/`↓` to extend the selection, Space to stage or unstage (a selection acts together), Enter for the diff, `⌘↵` for the editor, Backspace/Delete to discard after a confirm, `⌘A` to select a group. Focus moves to the next row after a stage. The sidebar went from about 56 Tab stops before the commit box to 19 in all.
  - Rows show a stage checkbox (mixed for partly staged files), the status letter, the name with a dim folder, +n −n and a churn bar; Open and Discard appear on hover without moving the stats. A file in both groups lights its twin on hover. A staged rename is one row, "R policies.md ← notes.md", and stage, unstage and stash act on both paths.
  - Groups are Staged / Unstaged / Conflicts, with sticky headers carrying counts and Stage all / Unstage all / Discard all…. The selection bar overlays the bottom of the list, so rows no longer jump.
  - The commit composer reads "Commit to main · 4 files +16 −8": a summary field with a counter from 40 characters (amber past 72), a description that grows on focus (monospace, with a 72-column guide when the sidebar is wide), "7 unstaged files stay out ›", and "Commit 4 files ⌘↵". Amending shows "Amending 9208b4c · subject [Cancel]". Validation, the amend banner, the detached-HEAD warning and hints share one fixed slot, so the Commit button never moves. The commit menu is grouped (Commit & push `⌘⇧↵`, Stage all & commit, Amend…, Undo last commit).
  - Discarding a staged deletion, or a staged rename, brings the file back from HEAD. The deleted path used to be treated as untracked and left deleted.
  - The filter row has labelled icons, a clear button and "n of m changed files match"; Search is a permanent rail tab. The Files footer names the selection and disables New / Rename / Delete with a reason. Phones get 44 px rows with actions always visible.
- **Editor.**
  - `⌘F` puts the cursor in Find straight away (it used to leave focus in the file, so typing edited it). Find has 28 px controls (40 px on touch) and wraps to two rows in a narrow pane.
  - File tabs are real tabs: ←/→/Home/End on the strip, `⌃Tab` / `⌃⇧Tab` from anywhere in the editor, middle-click or Delete closes. Files with the same name show their folder. A dot marks unsaved files and turns into × on hover.
  - The file bar no longer shifts when a file becomes dirty. Note, Open in another app, File history, Blame and Format JSON live in its ⋯ menu.
  - New status bar items: Ln/Col (with the selection count; click for Go to line), indentation (click to choose), line endings (click to convert; the LF/CRLF button left the file bar), language and language-server state ("TypeScript · ready"; click for Settings › Languages) and the Vim mode.
  - The inline blame note no longer prints the previous file's author on a tab switch, sits after the end of the line and hides when there is no room.
  - Editor font sizes start at 13 px; a saved 11 or 12 is raised to 13.
- **Log and history.**
  - The Log is a table with a sticky header (Graph, Subject, Hash, Author, Date), at most two ref chips plus "+n", and a subject that keeps a minimum width. Graph lanes use neutral colours; past 16 lanes the extras converge on a dashed gutter.
  - Commit details group Cherry-pick, New branch… and Copy first, and Revert, Reset… and Rebase from here… in a quieter "Rewrites history" group. Rebase from here… and Reset… are disabled with the reason when they cannot succeed (Rebase shows "Checking…" until it knows). Mixed and hard reset list the commits they undo and how many are already pushed; rebase says how many commits it rewrites and how many are on a remote, and refusals appear inside the dialog.
  - Log filters: Clear filters clears every filter, the summary names the active ones ("Author: Ada · 6 commits") and the Filters badge counts them all. On phones the bar is one row.
  - Scoped review names what you are looking at ("Commit 9208b4c · Changelog entry 6", "main…feature/checkout"); × and Esc go back to where you came from.
  - The Git panel's Sync, stash, remotes, worktrees and reflog rows no longer overlap; less-used actions are in ⋯ menus and remote URLs are visible. The Branches rail keeps its ⋯ visible, marks the current branch and keeps both ends of long names. Compare says "fully contained" for a merged branch and has a swap button.
- **Palette, shortcuts and settings.**
  - One command list drives the palette, the ⋯ menu and the keyboard shortcuts sheet, so they cannot disagree. New commands include Stage / Unstage / Discard hunk, Add note on hunk, Expand context around hunk, Open hunk in editor, Go to commit…, Toggle split diff and Copy notes for agent.
  - The palette has a Files / Commands token instead of a typed `>` (Backspace on an empty box goes back; `⌘⇧P` opens in Commands). Files match the name first, then the whole path, with changed and recent files ranked higher. A plain word such as "stage" also finds commands. Empty results say so and how to search commands; "N more files" replaces a silent cut-off.
  - The keyboard shortcuts sheet is generated from the command list: grouped, searchable, two columns.
  - Settings can be searched across every pane (Esc clears the search first); the Editor pane is split into Display, Typing, Saving and Tools. The ⋯ menu is grouped (View, Go, Git) with "Stop all echo processes…" last.
  - The repository switcher always lists the current repository, has one heading per group, says "3 changed" or "Clean", and shows Stop on hover or with Delete. It and the theme picker are proper overlays now.
- **Notifications and dialogs.**
  - Results appear as toasts at the bottom right (full width on phones). Success and info go after 4 seconds, held while hovered; errors stay until dismissed and show Git's output with Copy details. Identical toasts within 2 seconds merge. Staging, unstaging and discarding only speak up when they fail. Git results use plain words ("Committed 0a35a93 on main", "Nothing to push", "No remotes to fetch").
  - Buttons that start a Git action go busy and cannot fire twice; the status bar shows "Pushing…" with a spinner.
  - Losing the server shows "Lost connection to echo. Reconnecting…", dims and blocks controls that change the repository, and says "Reconnected" when it returns.
  - Every dialog has one anatomy (title, description, body, Cancel then primary). Destructive confirms use a red primary and start on Cancel. Dialogs stack, the page behind is inert, Esc closes only the top one, and focus returns to what opened it. At 480 px and below dialogs become bottom sheets.
  - Every menu is one component with real checkbox and radio items, right-aligned shortcuts, Home/End and type-ahead, and flips to stay on screen.
- **Look.**
  - Denser chrome: the title bar, pane heads and review toolbar are 36 px; the status bar and hunk headers 28 px.
  - Three font weights (400, 500, 600) and a brisker 140 ms hover.
  - The Commit button and dialog primaries use each theme's own palette instead of echo ink's near-white in every theme. Syntax keywords in echo ink and paper are a muted violet, apart from the blue used for focus.
  - Faint text (disclosure chevrons, separators) meets 3:1 contrast in all 32 themes. Text fields and the main panes show the same focus ring as buttons.
- **Phones.** The page can no longer get stuck zoomed out after a moment of overflow, which left blank strips under the status bar.
- **Keys that changed.** `e` now expands context (it used to open the editor; that is `o`). `d` discards the current hunk. Esc closes a floating Git panel first, then leaves a scoped review.

- **Watrian hardening pass.**
  - CI now also builds and tests on the Go minimum named in `go.mod` (1.26.9), not only on the release toolchain (`.go-version`, 1.27.5), so a newer-standard-library call cannot pass CI and break a source build (§28).
  - `install.sh` checks for `curl`/`tar` up front, enforces HTTPS on the latest-release lookup too, validates an explicit `VERSION=` instead of failing with a confusing 404, and prefers `sha256sum` over `shasum` where both exist. CI syntax-checks the script with `sh -n`.
  - GoReleaser's local hooks now run `go vet` before the tests, matching the CI gate a local snapshot previously skipped.
  - Tests: `parseSubmodules` (the untrimmed leading-space status of a clean submodule) and the `/api/submodules` route on a plain repository are now covered.
  - The Markdown sanitizer's XSS payload suite now actually runs in CI: under Node it borrows jsdom's DOM (a test-only devDependency; the binary is unchanged), instead of skipping forever. All 88 JS tests pass, none skipped.
  - Keyboard and focus fixes. Settings is now a proper modal: Tab cycles inside it (including its selects), and closing it — backdrop, `⌘,`, or Esc — returns focus to the control that opened it. The arrow keys move across tab lists (Review/Editor/Log, panel tabs), as a mouse user already could. Tab now closes the Pull and Push menus and hands focus back to their buttons; Push reports `aria-expanded` like Pull, and both menus clamp to the viewport on both axes instead of overflowing the right or bottom edge at short windows. One duplicated `aria-pressed` write on the Blame toggle is gone.
  - Safety: the publish toast's link (from Git's push output) only becomes a hyperlink, copy button or open button when it is http(s); anything else is shown as plain text. Markdown's `esc()` now matches the app's (escapes `'`, coerces non-strings).
  - Nothing is rebuilt under the pointer any more. The Changes list, the branch select and the stash list keep their HTML when a status tick changes nothing, so a focused button or an open dropdown survives the tick. The Tools tab skips identical renders and carries typed form values (and focus) across the rebuilds that do happen.
  - **Restore the last discard is now safe to run.** It snapshots the current on-disk state of the discarded paths first (like restoring from a commit always did), so edits made since the discard — by an agent, say — are not destroyed unrecoverably when the captured snapshot is dropped; restoring again swaps back. Discarding and restoring a *directory* path also works now: discard classifies trackedness by index membership (an untracked directory is named by `ls-files` only through its files, and was misread as tracked), and restore matches directory prefixes in the snapshot tree instead of silently dropping them.
  - Performance while reading: the Markdown preview no longer leaks a `ResizeObserver` per render (one session observer, moved to the newest preview); the note-hover handlers in the preview and editor run at most once per frame instead of measuring on every mousemove pixel; semantic-color alignment measures a text pair once instead of rescanning both ends for every visible line; and the conflict-marker scan skips files that contain no `<<<<<<<` at all.
  - History and the side log's commit rows are keyboard rows now: one Tab stop with a roving tabindex, `↑`/`↓` (and `Home`/`End`) move between commits, and `Enter` or Space expands the focused one — the full Log already worked this way; the History tab could not be operated by keyboard at all. Focus stays on the same commit across the re-render an expansion causes, and the `?` card says so.
  - The branch popover is a combobox like the repository switcher: `↑`/`↓` move the highlight across every matching branch, remote and tag (previously Enter only worked when exactly one row matched), the highlighted row is exposed with `aria-activedescendant`, and typing a new filter returns the highlight to the first match.
  - The Files tree is a keyboard surface: it has one Tab stop with a roving tabindex, `↑`/`↓` (and `Home`/`End`) move between the visible rows, `Enter` or Space opens a file or folds a folder exactly as a click does, `→` expands a folder and `←` folds it or moves to its parent. Focus stays on the same row across the re-renders a status tick causes, including in repositories large enough that the tree only renders the rows near the scroll position.
  - The same keyboard treatment reaches the rest of the row lists: the Changes rail (rows and group headers; `Enter` goes to the file's diff, buttons inside rows unchanged), search results (groups and matches), the Branches rail, commit details' file rows (in History, the side log and the Log), and the Notes panel (jump to the note). Each list keeps one roving Tab stop and restores focus to the same row across re-renders; `Enter`/Space always mirrors a plain click.
- **Security: browsing a supplied folder executes and writes nothing outside it.**
  - Every patch diff (review, untracked files, stash show) now passes `--no-textconv` beside `--no-ext-diff`: a repository config's `diff.<driver>.textconv` command no longer runs just because its diff was viewed. Regression-tested with a marker script.
  - The **Ignore** action writes `.gitignore` through `safeContent` like every other write: a `.gitignore` symlinked outside the repository (reachable from a plain clone) is refused instead of appended to.
  - A `commit.template` arriving with the repository's own config scope (`local` or per-worktree — including values pulled in by its `include.path`, which a plain `--local` check misses) must now live inside the repository to be read; templates from your global/system config — your own files — are unaffected.
  - `withinRoot` fails closed when the repository root exists but cannot be resolved (symlink loop), instead of allowing everything.
  - Mutating handlers (`/api/git`, `/api/open`, the review/drafts stores) accept POST only (405 otherwise), the request-body cap now applies to every method, and language-server frames are size-capped so a misbehaving server cannot force an unbounded allocation.
  - `echo-desk update` is stricter about what it executes: the release tag must be a plain `X.Y.Z` landing on the repository's tag page over HTTPS, and the install script is fetched from that immutable tag instead of the mutable `main` branch (the one step of the update the tarball checksum cannot cover).
  - Whole-file conflict resolution (`resolve:ours/theirs`) normalizes paths before looking up unmerged stages — `./a.txt` no longer reports "already resolved" while changing nothing — and unrecognized conflict shapes are skipped during partitioning instead of being sent to `git checkout` to fail the batch mid-mutation; both-deleted paths resolve by removal.
  - Sibling discovery no longer sends the access token to whatever listens on ports 6030–6049. Scans and stop probes carry a credential derived from the token (HMAC), admit only the instance report, and accept a reply only when its proof — the HMAC of the scan's random nonce **and the port+root the reply claims** — verifies, so a proof relayed from a genuine echo cannot be replayed by the listener that harvested the scan. A stray or spoofed listener on a scan port harvests nothing usable, cannot enter the repository switcher, and is never sent a shutdown. The scan client also stopped pooling connections, which could answer from a previous occupant of a restarted sibling's port. One transition cost: servers from the previous version do not answer the new scan, so the new binary's `ls`/switcher cannot see or stop them until they are restarted (they still work normally themselves).

## 0.13.0 (2026-12-13)

- **A calmer workspace.**
  - One title bar holds the repository, branch, Review / Editor / Log, the change trace and ⌘K. The diff summary appears once.
  - echo ink and echo paper are near-monochrome with a muted blue accent for focus and the current item. The commit button is plain light-on-dark (dark-on-light in echo paper) instead of amber.
  - Every surface shares one spacing, radius and control-height scale. Text uses three sizes (13, 14 and 16 px) and never goes below 13 px.
  - Counts and positions in the chrome use proportional figures; monospace is kept for code, paths and line numbers.
- **Quieter diffs.** Added and deleted lines get soft tints, with lighter word highlights and gutters. Hunk headers name the lines they cover without repeating counts. Hunk actions appear on hover, on keyboard focus and on the current hunk, and are always visible on touch screens.
- **Command palette.**
  - Results are grouped into Recent, Changed and Files, or Commands after `>`.
  - A footer names the action Enter will run, with its shortcuts.
  - The palette fades in and out, except with reduced motion.
- **Loading and errors.** Lists and diffs show skeleton rows while loading. Errors appear as inline messages instead of raw text. An empty repository no longer reports "Could not refresh files".
- **Small screens and touch.** At 390 px the title bar fits on one row, the sidebar slides over the diff, and Log filters wrap. Touch screens get 40 px targets.
- **Copy fixes.** "1 unstaged change stays out of this commit" and "1 commit" in the Log summary are now correctly singular.
- **Fix:** reopening the palette right after choosing a file no longer sends typed keys to the closing palette.

## 0.12.0 (2026-12-13)

- **Review stays in place.** Click a changed file hidden by the review filters to reveal it. Clear active filters in one step. Double-clicking a changed file reliably opens the editor. Live redraws remember your position within the file and retain line picks only when the comparison and hunk still match.
- **Language setup.** Settings → Languages lists detected tools for Go, JavaScript and TypeScript, Python, Rust, C-family languages and Java. Copy installation commands, see what failed and recheck the result. Installation stays in your terminal.
- **Readability.** All 32 themes have clearer metadata. Settings previews code and change colors. Review and Editor share the code size, defaulting to 13 px for new installations. Narrow windows get a compact review toolbar, a floating Git drawer and a single-pane layout on small screens.
- **Responsiveness.** Startup overlaps independent reads, the file tree retries failed loads and Quick Open reuses its rows on arrow keys. Superseded diff requests stop their Git work. New files are processed concurrently with at most eight workers per request and returned in Git order.
- **Distribution.** CI and release builds use Go 1.27.5 with an updated CI checker that can parse this toolchain. This release includes the Java startup fix from the unpublished 0.11.2 tag.

## 0.11.2 (2026-11-03)

- Fixed: Java files failed with "jdtls did not start: language server exited" when `JAVA_HOME` pointed at a JDK older than 21, which jdtls needs. echo now runs jdtls on an installed JDK 21+ without changing your `JAVA_HOME`, and a server that fails to start shows its actual reason (the last line of its error output).

## 0.11.1 (2026-10-16)

- Built with Go 1.26.9. The 0.11.0 tag never published: its build stopped at the vulnerability scan, which reported ten standard-library issues (`net/http`, `crypto/tls`, `mime/multipart`) fixed in Go 1.26.9. Everything else is the 0.11.0 below.

## 0.11.0 (2026-10-16)

- **A full audit pass.** About 180 agents read every source file and traced every feature area; about 400 of what they found were fixed, after each was checked against the code again (the rest were not real, or not worth the risk). The user-visible changes, by theme:
  - *Nothing is thrown away silently.* Deleting a file or folder (from the file bar, the tree or the palette), dropping a stash, aborting a revert, merge or rebase, skipping a rebase commit and removing a worktree now ask first, and say what is lost: unsaved edits, git-ignored files such as `.env`, resolutions made so far. Closing a tab whose file was deleted on disk asks before discarding its edits. A failed startup no longer overwrites your saved tabs and drafts; a failed read while restoring no longer marks a file deleted with a force-overwrite offered.
  - *Saving is safer.* Saving a Markdown or CSV preview no longer writes another file's text into it. Mark resolved and Keep no longer stage the old file on disk when the save behind them failed. Autosave no longer removes the space you just typed. A text file that is not UTF-8 (Latin-1, CP1252) opens read-only instead of being rewritten with replacement characters. Saving a symlinked file edits the target and keeps the link; a symlink that points into `.git` can no longer be used to read or write it.
  - *Notes for the agent.* Notes that cannot be loaded are reported instead of being overwritten by the next save; old notes made on commits are kept; a note you are typing survives a layout switch and a redraw; a second note editor no longer corrupts the first; notes on deleted lines no longer mark unrelated lines or blocks; adding a note with unsaved edits asks you to save first so the line numbers match.
  - *Git and conflicts.* Restoring a file from a commit works after the file was deleted; reworded commit messages survive a conflict stop; Continue no longer hangs on `GIT_EDITOR`; Undo last commit in a shallow clone errors instead of deleting the branch; Merge and Rebase refuse a detached HEAD; Keep on a delete conflict restores the side you picked; a stray conflict marker no longer swallows the next conflict; a conflicted file in a merge diff is its own entry; staging single lines of a new or deleted file works; the amend and undo flow no longer rewrites the parent commit.
  - *Workspaces and processes.* Stop and Quit all in the switcher work from a workspace repository page; `echo-desk stop` and `open` work inside a repository a workspace serves and `stop --all` reports a server it could not stop; stopping echo lets in-flight saves and git actions finish; a hand-edited `config.json` with a syntax error is kept as `config.json.bad`.
  - *Editor.* Multi-cursor paste, undo and Enter behave; Vim `diw`, `dd` on a blank line, visual `D`/`X`, `3x.` and `>`/`<` behave, and a Vim visual selection no longer follows you to another file; the line-ending dialog and indicator are accurate.
  - *Interface.* Conflicted files show a `U` badge; the review keeps its multi-select and filters in sync; keyboard focus is kept inside confirm dialogs; the note buttons can be reached with the keyboard; screen readers announce the active tab of several tab strips and the rebase controls; confirm buttons are readable in light-accent dark themes; the Settings checkboxes and menus agree with what is saved.

- **Comments for the agent are easier to write and to see.** Pointing at a line number shows a small speech bubble: in the editor (over the number, writing a note on that line, or on the selection when the line is part of it), and in the Review diff (in the number cell, both layouts; the number itself still selects the line for staging). The Markdown preview has them too: point at a paragraph, heading, list item, code block, quote or table and a bubble appears in the margin; the note is saved against the lines of the file that block came from, so it shows in the editor and the diff as well. Lines with an open note are tinted in all three places and keep their bubble, which edits the note.
- Fixed the Markdown preview breaking after an edit: a list item left empty at the end of the text (typing `- ` then switching to Preview) threw inside the renderer and left the editor and preview half switched. The renderer now handles it, and a failure in it shows a message in the preview instead of breaking the switch.
- Themes: the side panel and the main panel are now different in every theme. Before, the sidebar, editor and diff shared one color in several themes (GitHub, Solarized, One, Rosé Pine Dawn and more had the same value for both), so the panels ran together. Two roles now come from every theme the same way: the canvas (editor, diff, log) is the theme's own editor color, and the chrome around it (side panel, Git rail, title bar, toolbars, status bar, file and hunk headers' bars) is the canvas moved 9% toward the text color, so it is a step darker in a light theme and a step lighter in a dark one. Menus, dialogs and fields keep their own surface colors.
- **Go to definition and semantic colors, from the language servers on your Mac.** ⌘-click a name in the editor (or `F12`) to jump to where it is defined, in the same file or another; `⌃-` goes back. A definition outside the repository (the standard library, `node_modules`) is named in the status bar and not opened. On top of the highlight.js colors, the editor now colors what a grammar cannot tell apart: function and method calls, types, parameters, constants and properties. Servers: `gopls`, `typescript-language-server`, `basedpyright` or `pyright`, `rust-analyzer`, `clangd`. echo starts one the first time a file of its language is used, never installs one, and stops them (`shutdown`, then `exit`) when it stops or a workspace drops a repository. A file with no server installed keeps its highlight.js colors, and ⌘-click says which server is missing. Diffs stay highlight.js only. Files an agent changes on disk are passed on to the server, so definitions follow the file as it is now (a checkout or commit that rewrites files is picked up after a restart).
- Blame is easier to find: the Blame button is back in the editor's file bar (it was only in the ⋯ menu), the inline note at the end of the caret line is darker, and a failed blame request says so in the status bar when the Blame column is on instead of showing nothing.
- The workspace repository bar is back to the earlier one-line look: plain names, a count only where something changed, and an accent underline on the open repository, instead of pills with dots and a shortened name prefix. Settings → Layout → Repository bar and `⌘⇧O` are unchanged.
- Fixed a false "changed on disk" conflict after saving. Saves of one tab now run one at a time, so an autosave (or save on blur) that fires while a manual save is in flight waits for it and sends the hash that save returned, instead of the stale one the server rejects with 409. A queued save whose text the earlier save already wrote is skipped, and the disk sync leaves a tab alone while its own save is in flight.
- UI revamp polish ("Signal", visual only, no behavior change): radius scale (`--r-sm/--r/--r-md/--r-lg`, concentric outer = inner + padding), quieter layered `--shadow` with borders-only depth, one `--ease-out` for all motion (no `ease-in`, no width animation), tighter title bar and review headers (36px file head, 34px hunk head, 12px grid padding), trace playhead as solid accent ring instead of glow with inset ring on the current file, inset 2px accent bar on the current sidebar row, and tabular numbers on diff stats.

## 0.10.0 (2026-10-08)

- CSS polish from good-css.com: a shared reset (`min-width: 0`, `interpolate-size`, `scrollbar-gutter: stable`, `text-wrap: pretty/balance`, `overflow-wrap: break-word`), `overflow: clip` instead of `hidden` on non-scrolling containers so sticky diff headers keep working, and `color-mix(in oklch, …)` instead of `srgb` so hover and soft tones keep their hue.
- Focus is visible everywhere now: `:focus-visible` uses the accent at full strength with an `em`-based width, and the menu and resize grip no longer set `outline: none`.
- Small targets get a 44px hit area without changing their look (title-bar and icon buttons, tab close, Git rail), and pressing a button scales to 0.97 instead of shifting down a pixel.
- Motion has shared tokens (`--ease-out`, `--ease-in-out`), the commit box grows with its content (`field-sizing: content`, 3–12 lines), invalid inputs mark themselves (`:user-invalid`), counts stay aligned (`tabular-nums`), and scroll lists contain overscroll with a stable gutter. Page overscroll bounce is off on precise pointers and kept for touch.

## 0.9.0 (2026-10-08)
- Ignoring a path no longer rewrites `.gitignore` when the file exists but cannot be read. The ignore action now fails with the read error, instead of replacing the file with only the new patterns.
- Fixed a save that marked newer typing as saved. The tab's saved text is now the text the save request sent, not whatever the editor holds when the response arrives, so an edit typed while a save is in flight stays unsaved (the tab keeps its dirty marker, and closing it asks first).
- Review: after a hunk is staged, unstaged or discarded, the current hunk is the one that took its place (in Unstaged and Staged, where the acted hunk leaves the list), or the next hunk (in All changes, where it stays). Before, the highlight and `hunk i/n` stayed on the hunk above, so the next `j` landed on the one after it.
- Keyboard focus stays put around overlays. The command palette and the in-app dialogs (Compare, merge and rebase, stash and commit viewers, and the rest) now give focus back to the control that opened them when they close, whatever closes them (Esc, a click outside, or choosing a command). Tab stays inside an open dialog instead of moving to the page behind it, and inside the palette it does nothing.
- Git status no longer reads through a symlink that points outside the repository. The per-change hash and line count are computed only for files inside the repository, so a tracked or untracked link to a file elsewhere on disk reports no hash and no line count.
- Git status makes fewer Git processes per poll. The numstat diffs run only when a change needs their side (tracked changes, staged, unstaged), and HEAD is looked up only when the diff against it fails. An idle repository now costs 2 processes per status request instead of 6; a repository with staged and unstaged changes costs 5 instead of 6. Results are unchanged.
- Fixed unstaging and discarding staged files in a repository with no commits yet (a fresh `git init`). Unstage failed with "could not resolve HEAD", and discard of a staged new file failed the same way, leaving the file staged. Unstage now uses `git reset`, and discard removes the staged file (its content is still snapshotted first) when there is no HEAD.

## 0.8.0 (2026-10-07)

- Opening a commit's diff from the Log no longer hijacks the left sidebar. The Log list now lives in the right Git panel (a `Log` tab beside History, plus a rail button), so Changes stays visible while reviewing a commit. Esc still returns to the full Log, and entering the Log closes an open Log drawer the same way it already closed History.
- Fixed the Log details pane sticking on "Loading…" when the Log is opened with a commit already selected (restored session, ref change, or filter that keeps the selection). Re-rendering the Log now ensures the commit's details are fetched, instead of only painting. In-flight detail and contains requests are de-duplicated so the extra ensure never fires a second fetch. History and the Log side rail get the same ensure, so "Finding branches…" also refreshes after the contains cache is cleared.
- Editor handles merge conflicts instead of leaving raw markers: a conflict bar with count and position (`3 conflicts · 2 of 3`), side labels with excerpts, prev/next (`F7`/`Shift-F7`), Accept current/incoming/both (`⌘⌥1/2/3`, undo-friendly), and More for all-at-once, reverse order and base. Gutter ticks mark marker lines; unterminated markers are called out. Conflicts without markers get kind-aware actions via `GET /api/conflict` (deleted-by-us/them Keep/Delete, both-added Keep mine/Take theirs) with `base`/`ours`/`theirs` file revisions for comparison. Review points conflicted files at the editor. Whole-file Ours/Theirs and staging with markers left ask first, and whole-file resolution snapshots first (Restore brings it back) and handles delete conflicts (keep stages, drop removes).

## 0.7.0 (2026-10-07)

- The repository switcher (`⌘⇧O`) lists every repository, grouped under its workspace, instead of collapsing a workspace to one "workspace" row. Each repository shows its own branch and change count and opens directly; the workspace heading carries the Stop button (stopping is still per process). The workspace overview's "Open elsewhere" section groups the same way.

## 0.6.2 (2026-10-07)

- Fixed `echo-desk -no-open` (and `-port`) being silently ignored when the path comes first (`echo-desk /repo -no-open` opened a browser anyway). Server flags are now recognized before or after the path; `echo-desk open` also respects `-no-open`. Unknown flags and extra paths now fail with usage instead of being ignored.
- `echo-desk update` no longer sits silent while the network works: it shows a spinner while checking the latest release and while downloading (Homebrew upgrades keep brew's own output instead). CLI flags are stricter too: ports must be 1–65535, and extra arguments to `ls`, `update`, `open` and `stop` fail with usage rather than being ignored.

## 0.6.1 (2026-10-06)

- Review: folding or expanding a file in a large diff no longer leaves the next file blank until you scroll. Bodies near the viewport are drawn right after the fold changes the layout.
- The "Discarded N files … · Restore" banner in the Changes list is gone. Discards are still snapshotted; bring the last one back with `⌘⇧P` → Restore the last discard.

## 0.6.0 (2026-10-05)

- Branch, remote and tag rows have **Tag here…** in their menu: it makes an annotated tag at that ref, named by you, with the name as its message. It is local until you push it, and Git refuses a name that is already taken, so a tag never moves.
- Tag rows also have **Push tag…**. It asks first (naming the tag, and saying that a repository that builds releases from tags will start one), then pushes that one tag, never `--tags` and never forced.

- A copy button on branch names: in the title bar beside the branch, and on hover in the Branches rail and the branch picker (local, remote and tag rows). It copies the ref exactly as shown, for example `origin/main`. The title-bar button is hidden on a detached HEAD.
- The Sync tab's sections (Branch & sync, Stash) now start open, and each one reopens the way you last left it. The choice is kept in the browser's storage, so it is per repository.

## 0.5.0 (2026-10-05)

- Branches already merged into the checked-out branch carry a `merged` marker in the Branches rail and the branch picker; deleting them loses nothing. The checked-out branch itself is never marked.
- Remote branches get the same `merged` marker when the remote-tracking branch is already merged into the checked-out branch. Each remote's default branch (what `origin/HEAD` points to) and the checked-out branch's own upstream are never marked, since deleting those is not cleanup. The marker reflects the last fetch.
- Settings → Review → **Change trace**: turns the title bar's per-file, per-hunk chart on or off (on by default). Off frees the title bar; the file count, +/− totals and staged count go with it.

## 0.4.0 (2026-10-04)

- Command-line subcommands manage running servers without a browser tab: `echo-desk ls` (port, branch, changes, path), `echo-desk open [path|port]`, `echo-desk stop [path|port]` (default: the current folder), `echo-desk stop --all`, and `echo-desk update` (Homebrew's `brew upgrade` when it installed the binary, otherwise the install script into the binary's own folder; running servers keep the old version until restarted). A folder named like a subcommand is still reachable as `./ls`.

## 0.3.1 (2026-10-04)

- A small button in the title bar opens the repository's remote page (GitHub, GitLab or Bitbucket; `origin` first) in a new browser tab. It is hidden when no remote has a web page.
- History: an open commit now shows its full subject at the top of its details, at once and before the details load. The row clips a long subject to one line, and the detail used to show only the body, so a long message could not be read anywhere.
- Review: going from Files back to Hunks restores each file's normal hunks. A file viewed whole in Files kept its whole-file context, so Hunks showed it as one big hunk.

## 0.3.0 (2026-10-04)

- The status poll and the file tree load faster. Git's independent calls (branch, status, and the three line-count diffs; the two file listings) now run at the same time instead of one after another. Same results; on a repository with 400 changes the status went from about 260 ms to 140 ms.
- Switching between a workspace's repositories is faster. The repository bar's `/ws/repos` answer is shared by simultaneous requests and reused for two seconds (fetch, pull and rescan refresh it at once), so each switch no longer runs a Git status in every repository.
- Removed Sign off and Co-author from the commit box. Commits go without trailers; the message length meter stays.
- The Git panel always starts collapsed. Only opening it yourself (the rail, ⌘J, or the title-bar button) shows it; the session no longer restores it open.

- Merge and Rebase open one dialog instead of acting at once. It says the direction ("From `feature` into `main`, the branch you are on"), lets you change the source branch and switch between Merge and Rebase, and previews the result before you confirm: how many commits come in (with their subjects), whether a merge can fast-forward or will create a merge commit, how many of your own commits a rebase would replay, and a warning when files have uncommitted changes. The confirm button names the action ("Merge feature into main"), and is disabled when there is nothing to bring in. Merge keeps its fast-forward / always a merge commit / squash choices. The branch menu's "Merge into…" and "Rebase … onto this…" open the same dialog. New read-only endpoint `/api/git/relation?from=`.
- Amend works in one step, like `git commit --amend`: choosing "Amend last commit (edit message)" fills the box with the last message and turns the commit button into "Amend last commit + N staged files"; one press adds the staged changes (unstaged ones stay out) and rewrites the message. "Cancel amend" in the same menu backs out. Before, the menu item had to be chosen a second time.
- The commit button's menu (Amend, Undo) opens upward when there is no room below it, so it is no longer cut off at the bottom of the window.

- The Git panel starts collapsed even when pinned (pinning docks it as a column; the title-bar button or ⌘J opens it). The staged-count badge on its button is no longer clipped by the button group's border.

### Review: Files view

- A **Hunks | Files** switch in the review toolbar. Files shows one changed file at a time, whole file, with no hunk headers or hunk actions; Stage, Unstage and Note stay in the file's header. ‹ › (and `n` / `p`) step between files; the trace strip and the sidebar still jump to a file. The choice is remembered per repository.

### Files tree

- Files are ordered naturally, so `V2__x.sql` comes before `V10__y.sql` (it was `V1, V10, V11, … V2`). Folders still come first.
- Dotfiles and dot-folders (`.github`, `.env`, `.gitignore`) are shown; only `.git` is left out.
- Empty folders are shown.
- Ignored files and folders (`node_modules`, build output, `.env`) are shown dimmed. An ignored folder is listed only when you open it (`/api/tree?dir=`), so a huge one costs nothing until asked for, and it stays out of search, "Expand all" and the quick-open list. This is how px0 keeps large repositories fast.

## 0.2.0 (2026-10-04)

### Workspaces

- Run `echo-desk` in a folder that is not a repository but contains repositories (for example `~/Developer/EH-Provider-Portal`) and echo opens them all in one tab. The home page lists every repository with its branch, ↑↓, and staged, unstaged, untracked and conflict counts, plus every changed file grouped by repository; a file opens its diff.
- Each repository opens at `/r/<name>/` as the usual echo page, with a bar of repository chips (branch and change count) across the top. `⌘⇧O` switches between them; what was open in each comes back.
- Fetch all, Pull all (fast-forward only, skipping repositories with local work), Rescan, and a "Changed only" filter. The folder's own loose files are under Files.
- Starting echo inside a repository that a workspace already serves opens that repository in the workspace.
- Quieter screen: the repository bar is one line of names (a count only where something changed; branch and sync are in the tooltip), the review's file filter shows only the filter box (status filter and Collapse all moved into the view menu, the status filter returns beside the box while active), the footer shortcut strip and the refresh button are gone, and the commit box shows Sign off and Co-author only while you are writing a message.
- A file's header keeps Note and Stage/Unstage; Open, File history, more context lines and Discard are in its ⋯ menu. The sidebar tabs are Changes and Files as words, with Branches and Notes as icons (Notes keeps its count).
- The repository switcher is one line per repository: name and branch, then the change count, port, and Stop.
- Log: opening it closes an open History drawer; clicking a commit only selects it and shows its details (like History); clicking one of its files opens that diff, and the Log's commits move into the left nav (a Log tab appears there) so another commit is one click away. Esc returns to the full Log.
- Tabs can be dragged into the order you like: the sidebar tabs, Review/Editor/Log, the Git panel tabs (saved in the config as `tabOrder`), and the open-file tabs.
- Hunk header: note and discard are quiet icons and the one action that moves the hunk (Stage hunk / Unstage hunk) sits last, tinted; the line range shows on hover.
- The repository bar is a row of pills: a dot and a count where something changed, the open repository filled, and the shared name prefix (`provider-`) left off (the tooltip has the full name). Settings → Layout → Repository bar turns it off (shown by default); `⌘⇧O` still switches.
- In a workspace, `⌘⇧O` now lists the workspace's repositories and, under "Elsewhere", every other echo process (repositories or workspaces outside it); the overview page has an "Open elsewhere" section too. Before, a repository opened outside the workspace never showed up in the workspace's switcher.
- Review always compares with HEAD: a three-way switch (All · Unstaged · Staged) replaces the "What to compare" menu. A commit or a range of refs only appears when you come from the Log or History, as a chip (`Commit abc1234 ×`) that takes you back to all changes.
- One toolbar row instead of two in Review: the file filter moved up beside the layout switch (the status filter is in the view menu and tints the filter box while it is on). The title bar and repository bar are a little shorter.
- Editor: tabs are quieter (the close button shows on hover, a dot marks unsaved), Save appears only when there is something to save, and line endings, note, open in…, history, blame and Format JSON are in one ⋯ menu.
- Messages in the bottom-left corner disappear after four seconds (eight for errors); "Lost the echo server" stays until the connection returns.
- The repository switcher searches names and branches by every word you type (the folder path no longer matches everything), and one row is highlighted instead of two competing boxes. The theme picker now moves with ↑/↓, previews the highlighted theme, applies it with Enter, and Escape puts the old one back.

### v2: safety, review notes, Git and editor depth

**Fixes**
- Discarding a file called like a glob (`[id].tsx`) no longer reverts its neighbours: paths are literal.
- New file and rename refuse to replace an existing file; saving writes atomically, keeps the file's mode and needs the hash the file was opened with.
- Every discard is snapshotted first; **Restore** in the Changes list brings the last one back.
- Files over 10 MB are not loaded into the editor; `.git` cannot be read from the page.
- The API requires a per-user secret (cookie from the printed link); ssh cannot hang a request on a passphrase prompt; `/api/config` is validated.
- One shared status poller for all tabs and a cached slow half of the status; the hash cache no longer grows without bound.
- Switching repositories no longer loses unsaved edits or your place: the session is also kept on the server, per repository.

**Review**
- No accept/reject marks: a note says what to change, Discard removes a hunk.
- Stage, unstage or discard a hunk or selected lines. Leave notes on a line, a run of lines or a whole file (from a diff or the editor). **Copy for agent** builds a ready-to-paste prompt (file, line, quoted code, note, plus rules for the agent); **Copy notes** is the plain list.
- Changed words are marked inside changed lines. Show more context per file. Filter by name, content, extension or decision. Next undecided hunk (`[` `]`). Images before/after, renames, mode changes. Huge diffs draw lazily.

**Git**
- Merge options, interactive rebase, cherry-pick, continue/skip/abort bar, conflict resolution, branch rename/force delete/delete on remote, stash (files, show, branch, pop), reset soft/mixed/hard, remotes, worktrees, submodules, reflog, Compare, pull strategies, push options, `.gitignore` menu, intent-to-add, restore file from commit, undo last commit, amend keeping the message, sign-off, co-authors, commit template, Git output panel, Log filters (dates, merges) and context menus.

**Editor**
- Auto-indent, closing brackets and quotes, Tab/Shift-Tab, comment toggle, line move/duplicate/delete, matching bracket, multi-cursor, find and replace (and across files), indent detection and settings, EOL indicator and conversion, trim trailing whitespace and final newline on save, autosave, minimap, indent guides, ruler, whitespace, sticky scroll, breadcrumbs, other-uses highlighting, Vim mode, CSV/image previews, JSON format, side view, file rename/duplicate/delete/move/reveal/open-in, recent files, reopen closed tab, command palette. The file tree is windowed.

**Layout pass**
- Calmer title bar (breadcrumb, one Sync button with Fetch/Pull/Push behind its caret, a **⋯** menu); the middle "Files" mode is now **Editor**; layout is an icon pair and a **View** menu holds the review switches; the commit box moved under the Changes list.
- History: clicking a commit only expands it; its diff opens from a file in it. Commits that are not pushed show an amber **↑** and a hollow node in History and Log; pushed ones show a quiet **✓**.

**Project**
- Linux builds and installer; CI on macOS and Linux with race tests, pinned tools and a release gated on CI; optional macOS notarization; `main.go` and the web code split into modules; README rewritten with screenshots; tests for the new code including a real-binary smoke test.

- **UX pass on the review loop**:
  - Staging shows its result at once: the lists, the trace and the commit button move before Git answers, and the real status replaces the guess a moment later.
  - Staging a file from the review (its **Stage** button, or `s`) moves on to the next file with work left. `u` unstages the current file.
  - The Commit button says what it will commit ("Commit 2 staged files", "Stage 4 files & Commit"). With something staged it commits only the staged files, even with "Commit stages everything" on. That setting now means "when nothing is staged". With nothing to commit the button is disabled and a line says why.
  - A single-file Discard now asks first, like Discard all. In a file header it is a quiet icon at the far left, away from Stage, and only turns red on hover. Stage is the one filled action.
  - The Git panel leads with the commit box. Branch & sync and Stash are folded sections that show the branch (with ↑/↓) and the stash count.
  - The review lists files in the same path order as the sidebar; untracked files no longer come last.
  - A clean tree shows "Watching for changes", the last commit, and where the branch stands, with a Push button when commits are waiting.
  - The key hints under the sidebar are gone; the status bar has them (now including `s` stage).
- **Install channels**: prebuilt macOS binaries (arm64, amd64) named `echo-desk`, released by pushing a `v*` tag. Install with Homebrew (`brew install sidkhuntia/tap/echo-desk`), `install.sh` (verifies the SHA-256 from `checksums.txt`), or a release tarball. New `-version` flag. Release builds are stripped and `-trimpath`: 8.9 MB, down from 11.9 MB. See `PUBLISHING.md`.
- **Security hardening**: symlinks inside a repository can no longer be followed to files outside it; the page can no longer write into `.git`; all responses now carry a CSP, `nosniff`, frame and referrer headers; request bodies are capped and the server has header/idle timeouts; Git runs with `core.fsmonitor=false`; the config directory is private (0700). The theme bootstrap moved from an inline script to `web/theme-init.js` so the CSP can forbid inline script. CI now runs `govulncheck`.
- **Switching repositories keeps your place**: coming back to a repository now restores what you left: Review, Files or Log, the sidebar tab, the Git drawer, the diff scope and your position in the diff, open tabs with caret and scroll, **unsaved edits**, the commit message you were writing, filters, the content-search query and the Log's filters. If a file changed on disk while you were away, its tab comes back with the conflict banner instead of overwriting anything. A port reused by another repository starts fresh. The browser no longer asks "Leave site?" about unsaved edits when they were stored; it still does if storage is blocked.
- Switching between editor tabs now keeps each tab's caret and scroll position.
- **Multi-select in Changes**: click picks a row, ⌘/Ctrl-click toggles, Shift-click extends a range within the group, Esc clears. With two or more picked, a bar offers Stage (or Unstage in the Staged group), and a row's own +/− acts on the whole pick.
- **Publish Branch**: a branch with no upstream shows Publish Branch in the Git panel in place of Pull (and hides Push, which would do the same). Publishing shows a 12-second card with the pull request URL, a Copy button and an open-in-new-tab button. The URL is the one the host prints in the push output, or a built link for GitHub remotes.
- The Log view opens a commit's diff in Review on a single click (Esc returns); the History tab already did.
- Stopping the repository you are viewing hops to another open repository, or closes the tab when none is left.
- Fixed the title bar breaking when there are no changes: the empty change trace reused the padded `.empty` block class, grew to 72px, and pushed the whole bar's contents down over the panels. The trace's empty state is now its own `idle` class, and the bar has one fixed row that nothing inside it can stretch.
- **Hunk headings name the right place**: echo turns on Git's per-language heading rules for its own diffs (Go, CSS, HTML, Markdown, Python, Rust, Java, C/C++ and more, plus a JavaScript/TypeScript rule). The pill shows just the name, e.g. `(a *App) network`, `clampWidth`, `button.branch::after`, `16. Visual design`. JSON, YAML, lockfiles and other data files show no heading instead of the neighbouring line. Your repository's `.gitattributes` and your global attributes still take precedence.
- **The Git rail is optional, and off by default**: open the Git panel from the title bar's Git button (which now carries the staged badge and shows when the panel is open) or with `⌘J`. Settings › Layout › Git rail › Shown brings the strip back.
- **Settings page** (the gear in the title bar, or `⌘,`): categories for Appearance (a theme grid with swatches), Layout, Review, Editor and Commit, with a switch or segmented control and a one-line explanation for each option. Settings are no longer tucked under the shortcuts card.
- **Pin the Git panel**: the pin in the Git panel's header (or Settings › Layout › Pinned) docks it as a column beside the review instead of a drawer. `⌘J` still shows and hides it.
- **Swap panel sides**: Settings › Layout › Sidebar right moves the file sidebar to the right, and the Git rail and panel to the left. Resize grips follow.
- **Closer to the Carbon mockup**: underline tabs, uppercase mono group labels, churn bars on changed files, flat full-width file sections in the diff, a bordered branch pill, and the drawer floating as a card.
- Fixed the change trace looking faded out when every file is staged.
- Fixed long hunk context overflowing its pill; it now ends in an ellipsis.
- Fixed the toolbar crowding (the whitespace toggle over the file summary) when the review column is narrow; it now drops the summary, then the toggle.
- Fixed the open-file tabs being squeezed to nothing in a narrow Files toolbar.
- **Design revamp ("Signal")**: echo now looks like an instrument for reading agent changes. Geist and Geist Mono are embedded in the binary (`web/fonts/`, SIL OFL) and served locally. echo ink is re-cut as cool graphite with an Ember amber accent, and echo paper is its light counterpart. The logo and favicon are a new mark: an "e" sending out a sound wave.
- **Change trace**: the title bar shows the whole diff as a strip with a segment per file and a tick per hunk. Additions rise and deletions drop, the current hunk is an amber playhead that follows `j`/`k` and scrolling, and fully staged files fade. Click a tick to jump to that hunk. Go to file moves to a compact `⌘K` button beside it.
- **Git drawer**: the Git panel is now a drawer opened from a rail on the right (Commit, History, Branches) or `⌘J`, so the diff keeps the full width. The rail shows staged and to-push badges. `Esc`, `⌘J` or ✕ closes the drawer.
- **Readable hunk headers**: each hunk starts with a pill reading "2/3 func (a *App) network", its +/− size and "lines 1058–1065", instead of Git's `@@` line (kept as the tooltip). The current hunk's pill turns amber.
- **Review position** in the status bar ("file 2/9 · hunk 3/18"), and the key hints are shown as keycaps.
- **18 more themes**, for 32 in all (12 light, 20 dark): GitHub Dark Dimmed, One Dark, One Light, Ayu Dark, Ayu Mirage, Ayu Light, Everforest Dark and Light, Kanagawa Wave and Lotus, Gruvbox Light, Tokyo Night Day, Catppuccin Frappé and Macchiato, Rosé Pine Moon, Night Owl, Light Owl, and Poimandres. The theme search also matches family names.
- **Find in file (`⌘F`)**: a VS Code-style bar over the editor with match case, whole word and regex, `n of m` count, `↵`/`⇧↵` (or `⌘G`/`⇧⌘G`) to step, and `Esc` to close, leaving the current match selected. Every occurrence is tinted and the current one is stronger. Selecting one line of text first seeds the query. Outside the editor (diff, Log, Markdown preview) `⌘F` stays the browser's own find.
- **`⌘⇧F` uses the selection**: with text selected in the editor it opens Search with that text as the query and runs it.
- **Search hits are marked in the file**: clicking a content-search result opens the file with every match of the query tinted (the find bar opens without taking focus; `Esc` in the editor dismisses it).
- Fixed word wrap throwing on `tabLines`, which was called but never defined.
- **File tree context menu**: right-click a file or folder for **New file here** (a folder creates inside itself; the path is prefilled), **Copy name**, **Copy relative path** and **Copy absolute path** (the repository root plus the path). `⌘⌥N` creates a file beside the selected one from anywhere (`⌘N` belongs to the browser).
- **Syntax highlighting everywhere, without language servers**: the editor, the stacked diff, the split diff and Markdown fences are colored by a vendored copy of highlight.js (`web/vendor/hljs.js`, common build: Go, JS/TS, Python, Rust, Java, Kotlin, Swift, C/C++/C#, Ruby, PHP, Lua, shell, SQL, JSON, YAML/TOML/ini, CSS/SCSS/Less, HTML/XML, Markdown, Makefile and more). It works offline with nothing to install. Diff hunks are colored as old and new streams, so a multi-line comment or string colors correctly inside a hunk. `.properties`, `.env` and `.conf` use the ini grammar, and Gradle files the Java one. Dockerfiles stay plain.
- **Removed language servers**: the LSP client (`lsp.go`), the `/api/lsp/*` endpoints, the status-bar chip and popover, the install banner, and the `lspDismissed` setting are gone. Only highlighting used them.
- **Force push**: the caret next to Push in the Git panel offers **Force push with lease** (`git push --force-with-lease`) and **Force push (no lease)** (`git push --force`). Each asks first; the lease dialog explains that Git refuses if the remote gained commits since the last fetch, and the no-lease one is marked `no lease` in danger tone, with a pointer to the safer option. Both warn how many upstream commits (as of the last fetch) would be lost. The push names the remote and upstream ref (`git push --force-with-lease <remote> HEAD:<ref>`), so a `push.default` of `matching` cannot force-push other branches. A branch with no upstream or a detached HEAD is refused (Publish comes first). Force pushes are network actions: one at a time, with the same timeout.
- Fixed the Split diff layout collapsing into a single flex row: the commit card's button group used the generic class `split`, whose `display: flex` overrode the split hunk's grid. The button group is now `btn-split`, and the hunk class stays `split`.
- **Reset and Revert** on any commit: a commit's details (History tab and Log) have **Reset branch here** and **Revert** buttons. Reset is `git reset --soft`: the branch moves back to that commit and the undone commits' changes stay staged. It asks first, listing the commits that will be undone and warning when some are already on the remote (the next push would need a force push, which echo does not offer). The server refuses a target that is not an earlier commit of the current branch, a detached HEAD, and any merge, revert, cherry-pick or rebase in progress. Revert runs `git revert --no-edit` and adds a new commit at once. A merge commit asks which parent is the mainline (`-m`, default 1). If a revert stops on conflicts, the Commit card shows a banner with **Continue** and **Abort** until it is resolved.
- **Amend last commit** with an empty message box fills the box with the last commit's message to edit; choose Amend again to rewrite the commit. A message typed first is used as it was.
- **Discard all** in the Changes group: the group header has an undo button (next to Stage all) that throws away every unstaged edit and deletes the group's untracked files, after a dialog that lists the files and says what is deleted from disk. Staged changes are kept, and a path filter narrows what is discarded, as it does for Stage all.
- **Stage all & Commit** setting (Settings, `?`): with it on, the Commit button stages everything first and commits. It always asks before doing so, with a warning that all staged and unstaged changes will be committed, the files about to be staged, and the message. A split-button menu keeps the other way one click away (Commit staged only, or Stage all & Commit when the setting is off, plus Amend). The server refuses to stage everything while a merge conflict is unresolved, since that would mark it resolved.
- The Git panel is redesigned: a Commit card with a staged/unstaged tally and one wide split button (Amend moved into its menu, and the separate Stage all button is gone, since the Changes header has it); inputs and their actions read as one joined control; Pull and Push carry arrows and sit apart from Merge and Rebase.
- Every browser `confirm` and `prompt` (discarding unsaved edits, new file, rename, new branch, stopping echo) is now an in-app dialog. It focuses Cancel when the action is destructive, Enter confirms, and `Esc` or a click outside cancels. The dialog is a ledger slip rather than a stock modal: the title with a one-word tag (`no undo`, `stages all`), dashed rules between the parts, files itemised with what happens to each (`+1`, `delete file`), and a totals line. Tone shows in the tag and the confirm button only, with no side stripe or icon. It settles in over 200ms and leaves in 100ms.
- Long lines can wrap instead of scrolling sideways: a **Wrap long lines** checkbox in Settings (`?`) soft-wraps the editor and the stacked diff. The setting is one switch for both, so Review wraps too even though it is set from the editor's preferences, and it lasts for the session. Wrapped lines are a different height each, so the line numbers, the change bars and the colored text are placed from what the browser itself measures: a hidden mirror of the editor's content box, one block per line, which is the only way to agree with it about tabs, wide characters and words too long to fit. The mirror is measured in batches and kept as numbers, so scrolling and typing stay cheap and only the visible lines are drawn, as before. Going to a line, from a search result or a diff, walks the same measurements, and the inline blame note follows the caret onto whichever row it actually sits on.
- The two side panels are resizable: drag the border between a panel and the editor, or focus it and use the arrow keys (`Shift` for a bigger step). The sidebar runs from 180px to 560px, the Git panel from 220px to 640px, and neither can be dragged over the editor, which keeps at least 360px. The widths are saved like every other setting and come back on the next start, and a width left in the config by an older build (or by hand) that no longer fits the range falls back to the default rather than breaking the desk. A hidden panel remembers its width and gets it back when you show it again. Below 1100px the window is too narrow for the layout to give, so the panels keep their fixed sizes there.
- The Files rail can fold and unfold the whole tree: the button next to the filter folds every folder at once and unfolds them again, and says which it will do. Folding is remembered per folder, like a folder you open or close on its own, and a path filter already shows the tree flattened, so the button steps aside while one is typed.
- Stashes can be deleted: every stash in the inspector has a Drop button next to Apply, which runs `git stash drop` on the ref the row shows. Like the other destructive actions in echo it asks nothing first, so the button's tooltip says where the changes go afterwards (the reflog).
- The "Staged changes" and "Changes" group headers in the Changes rail now show the lines added and deleted across the whole group, next to the file count. Each group totals its own side, so a partly staged file is counted once in each group it appears in, and the numbers follow the path filter like the file count does. A binary file has no lines to add up, so the header says `bin` rather than quietly counting it as zero. Hovering a header still swaps the total for that group's Stage all or Unstage all button, so nothing shifts.

- echo can now be stopped from the page, one repository at a time or all at once. The repository switcher (`⌘⇧O`) has a Stop button on each running repository and a Quit all echo processes button at the bottom; both ask first, and the tab that asked says the process is stopping. Work in flight is finished before the port closes, and the language servers are asked to exit the way the protocol says (`shutdown`, then `exit`) instead of being killed, so a half-written cache is not left behind. A repository stopped this way reopens with the usual `echo` command in its folder.
- `Ctrl-C` in the Terminal now stops echo gracefully rather than dropping the connection: a request being served is finished, the status stream ends, the language servers exit, and the port is released. A page still open on a stopped process says it lost the server, as it would for any other interruption.

- The Markdown preview colors code blocks by the language named in the fence, the same way the editor colors them: Go, JavaScript and TypeScript, Rust, Python, Java, Kotlin, Swift, C, C++, Objective-C, C#, Ruby, PHP, Lua, shell, SQL, JSON, YAML, TOML, INI, HTML, XML, CSS, diff, Markdown, Makefiles and Dockerfiles. Escape sequences, comments, strings, numbers, functions, types and properties each get the theme's color, so a block now reads like the same code in the editor. A language echo doesn't know stays plain text, and a block over 200,000 characters is left alone.
- The Markdown preview picks up more of the theme: headings, quotes, strikethrough, highlighted text, table zebra rows, list markers, task checkboxes, and inline code now carry their own colors instead of reading as one flat tone.
- A ` ```mermaid ` fence in Markdown renders as a diagram, in the current theme's colors. mermaid ships inside the binary as a single 1.6 MB zip (`vendor/mermaid.zip`) and is imported the first time a document has a diagram, so a repository without diagrams never pays for it and echo still works with no network. A fence mermaid cannot parse keeps its source, and diagrams are drawn again when the theme changes.
- A diagram in the Markdown preview has an expand button, so a wide flowchart can be read instead of scrolled. It opens over the page at the size mermaid drew it, with a `Fit` button to fill the window instead; `Esc`, the backdrop, or the × closes it and puts the diagram back where it was.

- Added content search, like VS Code's: press `⌘⇧F` or click the magnifier in the sidebar, and type. Results appear as you type, grouped by file with the matches marked; click one to open the file at that line. Toggle match case (`Aa`), whole word (`ab`), and regular expressions (`.*`). New untracked files are searched; ignored and binary files are not. Results stop at 2,000.

- The page has an icon: a small `e` on the echo accent square, as an SVG in `web/favicon.svg`, so browser tabs and bookmarks stop showing a blank page icon. The head also carries a description and `color-scheme` for a correct first paint and a sensible page summary.

- The editor now highlights code using language servers installed on your Mac (gopls, TypeScript, basedpyright, rust-analyzer, clangd, SourceKit-LSP, jdtls, Ruby LSP, Lua, zls, Bash). If a file's server isn't installed, a note above the editor shows the install command with Install, Copy command, and Not now; editing never waits on it.
- Markdown files open rendered, with headings, tables, task lists, alerts, code blocks, images from the repository, and links that open other files in echo. Switch between Preview and Edit in the file bar or with `⌘⇧V`.
- The status bar shows the current file's language server and what it's doing (starting, indexing with the server's progress, ready, failed, not installed). Click it to see every server, why one failed, and Install or Restart.
- Fixed: Java files were barely highlighted, because jdtls colors names but not keywords; keywords are now colored for Java, JavaScript/TypeScript, Python, and C-family files. A server still importing a large project is asked again instead of giving up after 10 seconds.
- Fixed: Java highlighting failed with "language server exited" when `JAVA_HOME` pointed at a JDK older than 21, which jdtls needs. echo now runs jdtls on an installed JDK 21+ without changing your `JAVA_HOME`, and a server that fails to start shows its actual reason.
- Fixed: the editor's line numbers and colors could stop after a few lines when the editor was drawn before it had its final size; they now repaint when the editor is resized.
- The Changes sidebar now works like VS Code's Source Control: "Staged changes" and "Changes" are separate groups (plus "Merge changes" for conflicts), and a partly staged file appears in both with each side's own counts. Hover a row for `+` (stage), `−` (unstage), discard, and open; hover a group header for Stage all or Unstage all. Group headers fold.
- Discard in the "Changes" group, and in the Unstaged diff view, now throws away only unstaged edits and keeps what you staged.
- Clicking a row while the diff shows Unstaged or Staged switches to that row's side.
- Removed review marks: the "Mark reviewed" button, the check circles, the reviewed tally in the title bar, and the `x` key.
- The default port is now 6030. Starting echo in another repository no longer fails because the port is taken: it takes the next free port (up to 6049) and opens a new tab. Each repository keeps its port across restarts, and starting echo in a repository that is already open just opens its tab.
- Added a repository switcher: click the repository name in the title bar, or press `⌘⇧O`, to see every open echo with its branch and change count. Use `↑`/`↓` to choose (it starts on the first other repository), `Enter` to switch this tab, and `⌘Enter` or `⌘`-click to open a new one. Browser tabs are titled `repository — branch`.
- Fixed: with several echo processes open, changing a setting in one could undo a setting changed in another, because each wrote back its whole copy of the shared config.
- Fixed: in repositories with many ignored files (build output, local data folders), the Files tree could stop before `src` because the browser shows at most 3,000 paths. In a Git repository the tree now leaves out files ignored by `.gitignore`.
- The title bar shows the current branch's incoming ↓ and outgoing ↑ commits against its upstream, with Fetch (and how long ago the last fetch was) and Sync buttons. Sync pulls using your Git pull settings, then pushes if you're ahead; a branch with no upstream shows Publish instead. The branch list shows the same counts.
- Added a Log view (Review · Files · Log): a commit graph of every branch with lanes, branch and tag labels, author, and date, loaded 200 commits at a time as you scroll. Filter by message text or a pasted hash, branch, author, or path. The details pane shows the full message, the branches that contain the commit, and its changed files; `Enter` opens the diff and `Esc` comes back.
- The History tab draws the same graph for the current branch, and shows branch and tag labels on commits.
- Added file history: History in the editor or on a diff header shows the commits that changed a file, following renames.
- Added blame: who last changed the caret line appears at the end of it (Settings can turn this off), and the Blame button adds a per-line column whose entries open their commit. Blame follows unsaved edits.
- Added Compare with current branch: the Log lists what each side has that the other lacks, and "Files changed" shows the merge-base diff, like a pull request. Compare refs gained a `..` / `...` switch.
- Added a Branches view in the sidebar (local, remote, tags, grouped into folders) that filters the Log, and a branches popup on the branch name in the title bar. Each branch or tag has a menu: checkout, new branch from here, merge, rebase, diff with the current branch, show in Log, and delete.
- The Log lays itself out by its own width, so the graph stays readable with both side panels open.
- The README explains how to install echo as `echo-desk` and open any repository, several at once on different ports.
- Fixed: the History tab and Log were empty in browsers with an ad or tracker blocker, which blocked the `/api/log` request; the endpoint is now `/api/history`.
- Fixed: the History tab could show "No commits yet" for good if a load failed, for example while echo restarted. It now keeps the last list, says it is retrying, and reloads after reconnecting.
- Fixed: after echo was restarted with a new version, an open page kept running the old code against the new server. Pages now reload themselves when the server's build changes, unless an editor tab has unsaved edits.
- Commits are no longer sent in every live status update; the log is fetched separately and only reloaded when a ref moves.
- Clicking a commit in History expands it: the full message, author and committer, parents, the branches and tags that contain it, and a folder tree of changed files with +/− counts. Clicking a file jumps to it in the commit diff. The full id is copied from a Copy button instead of on every click.
- Fixed: marking a file reviewed and folding a diff file by its header threw an error, because two diff helpers had been removed by mistake.
- Fetch, pull, push, sync, and publish run one at a time with a two-minute timeout, and the buttons show progress.
- Added a Stacked / Split switch for diffs; split shows the old version on the left and the new on the right. The choice is saved in the config.
- Double-click any diff line, or press `e`, to open the file in the editor on that line; `Esc` returns to the same place in the review.
- The Files editor is always editable (no Edit toggle) and has a gutter with line numbers and change bars: added, modified, and deleted lines, with staged changes drawn hollow. A setting switches the comparison between HEAD and the index.
- Fixed: saving a CRLF file from the editor no longer converts it to LF.
- Fixed: edits saved in the editor now show in Review as soon as you go back, instead of after a manual refresh. A file with unsaved editor changes is labelled "unsaved edits" in the diff.
- History rows now show the author's full name and a relative time; clicking a commit copies its full id and shows its diff.
- Redesigned the interface as a minimal three-pane layout: a title bar with "Go to file", progress, and panel toggles; a sidebar; the Review/Files surface; and a Git panel with Commit and History tabs.
- Added 14 open-source themes (echo ink/paper, GitHub, Solarized, Catppuccin, Rosé Pine, Nord, Gruvbox, Tokyo Night, Dracula) with a searchable theme picker; "System" follows macOS appearance, and the choice is saved in the config.
- The sidebar's Files view is now a collapsible folder tree with change counts on folders.
- Review wording is now plain: "Mark reviewed" and "Reviewed" with a check circle; diff headers show a five-block add/delete balance.
- Reframed echo as a proof desk for reviewing code written by coding agents.
- Added a review queue of changed files with +/− counts, "proofed" marks that reset when a file changes again, and a proofed tally in the masthead.
- Diffs now render per file with line numbers, sticky headers, folding, and per-file open/stage/discard; lockfiles and very large diffs start folded.
- Added an "all changes" scope (working tree vs `HEAD`) as the default, and untracked files now appear as new-file diffs.
- Clicking a commit in history shows its diff.
- Added `n`/`p` file, `j`/`k` hunk, `x` proof, and `o` open shortcuts, and a fuzzy `⌘K` file finder.
- Saving refuses to overwrite a file that changed on disk since it was opened; clean tabs reload on external edits and dirty tabs show a conflict banner.
- Discard now removes untracked files too.
- Security: reject foreign `Host`/`Origin` headers and non-JSON writes, and reject refs that look like Git options.
- The SSE stream only sends status when it changed, and Git runs without optional locks.
- Fixed: tree status badges, `?` opening help while typing, rebase reading the diff "from" box, `⌘↵` commit, and tabs that could not be closed.
- Added Go tests for path safety, ref validation, the request guard, status/diff parsing, stale saves, and discard.
- Redesigned the interface with a dark ink and light paper theme.
- Redesigned the interface as an original amber-and-ink “local git desk” with a file index, review surface, and action ledger.
- Expanded `decisions.md` into a complete decision log covering product, architecture, Git, editor, UI, security, defaults, and deferrals.

## 0.1.0

- Added a localhost-only Go server that opens a vanilla JavaScript UI in the browser.
- Added file tree browsing, path filtering, tabs, read-only file view, and plain textarea editing.
- Added working-tree, staged, and ref-range diff views.
- Added file create, rename, delete, stage, unstage, and discard.
- Added commit, amend, rebase, pull, push, branch create/switch, merge, and stash create/apply.
- Added live Git status updates over SSE.
- Added global config persistence in the OS user config directory.
- Deferred LSP highlighting, hunk staging, conflict-resolution UI, and panel layout persistence to a later version.
