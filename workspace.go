package main

import (
	"context"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// A workspace is a folder that is not a repository but holds some. One echo process serves it:
// every child repository is its own App, reached under /r/<id>/ with the prefix stripped, and the
// folder itself is one more App (files only) under filesID. Nothing about an App knows it is in a
// workspace, so a repository behaves exactly as it does when it is served alone.
const (
	filesID = "_files"
	// wsDepth is how many folder levels below the workspace are searched for repositories.
	wsDepth = 1
	// wsInterval is how often the overview looks at every repository, and wsParallel how many Git
	// processes it runs at once. The open repository's own status stream still polls every two seconds.
	wsInterval = 5 * time.Second
	wsParallel = 3
	// wsFresh is how long /ws/repos reuses its last answer. Every repository page asks for it on load,
	// so switching quickly would otherwise run a Git status in every repository for each switch.
	wsFresh = 2 * time.Second
)

// snapCache lets concurrent /ws/repos requests share one computation and reuse it briefly.
type snapCache struct {
	mu   sync.Mutex
	data []byte
	at   time.Time
	gen  int           // bumped by invalidate, so a computation that began before it is not kept
	wait chan struct{} // closed when the computation in flight finishes
}

type wsRepo struct {
	ID   string
	Name string
	Root string
	app  *App
	mux  *http.ServeMux
}

type Workspace struct {
	root string
	host *App // the folder itself: its files, and the process's config, instance and shutdown routes
	hub  statusHub
	snap snapCache

	mu    sync.RWMutex
	repos []*wsRepo
	byID  map[string]*wsRepo
	depth int
}

// isRepoRoot reports whether dir holds a .git entry (a directory, or a file in a linked worktree).
func isRepoRoot(dir string) bool {
	_, err := os.Lstat(filepath.Join(dir, ".git"))
	return err == nil
}

// discoverRepos returns the repositories below dir, depth folder levels down. Hidden and build
// folders are not searched (a repository with such a name is still found), symbolic links are not
// followed, and a repository's own subfolders are not searched.
func discoverRepos(dir string, depth int) []string {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range ents {
		if !e.IsDir() || e.Type()&fs.ModeSymlink != 0 || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		p := filepath.Join(dir, e.Name())
		if isRepoRoot(p) {
			out = append(out, p)
		} else if depth > 1 && !skipDir(e.Name()) {
			out = append(out, discoverRepos(p, depth-1)...)
		}
	}
	return out
}

// repoID names a repository by its path under the workspace, with "/" written as "~" so it is one URL segment.
func repoID(root, repo string) string {
	rel, err := filepath.Rel(root, repo)
	if err != nil {
		rel = filepath.Base(repo)
	}
	return strings.ReplaceAll(filepath.ToSlash(rel), "/", "~")
}

func newWorkspace(root string, port int, found []string, token string) *Workspace {
	w := &Workspace{root: root, depth: wsDepth, byID: map[string]*wsRepo{}}
	w.host = newApp(root, port)
	// The host's token is set before setRepos creates the child Apps (which copy it):
	// children created with an empty token would fail open if one's mux were ever served
	// without the host guard. The guard wraps the workspace's routes, so this was latent.
	w.host.token = token
	w.host.noGit = true
	w.host.ws = w
	w.host.skipRel = w.isRepoRel
	w.setRepos(found)
	return w
}

// setRepos makes the repository list match found, keeping the App of any repository already served.
func (w *Workspace) setRepos(found []string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	old := map[string]*wsRepo{}
	for _, r := range w.repos {
		old[r.Root] = r
	}
	// A repository that is gone from the folder takes its language servers with it.
	kept := map[string]bool{}
	for _, p := range found {
		kept[p] = true
	}
	for root, r := range old {
		if !kept[root] && r.app != w.host {
			go r.app.lsp.close()
		}
	}
	w.repos, w.byID = nil, map[string]*wsRepo{filesID: {ID: filesID, Name: "Workspace files", Root: w.root, app: w.host, mux: w.host.mux()}}
	for _, p := range found {
		r := old[p]
		if r == nil {
			app := newApp(p, w.host.port)
			app.token, app.done = w.host.token, w.host.done
			r = &wsRepo{ID: repoID(w.root, p), Root: p, app: app, mux: app.mux()}
			r.Name = strings.ReplaceAll(r.ID, "~", "/")
		}
		w.repos = append(w.repos, r)
		w.byID[r.ID] = r
	}
	sort.Slice(w.repos, func(i, j int) bool { return w.repos[i].ID < w.repos[j].ID })
}

func (w *Workspace) rescan() { w.setRepos(discoverRepos(w.root, w.depth)) }

// isRepoRel reports whether a path under the workspace is a repository or inside one, so the
// workspace's own file tree leaves it out.
func (w *Workspace) isRepoRel(rel string) bool {
	w.mu.RLock()
	defer w.mu.RUnlock()
	for _, r := range w.repos {
		if r.ID == strings.ReplaceAll(rel, "/", "~") {
			return true
		}
	}
	return false
}

func (w *Workspace) lookup(id string) *wsRepo {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.byID[id]
}

func (w *Workspace) list() []*wsRepo {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return append([]*wsRepo(nil), w.repos...)
}

// instanceInfo is what the workspace's entry in the repository switcher reports:
// its repositories' ids and roots (so echo started inside one opens it there), the
// total change count, and one summary per repository (so the switcher can list every
// repository grouped under its workspace). The summaries are computed once and reused
// for both, so reporting details costs no extra Git work.
func (w *Workspace) instanceInfo() (map[string]string, int, []RepoSummary) {
	// From the same cached snapshot /ws/repos serves: a sibling scan (2s client timeout)
	// must not rerun git status in every repository uncached, or a large workspace
	// intermittently vanishes from the switcher and cannot be stopped.
	var sums []RepoSummary
	var snap struct {
		Repos []RepoSummary `json:"repos"`
	}
	if err := json.Unmarshal(w.cachedSnapshot(context.Background()), &snap); err == nil {
		sums = snap.Repos
	}
	if sums == nil {
		sums = w.summaries()
	}
	repos := map[string]string{}
	changes := 0
	for _, s := range sums {
		repos[s.ID] = s.Root
		changes += s.Files
	}
	return repos, changes, sums
}

// RepoSummary is one row of the overview: where a repository is and how much is changed in it.
type RepoSummary struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Root      string `json:"root"`
	Branch    string `json:"branch"`
	Upstream  bool   `json:"upstream"`
	Ahead     int    `json:"ahead"`
	Behind    int    `json:"behind"`
	Staged    int    `json:"staged"`
	Unstaged  int    `json:"unstaged"`
	Untracked int    `json:"untracked"`
	Conflicts int    `json:"conflicts"`
	Files     int    `json:"files"` // changed files, each counted once (staged and unstaged edits of one file are two above)
	Error     string `json:"error,omitempty"`
}

