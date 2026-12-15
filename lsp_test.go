package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestAbsoluteTokens(t *testing.T) {
	// Two tokens on line 1 (chars 4 and 10), then one on line 3 at char 2.
	got := absoluteTokens([]uint32{1, 4, 3, 0, 0, 0, 6, 2, 1, 0, 2, 2, 5, 3, 1})
	want := []uint32{1, 4, 3, 0, 0, 1, 10, 2, 1, 0, 3, 2, 5, 3, 1}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("absoluteTokens = %v, want %v", got, want)
	}
}

func TestReadFrameRejectsOversized(t *testing.T) {
	r := bufio.NewReader(strings.NewReader("Content-Length: 999999999\r\n\r\n{}"))
	if _, err := readFrame(r); err == nil {
		t.Error("an oversized Content-Length must be rejected, not allocated")
	}
	r = bufio.NewReader(strings.NewReader(strings.Repeat("X", 2<<20)))
	if _, err := readFrame(r); err == nil {
		t.Error("an unterminated oversized header must be rejected")
	}
}

func TestReadFrame(t *testing.T) {
	r := bufio.NewReader(strings.NewReader("Content-Length: 7\r\nContent-Type: x\r\n\r\n{\"a\":1}Content-Length: 2\r\n\r\n{}"))
	for _, want := range []string{`{"a":1}`, `{}`} {
		got, err := readFrame(r)
		if err != nil || string(got) != want {
			t.Fatalf("readFrame = %q, %v; want %q", got, err, want)
		}
	}
}

func TestServersFor(t *testing.T) {
	if s := serversFor("a/b/main.GO"); len(s) != 1 || s[0].ID != "gopls" {
		t.Errorf("serversFor(.GO) = %v", s)
	}
	if s := serversFor("a.py"); len(s) != 2 || s[0].ID != "basedpyright" {
		t.Errorf("serversFor(.py) = %v", s)
	}
	if s := serversFor("notes.txt"); len(s) != 0 {
		t.Errorf("serversFor(.txt) = %v", s)
	}
}

func TestLSPWithoutServer(t *testing.T) {
	a := testRepo(t)
	for _, route := range []string{"/api/lsp/tokens", "/api/lsp/definition"} {
		w := request(a, "POST", route, `{"path":"keep.txt","content":"x"}`)
		var res LSPResult
		if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil || res.Status != "none" {
			t.Fatalf("%s for .txt = %s", route, w.Body)
		}
		w = request(a, "POST", route, `{"path":"../x.go","content":"x"}`)
		if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil || res.Status != "error" {
			t.Errorf("%s with an escaping path = %d %s", route, w.Code, w.Body)
		}
		if w := request(a, "GET", route, ""); w.Code != 405 {
			t.Errorf("GET %s = %d", route, w.Code)
		}
	}
}

func TestLSPLocations(t *testing.T) {
	a := testRepo(t)
	in := fileURI(filepath.Join(a.root, "pkg", "a.go"))
	out := fileURI("/usr/local/go/src/fmt/print.go")
	cases := map[string]struct {
		raw  string
		want []LSPLocation
	}{
		"null":     {`null`, []LSPLocation{}},
		"one":      {`{"uri":"` + in + `","range":{"start":{"line":3,"character":5},"end":{"line":3,"character":9}}}`, []LSPLocation{{Path: "pkg/a.go", Line: 3, Character: 5}}},
		"many":     {`[{"uri":"` + in + `","range":{"start":{"line":1,"character":2}}},{"uri":"` + out + `","range":{"start":{"line":7,"character":0}}}]`, []LSPLocation{{Path: "pkg/a.go", Line: 1, Character: 2}, {External: "/usr/local/go/src/fmt/print.go", Line: 7}}},
		"links":    {`[{"targetUri":"` + in + `","targetRange":{"start":{"line":0,"character":0}},"targetSelectionRange":{"start":{"line":9,"character":4}}}]`, []LSPLocation{{Path: "pkg/a.go", Line: 9, Character: 4}}},
		"not file": {`[{"uri":"jar:file:///x.jar!/A.class","range":{"start":{"line":0,"character":0}}}]`, []LSPLocation{}},
	}
	for name, c := range cases {
		if got := a.lspLocations(json.RawMessage(c.raw)); !reflect.DeepEqual(got, c.want) && !(len(got) == 0 && len(c.want) == 0) {
			t.Errorf("%s: got %+v, want %+v", name, got, c.want)
		}
	}
	if _, ok := a.relInRepo(filepath.Join(a.root, "..", "elsewhere.go")); ok {
		t.Error("a path outside the repository counted as inside")
	}
}

