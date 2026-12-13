# Echo review experience audit

13 December 2026 · Source revision `3a91a77` · Recommendations for discussion

**Keep the reviewer on the same change while the repository moves underneath them.** That is the best test of whether Echo feels like an IDE. A reviewer should be able to open a change, examine a definition, return, leave a note and stage selected lines without reconstructing their place. Today a filter can send them to the wrong surface, a refresh can replace their selection, and a large batch of new files makes every redundant refresh expensive.

Keep the local Go process, embedded ES modules, system Git, loopback binding and existing workspace boundary. The browser is already the interface. The missing pieces are predictable navigation, legible code, stable focus and a short path to the first useful view.

## Evidence and limits

I read the current UI, Git, startup, session and refresh paths, inspected the three images under `docs/img`, exercised two functions in isolation and timed the Go diff handler. The images predate parts of the current UI. For instance, the current toolbar has All, Unstaged and Staged, and the status filter lives under View. The images are useful for judging hierarchy and density only. No live browser walkthrough, screen-reader test, frame timing or user study was performed. Layout risks below are predictions from CSS. The design references are directions for Echo, with no claim of feature parity.

## First fixes

### 1. Make a click in Changes mean Review every time

**Reproduced in isolated JavaScript.** With `a.go` and `b.js` changed, filter the diff to `.go`, leave the sidebar unfiltered and click `b.js`. The queue uses its own path filter. The review lookup searches only visible files and falls back to opening the editor. For a deletion that fallback can target a missing file. See `web/app.js` lines 365–382, 780–797, 1283–1301 and 3545–3559.

Resolve a click against the complete diff for the requested scope. If the file exists but is hidden, reveal it and offer to restore the previous filter. Reserve Editor for the explicit Open action or double-click. Show an active status filter as a removable label beside the field. Its current placeholder disappears when text is present, leaving a tinted border to explain the missing files. The select stays hidden in `web/index.html` even as its change handler updates the placeholder. This also closes the gap with `decisions.md` line 617.

**Pass when** text, extension and status filters all behave the same for modified, deleted and partially staged files. Clicking a staged row keeps the intended side. Zero results offers a one-step reset.

### 2. Keep selection, focus and position through refresh

**Confirmed code path.** `renderDiff` clears the line pick, replaces the whole diff and reapplies an absolute scroll position. Returning from Editor can invoke it even with fresh data. Changes above the viewport can move the reader to another hunk. Clearing a stale pick is a deliberate safety measure. Keep that protection. See `web/app.js` lines 829–869, 2201–2229 and 4540–4553.

Reuse the existing file-relative session anchor during live redraw. Capture path, side, hunk context and offset before updating. Keep unchanged file nodes when possible. Restore a selection only when the source and selected lines still match exactly. If ambiguous, clear it and explain why beside the hunk. Never stage based on old line numbers. Preserve the existing post-stage next-hunk behavior and note editor restoration.

**Pass when** adding 100 lines to an earlier file leaves the current hunk in place, changing the selected lines invalidates the pick, and editing a note survives both events without losing focus or text.

### 3. Make file loading recoverable

**Reproduced in isolated JavaScript.** Two calls to `ensureTree` with a rejecting API produced one request. It marks the tree fresh before fetching and leaves it fresh on failure. Concurrent callers can also finish before the data arrives. A subsequent status change can clear the condition. See `web/app.js` lines 210–224 and 3291–3300.

Share the in-flight promise for the current generation, mark success only after a valid response and keep the previous list available on failure. Let reopening Files or Quick Open retry. Ignore responses superseded by a newer generation. Keep an explicit retry next to stale results.

**Pass when** a failed request followed by opening Files works without a disk change, two callers share one fetch, and a delayed older response cannot replace newer paths.

### 4. Stop duplicate diff work before optimizing rendering

**Confirmed scheduling overlap.** On a live review, `applyStatus` schedules a load after 120 ms. Both boot and manual refresh also explicitly load the diff. The sequence counter prevents stale results painting, but both requests can run. The initial stream event can introduce more work. See `web/app.js` lines 166–207, 676–706 and 4683–4742.

Give one function ownership of requesting a diff. Coalesce equal scope, options and repository generation. Cancel a pending timer on an explicit load, retire obsolete requests and keep the response guard. Allow a real new filesystem generation through even if paths and counts are identical. Preserve the shared status stream. Verify with request counts before tuning the poll interval.

## Where time goes

I timed `App.handleDiff` directly with a Go HTTP test recorder in a disposable copy. For each count, create one-line untracked text files in a clean test repository, request `/api/diff?scope=head&renames=1`, then commit those files, replace each line and repeat. Each cell is the median of five calls after one warm-up. These are local handler times, excluding HTTP transport, status polling and browser work.