// wsSummaryTimeout bounds one repository's status read in a workspace summary: without a
// deadline a single hung git wedges every summary (and, through the snapshot cache's
// semaphore, the whole /ws/repos answer).
const wsSummaryTimeout = 10 * time.Second

// summary reads a repository's branch, ahead/behind and change counts with one Git process.
func (a *App) summary() RepoSummary {
	var s RepoSummary
	ctx, cancel := context.WithTimeout(context.Background(), wsSummaryTimeout)
	defer cancel()
	out, err := a.gitContext(ctx, "status", "--porcelain=v1", "-z", "--branch", "--no-renames", "--untracked-files=all")
	if err != nil {
		s.Error = err.Error()
		return s
	}
	head, rest, _ := strings.Cut(out, "\x00")
	s.Branch, s.Upstream, s.Ahead, s.Behind = parseBranchLine(head)
	entries := parsePorcelain(rest)
	s.Files = len(entries)
	for _, c := range entries {
		switch {
		case c.Conflict:
			s.Conflicts++
		case c.Code == "??":
			s.Untracked++
		default:
			if c.Code[0] != ' ' {
				s.Staged++
			}
			if c.Code[1] != ' ' {
				s.Unstaged++
			}
		}
	}
	return s
}

// parseBranchLine reads the "## branch...upstream [ahead 1, behind 2]" header of `status --branch`.
func parseBranchLine(h string) (branch string, upstream bool, ahead, behind int) {
	h = strings.TrimPrefix(h, "## ")
	switch {
	case strings.HasPrefix(h, "No commits yet on "):
		return strings.TrimPrefix(h, "No commits yet on "), false, 0, 0
	case strings.HasPrefix(h, "HEAD (no branch)"):
		return "detached", false, 0, 0
	}
	name, tail, hasUp := strings.Cut(h, "...")
	if !hasUp {
		return name, false, 0, 0
	}
	if i := strings.Index(tail, " ["); i >= 0 {
		counts := strings.TrimSuffix(tail[i+2:], "]")
		for _, part := range strings.Split(counts, ", ") {
			switch {
			case strings.HasPrefix(part, "ahead "):
				ahead, _ = strconv.Atoi(strings.TrimPrefix(part, "ahead "))
			case strings.HasPrefix(part, "behind "):
				behind, _ = strconv.Atoi(strings.TrimPrefix(part, "behind "))
			}
		}
		// "gone" means the upstream branch was deleted on the remote.
		return name, counts != "gone", ahead, behind
	}
	return name, true, 0, 0
}