// TestHelperLSP is a tiny language server for the tests below: this test binary, started with
// ECHO_FAKE_LSP set. Before it answers initialize it makes a request of its own, which a client
// that does not reply would leave it stuck on, as real servers do.
func TestHelperLSP(t *testing.T) {
	if os.Getenv("ECHO_FAKE_LSP") == "" {
		t.Skip("helper process")
	}
	r, w := bufio.NewReader(os.Stdin), bufio.NewWriter(os.Stdout)
	send := func(v any) {
		b, _ := json.Marshal(v)
		w.WriteString("Content-Length: " + strconv.Itoa(len(b)) + "\r\n\r\n")
		w.Write(b)
		w.Flush()
	}
	var initID *json.RawMessage
	for {
		body, err := readFrame(r)
		if err != nil {
			os.Exit(0)
		}
		var m lspMessage
		_ = json.Unmarshal(body, &m)
		switch {
		case m.Method == "initialize":
			initID = m.ID
			send(map[string]any{"jsonrpc": "2.0", "id": 900, "method": "client/registerCapability", "params": map[string]any{}})
		case m.Method == "" && m.ID != nil && string(*m.ID) == "900" && initID != nil:
			send(map[string]any{"jsonrpc": "2.0", "id": initID, "result": map[string]any{"capabilities": map[string]any{
				"semanticTokensProvider": map[string]any{"legend": map[string]any{"tokenTypes": []string{"zzz", "function"}, "tokenModifiers": []string{}}, "full": true},
			}}})
		case m.Method == "textDocument/definition":
			send(map[string]any{"jsonrpc": "2.0", "id": m.ID, "result": []map[string]any{{"uri": "file://" + os.Getenv("ECHO_FAKE_ROOT") + "/b.go", "range": map[string]any{"start": map[string]int{"line": 2, "character": 5}}}}})
		case m.Method == "textDocument/semanticTokens/full":
			send(map[string]any{"jsonrpc": "2.0", "id": m.ID, "result": map[string]any{"data": []int{0, 5, 3, 1, 0}}})
		case m.Method == "shutdown":
			send(map[string]any{"jsonrpc": "2.0", "id": m.ID, "result": nil})
		case m.Method == "exit":
			os.Exit(0)
		}
	}
}

func fakeServer(t *testing.T, root string) lspServer {
	t.Setenv("ECHO_FAKE_LSP", "1")
	t.Setenv("ECHO_FAKE_ROOT", root)
	return lspServer{ID: "fake", Cmd: []string{os.Args[0], "-test.run=^TestHelperLSP$"}, Langs: map[string]string{".go": "go"}}
}

func TestLSPClientAgainstFakeServer(t *testing.T) {
	a := testRepo(t)
	m := newLSPManager(a.root)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	c, err := m.client(ctx, fakeServer(t, a.root))
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	if !c.tokens || !reflect.DeepEqual(c.legend, []string{"zzz", "function"}) {
		t.Fatalf("legend = %v tokens=%v: the server's own legend must be read", c.legend, c.tokens)
	}
	uri := fileURI(filepath.Join(a.root, "a.go"))
	if err := c.sync(uri, "go", "package a\n"); err != nil {
		t.Fatal(err)
	}
	toks, err := c.semanticTokens(ctx, uri)
	if err != nil || !reflect.DeepEqual(toks, []uint32{0, 5, 3, 1, 0}) {
		t.Fatalf("tokens = %v, %v", toks, err)
	}
	raw, err := c.call(ctx, "textDocument/definition", map[string]any{"textDocument": map[string]string{"uri": uri}, "position": map[string]int{"line": 0, "character": 0}})
	if err != nil {
		t.Fatal(err)
	}
	if locs := a.lspLocations(raw); len(locs) != 1 || locs[0].Path != "b.go" || locs[0].Line != 2 || locs[0].Character != 5 {
		t.Errorf("definition = %+v", locs)
	}
	// Syncing another document closes the first, so the server never keeps a stale copy of a
	// file the editor has left.
	if err := c.sync(fileURI(filepath.Join(a.root, "c.go")), "go", "package c\n"); err != nil {
		t.Fatal(err)
	}
	if _, held := c.docs[uri]; held || len(c.docs) != 1 {
		t.Errorf("docs after switching file = %v", c.docs)
	}
	m.stopAll()
	select {
	case <-c.dead:
	case <-time.After(5 * time.Second):
		t.Fatal("the server was still running after stopAll")
	}
	if _, err := m.client(ctx, fakeServer(t, a.root)); err == nil {
		t.Error("a stopped manager started a server")
	}
}

