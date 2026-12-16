package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed web
var webFS embed.FS

// The embedded Geist fonts are woff2, which the mime package only knows from the system's tables.
func init() { mime.AddExtensionType(".woff2", "font/woff2") }

// build identifies the embedded web assets, so a page loaded from an older binary can tell it is stale.
var build = func() string {
	h := sha256.New()
	fs.WalkDir(webFS, "web", func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			b, _ := webFS.ReadFile(p)
			h.Write([]byte(p))
			h.Write(b)
		}
		return nil
	})
	return hex.EncodeToString(h.Sum(nil))[:12]
}()

// version is stamped by the release build (-X main.version=...). A `go install` build reads it
// from the module instead.
var version = "dev"

func buildVersion() string {
	if version != "dev" {
		return version
	}
	if bi, ok := debug.ReadBuildInfo(); ok && bi.Main.Version != "" && bi.Main.Version != "(devel)" {
		return strings.TrimPrefix(bi.Main.Version, "v")
	}
	return version
}

// Without -port, echo takes the first free port in this range, so several repositories can be open at once.
const (
	firstPort = 6030
	lastPort  = 6049
)

// shutdownGrace is how long a stop waits for in-flight requests before closing the connections
// anyway. It is short because the work echo does is a git call or a read, and a browser tab holds
// an open status stream, so waiting for a perfect drain would mean waiting for the deadline.
const shutdownGrace = 3 * time.Second

type Config struct {
	Vim        bool   `json:"vim"`
	Theme      string `json:"theme"`
	DiffMode   string `json:"diffMode"`
	GutterBase string `json:"gutterBase"`
	// Blame is "line" (show who last changed the caret line) or "off".
	Blame string `json:"blame"`
	// CommitAll makes the Commit button stage everything first (after the page asks).
	CommitAll  bool           `json:"commitAll"`
	Panels     []string       `json:"panels"`
	PanelSizes map[string]int `json:"panelSizes"`
	// TabOrder is the order the user dragged each tab strip into (rail, mode, insp), as tab ids.
	TabOrder map[string][]string `json:"tabOrder"`
	// GitPinned docks the Git panel as a column instead of a drawer over the review.
	GitPinned bool `json:"gitPinned"`
	// SwapPanels puts the sidebar on the right and the Git panel and its rail on the left.
	SwapPanels bool `json:"swapPanels"`
	// ShowRail keeps the Git rail (Commit, History, Branches) visible beside the review. Off by
	// default: the title bar's Git button and ⌘J open the panel, and the button carries the badge.
	ShowRail bool `json:"showRail"`
	// WorkspaceBar shows the row of repository chips under the title bar in a workspace. On by default.
	WorkspaceBar bool `json:"workspaceBar"`
	// Trace shows the change trace (the per-file, per-hunk chart) in the title bar. On by default.
	Trace bool `json:"trace"`
	// Review: rename detection in diffs, and marking the changed words inside a changed line.
	Renames  bool `json:"renames"`
	WordDiff bool `json:"wordDiff"`
	// Editor. TabSize 0 and Indent "auto" follow what the file itself uses.
	TabSize        int    `json:"tabSize"`
	Indent         string `json:"indent"`   // auto, tabs, spaces
	FontSize       int    `json:"fontSize"` // px
	Ruler          int    `json:"ruler"`    // column of the vertical ruler, 0 for none
	Whitespace     bool   `json:"whitespace"`
	Autosave       string `json:"autosave"` // off, delay, blur
	TrimTrailing   bool   `json:"trimTrailing"`
	FinalNewline   bool   `json:"finalNewline"`
	Minimap        bool   `json:"minimap"`
	IndentGuides   bool   `json:"indentGuides"`
	Sticky         bool   `json:"sticky"`
	AutoClose      bool   `json:"autoClose"`
	Occurrences    bool   `json:"occurrences"`
	ExternalEditor string `json:"externalEditor"` // "" for the system default, or code, cursor, zed, subl
}

