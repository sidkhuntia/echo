package main

// Language servers, for two things only: go-to-definition and semantic tokens (decisions §8).
// A server is started the first time a file of its language is asked about, one process per
// repository and server, and speaks LSP over stdio. echo never installs one; a file whose server
// is not on the machine keeps its highlight.js colors.
//
// Positions are UTF-16 offsets end to end, which is the LSP default and what the browser's string
// offsets are, so nothing here converts them.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// lspServer is a language server echo knows how to start. Langs maps a file extension to the
// languageId the server expects.
type lspServer struct {
	ID    string
	Cmd   []string
	Langs map[string]string
	// Title and Group are what Settings shows: the server's name, and the language it serves.
	Title, Group string
	// Check returns why an installed server cannot run on this machine, or "".
	Check func() string
	// Init is the server's initializationOptions; gopls, for one, sends no semantic tokens until asked.
	Init any
	// Env returns extra environment for the server process, such as a JAVA_HOME it can run on.
	Env func() []string
}

// lspServers is the catalog, in preference order: a file uses the first installed server that
// handles its extension.
var lspServers = []lspServer{
	{ID: "gopls", Title: "gopls", Group: "Go", Cmd: []string{"gopls"}, Langs: map[string]string{".go": "go"}, Init: map[string]any{"semanticTokens": true}},
	{ID: "typescript", Title: "typescript-language-server", Group: "TypeScript and JavaScript", Cmd: []string{"typescript-language-server", "--stdio"}, Langs: map[string]string{
		".ts": "typescript", ".mts": "typescript", ".cts": "typescript", ".tsx": "typescriptreact",
		".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascriptreact"}},
	{ID: "basedpyright", Title: "basedpyright", Group: "Python", Cmd: []string{"basedpyright-langserver", "--stdio"}, Langs: map[string]string{".py": "python", ".pyi": "python"}},
	{ID: "pyright", Title: "pyright", Group: "Python", Cmd: []string{"pyright-langserver", "--stdio"}, Langs: map[string]string{".py": "python", ".pyi": "python"}},
	{ID: "rust-analyzer", Title: "rust-analyzer", Group: "Rust", Cmd: []string{"rust-analyzer"}, Langs: map[string]string{".rs": "rust"}},
	{ID: "clangd", Title: "clangd", Group: "C, C++ and Objective-C", Cmd: []string{"clangd"}, Langs: map[string]string{
		".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp", ".m": "objective-c", ".mm": "objective-cpp"}},
	// jdtls (Eclipse JDT) needs Java 21 or newer whatever the project targets, and keeps its
	// per-repository workspace in the user's cache, so nothing lands in the working tree.
	{ID: "jdtls", Title: "jdtls", Group: "Java", Cmd: []string{"jdtls"}, Langs: map[string]string{".java": "java"},
		Env: func() []string { return javaHomeEnv(21) }, Check: func() string { return javaProblem(21) }},
}

const (
	// lspTimeout bounds one request; a server still indexing answers on a later try.
	lspTimeout = 10 * time.Second
	// lspStartTimeout bounds a server's answer to initialize.
	lspStartTimeout = 30 * time.Second
	// lspRetry is how long a server that would not start is left alone before the next attempt.
	lspRetry = time.Minute
)

// serversFor lists the catalog entries that handle a path, in preference order.
func serversFor(rel string) []lspServer {
	ext := strings.ToLower(filepath.Ext(rel))
	var out []lspServer
	for _, s := range lspServers {
		if _, ok := s.Langs[ext]; ok {
			out = append(out, s)
		}
	}
	return out
}

// searchPath is PATH plus the places installers put binaries that the PATH of an app started
// from the Dock often lacks, so a server from `go install` or `cargo` is still found.
func searchPath() string {
	home, _ := os.UserHomeDir()
	dirs := filepath.SplitList(os.Getenv("PATH"))
	extra := []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"}
	// Homebrew keeps llvm (which holds clangd) out of its bin directory.
	extra = append(extra, "/opt/homebrew/opt/llvm/bin", "/usr/local/opt/llvm/bin")
	if home != "" {
		extra = append(extra, filepath.Join(home, "go", "bin"), filepath.Join(home, ".cargo", "bin"), filepath.Join(home, ".local", "bin"))
	}
	if gp := os.Getenv("GOPATH"); gp != "" {
		extra = append(extra, filepath.Join(gp, "bin"))
	}
	return strings.Join(append(dirs, extra...), string(os.PathListSeparator))
}

func lookPath(name string) (string, bool) {
	if strings.ContainsRune(name, filepath.Separator) {
		fi, err := os.Stat(name)
		return name, err == nil && !fi.IsDir() && fi.Mode()&0o111 != 0
	}
	for _, dir := range filepath.SplitList(searchPath()) {
		p := filepath.Join(dir, name)
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() && fi.Mode()&0o111 != 0 {
			return p, true
		}
	}
	return "", false
}

// pickServer is the first catalog server for a path that is installed; when none is, it returns
// the first catalog entry so the page can name what is missing.
func pickServer(rel string) (s lspServer, installed, known bool) {
	list := serversFor(rel)
	if len(list) == 0 {
		return lspServer{}, false, false
	}
	for _, c := range list {
		if _, ok := lookPath(c.Cmd[0]); ok {
			return c, true, true
		}
	}
	return list[0], false, true
}