// eachRepo runs fn on every repository, wsParallel at a time, and returns the results in list order.
func eachRepo[T any](repos []*wsRepo, fn func(*wsRepo) T) []T {
	out := make([]T, len(repos))
	sem := make(chan struct{}, wsParallel)
	var wg sync.WaitGroup
	for i, r := range repos {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			out[i] = fn(r)
		}()
	}
	wg.Wait()
	return out
}

func (w *Workspace) summaries() []RepoSummary {
	return eachRepo(w.list(), func(r *wsRepo) RepoSummary {
		s := r.app.summary()
		s.ID, s.Name, s.Root = r.ID, r.Name, r.Root
		return s
	})
}

func (w *Workspace) snapshot() []byte {
	data, _ := json.Marshal(map[string]any{"repos": w.summaries()})
	return data
}

// cachedSnapshot is snapshot for /ws/repos: callers that arrive while one is being computed wait for
// it (or give up when their request dies, returning nil), and an answer under wsFresh old is reused.
func (w *Workspace) cachedSnapshot(ctx context.Context) []byte {
	c := &w.snap
	for {
		c.mu.Lock()
		if c.data != nil && time.Since(c.at) < wsFresh {
			d := c.data
			c.mu.Unlock()
			return d
		}
		if c.wait != nil {
			ch := c.wait
			c.mu.Unlock()
			select {
			case <-ch:
				continue
			case <-ctx.Done():
				return nil
			}
		}
		ch, gen := make(chan struct{}), c.gen
		c.wait = ch
		c.mu.Unlock()
		data := w.snapshot()
		c.mu.Lock()
		if gen == c.gen {
			c.data, c.at = data, time.Now()
		}
		c.wait = nil
		close(ch)
		c.mu.Unlock()
		return data
	}
}

// invalidateSnapshot drops the cached answer after something changed that it would not show yet.
func (w *Workspace) invalidateSnapshot() {
	w.snap.mu.Lock()
	w.snap.gen++
	w.snap.at = time.Time{}
	w.snap.mu.Unlock()
}

// RepoChanges is one repository's changed files, for the overview's all-changes list.
type RepoChanges struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Branch  string   `json:"branch"`
	Changes []Change `json:"changes"`
}

func (w *Workspace) changes() []RepoChanges {
	all := eachRepo(w.list(), func(r *wsRepo) RepoChanges {
		st := r.app.gitStatus()
		return RepoChanges{ID: r.ID, Name: r.Name, Branch: st.Branch, Changes: st.Changes}
	})
	out := []RepoChanges{}
	for _, rc := range all {
		if len(rc.Changes) > 0 {
			out = append(out, rc)
		}
	}
	return out
}

// RepoResult is what one repository answered to a fetch or pull from the overview.
type RepoResult struct {
	ID      string `json:"id"`
	OK      bool   `json:"ok"`
	Skipped bool   `json:"skipped,omitempty"`
	Message string `json:"message"`
}

// netAll runs one network action on every repository. A repository already busy with its own
// fetch, pull or push is skipped, as it would be refused from its own page.
func (w *Workspace) netAll(pull bool) []RepoResult {
	return eachRepo(w.list(), func(r *wsRepo) RepoResult {
		res := RepoResult{ID: r.ID}
		req := gitRequest{Action: "fetch"}
		if pull {
			s := r.app.summary()
			switch {
			case s.Error != "":
				res.Skipped, res.Message = true, s.Error
				return res
			case !s.Upstream || s.Behind == 0 || s.Ahead > 0 || s.Staged+s.Unstaged+s.Conflicts > 0:
				res.Skipped, res.Message = true, "nothing to fast-forward, or it has local work"
				return res
			}
			req = gitRequest{Action: "pull", Strategy: "ff-only"}
		}
		if !r.app.net.TryLock() {
			res.Skipped, res.Message = true, "another fetch, pull, or push is still running"
			return res
		}
		defer r.app.net.Unlock()
		out, err := r.app.network(req)
		res.OK, res.Message = err == nil, strings.TrimSpace(out)
		if err != nil && res.Message == "" {
			res.Message = err.Error()
		}
		return res
	})
}