type App struct {
	root string
	port int
	// noGit marks a folder that holds repositories but is not one (a workspace's own files), so Git
	// is not asked about it even when the folder sits inside some other repository.
	noGit bool
	// skipRel says which directories (slash paths under root) the file tree leaves out: a workspace's
	// child repositories, which have their own trees.
	skipRel func(rel string) bool
	// ws is set on a workspace's own App, so the instance report can describe the whole workspace.
	ws    *Workspace
	hosts map[string]bool
	// token is the secret every request must carry (cookie or header); empty turns the check off, as in tests.
	token string
	mu    sync.Mutex
	// writeMu serializes saves, so a save's stale-base check and its write cannot interleave with another save.
	writeMu sync.Mutex
	// stateMu serializes the page's per-repository JSON documents (review notes, drafts).
	stateMu sync.Mutex
	sigs    map[string]fileSig
	// realRoot is the symlink-resolved root, cached after the first successful resolution:
	// withinRoot re-resolves it for every path check, which on each status poll over many
	// changed files is thousands of redundant realpath walks. Failures are not cached (see
	// resolvedRoot), so a transient failure cannot lock the App out until restart.
	realRootMu  sync.Mutex
	realRoot    string
	realRootErr error
	// refs caches the slow half of the status; see refsPart.
	refsMu    sync.Mutex
	refs      refsPart
	dirsMu    sync.Mutex
	gitDir    string
	gitCommon string
	hub       statusHub
	// net serializes network actions; a second fetch/pull/push while one runs is refused, not queued.
	net sync.Mutex
	// lsp starts language servers on first use (lsp.go); it holds no process until a file asks.
	lsp *lspManager
	// srv is the running server, so the page can ask for a graceful stop. It is nil in tests,
	// which drive routes() over their own listener; stopping then just closes the app.
	srv *http.Server
	// done closes when a shutdown starts, so handlers that wait on their own (the status stream)
	// can return instead of holding the drain open until the deadline.
	done chan struct{}
	// drained closes when shutdown has finished, so main can wait for in-flight requests: Serve
	// returns as soon as Shutdown starts, not when it ends.
	drained chan struct{}
	// stop keeps a second stop request from starting a second shutdown.
	stop sync.Once
	// running lists the other echo processes. It is a field so a test can name its own servers
	// instead of the real ones on this machine, which a "quit all" would otherwise stop.
	running func() []Instance
}

// Instance is what one echo process reports about itself, so its siblings can list it in the repo switcher.
type Instance struct {
	Root    string `json:"root"`
	Port    int    `json:"port"`
	Branch  string `json:"branch"`
	Changes int    `json:"changes"`
	// Repos is set for a workspace: its repositories' ids and roots, so echo started inside one of
	// them can open it there instead of starting a second process.
	Repos map[string]string `json:"repos,omitempty"`
	// Details is set for a workspace alongside Repos: one entry per repository with its
	// branch and change counts, so the switcher can list every repository grouped
	// under its workspace instead of collapsing the workspace to one row.
	Details []RepoSummary `json:"details,omitempty"`
	// Proof is the HMAC of the scan's nonce under the shared token, present when the reply
	// was asked for with a nonce (see instances). It proves the reply came from an echo of
	// this user; replies without a valid proof are dropped when a token is set.
	Proof string `json:"proof,omitempty"`
}