func TestGoplsDefinition(t *testing.T) {
	if _, ok := lookPath("gopls"); !ok {
		t.Skip("gopls not installed")
	}
	a := testRepo(t)
	os.WriteFile(filepath.Join(a.root, "go.mod"), []byte("module x\n\ngo 1.21\n"), 0o644)
	src := "package main\n\nfunc helper() int { return 1 }\n\nfunc main() {\n\t_ = helper()\n}\n"
	os.WriteFile(filepath.Join(a.root, "main.go"), []byte(src), 0o644)
	t.Cleanup(a.lsp.stopAll)
	body, _ := json.Marshal(lspRequest{Path: "main.go", Content: src, Line: 5, Character: 8})
	var res LSPResult
	deadline := time.Now().Add(60 * time.Second)
	for {
		w := request(a, "POST", "/api/lsp/definition", string(body))
		if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
			t.Fatal(err)
		}
		if res.Status == "ok" && len(res.Locations) > 0 || time.Now().After(deadline) {
			break
		}
		time.Sleep(time.Second)
	}
	if res.Status != "ok" || len(res.Locations) != 1 || res.Locations[0].Path != "main.go" || res.Locations[0].Line != 2 || res.Locations[0].Character != 5 {
		t.Fatalf("gopls definition = %+v", res)
	}
	body, _ = json.Marshal(lspRequest{Path: "main.go", Content: src})
	w := request(a, "POST", "/api/lsp/tokens", string(body))
	res = LSPResult{}
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil || res.Status != "ok" || len(res.Tokens) == 0 || len(res.Tokens)%5 != 0 {
		t.Fatalf("gopls tokens = %s", w.Body)
	}
	if res.Legend[res.Tokens[3]] != "keyword" {
		t.Errorf("first token is %q, want the package keyword", res.Legend[res.Tokens[3]])
	}
}

// An agent edits files behind the editor's back. A definition in a file echo never opened must
// follow the file on disk, not what the server read when it started.
func TestGoplsSeesDiskEdits(t *testing.T) {
	if _, ok := lookPath("gopls"); !ok {
		t.Skip("gopls not installed")
	}
	a := testRepo(t)
	os.WriteFile(filepath.Join(a.root, "go.mod"), []byte("module x\n\ngo 1.21\n"), 0o644)
	helper := "package main\n\nfunc helper() int { return 1 }\n"
	os.WriteFile(filepath.Join(a.root, "helper.go"), []byte(helper), 0o644)
	src := "package main\n\nfunc main() {\n\t_ = helper()\n}\n"
	os.WriteFile(filepath.Join(a.root, "main.go"), []byte(src), 0o644)
	t.Cleanup(a.lsp.stopAll)
	ask := func() LSPResult {
		body, _ := json.Marshal(lspRequest{Path: "main.go", Content: src, Line: 3, Character: 7})
		var res LSPResult
		deadline := time.Now().Add(60 * time.Second)
		for {
			json.Unmarshal(request(a, "POST", "/api/lsp/definition", string(body)).Body.Bytes(), &res)
			if res.Status == "ok" && len(res.Locations) > 0 || time.Now().After(deadline) {
				return res
			}
			time.Sleep(time.Second)
		}
	}
	if res := ask(); len(res.Locations) != 1 || res.Locations[0].Line != 2 {
		t.Fatalf("before the edit: %+v", res)
	}
	os.WriteFile(filepath.Join(a.root, "helper.go"), []byte("package main\n\n// moved down\n// by an agent\n\nfunc helper() int { return 1 }\n"), 0o644)
	var line = -1
	for i := 0; i < 10 && line != 5; i++ {
		if res := ask(); len(res.Locations) == 1 {
			line = res.Locations[0].Line
		}
		if line != 5 {
			time.Sleep(500 * time.Millisecond)
		}
	}
	if line != 5 {
		t.Errorf("after the edit the definition is on line %d, want 5: the server did not see the file change", line)
	}
}