| Files | Untracked | Tracked edits |
| ---: | ---: | ---: |
| 1 | 23.1 ms | 17.0 ms |
| 20 | 196.0 ms | 20.5 ms |
| 100 | 669.1 ms | 31.2 ms |

At 100 files, the untracked case took about 21 times as long. Its five samples ranged from 612 to 961 ms. The files held only a few bytes each. In `git.go` lines 1163–1195, Echo lists untracked paths, then starts a separate sequential `git diff --no-index` for every eligible file. The benchmark measures the whole handler, so it does not isolate process creation from other costs.

1. Remove repeated loads first. Propagate request cancellation so superseded work stops between files.
2. Benchmark a small bounded worker pool against serial execution. Preserve path order and cap concurrent output memory. Test binary files, symlinks, large-file placeholders, unusual names, Git attributes and staging round trips. Reject the change if it hurts concurrent saves or small diffs.
3. If still slow, consider reuse for unchanged inputs only after defining invalidation for content, permissions, Git attributes and options. Avoid a persistent index until measurements justify it.

### Other performance risks to profile

| Path | Current work | First experiment |
| --- | --- | --- |
| First useful view | Boot waits for draft lookup, tree and diff before restoring Editor or Log. Tab restore fetches all files together and waits for the slowest. | Fetch independent inputs concurrently. Prioritize the saved active surface. Defer unused tree work while preserving navigation for deleted files. Keep session writes disabled until all drafts are accounted for. |
| Scroll | Above 6,000 lines, bodies are drawn near the viewport. Every scroll frame still queries lazy bodies and scans file positions. Visited bodies stay mounted. | Record layout time and node count on a long review. Batch reads before writes and track visible sections. Preserve native selection, browser Find and note focus before considering virtualization. |
| Quick Open | Each query builds a path set, scores and sorts matches, then keeps 60. Each arrow press replaces all result rows. A tree refresh resets selection to zero. | Cache the path list per generation. Preserve the selected path on refresh. Update only the old and new active rows and the accessibility state on arrows. |
| Session persistence | After a 400 ms pause in captured scroll, input or key events the client snapshots tabs, serializes to local storage and prepares a second payload for the server. | Profile with a large dirty draft. Separate viewport changes from draft changes, deduplicate unchanged writes and preserve final flush and failure warnings. |

Relevant paths in `web/app.js` are lines 741–770, 1223–1244, 3302–3340, 3696, 4575–4608 and 4635–4708. These are candidates for measurement. No browser latency is inferred from the Go timings.

## Design direction

Borrow the stable workspace layout of T3 Code and Raycast's emphasis on one selected item with obvious keyboard actions. Echo already has the right ingredients. Keep Changes, Files, Branches and Notes on the left, Review, Editor and Log in the center and Git on demand. Give the diff the strongest contrast and the greatest share of space.

| Surface | Recommendation |
| --- | --- |
| Repository bar | Keep repository and branch together. Show sync state quietly. Let the trace recede when space is tight. Put totals in one place. Keep the existing command shortcut visible. |
| Changes | Use a consistent row height around 30 px. Lead with filename, show enough parent path to disambiguate duplicates, align counts on the right. Distinguish current file, keyboard focus and multi-selection even in grayscale. Keep stage actions available on focus. |
| Review | Keep the scope beside Review. Make active filters visible. Put layout and secondary display options in View when narrow. Use a sticky file header with path and totals, a quieter hunk range and a clear Stage action. Separate Discard from frequent actions and keep confirmation. |
| Editor | Align code size, gutters and horizontal origin with Review. Keep dirty state and save errors visible. Returning to Review should land on the originating hunk. Preserve native textarea undo, selection, IME and optional Vim controls. |
| Notes and commit | Keep notes beside their lines and return focus after submission. Keep the commit box under Changes. Use a compact draft summary when space is scarce, retain the draft and expand on focus. Avoid repeated prompts to stage while someone is reading. |
| Log and Git | Preserve the selected commit and filters when inspecting a diff. Show the originating commit in the return control. Keep infrequent history-changing actions visually separate from View diff. |
| Workspace | Keep the current repository unambiguous when names repeat. Show the distinguishing parent path in the switcher. Preserve repository-scoped drafts, scroll and filters on a round trip. |
| Empty and failure states | Distinguish clean, filtered out, stale, loading and failed. Keep the last usable content when safe. Explain what is stale and put retry or reset beside it. Reserve the status bar for background information. |

### Typography and color