func main() {
	portFlag, noOpenFlag, versionFlag, helpFlag, rest, err := parseGlobalArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "echo:", err)
		fmt.Fprintln(os.Stderr, cliUsage)
		os.Exit(2)
	}
	if helpFlag {
		fmt.Fprintln(os.Stderr, cliUsage)
		fmt.Fprintf(os.Stderr, "  -no-open (--no-open)\t do not launch a browser\n")
		fmt.Fprintf(os.Stderr, "  -port N (--port N)\t port to listen on (default: this repository's last port, else the first free one in %d-%d)\n", firstPort, lastPort)
		fmt.Fprintf(os.Stderr, "  -version (--version)\t print the version and exit\n")
		return
	}
	if versionFlag {
		fmt.Println("echo", buildVersion())
		return
	}
	if runCommand(rest, noOpenFlag) {
		return
	}
	// Entries after a literal "--" are paths, whatever they start with.
	literal := 0
	for i, a := range os.Args[1:] {
		if a == "--" {
			literal = len(os.Args[1:]) - i - 1
			break
		}
	}
	for i, r := range rest {
		if i < len(rest)-literal && strings.HasPrefix(r, "-") {
			// A flag-like arg here is a typo or a subcommand flag in the wrong place,
			// not a path. A path starting with "-" stays reachable as ./-foo or via --.
			fmt.Fprintf(os.Stderr, "echo: unknown flag %s\n", r)
			fmt.Fprintln(os.Stderr, cliUsage)
			os.Exit(2)
		}
	}
	if len(rest) > 1 {
		fmt.Fprintln(os.Stderr, "echo: too many paths (want at most one)")
		fmt.Fprintln(os.Stderr, cliUsage)
		os.Exit(2)
	}

	root, err := os.Getwd()
	if err != nil {
		fatal(err)
	}
	if len(rest) > 0 {
		root = rest[0]
	}
	root, err = filepath.Abs(root)
	if err != nil {
		fatal(err)
	}
	if fi, serr := os.Stat(root); serr != nil || !fi.IsDir() {
		fmt.Fprintf(os.Stderr, "echo: %s is not a directory\n", root)
		os.Exit(2)
	}

	open := func(url string) {
		if !noOpenFlag {
			_ = openBrowser(url)
		}
	}
	authToken = loadToken()
	if portFlag == 0 {
		if p, sub := locate(root, instances()); p != 0 {
			url := "http://127.0.0.1:" + strconv.Itoa(p) + sub + "?t=" + authToken
			fmt.Printf("echo %s is already open at %s\n", root, url)
			open(url)
			return
		}
	}
	ln, err := listen(root, portFlag)
	if err != nil {
		fatal(err)
	}
	bound := ln.Addr().(*net.TCPAddr).Port
	if portFlag == 0 {
		rememberPort(root, bound)
	}

	// A folder that is not a repository but holds some is served as a workspace of them.
	var app *App
	var handler http.Handler
	if found := discoverRepos(root, wsDepth); !isRepoRoot(root) && len(found) > 0 {
		ws := newWorkspace(root, bound, found, authToken)
		app, handler = ws.host, ws.routes()
		fmt.Printf("echo workspace of %d repositories\n", len(found))
	} else {
		app = newApp(root, bound)
		app.token = authToken
		handler = app.routes()
	}
	url := "http://127.0.0.1:" + strconv.Itoa(bound) + "/?t=" + authToken
	fmt.Printf("echo %s\n", root)
	fmt.Printf("open %s\n", url)
	open(url)

	// A terminal interrupt asks for the same graceful stop the page's Stop button does: finish what
	// is in flight, and only then close the port.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := &http.Server{
		Handler: handler,
		// No write timeout: the status stream stays open. These stop a stalled client holding a socket.
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    64 << 10,
	}
	app.srv = srv
	go func() {
		<-ctx.Done()
		app.shutdown("signal")
	}()
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fatal(err)
	}
	// Serve returns the moment Shutdown starts; wait for it to finish draining before exiting.
	if app.drained != nil {
		<-app.drained
	}
}

// listen binds an explicit port exactly. Otherwise it tries the repository's last port, then ports
// no other repository has used, then any port in the range, so each repository tends to keep its
// port and with it the browser storage (reviewed marks) that is scoped to that origin.
func listen(root string, port int) (net.Listener, error) {
	if port != 0 {
		return net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
	}
	for _, p := range portOrder(root, loadPorts()) {
		if ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(p)); err == nil {
			return ln, nil
		}
	}
	return nil, fmt.Errorf("ports %d-%d are all in use; pass -port", firstPort, lastPort)
}

func portOrder(root string, known map[string]int) []int {
	claimed := map[int]bool{}
	for r, p := range known {
		if r != root {
			claimed[p] = true
		}
	}
	var own, free, taken []int
	if p := known[root]; p >= firstPort && p <= lastPort {
		own = append(own, p)
	}
	for p := firstPort; p <= lastPort; p++ {
		switch {
		case len(own) > 0 && p == own[0]:
		case claimed[p]:
			taken = append(taken, p)
		default:
			free = append(free, p)
		}
	}
	return append(append(own, free...), taken...)
}

func runningFor(root string, list []Instance) int {
	for _, in := range list {
		if in.Root == root {
			return in.Port
		}
	}
	return 0
}

// locate finds where root is already open: its own echo, or the workspace that holds it (then the
// path under that workspace's address).
func locate(root string, list []Instance) (port int, sub string) {
	if p := runningFor(root, list); p != 0 {
		return p, "/"
	}
	for _, in := range list {
		for id, r := range in.Repos {
			if r == root {
				return in.Port, "/r/" + url.PathEscape(id) + "/"
			}
		}
	}
	return 0, ""
}