// lspEnv is the environment a server runs in: ours with the wider PATH, and extra entries
// (KEY=value) replacing inherited ones.
func lspEnv(extra ...string) []string {
	skip := map[string]bool{"PATH": true}
	for _, kv := range extra {
		k, _, _ := strings.Cut(kv, "=")
		skip[k] = true
	}
	env := []string{}
	for _, kv := range os.Environ() {
		if k, _, _ := strings.Cut(kv, "="); !skip[k] {
			env = append(env, kv)
		}
	}
	return append(append(env, extra...), "PATH="+searchPath())
}

// javaHomeEnv finds a JDK of at least version min when the inherited JAVA_HOME is older. Shells
// often pin JAVA_HOME to a project's JDK (17, say) while jdtls itself needs 21, so only the server
// process gets the newer one; the project still builds against whatever it configures.
func javaHomeEnv(min int) []string {
	if cur := os.Getenv("JAVA_HOME"); cur == "" || javaMajor(cur) >= min {
		return nil
	}
	if out, err := exec.Command("/usr/libexec/java_home", "-v", fmt.Sprintf("%d+", min)).Output(); err == nil {
		if home := strings.TrimSpace(string(out)); javaMajor(home) >= min {
			return []string{"JAVA_HOME=" + home}
		}
	}
	for _, home := range []string{"/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home", "/usr/local/opt/openjdk/libexec/openjdk.jdk/Contents/Home"} {
		if javaMajor(home) >= min {
			return []string{"JAVA_HOME=" + home}
		}
	}
	return nil
}

// javaProblem says why jdtls cannot run when JAVA_HOME names a JDK older than min and no newer one
// can be found, or "" when it can (also when JAVA_HOME is unset or unreadable: jdtls finds java itself).
func javaProblem(min int) string {
	home := os.Getenv("JAVA_HOME")
	if home == "" {
		return ""
	}
	if cur := javaMajor(home); cur == 0 || cur >= min || len(javaHomeEnv(min)) > 0 {
		return ""
	}
	return fmt.Sprintf("JAVA_HOME points at Java %d, and jdtls needs Java %d or newer", javaMajor(home), min)
}

// javaMajor reads a JDK's major version from its release file (JAVA_VERSION="17.0.2"), or 0.
func javaMajor(home string) int {
	data, err := os.ReadFile(filepath.Join(home, "release"))
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(data), "\n") {
		if v, ok := strings.CutPrefix(line, "JAVA_VERSION="); ok {
			v = strings.Trim(strings.TrimSpace(v), `"`)
			v = strings.TrimPrefix(v, "1.") // 1.8 is Java 8
			if f := strings.FieldsFunc(v, func(r rune) bool { return r < '0' || r > '9' }); len(f) > 0 {
				n, _ := strconv.Atoi(f[0])
				return n
			}
			return 0
		}
	}
	return 0
}

// tail keeps the last few KB a server wrote to stderr, to explain why it failed.
type tail struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > 4096 {
		t.buf = t.buf[len(t.buf)-4096:]
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.buf)
}

// lspClient is one running language server for this repository.
type lspClient struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	wmu sync.Mutex // serializes writes to the server's stdin
	smu sync.Mutex // keeps document versions in order on the wire

	mu      sync.Mutex
	nextID  int
	pending map[int]chan lspMessage
	docs    map[string]*lspDoc
	legend  []string
	mods    []string
	tokens  bool // the server offers semanticTokens/full
	dead    chan struct{}

	// disk is what the working tree looked like at the last look, for diskChanges.
	dmu      sync.Mutex
	disk     map[string]string
	dchecked time.Time
}

type lspDoc struct {
	version int
	text    string // the last text the server acknowledged; empty until didOpen lands
	opened  bool   // didOpen has been delivered successfully
}

