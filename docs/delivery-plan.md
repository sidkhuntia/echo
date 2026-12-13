# Echo delivery plan

## Goal

A reviewer can start from a fresh install, read changes, configure language support and stage the right lines on a laptop or in a narrow browser window. Opening a large repository must not add work to anyone else's machine. Echo scales by distributing a small self-contained binary. Repository data stays local and no hosted account, analytics service or frontend build is required.

## 0.12 release sequence

| Order | Work | Acceptance |
| --- | --- | --- |
| 1 | Protect the review loop | A filtered click reveals the requested diff. A tree failure retries on demand. An unchanged selection survives unrelated refreshes and a changed hunk invalidates it. |
| 2 | Remove wasted work | Share tree requests, coalesce duplicate refreshes, cancel superseded diffs, limit concurrent Git processes and avoid rebuilding palette rows on every arrow press. Compare the 100-file fixture to the audit. |
| 3 | Make the workspace legible | Use a shared code size, stronger theme contrast, clearer focus and selection and predictable pane access at narrow widths. Keep existing preferences and local fonts. |
| 4 | Guide language setup | Show missing tools and installation guidance, let the user choose when to install externally, and offer a way to recheck without guessing whether setup worked. |
| 5 | Verify and publish | Exercise the embedded app on a disposable repository. Run formatting, vet, Go race tests, JavaScript tests and a release build. Push main and tag the tested revision. Verify the GitHub release, checksums, platform archives and Homebrew formula. |

## Release checks

- Test a mixed tracked and untracked change, two scopes, a hidden target, an external edit and keyboard navigation. Check wide and narrow layouts. Test default dark and light colors. No new runtime network requests for fonts, assets or setup.
- Keep successful drafts and settings readable by the previous release. If the release fails verification, withhold promotion, correct the failure and publish a new patch tag. Never move a published tag. For a regression, use the previous verified archive while preparing a revert.
- Check elapsed time, artifact size and request counts locally. Do not interpret synthetic results as a million-user load test.

## Next work after the release

1. Profile first usable hunk and restored editor with 50,000 paths, 1,000 changed files and a 10,000-line patch. Separate browser layout, Git time and serialization. Optimize the largest measured contributor first. Target local keyboard feedback under 100 ms at p95.
2. Design browser history around explicit jumps only. Preserve workspace routes and distinguish independent tab drafts before supporting separate persistent sessions. Test deleted paths, stale links and Back during edits.
3. Run a Safari, Chromium and Firefox accessibility pass with keyboard navigation, VoiceOver, increased zoom and reduced motion. Test all theme states including selected changes. Use the same review exercise in the audit for each release.
4. Revisit Linux distribution and onboarding with clean-machine installation tests. Consider additional packaging only after the release path is reproducible across architectures. Do not turn the local file editor into a public network service.