// instances asks every port in the range whether an echo is serving there. Closed ports refuse
// at once, so the scan costs about one round trip. The scan never sends the token itself — a
// stray listener on a free port would harvest it — only a credential derived from it, and a
// reply counts only when its proof (the HMAC of this scan's nonce) verifies, so a spoofed
// instance report cannot enter the switcher or locate() either.
func instances() []Instance {
	// No pooled connections, as in stopInstance: a pooled keep-alive to a process that has
	// since exited (or been replaced on the port by another echo) would answer this scan
	// with the old process's report — and now fail the proof, hiding the real echo.
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 2 * time.Second}
	nonce := randomNonce()
	disc := discoveryFor(authToken)
	found := make([]*Instance, lastPort-firstPort+1)
	var wg sync.WaitGroup
	for p := firstPort; p <= lastPort; p++ {
		wg.Add(1)
		go func(p int) {
			defer wg.Done()
			req, _ := http.NewRequest(http.MethodGet, "http://127.0.0.1:"+strconv.Itoa(p)+"/api/instance", nil)
			req.Header.Set(discoveryHeader, disc)
			req.Header.Set(nonceHeader, nonce)
			res, err := client.Do(req)
			if err != nil {
				return
			}
			defer res.Body.Close()
			var in Instance
			// Anything else listening on the port fails this check and is ignored.
			if res.StatusCode == http.StatusOK && json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&in) == nil && in.Root != "" && in.Port == p && verifyInstanceProof(in.Proof, nonce, in.Port, in.Root) {
				found[p-firstPort] = &in
			}
		}(p)
	}
	wg.Wait()
	out := []Instance{}
	for _, in := range found {
		if in != nil {
			out = append(out, *in)
		}
	}
	return out
}

func newApp(root string, port int) *App {
	p := strconv.Itoa(port)
	app := &App{
		root:  root,
		port:  port,
		sigs:  map[string]fileSig{},
		lsp:   newLSPManager(root),
		hosts: map[string]bool{"127.0.0.1:" + p: true, "localhost:" + p: true},
		done:  make(chan struct{}),

		drained: make(chan struct{}),
	}
	app.running = func() []Instance { return instances() }
	return app
}

func (a *App) routes() http.Handler {
	return a.guard(a.mux())
}

// mux is the app's routes without the request guard, which a workspace applies once for all its repositories.
func (a *App) mux() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/tree", a.handleTree)
	mux.HandleFunc("/api/file", a.handleFile)
	mux.HandleFunc("/api/raw", a.handleRaw)
	mux.HandleFunc("/api/lsp/servers", a.handleLSPServers)
	mux.HandleFunc("/api/lsp/definition", a.handleLSPDefinition)
	mux.HandleFunc("/api/lsp/tokens", a.handleLSPTokens)
	mux.HandleFunc("/api/git/status", a.handleGitStatus)
	mux.HandleFunc("/api/git", a.handleGit)
	mux.HandleFunc("/api/diff", a.handleDiff)
	// Not /api/log: ad and tracker blockers refuse requests to URLs that look like analytics logging.
	mux.HandleFunc("/api/history", a.handleLog)
	mux.HandleFunc("/api/commit", a.handleCommit)
	mux.HandleFunc("/api/blame", a.handleBlame)
	mux.HandleFunc("/api/search", a.handleSearch)
	a.addEndpoints(mux)
	mux.HandleFunc("/api/commit/contains", a.handleContains)
	mux.HandleFunc("/api/conflict", a.handleConflict)
	mux.HandleFunc("/api/reset/preview", a.handleResetPreview)
	mux.HandleFunc("/api/git/relation", a.handleRelation)
	mux.HandleFunc("/api/stream", a.handleStream)
	mux.HandleFunc("/api/config", a.handleConfig)
	mux.HandleFunc("/api/instance", a.handleInstance)
	mux.HandleFunc("/api/instances", a.handleInstances)
	mux.HandleFunc("/api/shutdown", a.handleShutdown)

	assets, err := fs.Sub(webFS, "web")
	if err != nil {
		panic(err)
	}
	files := http.FileServer(http.FS(assets))
	// Embedded files carry no modification time, so tell the browser to revalidate instead of guessing.
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f, ok := mermaidAsset(r.URL.Path); ok {
			serveMermaid(w, r, f)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		files.ServeHTTP(w, r)
	}))
	return mux
}

// The diagram renderer (vendor/mermaid.zip) ships zipped: mermaid's ESM build is 5.4 MB as
// loose files and 1.6 MB as a zip, and it is served out of the archive rather than unpacked into
// the binary. Only the pages with a mermaid fence ever ask for it.
const mermaidPrefix = "/vendor/mermaid/"

//go:embed vendor/mermaid.zip
var mermaidZip []byte

var mermaidFiles = func() map[string]*zip.File {
	r, err := zip.NewReader(bytes.NewReader(mermaidZip), int64(len(mermaidZip)))
	if err != nil {
		panic(err)
	}
	m := make(map[string]*zip.File, len(r.File))
	for _, f := range r.File {
		m[f.Name] = f
	}
	return m
}()