func TestJavaHomeEnv(t *testing.T) {
	dir := t.TempDir()
	jdk := func(name, version string) string {
		home := filepath.Join(dir, name)
		os.MkdirAll(home, 0o755)
		os.WriteFile(filepath.Join(home, "release"), []byte("IMPLEMENTOR=\"x\"\nJAVA_VERSION=\""+version+"\"\n"), 0o644)
		return home
	}
	if got := javaMajor(jdk("17", "17.0.18")); got != 17 {
		t.Errorf("javaMajor(17) = %d", got)
	}
	if got := javaMajor(jdk("8", "1.8.0_392")); got != 8 {
		t.Errorf("javaMajor(8) = %d", got)
	}
	if got := javaMajor(jdk("bad", "")); got != 0 {
		t.Errorf("javaMajor(empty) = %d", got)
	}
	t.Setenv("JAVA_HOME", jdk("21", "21.0.1"))
	if env := javaHomeEnv(21); env != nil {
		t.Errorf("a new enough JAVA_HOME was replaced: %v", env)
	}
	t.Setenv("JAVA_HOME", filepath.Join(dir, "17"))
	env := javaHomeEnv(21)
	if _, err := os.Stat("/usr/libexec/java_home"); err == nil && len(env) == 1 && javaMajor(strings.TrimPrefix(env[0], "JAVA_HOME=")) < 21 {
		t.Errorf("javaHomeEnv picked an old JDK: %v", env)
	}
	if got := lspEnv("JAVA_HOME=/x"); strings.Count(strings.Join(got, "\n"), "JAVA_HOME=") != 1 {
		t.Errorf("lspEnv kept the inherited JAVA_HOME: %v", got)
	}
}

// withCatalog swaps the server catalog for a test, so what is installed on the machine running the
// tests cannot change the answer.
func withCatalog(t *testing.T, servers ...lspServer) {
	t.Helper()
	old := lspServers
	lspServers = servers
	t.Cleanup(func() { lspServers = old })
}

func lspStatusVia(t *testing.T, a *App, method, body string) LSPStatus {
	t.Helper()
	r := httptest.NewRequest(method, "/api/lsp/servers", strings.NewReader(body))
	w := httptest.NewRecorder()
	a.handleLSPServers(w, r)
	if w.Code != 200 {
		t.Fatalf("%s /api/lsp/servers = %d %s", method, w.Code, w.Body)
	}
	var st LSPStatus
	if err := json.Unmarshal(w.Body.Bytes(), &st); err != nil {
		t.Fatalf("bad status JSON: %v\n%s", err, w.Body)
	}
	return st
}

func serverInfo(t *testing.T, st LSPStatus, id string) LSPServerInfo {
	t.Helper()
	for _, s := range st.Servers {
		if s.ID == id {
			return s
		}
	}
	t.Fatalf("no %q in %+v", id, st.Servers)
	return LSPServerInfo{}
}

func TestLSPSetupReportsMissing(t *testing.T) {
	a := testRepo(t)
	withCatalog(t, lspServer{ID: "gopls", Title: "gopls", Group: "Go", Cmd: []string{"echo-no-such-gopls"}, Langs: map[string]string{".go": "go"}})
	st := lspStatusVia(t, a, "GET", "")
	s := serverInfo(t, st, "gopls")
	if s.State != "missing" || s.Path != "" || s.Active || len(s.Install) == 0 {
		t.Errorf("missing server = %+v", s)
	}
	if !reflect.DeepEqual(s.Extensions, []string{".go"}) || s.Group != "Go" || s.Command != "echo-no-such-gopls" {
		t.Errorf("missing server lost its description: %+v", s)
	}
	if len(st.Searched) == 0 || st.Platform == "" {
		t.Errorf("status = %+v", st)
	}
	if len(a.lsp.entries) != 0 {
		t.Error("reading the status started a server")
	}
	// A recheck of a server that is still absent starts nothing and says so.
	st = lspStatusVia(t, a, "POST", `{"id":"gopls"}`)
	if s := serverInfo(t, st, "gopls"); s.State != "missing" || len(a.lsp.entries) != 0 {
		t.Errorf("recheck of a missing server = %+v, %d entries", s, len(a.lsp.entries))
	}
}

