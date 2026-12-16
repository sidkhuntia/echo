package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestParseNumstatRenames(t *testing.T) {
	// a plain record, a pure rename (no path in the record, then old and new), a rename with edits, a binary file.
	in := "3\t1\ta.go\x000\t0\t\x00docs/notes.md\x00docs/policies.md\x002\t1\t\x00old.txt\x00new.txt\x00-\t-\timg.png\x00"
	stats, renames := parseNumstatRenames(in)
	if len(renames) != 2 || renames["docs/policies.md"] != "docs/notes.md" || renames["new.txt"] != "old.txt" {
		t.Fatalf("renames = %v", renames)
	}
	if s := stats["a.go"]; s.Added != 3 || s.Deleted != 1 {
		t.Errorf("a.go = %+v", s)
	}
	if s, ok := stats["docs/policies.md"]; !ok || s.Added != 0 || s.Deleted != 0 {
		t.Errorf("a pure rename must carry 0/0 under its new path: %+v %v", s, ok)
	}
	if s := stats["new.txt"]; s.Added != 2 || s.Deleted != 1 {
		t.Errorf("new.txt = %+v", s)
	}
	if !stats["img.png"].Binary {
		t.Error("binary record lost")
	}
	if _, ok := stats["docs/notes.md"]; ok {
		t.Error("the old path of a rename must not get stats of its own")
	}
	// A truncated rename record must not panic.
	parseNumstatRenames("0\t0\t\x00only-old\x00")
}

func TestPairRenames(t *testing.T) {
	zero := &LineStat{}
	in := func() []Change {
		return []Change{
			{Path: "docs/notes.md", Code: "D ", Staged: true},
			{Path: "docs/policies.md", Code: "A ", Staged: true, Index: zero, Added: 9},
			{Path: "src/a.go", Code: " M"},
		}
	}
	got := pairRenames(in(), map[string]string{"docs/policies.md": "docs/notes.md"})
	if len(got) != 2 || got[0].Path != "docs/policies.md" || got[0].From != "docs/notes.md" || got[0].Code != "R " || !got[0].Staged || got[0].Added != 0 {
		t.Fatalf("paired = %+v", got)
	}
	if got[1].Path != "src/a.go" {
		t.Errorf("the other entry must stay: %+v", got)
	}
	// Edited after staging: the unstaged half stays on the same row ("RM") and its stats add up.
	rows := in()
	rows[1].Code = "AM"
	rows[1].Work = &LineStat{Added: 2, Deleted: 1}
	got = pairRenames(rows, map[string]string{"docs/policies.md": "docs/notes.md"})
	if got[0].Code != "RM" || got[0].Added != 2 || got[0].Deleted != 1 {
		t.Errorf("RM row = %+v", got[0])
	}
	// An unstaged delete next to a staged add is not a staged rename: both stay.
	rows = in()
	rows[0].Code = " D"
	if got = pairRenames(rows, map[string]string{"docs/policies.md": "docs/notes.md"}); len(got) != 3 || got[1].From != "" {
		t.Errorf("worktree delete must not pair: %+v", got)
	}
	// A rename whose other half is not in the status leaves everything alone.
	if got = pairRenames(in(), map[string]string{"nope": "docs/notes.md"}); len(got) != 3 {
		t.Errorf("unknown target must not pair: %+v", got)
	}
}

// A real staged `git mv` is one R entry carrying the old path; a copy-edit that keeps the old file is not.
func TestGitStatusPairsStagedRename(t *testing.T) {
	a := testRepo(t)
	run := func(args ...string) {
		cmd := exec.Command("git", append([]string{"-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@t"}, args...)...)
		cmd.Dir = a.root
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	run("add", "keep.txt")
	run("commit", "-q", "-m", "second")
	run("mv", "keep.txt", "kept.txt")
	byPath := func() map[string]Change {
		m := map[string]Change{}
		for _, c := range a.gitStatus().Changes {
			m[c.Path] = c
		}
		return m
	}
	m := byPath()
	if c, ok := m["kept.txt"]; !ok || c.Code != "R " || c.From != "keep.txt" || !c.Staged || c.Index == nil || c.Index.Added != 0 || c.Index.Deleted != 0 {
		t.Fatalf("rename row = %+v (%v)", c, m)
	}
	if _, ok := m["keep.txt"]; ok {
		t.Error("the old path must not get a row of its own")
	}
	// Editing the renamed file leaves the staged half on the R row and adds an unstaged half to it.
	if err := os.WriteFile(filepath.Join(a.root, "kept.txt"), []byte("one\nedited\nthree\nfour\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	c := byPath()["kept.txt"]
	if c.Code != "RM" || c.Work == nil || c.Work.Added == 0 || c.From != "keep.txt" {
		t.Errorf("edited rename = %+v", c)
	}
	// Unstaging both paths puts the rename back as a delete and an untracked file.
	run("restore", "--staged", "--", "kept.txt", "keep.txt")
	m = byPath()
	if m["keep.txt"].Code != " D" || m["kept.txt"].Code != "??" || m["kept.txt"].From != "" {
		t.Errorf("after unstage: %+v", m)
	}
}