type lspMessage struct {
	ID     *json.RawMessage `json:"id,omitempty"`
	Method string           `json:"method,omitempty"`
	Params json.RawMessage  `json:"params,omitempty"`
	Result json.RawMessage  `json:"result,omitempty"`
	Error  *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

// lspEntry is one server's slot in the manager: a start in progress, or its outcome.
type lspEntry struct {
	done chan struct{}
	at   time.Time
	c    *lspClient
	err  error
	// cancel stops an in-progress start (its initialize call), so stopAll does not wait
	// out the full start timeout for a server that is still coming up.
	cancel context.CancelFunc
}

// lspManager starts servers on first use and keeps one per catalog entry.
type lspManager struct {
	root    string
	mu      sync.Mutex
	entries map[string]*lspEntry
	// closed is set when echo is stopping, so a file opened during the drain does not launch a
	// server that would outlive the process.
	closed bool
}

// lspManagers is every manager in this process: a workspace has one per repository, and a stop
// must end all of them.
var (
	lspManagersMu sync.Mutex
	lspManagers   []*lspManager
)

func newLSPManager(root string) *lspManager {
	m := &lspManager{root: root, entries: map[string]*lspEntry{}}
	lspManagersMu.Lock()
	lspManagers = append(lspManagers, m)
	lspManagersMu.Unlock()
	return m
}

// close ends the manager's servers and deregisters it: a workspace that drops a
// repository calls this, so rescans do not accumulate dead managers forever.
func (m *lspManager) close() {
	m.stopAll()
	lspManagersMu.Lock()
	for i, x := range lspManagers {
		if x == m {
			lspManagers = append(lspManagers[:i], lspManagers[i+1:]...)
			break
		}
	}
	lspManagersMu.Unlock()
}

// stopAllLSP ends every language server this process started, at once.
func stopAllLSP() {
	lspManagersMu.Lock()
	list := lspManagers
	lspManagers = nil
	lspManagersMu.Unlock()
	var wg sync.WaitGroup
	for _, m := range list {
		wg.Add(1)
		go func() { defer wg.Done(); m.stopAll() }()
	}
	wg.Wait()
}

var errLSPStopping = errors.New("echo is stopping")

func (m *lspManager) client(ctx context.Context, s lspServer) (*lspClient, error) {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, errLSPStopping
	}
	e := m.entries[s.ID]
	if e != nil {
		select {
		case <-e.done:
			if e.err == nil {
				select {
				case <-e.c.dead:
					// One that died soon after starting is left alone like a failed start, so a
					// crash loop does not respawn and re-index on every request.
					if time.Since(e.at) < lspRetry {
						m.mu.Unlock()
						return nil, fmt.Errorf("%s exited; trying again shortly", s.ID)
					}
					e = nil
				default:
				}
			} else if time.Since(e.at) > lspRetry {
				e = nil
			}
		default:
		}
	}
	if e == nil {
		startCtx, cancel := context.WithCancel(context.Background())
		e = &lspEntry{done: make(chan struct{}), at: time.Now(), cancel: cancel}
		m.entries[s.ID] = e
		go func() {
			defer cancel()
			c, err := startLSP(startCtx, m.root, s)
			m.mu.Lock()
			closed := m.closed
			m.mu.Unlock()
			if err == nil && closed {
				c.shutdown()
				c, err = nil, errLSPStopping
			}
			e.c, e.err = c, err
			close(e.done)
		}()
	}
	m.mu.Unlock()
	select {
	case <-e.done:
		return e.c, e.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// stopAll ends every language server of this repository the way the protocol says to.
// In-progress starts are cancelled first (otherwise stop waits out their initialize
// timeout), and entries shut down in parallel: sequentially, one slow server after
// another could hold echo's own shutdown open for tens of seconds.
func (m *lspManager) stopAll() {
	m.mu.Lock()
	m.closed = true
	entries := m.entries
	m.entries = map[string]*lspEntry{}
	m.mu.Unlock()
	for _, e := range entries {
		if e.cancel != nil {
			e.cancel()
		}
	}
	var wg sync.WaitGroup
	for _, e := range entries {
		wg.Add(1)
		go func(e *lspEntry) {
			defer wg.Done()
			<-e.done
			if e.c != nil {
				e.c.shutdown()
			}
		}(e)
	}
	wg.Wait()
}

func startLSP(ctx context.Context, root string, s lspServer) (*lspClient, error) {
	bin, ok := lookPath(s.Cmd[0])
	if !ok {
		return nil, fmt.Errorf("%s is not installed", s.Cmd[0])
	}
	cmd := exec.Command(bin, s.Cmd[1:]...)
	cmd.Dir = root
	var extra []string
	if s.Env != nil {
		extra = s.Env()
	}
	cmd.Env = lspEnv(extra...)
	stderr := &tail{}
	cmd.Stderr = stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	c := &lspClient{cmd: cmd, in: in, pending: map[int]chan lspMessage{}, docs: map[string]*lspDoc{}, dead: make(chan struct{})}
	go c.read(bufio.NewReader(out))
	go func() { _ = cmd.Wait(); c.close() }()

	uri := fileURI(root)
	init := map[string]any{
		"processId":             os.Getpid(),
		"rootUri":               uri,
		"rootPath":              root,
		"workspaceFolders":      []map[string]string{{"uri": uri, "name": filepath.Base(root)}},
		"initializationOptions": s.Init,
		"capabilities": map[string]any{
			"general":   map[string]any{"positionEncodings": []string{"utf-16"}},
			"workspace": map[string]any{"configuration": true, "workspaceFolders": true, "didChangeWatchedFiles": map[string]any{"dynamicRegistration": true}},
			"textDocument": map[string]any{
				"synchronization": map[string]any{"dynamicRegistration": false},
				"definition":      map[string]any{"linkSupport": true},
				"semanticTokens": map[string]any{
					"requests":                map[string]any{"full": true},
					"tokenTypes":              tokenTypes,
					"tokenModifiers":          tokenModifiers,
					"formats":                 []string{"relative"},
					"multilineTokenSupport":   false,
					"overlappingTokenSupport": false,
				},
			},
		},
	}
	ctx, cancel := context.WithTimeout(ctx, lspStartTimeout)
	defer cancel()
	res, err := c.call(ctx, "initialize", init)
	if err != nil {
		c.kill()
		// The last stderr line is usually the reason ("jdtls requires at least Java 21"); lead with it.
		if why := strings.TrimSpace(stderr.String()); why != "" {
			lines := strings.Split(why, "\n")
			return nil, fmt.Errorf("%s did not start: %s", s.Cmd[0], strings.TrimSpace(lines[len(lines)-1]))
		}
		return nil, fmt.Errorf("%s did not start: %v", s.Cmd[0], err)
	}
	var caps struct {
		Capabilities struct {
			SemanticTokensProvider *struct {
				Legend struct {
					TokenTypes     []string `json:"tokenTypes"`
					TokenModifiers []string `json:"tokenModifiers"`
				} `json:"legend"`
				Full json.RawMessage `json:"full"`
			} `json:"semanticTokensProvider"`
		} `json:"capabilities"`
	}
	_ = json.Unmarshal(res, &caps)
	// The legend is the server's own list: token types are indexes into it, not into ours.
	if p := caps.Capabilities.SemanticTokensProvider; p != nil {
		c.legend, c.mods = p.Legend.TokenTypes, p.Legend.TokenModifiers
		c.tokens = len(p.Full) > 0 && string(p.Full) != "false"
	}
	if err := c.notify("initialized", map[string]any{}); err != nil {
		c.kill()
		return nil, err
	}
	return c, nil
}

func (c *lspClient) kill() { _ = c.cmd.Process.Kill() }

// shutdown asks the server to stop the way the protocol says to, then makes sure it is gone: a
// server that is indexing or writing a cache gets the chance to finish, and one that ignores the
// request is killed, so echo never leaves one behind.
func (c *lspClient) shutdown() {
	select {
	case <-c.dead:
		return
	default:
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	_, _ = c.call(ctx, "shutdown", nil)
	cancel()
	_ = c.notify("exit", nil)
	_ = c.in.Close()
	select {
	case <-c.dead:
	case <-time.After(2 * time.Second):
		c.kill()
	}
}

// close fails every waiting call once the server exits.
func (c *lspClient) close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	select {
	case <-c.dead:
		return
	default:
	}
	close(c.dead)
	for id, ch := range c.pending {
		close(ch)
		delete(c.pending, id)
	}
}

func (c *lspClient) write(msg any) error {
	body, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	c.wmu.Lock()
	defer c.wmu.Unlock()
	// A server that stopped reading would block this write, and with it every request and the
	// shutdown; killing the process closes the pipe and fails the write.
	t := time.AfterFunc(5*time.Second, c.kill)
	defer t.Stop()
	_, err = fmt.Fprintf(c.in, "Content-Length: %d\r\n\r\n%s", len(body), body)
	return err
}

func (c *lspClient) notify(method string, params any) error {
	return c.write(map[string]any{"jsonrpc": "2.0", "method": method, "params": params})
}

func (c *lspClient) call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	c.mu.Lock()
	select {
	case <-c.dead:
		c.mu.Unlock()
		return nil, errors.New("language server exited")
	default:
	}
	c.nextID++
	id := c.nextID
	ch := make(chan lspMessage, 1)
	c.pending[id] = ch
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, id); c.mu.Unlock() }()

	if err := c.write(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}); err != nil {
		return nil, err
	}
	select {
	case msg, ok := <-ch:
		if !ok {
			return nil, errors.New("language server exited")
		}
		if msg.Error != nil {
			return nil, errors.New(msg.Error.Message)
		}
		return msg.Result, nil
	case <-ctx.Done():
		_ = c.notify("$/cancelRequest", map[string]any{"id": id})
		return nil, ctx.Err()
	}
}