func TestLSPSetupFakeServerLifecycle(t *testing.T) {
	a := testRepo(t)
	fake := fakeServer(t, a.root)
	fake.Title, fake.Group = "fake", "Go"
	withCatalog(t, fake)
	t.Cleanup(a.lsp.stopAll)

	s := serverInfo(t, lspStatusVia(t, a, "GET", ""), "fake")
	if s.State != "ready" || !s.Active || s.Path == "" || len(s.Install) != 0 {
		t.Errorf("installed server before use = %+v", s)
	}
	if len(a.lsp.entries) != 0 {
		t.Fatal("reading the status started a server")
	}
	// Recheck starts it, so the page learns the outcome without a file asking first.
	s = serverInfo(t, lspStatusVia(t, a, "POST", `{"id":"fake"}`), "fake")
	if s.State != "running" || !s.Colors {
		t.Errorf("after recheck = %+v", s)
	}
	first := a.lsp.entries["fake"].c
	// Rechecking a running server restarts it and stops the old process.
	s = serverInfo(t, lspStatusVia(t, a, "POST", `{"id":"fake"}`), "fake")
	if s.State != "running" || a.lsp.entries["fake"].c == first {
		t.Errorf("restart = %+v", s)
	}
	select {
	case <-first.dead:
	case <-time.After(5 * time.Second):
		t.Error("the old server was still running after a recheck")
	}
	// A server that dies is reported, with a reason.
	a.lsp.entries["fake"].c.kill()
	<-a.lsp.entries["fake"].c.dead
	if s := serverInfo(t, lspStatusVia(t, a, "GET", ""), "fake"); s.State != "failed" || s.Message == "" {
		t.Errorf("after the server died = %+v", s)
	}
}