// mermaidAsset maps a request path to a file in the archive.
func mermaidAsset(urlPath string) (*zip.File, bool) {
	if !strings.HasPrefix(urlPath, mermaidPrefix) {
		return nil, false
	}
	name := strings.TrimPrefix(urlPath, mermaidPrefix)
	if strings.Contains(name, "..") {
		return nil, false
	}
	f, ok := mermaidFiles[name]
	if !ok || f.FileInfo().IsDir() {
		return nil, false
	}
	return f, true
}

func serveMermaid(w http.ResponseWriter, r *http.Request, f *zip.File) {
	rc, err := f.Open()
	if err != nil {
		http.Error(w, "cannot read asset", http.StatusInternalServerError)
		return
	}
	defer rc.Close()
	// A zip entry reads forwards only, so it is unpacked for the one response that asks for it.
	b, err := io.ReadAll(rc)
	if err != nil {
		http.Error(w, "cannot read asset", http.StatusInternalServerError)
		return
	}
	// .mjs is unknown to the mime package, and a module served as octet-stream is refused.
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	// The zip carries a modification time, so a reloading browser gets a 304 instead of the file.
	http.ServeContent(w, r, f.Name, f.Modified, bytes.NewReader(b))
}

// csp is what every page and asset is served under: echo loads nothing from elsewhere, runs no
// inline script, and cannot be framed.
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
	"font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// maxBody caps a request body; the largest legitimate one is a file being saved.
const maxBody = 64 << 20

// guard only admits requests from echo's own page: a foreign Host means DNS rebinding,
// a foreign Origin means another site, and a non-JSON write is a CSRF-style simple request.
func (a *App) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !a.hosts[r.Host] {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+r.Host {
			http.Error(w, "forbidden origin", http.StatusForbidden)
			return
		}
		if !a.authorized(w, r) {
			return
		}
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); ct != "application/json" {
				http.Error(w, "content type must be application/json", http.StatusUnsupportedMediaType)
				return
			}
		}
		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, maxBody)
		}
		next.ServeHTTP(w, r)
	})
}

// handleConfig reads the config from disk and applies a POST as a patch onto the file, so echo
// processes for different repositories, which share one config file, do not undo each other's settings.
// configMu serializes this process's read-modify-write of the shared config file across
// every App (a workspace's repositories share one file, §14) — the per-App a.mu could not,
// and it also guarded the sig cache, so holding it across the request decode let a slow
// POST body stall status lookups. The body is read before the lock; the lock covers only
// the fast load→patch→save. Cross-process exclusion would need a lockfile; each process
// reloads from disk per request, which bounds that race to simultaneous saves.
var configMu sync.Mutex

func (a *App) handleConfig(w http.ResponseWriter, r *http.Request) {
	var body []byte
	if r.Method != http.MethodGet {
		var err error
		if body, err = io.ReadAll(r.Body); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	configMu.Lock()
	defer configMu.Unlock()
	cfg := loadConfig()
	if body != nil {
		if err := json.Unmarshal(body, &cfg); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err := validateConfig(cfg); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err := saveConfig(cfg); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	writeJSON(w, cfg)
}

var themeName = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)

// validateConfig refuses settings the page could never have produced, so a stray POST cannot
// fill the config file with junk or crash the page that reads it back.
func validateConfig(c Config) error {
	if c.Theme != "" && !themeName.MatchString(c.Theme) {
		return errors.New("invalid theme name")
	}
	if !slices.Contains([]string{"", "unified", "split"}, c.DiffMode) {
		return errors.New("invalid diffMode")
	}
	if !slices.Contains([]string{"", "head", "index"}, c.GutterBase) {
		return errors.New("invalid gutterBase")
	}
	if !slices.Contains([]string{"", "line", "off"}, c.Blame) {
		return errors.New("invalid blame")
	}
	if len(c.TabOrder) > 8 {
		return errors.New("too many tab strips")
	}
	for k, ids := range c.TabOrder {
		if len(k) > 16 || len(ids) > 16 {
			return errors.New("invalid tab order")
		}
		for _, id := range ids {
			if !themeName.MatchString(id) {
				return errors.New("invalid tab id")
			}
		}
	}
	if len(c.Panels) > 8 {
		return errors.New("too many panels")
	}
	for _, p := range c.Panels {
		if !themeName.MatchString(p) {
			return errors.New("invalid panel name")
		}
	}
	if len(c.PanelSizes) > 8 {
		return errors.New("too many panel sizes")
	}
	for k, v := range c.PanelSizes {
		if !themeName.MatchString(k) || v < 0 || v > 4000 {
			return errors.New("invalid panel size")
		}
	}
	return validateEditorConfig(c)
}

func (a *App) handleInstance(w http.ResponseWriter, r *http.Request) {
	in := Instance{Root: a.root, Port: a.port}
	if nonce := r.Header.Get(nonceHeader); nonce != "" && a.token != "" {
		in.Proof = instanceProofFor(a.token, nonce, a.port, a.root)
	}
	if a.ws != nil {
		in.Repos, in.Changes, in.Details = a.ws.instanceInfo()
		writeJSON(w, in)
		return
	}
	if out, err := a.git("branch", "--show-current"); err == nil {
		in.Branch = strings.TrimSpace(out)
	}
	if out, err := a.git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"); err == nil {
		in.Changes = len(parsePorcelain(out))
	}
	writeJSON(w, in)
}