// read dispatches responses to their callers and answers the server's own requests, which a
// server may wait on before it does anything else (configuration, registerCapability,
// workDoneProgress/create): configuration gets empty sections, everything else null. Notifications
// need no answer and are ignored.
func (c *lspClient) read(r *bufio.Reader) {
	// A framing error from a still-running server (garbage output, an oversized frame)
	// ends this loop; without closing and killing here the client would look alive
	// forever — dead never closes, waiters time out one by one, and the manager keeps
	// reusing the zombie. close is idempotent and kill is harmless if already exited.
	defer func() { c.close(); c.kill() }()
	for {
		body, err := readFrame(r)
		if err != nil {
			return
		}
		var msg lspMessage
		if json.Unmarshal(body, &msg) != nil || msg.ID == nil {
			continue
		}
		if msg.Method != "" {
			var result any
			if msg.Method == "workspace/configuration" {
				var p struct {
					Items []any `json:"items"`
				}
				_ = json.Unmarshal(msg.Params, &p)
				result = make([]any, len(p.Items))
			}
			_ = c.write(map[string]any{"jsonrpc": "2.0", "id": msg.ID, "result": result})
			continue
		}
		id, err := strconv.Atoi(string(*msg.ID))
		if err != nil {
			continue
		}
		c.mu.Lock()
		if ch := c.pending[id]; ch != nil {
			// Non-blocking: a duplicate response must not wedge the reader while holding
			// c.mu, which every call and close needs. The buffer holds the first reply.
			select {
			case ch <- msg:
			default:
			}
		}
		c.mu.Unlock()
	}
}

// readFrame reads one Content-Length framed message. Both the header and the frame are
// capped: the length comes from the server, and a garbage-spouting one must not be able to
// make echo allocate unboundedly (the reader's dead-server handling takes over on error).
const (
	maxFrameBytes  = 64 << 20
	maxHeaderBytes = 1 << 20
)

func readFrame(r *bufio.Reader) ([]byte, error) {
	n := -1
	left := maxHeaderBytes
	var line []byte
	for {
		// Accumulate fragments: ReadSlice returns ErrBufferFull pieces for a line longer
		// than the buffer instead of the line, and only the total is capped.
		frag, err := r.ReadSlice('\n')
		left -= len(frag)
		if left < 0 {
			return nil, errors.New("oversized frame header")
		}
		line = append(line, frag...)
		if err == bufio.ErrBufferFull {
			continue
		}
		if err != nil {
			return nil, err
		}
		s := strings.TrimSpace(string(line))
		line = line[:0]
		if s == "" {
			break
		}
		if k, v, ok := strings.Cut(s, ":"); ok && strings.EqualFold(strings.TrimSpace(k), "Content-Length") {
			n, _ = strconv.Atoi(strings.TrimSpace(v))
		}
	}
	if n < 0 {
		return nil, errors.New("missing Content-Length")
	}
	if n > maxFrameBytes {
		return nil, errors.New("oversized frame")
	}
	body := make([]byte, n)
	_, err := io.ReadFull(r, body)
	return body, err
}