func (w *Workspace) routes() http.Handler {
	mux := http.NewServeMux()
	hostMux := w.host.mux()
	mux.HandleFunc("/ws/repos", func(w2 http.ResponseWriter, r *http.Request) {
		data := w.cachedSnapshot(r.Context())
		if data == nil {
			http.Error(w2, "request cancelled while computing the workspace summary", http.StatusServiceUnavailable)
			return
		}
		w2.Header().Set("Content-Type", "application/json")
		_, _ = w2.Write(data)
	})
	// The other echo processes on this machine, so the switcher can reach repositories outside the workspace.
	mux.HandleFunc("/ws/instances", w.host.handleInstances)
	mux.HandleFunc("/ws/shutdown", w.host.handleShutdown)
	mux.HandleFunc("/ws/stream", w.handleStream)
	mux.HandleFunc("/ws/changes", func(w2 http.ResponseWriter, r *http.Request) { writeJSON(w2, w.changes()) })
	mux.HandleFunc("/ws/fetch", func(w2 http.ResponseWriter, r *http.Request) { w.handleNet(w2, r, false) })
	mux.HandleFunc("/ws/pull", func(w2 http.ResponseWriter, r *http.Request) { w.handleNet(w2, r, true) })
	mux.HandleFunc("/ws/rescan", func(w2 http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w2, "POST only", http.StatusMethodNotAllowed)
			return
		}
		w.rescan()
		w.invalidateSnapshot()
		w2.Header().Set("Content-Type", "application/json")
		_, _ = w2.Write(w.snapshot())
	})
	mux.HandleFunc("/r/", w.serveRepo)
	mux.HandleFunc("/", func(w2 http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			w2.Header().Set("Cache-Control", "no-cache")
			assets, _ := fs.Sub(webFS, "web")
			http.ServeFileFS(w2, r, assets, "workspace.html")
			return
		}
		hostMux.ServeHTTP(w2, r)
	})
	return w.host.guard(mux)
}

func (w *Workspace) handleStream(w2 http.ResponseWriter, r *http.Request) {
	flusher, ok := w2.(http.Flusher)
	if !ok {
		http.Error(w2, "stream unsupported", http.StatusInternalServerError)
		return
	}
	w2.Header().Set("Content-Type", "text/event-stream")
	w2.Header().Set("Cache-Control", "no-cache")
	w2.Header().Set("Connection", "keep-alive")
	ch := w.hub.subscribeTo(pollSource{produce: w.snapshot, done: w.host.done, interval: wsInterval})
	serveStream(w2, r, flusher, w.host.done, ch, &w.hub)
}

func (w *Workspace) handleNet(w2 http.ResponseWriter, r *http.Request, pull bool) {
	if r.Method != http.MethodPost {
		http.Error(w2, "POST only", http.StatusMethodNotAllowed)
		return
	}
	res := w.netAll(pull)
	w.invalidateSnapshot()
	writeJSON(w2, res)
}

// serveRepo hands /r/<id>/<rest> to that repository's own routes as /<rest>. The id must be one
// the workspace discovered, so a request can never name a folder of its own choosing.
func (w *Workspace) serveRepo(w2 http.ResponseWriter, r *http.Request) {
	id, sub, slash := strings.Cut(strings.TrimPrefix(r.URL.Path, "/r/"), "/")
	repo := w.lookup(id)
	if repo == nil {
		http.NotFound(w2, r)
		return
	}
	if !slash {
		http.Redirect(w2, r, "/r/"+url.PathEscape(id)+"/", http.StatusSeeOther)
		return
	}
	sub = "/" + sub
	// Stopping the process, and listing its siblings, belong to the workspace, not to one repository.
	switch sub {
	case "/api/shutdown", "/api/instance", "/api/instances":
		http.NotFound(w2, r)
		return
	}
	r2 := r.Clone(r.Context())
	r2.URL.Path, r2.URL.RawPath = sub, ""
	repo.mux.ServeHTTP(w2, r2)
}
