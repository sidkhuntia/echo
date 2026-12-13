package main

import (
	"context"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// untrackedDiffSerial is the original one-process-at-a-time implementation. It is the oracle the pool must
// match byte for byte, and the baseline the benchmark compares against.
func (a *App) untrackedDiffSerial(only string) string {
	lsArgs := []string{"ls-files", "--others", "--exclude-standard", "-z"}
	if only != "" {
		lsArgs = append(lsArgs, "--", only)
	}
	out, err := a.git(lsArgs...)
	if err != nil {
		return ""
	}
	var b strings.Builder
	for _, rel := range strings.Split(out, "\x00") {
		if rel == "" {
			continue
		}
		path, err := a.safePath(rel)
		if err != nil {
			continue
		}
		info, err := os.Stat(path)
		if err != nil || info.IsDir() {
			continue
		}
		if info.Size() > maxUntrackedDiff {
			fmt.Fprintf(&b, "diff --git a/%s b/%s\nnew file mode 100644\necho: %d bytes, too large to diff\n", rel, rel, info.Size())
			continue
		}
		d, _ := a.git(append(funcnameArgs(), "diff", "--no-index", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "--", "/dev/null", rel)...)
		b.WriteString(d)
	}
	return b.String()
}

// untrackedRepo is a clean repository holding n small untracked files spread over a few folders.
func untrackedRepo(tb testing.TB, n int) *App {
	tb.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		tb.Skip("git not installed")
	}
	dir := tb.TempDir()
	run := func(args ...string) {
		cmd := exec.Command("git", append([]string{"-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@t"}, args...)...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			tb.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	run("init", "-q", "-b", "main")
	if err := os.WriteFile(filepath.Join(dir, "seed.txt"), []byte("seed\n"), 0o644); err != nil {
		tb.Fatal(err)
	}
	run("add", ".")
	run("commit", "-q", "-m", "init")
	for i := range n {
		sub := filepath.Join(dir, "d"+strconv.Itoa(i%7))
		if err := os.MkdirAll(sub, 0o755); err != nil {
			tb.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(sub, fmt.Sprintf("f%04d.txt", i)), []byte(fmt.Sprintf("line %d\n", i)), 0o644); err != nil {
			tb.Fatal(err)
		}
	}
	return newApp(dir, 6031)
}

func withWorkers(t *testing.T, n int) {
	t.Helper()
	old := untrackedWorkers
	untrackedWorkers = n
	t.Cleanup(func() { untrackedWorkers = old })
}

// The pool must return exactly what the serial loop did, for text, binary, empty, oversized and oddly named
// files, symlinks, executables and ignored files, whatever the worker count.
func TestUntrackedDiffMatchesSerial(t *testing.T) {
	a := untrackedRepo(t, 40)
	write := func(name string, data []byte, mode os.FileMode) {
		t.Helper()
		p := filepath.Join(a.root, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, data, mode); err != nil {
			t.Fatal(err)
		}
	}
	write("bin.dat", []byte("a\x00b\x00\x01\x02"), 0o644)
	write("empty.txt", nil, 0o644)
	write("big.txt", []byte(strings.Repeat("x", maxUntrackedDiff+1)), 0o644)
	write("exact.txt", []byte(strings.Repeat("y", maxUntrackedDiff)), 0o644)
	write("run.sh", []byte("#!/bin/sh\n"), 0o755)
	write("sp ace/[id].tsx", []byte("a\n"), 0o644)
	write("-dash.txt", []byte("dash\n"), 0o644)
	write("ünï/日本語.txt", []byte("utf8\n"), 0o644)
	write("nonl.txt", []byte("no newline"), 0o644)
	write("crlf.txt", []byte("a\r\nb\r\n"), 0o644)
	write(".gitignore", []byte("ignored.txt\n"), 0o644)
	write("ignored.txt", []byte("never\n"), 0o644)
	if err := os.Symlink("seed.txt", filepath.Join(a.root, "link-file")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("d1", filepath.Join(a.root, "link-dir")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("missing", filepath.Join(a.root, "link-dangling")); err != nil {
		t.Fatal(err)
	}

	for _, only := range []string{"", "d3", "-dash.txt"} {
		want := a.untrackedDiffSerial(only)
		if only == "" {
			for _, must := range []string{"Binary files /dev/null and b/bin.dat", "too large to diff", "b/exact.txt", "new file mode 100755", "[id].tsx", "日本語.txt", "No newline at end of file", "link-file"} {
				if !strings.Contains(want, must) {
					t.Errorf("oracle output lacks %q; fixture is not exercising it", must)
				}
			}
			if strings.Contains(want, "b/ignored.txt") {
				t.Error("ignored file leaked into the diff")
			}
		}
		for _, workers := range []int{1, 2, 3, 8, 64} {
			withWorkers(t, workers)
			if got := a.untrackedDiff(context.Background(), only); got != want {
				t.Fatalf("path=%q workers=%d: output differs from serial\n got %d bytes, want %d bytes", only, workers, len(got), len(want))
			}
		}
	}
}

func TestUntrackedDiffNoFiles(t *testing.T) {
	a := untrackedRepo(t, 0)
	if got := a.untrackedDiff(context.Background(), ""); got != "" {
		t.Errorf("clean repo produced %q", got)
	}
}

// Files appear in `git ls-files` order, not completion order, even when workers finish out of order.
func TestUntrackedDiffKeepsOrder(t *testing.T) {
	a := untrackedRepo(t, 60)
	// Make early files slow so later ones finish first.
	shim := gitShim(t, `case "$*" in *f000[0-3].txt*) sleep 0.15;; esac`)
	t.Setenv("PATH", shim+string(os.PathListSeparator)+os.Getenv("PATH"))
	withWorkers(t, 8)
	got := a.untrackedDiff(context.Background(), "")
	var names []string
	for line := range strings.SplitSeq(got, "\n") {
		if strings.HasPrefix(line, "diff --git a/") {
			names = append(names, strings.Fields(line)[2])
		}
	}
	if len(names) != 60 || !slices.IsSorted(names) {
		t.Fatalf("got %d diffs, sorted=%v", len(names), slices.IsSorted(names))
	}
	if want := a.untrackedDiffSerial(""); got != want {
		t.Error("slow early files changed the output versus serial")
	}
}

// gitShim writes a `git` wrapper that runs hook with the arguments for `diff --no-index` calls, then execs
// the real git. It returns the directory to prepend to PATH.
func gitShim(t *testing.T, hook string) string {
	t.Helper()
	real, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git not installed")
	}
	dir := t.TempDir()
	script := "#!/bin/sh\ncase \" $* \" in *\" --no-index \"*)\n" + hook + "\n;; esac\nexec '" + real + "' \"$@\"\n"
	if err := os.WriteFile(filepath.Join(dir, "git"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

// No more than untrackedWorkers diff processes run at once, and a pool above one does overlap them.
func TestUntrackedDiffBoundsConcurrency(t *testing.T) {
	a := untrackedRepo(t, 24)
	state := t.TempDir()
	running, peak := filepath.Join(state, "running"), filepath.Join(state, "peak.log")
	if err := os.Mkdir(running, 0o755); err != nil {
		t.Fatal(err)
	}
	hook := fmt.Sprintf(`me=$(mktemp -d '%s/p.XXXXXX'); ls '%s' | wc -l >> '%s'; sleep 0.05; rmdir "$me"`, running, running, peak)
	t.Setenv("PATH", gitShim(t, hook)+string(os.PathListSeparator)+os.Getenv("PATH"))
	for _, workers := range []int{1, 4} {
		withWorkers(t, workers)
		os.Remove(peak)
		if got := a.untrackedDiff(context.Background(), ""); strings.Count(got, "diff --git") != 24 {
			t.Fatalf("workers=%d: wrong output", workers)
		}
		b, err := os.ReadFile(peak)
		if err != nil {
			t.Fatal(err)
		}
		for f := range strings.FieldsSeq(string(b)) {
			if n, _ := strconv.Atoi(f); n > workers {
				t.Fatalf("workers=%d but %d processes ran at once", workers, n)
			}
		}
	}
	// Overlap: with 4 workers and 48 slow jobs somebody must have seen a neighbour.
	withWorkers(t, 4)
	os.Remove(peak)
	a.untrackedDiff(context.Background(), "")
	b, _ := os.ReadFile(peak)
	seen := 0
	for f := range strings.FieldsSeq(string(b)) {
		n, _ := strconv.Atoi(f)
		seen = max(seen, n)
	}
	if seen < 2 {
		t.Errorf("never ran concurrently (peak %d)", seen)
	}
}

// Cancelling mid-run stops promptly, returns nothing rather than a partial diff, and leaves no goroutines
// or git processes behind.
func TestUntrackedDiffCancel(t *testing.T) {
	a := untrackedRepo(t, 200)
	t.Setenv("PATH", gitShim(t, "exec sleep 0.3")+string(os.PathListSeparator)+os.Getenv("PATH"))
	withWorkers(t, 4)
	before := runtime.NumGoroutine()

	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(100*time.Millisecond, cancel)
	start := time.Now()
	got := a.untrackedDiff(ctx, "")
	elapsed := time.Since(start)
	if got != "" {
		t.Errorf("cancelled run returned %d bytes", len(got))
	}
	// Uncancelled this takes about 200*0.3/4 = 15 s.
	if elapsed > 2*time.Second {
		t.Errorf("cancel took %v", elapsed)
	}
	deadline := time.Now().Add(2 * time.Second)
	for runtime.NumGoroutine() > before && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := runtime.NumGoroutine(); n > before {
		t.Errorf("goroutines leaked: %d before, %d after", before, n)
	}
	if out, _ := exec.Command("pgrep", "-f", "sleep 0.3").Output(); strings.TrimSpace(string(out)) != "" {
		// Another test run could own these, so only report, do not fail.
		t.Logf("sleep processes still present: %s", strings.Fields(string(out)))
	}

	// Already cancelled: no work at all.
	done, stop := context.WithCancel(context.Background())
	stop()
	if got := a.untrackedDiff(done, ""); got != "" {
		t.Errorf("pre-cancelled run returned %d bytes", len(got))
	}
}

// A request the browser abandoned writes nothing and ends quickly.
func TestHandleDiffCancelledRequest(t *testing.T) {
	a := untrackedRepo(t, 100)
	t.Setenv("PATH", gitShim(t, "exec sleep 0.3")+string(os.PathListSeparator)+os.Getenv("PATH"))
	r := httptest.NewRequest("GET", "/api/diff?scope=head", nil)
	r.Host = "127.0.0.1:" + strconv.Itoa(a.port)
	ctx, cancel := context.WithCancel(r.Context())
	time.AfterFunc(100*time.Millisecond, cancel)
	w := httptest.NewRecorder()
	start := time.Now()
	a.routes().ServeHTTP(w, r.WithContext(ctx))
	if time.Since(start) > 2*time.Second {
		t.Errorf("handler kept working after cancel: %v", time.Since(start))
	}
	if w.Body.Len() != 0 {
		t.Errorf("wrote a body for a cancelled request: %q", w.Body.String()[:min(80, w.Body.Len())])
	}
}

func BenchmarkUntrackedDiff(b *testing.B) {
	for _, n := range []int{1, 20, 100, 500} {
		a := untrackedRepo(b, n)
		want := a.untrackedDiffSerial("")
		b.Run(fmt.Sprintf("files=%d/serial", n), func(b *testing.B) {
			for b.Loop() {
				a.untrackedDiffSerial("")
			}
		})
		for _, workers := range []int{1, 2, 4, 8, 16} {
			b.Run(fmt.Sprintf("files=%d/workers=%d", n, workers), func(b *testing.B) {
				old := untrackedWorkers
				untrackedWorkers = workers
				defer func() { untrackedWorkers = old }()
				for b.Loop() {
					if got := a.untrackedDiff(context.Background(), ""); len(got) != len(want) {
						b.Fatalf("len %d, want %d", len(got), len(want))
					}
				}
			})
		}
	}
}