// sync makes the server's copy of a document the editor's text. Only the document being asked
// about is held open: the others are closed first, so a file an agent changed on disk since is
// read from disk again instead of from our stale copy.
func (c *lspClient) sync(uri, lang, text string) error {
	c.smu.Lock()
	defer c.smu.Unlock()
	c.mu.Lock()
	var stale []string
	for u := range c.docs {
		if u != uri {
			stale = append(stale, u)
			delete(c.docs, u)
		}
	}
	d := c.docs[uri]
	if d != nil && d.text == text {
		c.mu.Unlock()
		return c.closeAll(stale)
	}
	if d == nil {
		d = &lspDoc{}
		c.docs[uri] = d
	}
	d.version++
	v := d.version
	opened := d.opened
	c.mu.Unlock()
	if err := c.closeAll(stale); err != nil {
		return err
	}
	// The document is recorded as synced only once the server has been told. Marking it
	// first (the old order) left a failed notify permanently "sent", so tokens and
	// definitions were computed against a stale or never-opened document; an unopened
	// document retries as didOpen, an opened one as didChange, at a fresh version.
	var err error
	if !opened {
		err = c.notify("textDocument/didOpen", map[string]any{"textDocument": map[string]any{"uri": uri, "languageId": lang, "version": v, "text": text}})
	} else {
		err = c.notify("textDocument/didChange", map[string]any{
			"textDocument":   map[string]any{"uri": uri, "version": v},
			"contentChanges": []map[string]string{{"text": text}},
		})
	}
	if err != nil {
		return err
	}
	c.mu.Lock()
	d.text = text
	d.opened = true
	c.mu.Unlock()
	return nil
}

func (c *lspClient) closeAll(uris []string) error {
	for _, u := range uris {
		if err := c.notify("textDocument/didClose", map[string]any{"textDocument": map[string]string{"uri": u}}); err != nil {
			return err
		}
	}
	return nil
}

// tokenTypes and tokenModifiers are the standard LSP names echo says it can color.
var (
	tokenTypes     = []string{"namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable", "property", "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment", "string", "number", "regexp", "operator", "decorator", "label"}
	tokenModifiers = []string{"declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification", "documentation", "defaultLibrary"}
)

// semanticTokens returns absolute tokens as flat [line, char, length, type, modifiers] groups,
// with type and modifier indexes into the server's legend.
func (c *lspClient) semanticTokens(ctx context.Context, uri string) ([]uint32, error) {
	res, err := c.call(ctx, "textDocument/semanticTokens/full", map[string]any{"textDocument": map[string]string{"uri": uri}})
	if err != nil {
		return nil, err
	}
	var out struct {
		Data []uint32 `json:"data"`
	}
	if len(res) > 0 && string(res) != "null" {
		if err := json.Unmarshal(res, &out); err != nil {
			return nil, err
		}
	}
	return absoluteTokens(out.Data), nil
}

// absoluteTokens turns LSP's relative encoding (each token offset from the previous one) into absolute positions.
func absoluteTokens(rel []uint32) []uint32 {
	out := make([]uint32, 0, len(rel)/5*5)
	var line, char uint32
	for i := 0; i+4 < len(rel); i += 5 {
		if rel[i] > 0 {
			line += rel[i]
			char = rel[i+1]
		} else {
			char += rel[i+1]
		}
		out = append(out, line, char, rel[i+2], rel[i+3], rel[i+4])
	}
	return out
}

func fileURI(p string) string {
	return (&url.URL{Scheme: "file", Path: filepath.ToSlash(p)}).String()
}

// LSPLocation is where a definition is. Path is repository-relative; a definition outside the
// repository carries External (its absolute path) instead, which the page names but cannot open.
type LSPLocation struct {
	Path      string `json:"path,omitempty"`
	External  string `json:"external,omitempty"`
	Line      int    `json:"line"`
	Character int    `json:"character"`
}

// LSPResult tells the page what a request found. Status is "ok", "none" (no known server for the
// file), "missing" (a server exists but is not installed; Message names it), "unsupported" (the
// server offers no semantic tokens) or "error".
type LSPResult struct {
	Status    string        `json:"status"`
	Message   string        `json:"message,omitempty"`
	Legend    []string      `json:"legend,omitempty"`
	Modifiers []string      `json:"modifiers,omitempty"`
	Tokens    []uint32      `json:"tokens,omitempty"`
	Locations []LSPLocation `json:"locations,omitempty"`
}

type lspRequest struct {
	Path      string `json:"path"`
	Content   string `json:"content"`
	Line      int    `json:"line"`
	Character int    `json:"character"`
}

// lspOpen finds, starts and syncs the server for a file. A non-nil result is the answer to give
// instead of going on.
func (a *App) lspOpen(ctx context.Context, req lspRequest) (*lspClient, string, string, *LSPResult) {
	abs, err := a.safeContent(req.Path)
	if err != nil || req.Path == "" {
		return nil, "", "", &LSPResult{Status: "error", Message: "invalid path"}
	}
	s, installed, known := pickServer(abs)
	if !known {
		return nil, "", "", &LSPResult{Status: "none"}
	}
	if !installed {
		return nil, "", "", &LSPResult{Status: "missing", Message: s.Cmd[0]}
	}
	c, err := a.lsp.client(ctx, s)
	if err != nil {
		return nil, "", "", &LSPResult{Status: "error", Message: lspErrMessage(err)}
	}
	a.diskChanges(ctx, c)
	uri := fileURI(abs)
	if err := c.sync(uri, s.Langs[strings.ToLower(filepath.Ext(abs))], req.Content); err != nil {
		return nil, "", "", &LSPResult{Status: "error", Message: err.Error()}
	}
	return c, uri, abs, nil
}