Keep locally embedded Geist and Geist Mono for the first iteration. The most obvious readability issue is the way size and contrast are applied. The editor setting changes `--ed-fs`, while the hunk grid fixes code at 12 px and line numbers at 11 px. Note controls are 16 px. See `web/editor.js` line 24 and `web/style.css` lines 726, 750, 1125 and 1211.

- Try 13 px code on the existing 20 px grid in both views. Respect the user's chosen size. Use 13 px for primary UI, 12 px for secondary information and medium weight for selection. Keep monospace for code, hashes and aligned numeric values. Review at 100%, 125% and 150% zoom.
- Retain the 20 px row geometry initially. Gutter placement, sticky rows, wrapping and minimap calculations depend on it. Centralize those calculations before offering different line heights.
- Calculated from the theme tokens on plain canvas, faint text measures **2.48 to 1 in Ink** and **2.36 to 1 in Paper**. Muted text measures 5.17 and 4.91 respectively. Use a readable metadata token for line numbers, paths and ranges. Target at least 4.5 to 1 for essential small text. Check the actual composite on additions, deletions, selected rows and chrome in every theme.
- Use amber for the current target and primary action. Keep green and red for diff meaning, with signs and text intact. Use spacing and a single divider between regions. Enlarge the hit area around small icons without enlarging the glyph or covering adjacent line selection.

### Narrow windows and keyboard use

The toolbar clips overflow and the filter grows from 170 to 260 px on focus. At a 768 px desk width with the sidebar and pinned Git open, the CSS can reserve 240 plus 300 px, leaving 228 px before any Git rail. The drag constraint of 360 px does not govern that fixed layout. See `web/style.css` lines 319–338, 500–507, 1007–1013 and 1443–1445.

Base decisions on the available center width. Keep filter width stable on focus, move secondary controls into View first, then float Git and fold the sidebar temporarily. Preserve saved desktop widths. At phone widths show one pane at a time with explicit return controls and touch targets around 44 px. Keep horizontal scrolling local to code. Test narrow split-screen windows as a first-class desktop case.

For the palette, keep recent files, fuzzy matching and the existing command prefix. Make the two scopes discoverable without memorizing the prefix. Show the action Enter will take and keep Escape returning to the invoker. Test Tab, Shift-Tab, Escape, arrow navigation, screen-reader announcements and browser-reserved shortcuts in Safari and Chromium. Do not intercept normal typing in the editor or note fields.

## Browser navigation and developer experience

Current workspace links consume `#diff=<path>` on boot and immediately remove the fragment. Session restore is rich, but it does not provide browser Back and Forward within a review. A future decision could make explicit file, hunk, editor and commit jumps navigable. Keep transient scroll, filter typing and background updates out of history. Keep drafts and note text out of URLs. Resolve a missing target visibly, respect workspace base paths and never let a link trigger a write. Start with same-tab navigation. Multiple tabs currently share a last-writer-wins session, so independent tab restoration needs a separate decision.

For maintainers, the 4,742-line `web/app.js` owns startup, rendering, events and persistence. Extract one behavior at a time into native modules with explicit inputs. Start with review destination resolution, request coordination and anchor restoration. Test those as pure decisions. Keep DOM updates in small adapters. Consolidate CSS for the touched components, especially the older filter bar rules and later toolbar overrides. Keep the existing Go and Node test commands. Add a short real-browser regression checklist alongside them before considering additional tooling.

## Delivery order and acceptance

1. **Reliability.** Cover filtered clicks, tree retry, stale responses, selection safety and duplicate startup loads. Require one equivalent live diff request per unchanged generation and no lost note or draft during refresh.
2. **Reading and navigation.** Ship a coherent Review and Editor typography pass, active filters, stable toolbar and focus behavior. Verify Ink and Paper first, then all themes. Test both layouts at 1440, 1024, 768 and 390 px with long paths, pinned Git and non-default font size.
3. **Measured speed.** Repeat the handler benchmark, then record first usable hunk, first usable restored tab, input-to-paint, peak DOM size and scroll frames. Use 100 new files, 1,000 changed files, a 10,000-line patch and 50,000 searchable paths. Compare identical fixtures. Proposed targets are under 100 ms for local key feedback at p95, no repeated main-thread tasks above 50 ms while scrolling and at least a 50% reduction in the 100-new-file median on the same machine.
4. **Browser history.** After a product decision, verify Back, Forward, refresh, deleted targets and repository switching with unsaved edits. Keep explicit navigation separate from session recovery.

The release exercise is a single uninterrupted review. Filter a mixed change, open a hidden file, select lines, receive an unrelated disk update, write a note, inspect a definition, return, stage the selection and inspect the staged diff. Repeat with the keyboard and with a narrow window. Record every unexpected mode change, lost anchor and action that requires rediscovering a control.
