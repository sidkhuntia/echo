package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// OpDetail says what a stopped merge, rebase, cherry-pick or revert is working on, so the UI can
// name it ("Rebasing feature/checkout onto main · step 2 of 5") instead of only "in progress".
type OpDetail struct {
	// Source is the branch or commit being merged, rebased, picked or reverted.
	Source string `json:"source,omitempty"`
	// Subject is the picked or reverted commit's subject line.
	Subject string `json:"subject,omitempty"`
	// Onto is the branch (or short hash) a rebase replays onto.
	Onto string `json:"onto,omitempty"`
	// Step and Total count the commits of a rebase; both are 0 when git does not say.
	Step  int `json:"step,omitempty"`
	Total int `json:"total,omitempty"`
}

var mergeMsgSource = regexp.MustCompile(`^Merge (?:remote-tracking branch|branch|tag|commit) '([^']+)'`)

// parseMergeSource names what a merge is bringing in from the first line of MERGE_MSG
// ("Merge branch 'fix/rounding' into main"). It returns "" when the message says nothing usable.
func parseMergeSource(msg string) string {
	first, _, _ := strings.Cut(strings.TrimSpace(msg), "\n")
	if m := mergeMsgSource.FindStringSubmatch(first); m != nil {
		return m[1]
	}
	return ""
}

// branchOfRef turns "refs/heads/feature/x" into "feature/x"; anything else (a detached rebase) is "".
func branchOfRef(ref string) string {
	ref = strings.TrimSpace(ref)
	if strings.HasPrefix(ref, "refs/heads/") {
		return strings.TrimPrefix(ref, "refs/heads/")
	}
	return ""
}

// readGitFile returns the trimmed contents of a file inside the git directory, or "".
func (a *App) readGitFile(name string) string {
	dir, _ := a.gitDirs()
	if dir == "" {
		return ""
	}
	b, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// refNameFor prefers a local branch name for a commit, then a remote one, then the short hash.
func (a *App) refNameFor(sha string) string {
	if sha == "" {
		return ""
	}
	if out, err := a.git("for-each-ref", "--points-at", sha, "--format=%(refname:short)", "refs/heads", "refs/remotes"); err == nil {
		if names := parseLines(out); len(names) > 0 {
			return names[0]
		}
	}
	if out, err := a.git("rev-parse", "--short", sha); err == nil {
		return strings.TrimSpace(out)
	}
	return sha
}

// commitLine returns the short hash and subject of a commit named by a git-dir file such as CHERRY_PICK_HEAD.
func (a *App) commitLine(headFile string) (short, subject string) {
	sha := a.readGitFile(headFile)
	if sha == "" {
		return "", ""
	}
	out, err := a.git("log", "-1", "--format=%h%x09%s", sha)
	if err != nil {
		return "", ""
	}
	short, subject, _ = strings.Cut(strings.TrimSpace(out), "\t")
	return short, subject
}

// operationDetail describes the stopped operation named by op (see operationInProgress), or nil.
func (a *App) operationDetail(op string) *OpDetail {
	d := &OpDetail{}
	switch op {
	case "merge":
		d.Source = parseMergeSource(a.readGitFile("MERGE_MSG"))
		if d.Source == "" {
			d.Source = a.refNameFor(a.readGitFile("MERGE_HEAD"))
		}
	case "cherry-pick":
		d.Source, d.Subject = a.commitLine("CHERRY_PICK_HEAD")
	case "revert":
		d.Source, d.Subject = a.commitLine("REVERT_HEAD")
	case "rebase":
		dir := "rebase-merge"
		if a.gitPathExists("rebase-apply") && !a.gitPathExists("rebase-merge") {
			dir = "rebase-apply"
		}
		d.Source = branchOfRef(a.readGitFile(dir + "/head-name"))
		d.Onto = a.refNameFor(a.readGitFile(dir + "/onto"))
		step, total := "msgnum", "end"
		if dir == "rebase-apply" {
			step, total = "next", "last"
		}
		d.Step, _ = strconv.Atoi(a.readGitFile(dir + "/" + step))
		d.Total, _ = strconv.Atoi(a.readGitFile(dir + "/" + total))
	default:
		return nil
	}
	return d
}