// lspErrMessage turns a timeout into what the user can act on: the server is usually still
// indexing, and asking again works.
func lspErrMessage(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "The language server is still starting or indexing. Try again in a moment."
	}
	return err.Error()
}

func readLSPRequest(w http.ResponseWriter, r *http.Request) (lspRequest, bool) {
	var req lspRequest
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return req, false
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return req, false
	}
	return req, true
}

// handleLSPTokens answers with the semantic tokens of the editor's text.
func (a *App) handleLSPTokens(w http.ResponseWriter, r *http.Request) {
	req, ok := readLSPRequest(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), lspTimeout)
	defer cancel()
	c, uri, _, res := a.lspOpen(ctx, req)
	if res != nil {
		writeJSON(w, res)
		return
	}
	if !c.tokens {
		writeJSON(w, LSPResult{Status: "unsupported"})
		return
	}
	toks, err := c.semanticTokens(ctx, uri)
	if err != nil {
		writeJSON(w, LSPResult{Status: "error", Message: lspErrMessage(err)})
		return
	}
	writeJSON(w, LSPResult{Status: "ok", Legend: c.legend, Modifiers: c.mods, Tokens: toks})
}

// handleLSPDefinition answers where the symbol at a position is defined. The editor's text is
// synced first, so an unsaved edit does not shift the answer.
func (a *App) handleLSPDefinition(w http.ResponseWriter, r *http.Request) {
	req, ok := readLSPRequest(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), lspTimeout)
	defer cancel()
	c, uri, _, res := a.lspOpen(ctx, req)
	if res != nil {
		writeJSON(w, res)
		return
	}
	raw, err := c.call(ctx, "textDocument/definition", map[string]any{
		"textDocument": map[string]string{"uri": uri},
		"position":     map[string]int{"line": req.Line, "character": req.Character},
	})
	if err != nil {
		writeJSON(w, LSPResult{Status: "error", Message: lspErrMessage(err)})
		return
	}
	writeJSON(w, LSPResult{Status: "ok", Locations: a.lspLocations(raw)})
}

// lspLocations reads a definition answer, which is null, one Location, a list of Locations, or a
// list of LocationLinks, into repository paths.
func (a *App) lspLocations(raw json.RawMessage) []LSPLocation {
	type pos struct {
		Line      int `json:"line"`
		Character int `json:"character"`
	}
	type rng struct {
		Start pos `json:"start"`
	}
	type item struct {
		URI                  string `json:"uri"`
		Range                rng    `json:"range"`
		TargetURI            string `json:"targetUri"`
		TargetSelectionRange rng    `json:"targetSelectionRange"`
	}
	var items []item
	if err := json.Unmarshal(raw, &items); err != nil {
		var one item
		if json.Unmarshal(raw, &one) != nil {
			return nil
		}
		items = []item{one}
	}
	out := []LSPLocation{}
	for _, it := range items {
		u, start := it.URI, it.Range.Start
		if it.TargetURI != "" {
			u, start = it.TargetURI, it.TargetSelectionRange.Start
		}
		parsed, err := url.Parse(u)
		if err != nil || parsed.Scheme != "file" {
			continue
		}
		loc := LSPLocation{Line: start.Line, Character: start.Character}
		if rel, ok := a.relInRepo(parsed.Path); ok {
			loc.Path = rel
		} else {
			loc.External = parsed.Path
		}
		out = append(out, loc)
	}
	return out
}

// relInRepo maps an absolute path to a repository-relative one when it is inside the repository
// (also by real path, because /var and /private/var name the same folder on macOS).
func (a *App) relInRepo(abs string) (string, bool) {
	inside := func(root, p string) (string, bool) {
		rel, err := filepath.Rel(root, p)
		if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return "", false
		}
		return filepath.ToSlash(rel), true
	}
	if rel, ok := inside(a.root, abs); ok {
		return rel, true
	}
	root, err1 := filepath.EvalSymlinks(a.root)
	real, err2 := filepath.EvalSymlinks(abs)
	if err1 != nil || err2 != nil {
		return "", false
	}
	return inside(root, real)
}