func TestLSPSetupFailedStartAndRetry(t *testing.T) {
	a := testRepo(t)
	script := filepath.Join(t.TempDir(), "badls")
	if err := os.WriteFile(script, []byte("#!/bin/sh\necho 'boom: it broke' >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	withCatalog(t, lspServer{ID: "bad", Title: "bad", Group: "Go", Cmd: []string{script}, Langs: map[string]string{".go": "go"}})
	t.Cleanup(a.lsp.stopAll)

	s := serverInfo(t, lspStatusVia(t, a, "POST", `{"id":"bad"}`), "bad")
	if s.State != "failed" || !strings.Contains(s.Message, "boom: it broke") {
		t.Fatalf("a server that exits at start = %+v", s)
	}
	if s := serverInfo(t, lspStatusVia(t, a, "GET", ""), "bad"); s.State != "failed" {
		t.Errorf("the failure was not remembered: %+v", s)
	}
	// Fix the install: the next recheck retries at once instead of waiting out lspRetry.
	fake := fakeServer(t, a.root)
	if err := os.WriteFile(script, []byte("#!/bin/sh\nexec '"+fake.Cmd[0]+"' '"+fake.Cmd[1]+"'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if s := serverInfo(t, lspStatusVia(t, a, "POST", `{"id":"bad"}`), "bad"); s.State != "running" {
		t.Errorf("after fixing it, recheck = %+v", s)
	}
}

func TestLSPServersRequests(t *testing.T) {
	a := testRepo(t)
	for _, c := range []struct {
		method, body string
		want         int
	}{{"PUT", "", 405}, {"DELETE", "", 405}, {"POST", `{"id":"nope"}`, 404}, {"POST", `not json`, 400}} {
		w := httptest.NewRecorder()
		a.handleLSPServers(w, httptest.NewRequest(c.method, "/api/lsp/servers", strings.NewReader(c.body)))
		if w.Code != c.want {
			t.Errorf("%s %q = %d, want %d", c.method, c.body, w.Code, c.want)
		}
	}
}

func TestLSPInstallOptions(t *testing.T) {
	dir := t.TempDir()
	fakeTool := filepath.Join(dir, "npm")
	if err := os.WriteFile(fakeTool, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	for _, goos := range []string{"darwin", "linux"} {
		for _, s := range lspServers {
			opts := installOptions(s.ID, goos)
			if len(opts) == 0 {
				t.Errorf("%s on %s has no install instructions", s.ID, goos)
			}
			seenMissing := false
			for _, o := range opts {
				if o.Command == "" && o.Note == "" {
					t.Errorf("%s on %s: %+v says nothing", s.ID, goos, o)
				}
				if o.Needs != "" && o.Command == "" {
					t.Errorf("%s on %s: %+v needs a tool but has no command", s.ID, goos, o)
				}
				if !o.Found {
					seenMissing = true
				} else if seenMissing {
					t.Errorf("%s on %s: an option whose tool is installed comes after one whose is not: %+v", s.ID, goos, opts)
				}
			}
		}
	}
	opts := installOptions("typescript", "linux")
	if len(opts) != 1 || opts[0].Needs != "npm" || !opts[0].Found || !strings.HasPrefix(opts[0].Command, "npm install -g ") {
		t.Errorf("typescript on linux = %+v", opts)
	}
	// Homebrew is listed first on macOS, but a machine without it should be pointed at npm first.
	got := installOptions("typescript", "darwin")
	if _, haveBrew := lookPath("brew"); len(got) != 2 || (!haveBrew && got[0].Needs != "npm") {
		t.Errorf("typescript on darwin = %+v", got)
	}
	if got := installOptions("unknown", "darwin"); len(got) != 0 {
		t.Errorf("unknown server = %+v", got)
	}
}

func TestLSPFailureHint(t *testing.T) {
	cases := []struct{ id, msg, want string }{
		{"rust-analyzer", "rust-analyzer did not start: error: Unknown binary 'rust-analyzer' in official toolchain", "component"},
		{"jdtls", "jdtls did not start: jdtls requires at least Java 21", "Java 21"},
		{"clangd", "clangd did not start: exit status 1", ""},
	}
	for _, c := range cases {
		if got := failureHint(c.id, c.msg); (c.want == "") != (got == "") || !strings.Contains(got, c.want) {
			t.Errorf("failureHint(%s, %q) = %q, want it to mention %q", c.id, c.msg, got, c.want)
		}
	}
}

func TestJavaProblem(t *testing.T) {
	jdk := func(version string) string {
		home := t.TempDir()
		os.WriteFile(filepath.Join(home, "release"), []byte("JAVA_VERSION=\""+version+"\"\n"), 0o644)
		return home
	}
	t.Setenv("JAVA_HOME", "")
	if p := javaProblem(21); p != "" {
		t.Errorf("no JAVA_HOME: %q", p)
	}
	t.Setenv("JAVA_HOME", jdk("21.0.1"))
	if p := javaProblem(21); p != "" {
		t.Errorf("Java 21: %q", p)
	}
	t.Setenv("JAVA_HOME", t.TempDir())
	if p := javaProblem(21); p != "" {
		t.Errorf("an unreadable JDK is not a known problem: %q", p)
	}
	t.Setenv("JAVA_HOME", jdk("17.0.2"))
	// A newer JDK elsewhere on the machine is what jdtls is started with, so then there is no problem.
	p := javaProblem(21)
	if newer := javaHomeEnv(21); (len(newer) == 0) != (p != "") || (p != "" && !strings.Contains(p, "Java 17")) {
		t.Errorf("Java 17 with newer = %v: %q", newer, p)
	}
}

func TestSearchedDirs(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("GOPATH", "")
	t.Setenv("PATH", "/usr/bin"+string(os.PathListSeparator)+"/usr/bin")
	dirs := searchedDirs()
	seen := map[string]bool{}
	for _, d := range dirs {
		if seen[d] {
			t.Errorf("%s listed twice in %v", d, dirs)
		}
		seen[d] = true
		if strings.HasPrefix(d, home) {
			t.Errorf("%s names the home folder in full", d)
		}
	}
	for _, want := range []string{"~/go/bin", "~/.cargo/bin", "~/.local/bin", "/opt/homebrew/opt/llvm/bin"} {
		if !seen[want] {
			t.Errorf("%s is not searched: %v", want, dirs)
		}
	}
}

func TestLSPManagerCloseDeregisters(t *testing.T) {
	m := newLSPManager(t.TempDir())
	lspManagersMu.Lock()
	registered := false
	for _, x := range lspManagers {
		if x == m {
			registered = true
		}
	}
	lspManagersMu.Unlock()
	if !registered {
		t.Fatal("new manager is not in the registry")
	}
	m.close()
	lspManagersMu.Lock()
	defer lspManagersMu.Unlock()
	for _, x := range lspManagers {
		if x == m {
			t.Error("closed manager is still registered")
		}
	}
}

func TestReadFrameLongHeaderLine(t *testing.T) {
	// A header line longer than the reader's buffer arrives as ReadSlice fragments; the
	// frame must still parse (the cap is on the total, not fatal at the buffer size).
	r := bufio.NewReader(strings.NewReader("X-Long: " + strings.Repeat("X", 5000) + "\r\nContent-Length: 2\r\n\r\n{}"))
	got, err := readFrame(r)
	if err != nil || string(got) != "{}" {
		t.Fatalf("readFrame = %q, %v; want {}", got, err)
	}
}