// handleInstances lists the running echo processes. The server asks its siblings, so the page
// never makes a cross-origin request and the Host/Origin guard stays strict.
func (a *App) handleInstances(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, instances())
}

// handleShutdown stops this process, or one other process when the page names its port. Stopping a
// sibling is the same request this process makes of itself, so the page never needs a
// cross-origin call and the Host/Origin guard still admits only echo's own pages.
func (a *App) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		// Port is the echo process to stop; 0 means this one.
		Port int `json:"port"`
		// All asks for every running process to stop, this one included.
		All bool `json:"all"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if req.All {
		// Ask the siblings first and this one last, so the list the page is looking at is still there.
		failed := []int{}
		for _, in := range a.running() {
			if in.Port != a.port && !stopInstance(in.Port) {
				failed = append(failed, in.Port)
			}
		}
		go a.shutdown("page")
		// Still 200: this process is stopping either way. The page reports the ports that did not.
		writeJSON(w, map[string]any{"ok": len(failed) == 0, "failed": failed})
		return
	}
	if req.Port == 0 || req.Port == a.port {
		go a.shutdown("page")
		writeJSON(w, map[string]bool{"ok": true})
		return
	}
	if req.Port < firstPort || req.Port > lastPort {
		http.Error(w, "port is outside the range echo uses", http.StatusBadRequest)
		return
	}
	if !stopInstance(req.Port) {
		http.Error(w, "no echo is running on that port", http.StatusNotFound)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// probeInstance verifies that one port answers as an echo of this user — the discovery
// credential plus a nonce, answered by the identity-bound proof — and returns its instance
// report. It is the one-port form of instances()' scan, for servers on an explicit
// out-of-range -port that the scan range never sees.
func probeInstance(port int) (Instance, bool) {
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 2 * time.Second}
	nonce := randomNonce()
	req, err := http.NewRequest(http.MethodGet, "http://127.0.0.1:"+strconv.Itoa(port)+"/api/instance", nil)
	if err != nil {
		return Instance{}, false
	}
	req.Header.Set(discoveryHeader, discoveryFor(authToken))
	req.Header.Set(nonceHeader, nonce)
	res, err := client.Do(req)
	if err != nil {
		return Instance{}, false
	}
	defer res.Body.Close()
	var in Instance
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&in) != nil {
		return Instance{}, false
	}
	if in.Port != port || !verifyInstanceProof(in.Proof, nonce, in.Port, in.Root) {
		return Instance{}, false
	}
	return in, true
}

// stopInstance asks the echo on a port to stop, and reports whether one was there to answer.
func stopInstance(port int) bool {
	// Its own transport, without pooled connections. A pooled one would be a keep-alive connection
	// to a process that has since exited, and Go does not retry a POST, so the stop would be sent
	// into a closed socket and the sibling would keep running.
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 2 * time.Second}
	// Probe first with the discovery credential: only a listener that proves knowledge of the
	// shared token (the instance proof for our nonce) may receive the shutdown bearing the real
	// token. Anything else on the port never sees it.
	if _, ok := probeInstance(port); !ok {
		return false
	}
	req, err := http.NewRequest(http.MethodPost, "http://127.0.0.1:"+strconv.Itoa(port)+"/api/shutdown", strings.NewReader("{}"))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(tokenHeader, authToken)
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 1<<16))
	return res.StatusCode == http.StatusOK
}

// shutdown asks the server to stop, once. It ends the status stream first, because that handler
// waits for a tick and would otherwise hold the drain open; then it gives in-flight requests the
// grace period, and closes what is left.
func (a *App) shutdown(why string) {
	a.stop.Do(func() {
		if a.drained != nil {
			defer close(a.drained)
		}
		if a.done != nil {
			close(a.done)
		}
		// Language servers exit the way the protocol says, so a Ctrl-C leaves no gopls behind.
		stopAllLSP()
		if a.srv == nil {
			return
		}
		fmt.Printf("echo %s is stopping (%s)\n", a.root, why)
		ctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
		defer cancel()
		if err := a.srv.Shutdown(ctx); err != nil {
			_ = a.srv.Close()
		}
	})
}

// badConfig is the malformed config content last preserved beside config.json.
var badConfig []byte

func loadConfig() Config {
	cfg := Config{DiffMode: "unified", GutterBase: "head", Blame: "line", Panels: []string{"tree", "editor", "git"}, PanelSizes: map[string]int{},
		Renames: true, WordDiff: true, Indent: "auto", FontSize: 13, IndentGuides: true, Sticky: true, AutoClose: true, Occurrences: true, WorkspaceBar: true, Trace: true}
	data, err := os.ReadFile(configPath())
	if err == nil {
		if json.Unmarshal(data, &cfg) != nil && !bytes.Equal(data, badConfig) {
			// A hand edit with a syntax error: keep it, because the next setting change saves
			// defaults over it. Preserved once per distinct content, not on every load.
			badConfig = data
			_ = os.WriteFile(configPath()+".bad", data, 0o600)
		}
	}
	// The editor's text is never smaller than the 13px floor; an older config with 11 or 12 is raised.
	if cfg.FontSize < minFontSize {
		cfg.FontSize = minFontSize
	}
	return cfg
}

const minFontSize = 13

func saveConfig(cfg Config) error {
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(configPath(), data)
}

// writeAtomic replaces a file in one rename, so another echo process never reads a half-written one.
func writeAtomic(name string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(name), 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(name), filepath.Base(name)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), name)
}

// ports.json maps repository roots to the port each last used; it lives beside config.json.
func portsPath() string {
	return filepath.Join(filepath.Dir(configPath()), "ports.json")
}

func loadPorts() map[string]int {
	ports := map[string]int{}
	if data, err := os.ReadFile(portsPath()); err == nil {
		_ = json.Unmarshal(data, &ports)
	}
	if ports == nil { // a file holding null
		ports = map[string]int{}
	}
	return ports
}

// rememberPort records root's port and forgets any other repository that had it, which keeps
// the file to at most one entry per port in the range.
func rememberPort(root string, port int) {
	ports := loadPorts()
	for r, p := range ports {
		if p == port || p < firstPort || p > lastPort {
			delete(ports, r)
		}
	}
	ports[root] = port
	if data, err := json.MarshalIndent(ports, "", "  "); err == nil {
		_ = writeAtomic(portsPath(), data)
	}
}

func configPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = "."
	}
	return filepath.Join(dir, "echo", "config.json")
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func openBrowser(url string) error {
	if runtime.GOOS == "darwin" {
		return exec.Command("open", url).Start()
	}
	return exec.Command("xdg-open", url).Start()
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}

// authToken is this user's secret, read once at start. Sibling echo processes share it, so they can
// ask each other for their status and ask each other to stop.
var authToken string

const (
	tokenHeader = "X-Echo-Token"
	tokenCookie = "echo_token"
	// discoveryHeader carries a credential derived from the token (see discoveryFor);
	// nonceHeader carries the per-scan random the instance proof is computed over.
	discoveryHeader = "X-Echo-Discovery"
	nonceHeader     = "X-Echo-Nonce"
)

// loadToken returns the per-user secret, creating it (mode 0600, beside config.json) on first run.
// Another macOS user or a process that cannot read the file cannot call echo's API, even though the
// port is on loopback.
func loadToken() string {
	path := filepath.Join(filepath.Dir(configPath()), "token")
	if b, err := os.ReadFile(path); err == nil && len(strings.TrimSpace(string(b))) >= 32 {
		return strings.TrimSpace(string(b))
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		fatal(err)
	}
	tok := hex.EncodeToString(raw)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err == nil {
		// Publish atomically: write a complete temp file, then link it into place. The link
		// either wins — our token, whole before the name ever appeared — or loses to a
		// concurrent first run, whose token we read back. The old create-empty-then-write
		// raced: a loser re-read the still-empty file, overwrote it with its own token,
		// and the winner kept a different unsaved one, so two first-run processes ended
		// up proof-invisible to each other.
		if tmp, err := os.CreateTemp(filepath.Dir(path), ".token-*"); err == nil {
			defer os.Remove(tmp.Name())
			if _, werr := tmp.WriteString(tok + "\n"); werr == nil && tmp.Close() == nil && os.Link(tmp.Name(), path) == nil {
				return tok
			}
			_ = tmp.Close() // already closed on the paths above; harmless
			if b, err := os.ReadFile(path); err == nil && len(strings.TrimSpace(string(b))) >= 32 {
				return strings.TrimSpace(string(b)) // the winner's token
			}
			// The existing file is empty or truncated (a crash before anyone published):
			// replace it rather than leaving every launch with its own unsaved token.
			_ = os.Remove(path)
			if err := os.Link(tmp.Name(), path); err == nil {
				return tok
			}
			_ = writeAtomic(path, []byte(tok+"\n"))
		}
	}
	return tok
}

// discoveryFor derives the credential a sibling scan presents instead of the token itself.
// Knowing it lets a listener answer /api/instance (and read the report), but it verifies
// nothing and unlocks nothing else; the reply's proof is what demonstrates knowledge of the
// token, and only a proven echo is ever sent the token (stopInstance).
func discoveryFor(token string) string {
	if token == "" {
		return ""
	}
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte("echo-instance-discovery-v1"))
	return hex.EncodeToString(mac.Sum(nil))
}

// instanceProofFor binds the proof to the claimed identity (port and root): a proof relayed
// from a genuine echo elsewhere proves that echo, not the listener returning it — its port
// and root differ, so the MAC does not verify for the claimed identity and the reply (or a
// stop probe) is rejected. Without the binding, a listener could relay a scan's nonce to a
// real echo, copy its proof, and harvest the token stopInstance then sends it.
func instanceProofFor(token, nonce string, port int, root string) string {
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte("echo-instance-proof-v1:" + nonce + ":" + strconv.Itoa(port) + ":" + root))
	return hex.EncodeToString(mac.Sum(nil))
}

func randomNonce() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return ""
	}
	return hex.EncodeToString(b)
}

// verifyInstanceProof reports whether an instance reply proved knowledge of this user's
// token for this scan's nonce and the identity (port, root) the reply claims. With no token
// set (unit tests) there is nothing to verify against and every reply passes, as before.
func verifyInstanceProof(proof, nonce string, port int, root string) bool {
	if authToken == "" {
		return true
	}
	if nonce == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(proof), []byte(instanceProofFor(authToken, nonce, port, root))) == 1
}

// authorized admits a request that carries the token: in the cookie (the page), or the header (a
// sibling process). The link echo opens carries it once as ?t=, which becomes the cookie.
func (a *App) authorized(w http.ResponseWriter, r *http.Request) bool {
	if a.token == "" {
		return true
	}
	if r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/") && subtle.ConstantTimeCompare([]byte(r.URL.Query().Get("t")), []byte(a.token)) == 1 {
		http.SetCookie(w, &http.Cookie{Name: tokenCookie, Value: a.token, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: 365 * 24 * 3600})
		http.Redirect(w, r, r.URL.Path, http.StatusSeeOther)
		return false
	}
	// Sibling discovery: the derived credential admits only this GET, so a listener that
	// harvests it during a scan (or replays it) learns instance facts and nothing more —
	// never API access. The round-trip proof in handleInstance is what proves the other
	// side knows the token itself.
	if r.Method == http.MethodGet && r.URL.Path == "/api/instance" &&
		subtle.ConstantTimeCompare([]byte(r.Header.Get(discoveryHeader)), []byte(discoveryFor(a.token))) == 1 {
		return true
	}
	got := r.Header.Get(tokenHeader)
	if c, err := r.Cookie(tokenCookie); err == nil {
		got = c.Value
	}
	if subtle.ConstantTimeCompare([]byte(got), []byte(a.token)) == 1 {
		return true
	}
	http.Error(w, "echo: this request has no access token. Open echo with the echo-desk command in the repository's folder.", http.StatusUnauthorized)
	return false
}

// validateEditorConfig checks the editor's numeric and enumerated settings.
func validateEditorConfig(c Config) error {
	if !slices.Contains([]string{"", "auto", "tabs", "spaces"}, c.Indent) {
		return errors.New("invalid indent")
	}
	if !slices.Contains([]string{"", "off", "delay", "blur"}, c.Autosave) {
		return errors.New("invalid autosave")
	}
	if c.ExternalEditor != "" {
		if _, ok := editorCommands[c.ExternalEditor]; !ok {
			return errors.New("invalid external editor")
		}
	}
	if c.TabSize < 0 || c.TabSize > 16 || c.FontSize < 0 || c.FontSize > 32 || c.Ruler < 0 || c.Ruler > 300 {
		return errors.New("a number is out of range")
	}
	return nil
}