// diskChanges tells a server about files that changed on disk since it last looked. Coding agents
// edit files echo never opened, and a server does not watch the disk itself, so without this a
// definition would point at where a function used to be. The changed files are the working tree's
// uncommitted ones (one `git status`, at most once a second); the first look only records them,
// because the server has just read the disk. A checkout or commit that rewrites files is not
// noticed until the server restarts.
func (a *App) diskChanges(ctx context.Context, c *lspClient) {
	c.dmu.Lock()
	defer c.dmu.Unlock()
	if time.Since(c.dchecked) < time.Second || a.noGit {
		return
	}
	c.dchecked = time.Now()
	// Bounded, because dmu is held: a stalled git must not queue every later request behind it.
	gctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	outB, err := a.gitCmdContext(gctx, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all").Output()
	out := string(outB)
	if err != nil {
		return
	}
	first := c.disk == nil
	now := map[string]string{}
	var events []map[string]any
	for _, ch := range parsePorcelain(out) {
		abs := filepath.Join(a.root, ch.Path)
		sig, kind := "gone", 3
		if fi, err := os.Stat(abs); err == nil && !fi.IsDir() {
			sig, kind = fmt.Sprint(fi.ModTime().UnixNano(), ":", fi.Size()), 2
		}
		now[ch.Path] = sig
		if old, had := c.disk[ch.Path]; !first && old != sig {
			if !had && kind == 2 {
				kind = 1
			}
			events = append(events, map[string]any{"uri": fileURI(abs), "type": kind})
		}
	}
	// A file that left the list was committed, reverted or deleted: its content changed too.
	for path := range c.disk {
		if _, still := now[path]; !still {
			abs := filepath.Join(a.root, path)
			kind := 2
			if _, err := os.Stat(abs); err != nil {
				kind = 3
			}
			events = append(events, map[string]any{"uri": fileURI(abs), "type": kind})
		}
	}
	c.disk = now
	if len(events) > 0 {
		_ = c.notify("workspace/didChangeWatchedFiles", map[string]any{"changes": events})
	}
}

// ---------- guided setup ----------
// Settings → Languages shows, for every server in the catalog, whether it is installed, running or
// failed, and how to install it. echo only describes the install: the commands are text for the user
// to copy into their own terminal, and nothing here runs one. A recheck looks at PATH again and
// starts the server once, so a fixed install shows as running instead of waiting for a file to ask.

// LSPInstall is one way to install a server. Command is for the user's terminal; Needs is the tool it
// runs, and Found says whether that tool is on the PATH echo searches.
type LSPInstall struct {
	Label   string `json:"label"`
	Command string `json:"command,omitempty"`
	Needs   string `json:"needs,omitempty"`
	Found   bool   `json:"found"`
	Note    string `json:"note,omitempty"`
}

// LSPServerInfo is one catalog server as Settings shows it. State is "missing" (not on the PATH),
// "failed" (found but it cannot run, with Message saying why), "starting", "running" or "ready"
// (installed and not started yet: it starts when a file of its language is asked about).
type LSPServerInfo struct {
	ID         string       `json:"id"`
	Title      string       `json:"title"`
	Group      string       `json:"group"`
	Command    string       `json:"command"`
	Extensions []string     `json:"extensions"`
	State      string       `json:"state"`
	Active     bool         `json:"active"`
	Path       string       `json:"path,omitempty"`
	Message    string       `json:"message,omitempty"`
	Hint       string       `json:"hint,omitempty"`
	Colors     bool         `json:"colors"`
	Install    []LSPInstall `json:"install,omitempty"`
}

// LSPStatus is the whole setup picture: the servers, the platform the instructions are for, and the
// folders echo searched, so a server installed somewhere unusual can be explained.
type LSPStatus struct {
	Platform string          `json:"platform"`
	Searched []string        `json:"searched"`
	Servers  []LSPServerInfo `json:"servers"`
}

// installOptions lists how to install a server on a platform, most direct first. Options that need
// a tool of their own (brew, npm) are marked by Needs so the page can say when that tool is missing.
func installOptions(id, goos string) []LSPInstall {
	mac := goos == "darwin"
	var out []LSPInstall
	add := func(label, command, needs, note string) {
		out = append(out, LSPInstall{Label: label, Command: command, Needs: needs, Note: note})
	}
	switch id {
	case "gopls":
		if mac {
			add("Homebrew", "brew install gopls", "brew", "")
		}
		add("Go", "go install golang.org/x/tools/gopls@latest", "go", "Installs into ~/go/bin, which echo searches.")
	case "typescript":
		if mac {
			add("Homebrew", "brew install typescript-language-server typescript", "brew", "")
		}
		add("npm", "npm install -g typescript-language-server typescript", "npm", "")
	case "basedpyright":
		if mac {
			add("Homebrew", "brew install basedpyright", "brew", "")
		}
		add("uv", "uv tool install basedpyright", "uv", "Installs into ~/.local/bin, which echo searches.")
		add("pipx", "pipx install basedpyright", "pipx", "Installs into ~/.local/bin, which echo searches.")
		add("npm", "npm install -g basedpyright", "npm", "")
	case "pyright":
		if mac {
			add("Homebrew", "brew install pyright", "brew", "")
		}
		add("npm", "npm install -g pyright", "npm", "")
	case "rust-analyzer":
		add("rustup", "rustup component add rust-analyzer", "rustup", "Adds it to the active toolchain; rustup's launcher in ~/.cargo/bin runs it.")
		if mac {
			add("Homebrew", "brew install rust-analyzer", "brew", "")
		}
	case "clangd":
		if mac {
			add("Homebrew", "brew install llvm", "brew", "clangd lands in Homebrew's llvm folder, which echo searches.")
		} else {
			add("apt", "sudo apt install clangd", "apt", "")
			add("dnf", "sudo dnf install clang-tools-extra", "dnf", "")
		}
	case "jdtls":
		if mac {
			add("Homebrew", "brew install jdtls", "brew", "Brings a JDK that is new enough.")
		} else {
			add("Download", "", "", "Unpack the Eclipse JDT Language Server release and put its bin folder on your PATH.")
		}
	}
	for i := range out {
		_, out[i].Found = lookPath(out[i].Needs)
		if out[i].Needs == "" {
			out[i].Found = true
		}
	}
	// Options whose tool is present come first; the order within each half stays as written.
	sort.SliceStable(out, func(i, j int) bool { return out[i].Found && !out[j].Found })
	return out
}

// failureHint turns the common ways an installed server fails into the next step.
func failureHint(id, msg string) string {
	low := strings.ToLower(msg)
	switch {
	case id == "rust-analyzer" && (strings.Contains(low, "unknown binary") || strings.Contains(low, "rustup")):
		return "rustup's rust-analyzer launcher found no installed component. Add the component (and a toolchain, if you have none), then recheck."
	case id == "jdtls" && strings.Contains(low, "java"):
		return "jdtls needs Java 21 or newer. Install a newer JDK, then recheck."
	case id == "typescript" && strings.Contains(low, "typescript"):
		return "typescript-language-server needs the typescript package as well. Install it, then recheck."
	case strings.Contains(low, "still starting or indexing"):
		return "The server is busy indexing this repository. Recheck in a moment."
	}
	return ""
}

// run is what the manager knows of one server: "" when it was never started, otherwise "starting",
// "failed" (with the reason) or "running" (and whether it offers semantic tokens). It never blocks.
func (m *lspManager) run(id string) (state string, err error, tokens bool) {
	m.mu.Lock()
	e := m.entries[id]
	m.mu.Unlock()
	if e == nil {
		return "", nil, false
	}
	select {
	case <-e.done:
	default:
		return "starting", nil, false
	}
	if e.err != nil {
		return "failed", e.err, false
	}
	select {
	case <-e.c.dead:
		return "failed", errors.New("the server exited unexpectedly"), false
	default:
	}
	return "running", nil, e.c.tokens
}

// reset forgets a server's last start, successful or not, and stops it if it is running, so the next
// request starts it fresh.
func (m *lspManager) reset(ctx context.Context, id string) {
	m.mu.Lock()
	e := m.entries[id]
	delete(m.entries, id)
	m.mu.Unlock()
	if e == nil {
		return
	}
	select {
	case <-e.done:
		if e.c != nil {
			e.c.shutdown()
		}
	case <-ctx.Done():
		// Still starting: stop it when it comes up, since nothing refers to it any more.
		go func() {
			<-e.done
			if e.c != nil {
				e.c.shutdown()
			}
		}()
	}
}

// recheck looks for a server again and, when it is there and can run, starts it so the outcome is known.
func (m *lspManager) recheck(ctx context.Context, s lspServer) {
	m.reset(ctx, s.ID)
	if _, ok := lookPath(s.Cmd[0]); !ok || (s.Check != nil && s.Check() != "") {
		return
	}
	_, _ = m.client(ctx, s)
}

// searchedDirs is the folders lookPath searches, without repeats and with the home folder as ~.
func searchedDirs() []string {
	home, _ := os.UserHomeDir()
	seen := map[string]bool{}
	var out []string
	for _, d := range filepath.SplitList(searchPath()) {
		if d == "" || seen[d] {
			continue
		}
		seen[d] = true
		if home != "" && (d == home || strings.HasPrefix(d, home+string(filepath.Separator))) {
			d = "~" + strings.TrimPrefix(d, home)
		}
		out = append(out, d)
	}
	return out
}

// lspStatus describes every catalog server. It starts nothing.
func (a *App) lspStatus() LSPStatus {
	st := LSPStatus{Platform: runtime.GOOS, Searched: searchedDirs(), Servers: []LSPServerInfo{}}
	for _, s := range lspServers {
		exts := make([]string, 0, len(s.Langs))
		for ext := range s.Langs {
			exts = append(exts, ext)
		}
		sort.Strings(exts)
		info := LSPServerInfo{ID: s.ID, Title: s.Title, Group: s.Group, Command: s.Cmd[0], Extensions: exts}
		bin, installed := lookPath(s.Cmd[0])
		if installed {
			info.Path = bin
			for _, ext := range exts {
				if p, ok, _ := pickServer("x" + ext); ok && p.ID == s.ID {
					info.Active = true
				}
			}
		}
		var problem string
		if installed && s.Check != nil {
			problem = s.Check()
		}
		switch run, err, tokens := a.lsp.run(s.ID); {
		case !installed:
			info.State = "missing"
		case problem != "":
			info.State, info.Message = "failed", problem
		case run == "failed":
			info.State, info.Message = "failed", err.Error()
		case run == "running":
			info.State, info.Colors = "running", tokens
		case run == "starting":
			info.State = "starting"
		default:
			info.State = "ready"
		}
		if info.State == "missing" || info.State == "failed" {
			info.Hint = failureHint(s.ID, info.Message)
			info.Install = installOptions(s.ID, runtime.GOOS)
		}
		st.Servers = append(st.Servers, info)
	}
	return st
}

// handleLSPServers is the setup page's one endpoint. GET reports every server and starts nothing.
// POST {"id"} rechecks one server (looks for it again, restarts it, reports why it failed) and
// answers with the same report.
func (a *App) handleLSPServers(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		var req struct {
			ID string `json:"id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		i := slices.IndexFunc(lspServers, func(s lspServer) bool { return s.ID == req.ID })
		if i < 0 {
			http.Error(w, "unknown language server", http.StatusNotFound)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), lspStartTimeout+10*time.Second)
		defer cancel()
		a.lsp.recheck(ctx, lspServers[i])
	default:
		http.Error(w, "GET or POST required", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, a.lspStatus())
}
