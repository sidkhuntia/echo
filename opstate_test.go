package main

import "testing"

func TestParseMergeSource(t *testing.T) {
	for in, want := range map[string]string{
		"Merge branch 'fix/rounding' into main\n\n# Conflicts:\n": "fix/rounding",
		"Merge branch 'feature/x'\n":                              "feature/x",
		"Merge remote-tracking branch 'origin/main' into topic\n": "origin/main",
		"Merge tag 'v1.2'\n":                                      "v1.2",
		"Merge commit '9208b4c'":                                  "9208b4c",
		"Something else entirely":                                 "",
		"":                                                        "",
	} {
		if got := parseMergeSource(in); got != want {
			t.Errorf("parseMergeSource(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestBranchOfRef(t *testing.T) {
	if got := branchOfRef("refs/heads/feature/checkout\n"); got != "feature/checkout" {
		t.Errorf("got %q", got)
	}
	if got := branchOfRef("detached HEAD"); got != "" {
		t.Errorf("detached rebase = %q, want empty", got)
	}
}

func TestOperationDetailMerge(t *testing.T) {
	a := cleanRepo(t)
	commitFile(t, a, "c.txt", "base\n", "c")
	gitIn(t, a, "switch", "-q", "-c", "fix/rounding")
	commitFile(t, a, "c.txt", "side\n", "side change")
	gitIn(t, a, "switch", "-q", "main")
	commitFile(t, a, "c.txt", "main\n", "main change")
	actFails(t, a, map[string]any{"action": "merge", "from": "fix/rounding"})
	st := a.gitStatus()
	if st.Operation != "merge" || st.OpDetail == nil || st.OpDetail.Source != "fix/rounding" {
		t.Fatalf("operation = %q, detail = %+v", st.Operation, st.OpDetail)
	}
	act(t, a, map[string]any{"action": "merge:abort"})
	if st := a.gitStatus(); st.OpDetail != nil {
		t.Errorf("detail after abort = %+v", st.OpDetail)
	}
}

func TestOperationDetailRebase(t *testing.T) {
	a := cleanRepo(t)
	commitFile(t, a, "r.txt", "base\n", "base")
	gitIn(t, a, "switch", "-q", "-c", "feature/checkout")
	commitFile(t, a, "r.txt", "topic\n", "topic change")
	gitIn(t, a, "switch", "-q", "main")
	commitFile(t, a, "r.txt", "main\n", "main change")
	gitIn(t, a, "switch", "-q", "feature/checkout")
	actFails(t, a, map[string]any{"action": "rebase", "from": "main"})
	st := a.gitStatus()
	d := st.OpDetail
	if st.Operation != "rebase" || d == nil {
		t.Fatalf("operation = %q, detail = %+v", st.Operation, d)
	}
	if d.Source != "feature/checkout" || d.Onto != "main" || d.Step != 1 || d.Total != 1 {
		t.Errorf("detail = %+v", d)
	}
}

func TestOperationDetailCherryPick(t *testing.T) {
	a := cleanRepo(t)
	commitFile(t, a, "p.txt", "base\n", "p")
	gitIn(t, a, "switch", "-q", "-c", "other")
	pick := commitFile(t, a, "p.txt", "other\n", "other edit")
	gitIn(t, a, "switch", "-q", "main")
	commitFile(t, a, "p.txt", "main\n", "main edit")
	actFails(t, a, map[string]any{"action": "cherry-pick", "from": pick})
	d := a.gitStatus().OpDetail
	if d == nil || d.Subject != "other edit" || d.Source == "" {
		t.Errorf("detail = %+v", d)
	}
}
