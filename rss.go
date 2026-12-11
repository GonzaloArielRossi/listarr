package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	rssInterval   = 5 * time.Minute
	maxRSSSources = 12
)

type rssSource struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	URL  string `json:"url"`
}

type rssRelease struct {
	ReleaseYear string    `json:"release_year,omitempty"`
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Tracker     string    `json:"tracker"`
	Kind        string    `json:"kind"`
	Category    string    `json:"category"`
	URL         string    `json:"url"`
	Published   time.Time `json:"published,omitempty"`
	Poster      string    `json:"poster_path,omitempty"`
	TMDBID      int       `json:"tmdb_id,omitempty"`
	IMDbID      string    `json:"imdb_id,omitempty"`
}

type rssFeed struct {
	source  rssSource
	mu      sync.Mutex
	checked time.Time
	failed  bool
	items   []rssRelease
}

type rssTitleMetadata struct {
	Kind        string `json:"kind,omitempty"`
	PosterPath  string `json:"poster_path"`
	ReleaseDate string `json:"release_date"`
}

type cachedRSSTitle struct {
	metadata rssTitleMetadata
	expires  time.Time
}

type rssService struct {
	mu            sync.Mutex
	path          string
	feeds         []*rssFeed
	client        *http.Client
	tmdb          tmdb
	titles        map[string]cachedRSSTitle
	metadataSlots chan struct{}
}

func openRSS(path string, catalog tmdb) (*rssService, error) {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DialContext = dialRSS
	service := &rssService{
		path: path, tmdb: catalog, client: &http.Client{
			Transport: transport, Timeout: 8 * time.Second,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 4 || !strings.EqualFold(req.URL.Host, via[0].URL.Host) ||
					(req.URL.Scheme != via[0].URL.Scheme && req.URL.Scheme != "https") || req.URL.User != nil {
					return http.ErrUseLastResponse
				}
				return nil
			},
		},
		titles: make(map[string]cachedRSSTitle), metadataSlots: make(chan struct{}, 6),
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return service, nil
	}
	if err != nil {
		return nil, err
	}
	var sources []rssSource
	if err := json.Unmarshal(data, &sources); err != nil {
		return nil, err
	}
	for _, source := range sources {
		if rssURL(source.URL) == nil {
			return nil, errors.New("invalid saved RSS URL")
		}
		service.feeds = append(service.feeds, &rssFeed{source: source})
	}
	return service, nil
}

// A feed is fetched from Listarr's server, so resolve and pin a public address
// before dialing. Re-check every new connection, including after a redirect.
func dialRSS(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	dialer := net.Dialer{Timeout: 3 * time.Second}
	for _, ip := range addresses {
		ip = ip.Unmap()
		if !ip.IsGlobalUnicast() || ip.IsPrivate() || netip.MustParsePrefix("100.64.0.0/10").Contains(ip) ||
			(ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip)) {
			continue
		}
		conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if err == nil {
			return conn, nil
		}
	}
	return nil, errors.New("could not connect to a public feed address")
}

func (s *rssService) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/rss/sources", s.listSources)
	mux.HandleFunc("POST /api/rss/sources", s.addSource)
	mux.HandleFunc("DELETE /api/rss/sources/{id}", s.deleteSource)
	mux.HandleFunc("GET /api/releases", s.releases)
	mux.HandleFunc("GET /api/releases/{id}/poster", s.poster)
}

func (s *rssService) snapshot() []*rssFeed {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.feeds)
}

type publicRSSSource struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Host string `json:"host"`
}

func publicSource(source rssSource) publicRSSSource {
	u, _ := url.Parse(source.URL)
	return publicRSSSource{source.ID, source.Name, u.Hostname()}
}

func (s *rssService) listSources(w http.ResponseWriter, _ *http.Request) {
	out := []publicRSSSource{}
	for _, feed := range s.snapshot() {
		out = append(out, publicSource(feed.source))
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *rssService) save(feeds []*rssFeed) error {
	sources := make([]rssSource, 0, len(feeds))
	for _, feed := range feeds {
		sources = append(sources, feed.source)
	}
	if err := saveJSON(s.path, sources); err != nil {
		return err
	}
	s.feeds = feeds
	return nil
}

func rssURL(raw string) *url.URL {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return nil
	}
	return u
}

func (s *rssService) addSource(w http.ResponseWriter, r *http.Request) {
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mediaType != "application/json" {
		writeError(w, http.StatusUnsupportedMediaType, "Expected JSON feed settings.")
		return
	}
	var input struct{ Name, URL string }
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	if decoder.Decode(&input) != nil || !errors.Is(decoder.Decode(new(any)), io.EOF) {
		writeError(w, http.StatusBadRequest, "Enter a valid RSS link.")
		return
	}
	u := rssURL(input.URL)
	name := strings.TrimSpace(input.Name)
	if u == nil || len(name) > 100 {
		writeError(w, http.StatusBadRequest, "Enter a full RSS or Atom link and a tracker name up to 100 bytes.")
		return
	}
	u.RawQuery = strings.NewReplacer(`\&`, "&", "&amp;", "&").Replace(u.RawQuery)
	u.Fragment = ""
	if name == "" {
		name = u.Hostname()
	}
	feed := &rssFeed{source: rssSource{rand.Text(), name, u.String()}}
	items, err := s.fetchFeed(r.Context(), feed.source)
	if err != nil {
		writeError(w, http.StatusBadGateway, "Could not read this feed. Check the RSS link and its access key.")
		return
	}
	feed.items, feed.checked = items, time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, existing := range s.feeds {
		if existing.source.URL == feed.source.URL {
			writeError(w, http.StatusConflict, "This feed is already configured.")
			return
		}
	}
	if len(s.feeds) >= maxRSSSources {
		writeError(w, http.StatusBadRequest, "You can configure up to 12 feeds.")
		return
	}
	if s.save(append(slices.Clone(s.feeds), feed)) != nil {
		writeError(w, http.StatusInternalServerError, "Could not save the RSS feed.")
		return
	}
	writeJSON(w, http.StatusCreated, publicSource(feed.source))
}

func (s *rssService) deleteSource(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	feeds := slices.DeleteFunc(slices.Clone(s.feeds), func(feed *rssFeed) bool { return feed.source.ID == r.PathValue("id") })
	if len(feeds) != len(s.feeds) && s.save(feeds) != nil {
		writeError(w, http.StatusInternalServerError, "Could not remove the RSS feed.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type rssLink struct {
	Text string `xml:",chardata"`
	Href string `xml:"href,attr"`
	Rel  string `xml:"rel,attr"`
	URL  string `xml:"url,attr"`
}

type rssEntry struct {
	Title       string    `xml:"title"`
	GUID        string    `xml:"guid"`
	Links       []rssLink `xml:"link"`
	Comments    string    `xml:"comments"`
	Enclosure   rssLink   `xml:"enclosure"`
	Description string    `xml:"description"`
	Summary     string    `xml:"summary"`
	Content     string    `xml:"encoded"`
	AtomContent string    `xml:"http://www.w3.org/2005/Atom content"`
	Media       []rssLink `xml:"http://search.yahoo.com/mrss/ content"`
	Date        string    `xml:"pubDate"`
	RDFDate     string    `xml:"http://purl.org/dc/elements/1.1/ date"`
	Published   string    `xml:"published"`
	Updated     string    `xml:"updated"`
	Categories  []struct {
		Text string `xml:",chardata"`
		Term string `xml:"term,attr"`
	} `xml:"category"`
	Thumbnail  rssLink `xml:"thumbnail"`
	Attributes []struct {
		Name  string `xml:"name,attr"`
		Value string `xml:"value,attr"`
	} `xml:"attr"`
}

var (
	unitFeedPath       = regexp.MustCompile(`(?i)/rss/[0-9]+\.[a-z0-9_-]+/?$`)
	unitDownloadPath   = regexp.MustCompile(`(?i)/(?:torrent|torrents)/download/([0-9]+)(?:\.[a-z0-9_-]+)?/?$`)
	unitPostPath       = regexp.MustCompile(`(?i)/(?:torrent|torrents)/[0-9]+/?$`)
	phpDownloadPath    = regexp.MustCompile(`(?i)^(.*)/download\.php/([0-9]+)/[^/]+/.+`)
	rssTMDB            = regexp.MustCompile(`(?i)themoviedb\.org/(movie|tv)/([0-9]+)`)
	rssIMDb            = regexp.MustCompile(`(?i)imdb\.com/(?:[a-z]{2}(?:-[a-z]{2})?/)?title/(tt[0-9]+)`)
	rssIMDbID          = regexp.MustCompile(`(?i)\btt[0-9]{7,}\b`)
	rssDescriptionYear = regexp.MustCompile(`(?i)\baño:\s*(?:\[/b\]\s*)?((?:19|20)[0-9]{2})\b`)
	rssPosterURL       = regexp.MustCompile(`(?i)https?://image\.tmdb\.org/t/p/(?:original|w[0-9]+)/([a-z0-9_-]+\.(?:jpg|jpeg|png|webp))(?:[?#"'<\s]|$)`)
	rssTitleMarker     = regexp.MustCompile(`(?i)(?:^|[. _\[(\-])((?:19|20)[0-9]{2}|s[0-9]{1,3}(?:e[0-9]{1,4})?|[0-9]{3,4}[pi]|web[ ._-]?(?:dl|rip)|bluray|remux)(?:[. _\])\-]|$)`)
	rssYear            = regexp.MustCompile(`^(?:19|20)[0-9]{2}$`)
	rssTVMarker        = regexp.MustCompile(`(?i)(?:^|[. _\[(\-])s[0-9]{1,3}(?:e[0-9]{1,4})?(?:[. _\])\-]|$)`)
)

func feedTime(entry rssEntry) time.Time {
	for _, date := range []string{entry.Date, entry.Published, entry.Updated, entry.RDFDate} {
		for _, layout := range []string{time.RFC1123Z, time.RFC1123, "Mon, 2 Jan 2006 15:04:05 -0700", "Mon, 2 Jan 2006 15:04:05 MST", time.RFC3339, time.RFC822Z, time.RFC822} {
			if value, err := time.Parse(layout, strings.TrimSpace(date)); err == nil {
				return value
			}
		}
	}
	return time.Time{}
}

func trackerPost(base *url.URL, entry rssEntry) string {
	unit := unitFeedPath.FindStringIndex(base.Path)
	downloadID := ""
	phpPost := ""
	refs := []string{entry.Comments}
	enclosures := []string{entry.Enclosure.URL}
	for _, link := range entry.Links {
		ref := strings.TrimSpace(link.Href + link.Text)
		if link.Rel == "" || link.Rel == "alternate" {
			refs = append(refs, ref)
		} else if link.Rel == "enclosure" {
			enclosures = append(enclosures, ref)
		}
	}
	if guid, err := url.Parse(strings.TrimSpace(entry.GUID)); err == nil && (guid.Host != "" || strings.HasPrefix(guid.Path, "/")) {
		refs = append(refs, entry.GUID)
	}
	for _, ref := range append(refs, enclosures...) {
		ref = strings.TrimSpace(ref)
		u, err := url.Parse(ref)
		if err != nil || ref == "" || tmdbPattern.MatchString(ref) || u.Path == "" && u.Host == "" {
			continue
		}
		u = base.ResolveReference(u)
		if rssURL(u.String()) == nil {
			continue
		}
		if strings.HasSuffix(strings.ToLower(base.Path), "/rss.php") && strings.EqualFold(u.Host, base.Host) {
			directory := base.Path[:strings.LastIndex(base.Path, "/")]
			if match := phpDownloadPath.FindStringSubmatch(u.Path); match != nil && match[1] == directory {
				// Legacy PHP trackers put the torrent ID before the private download key.
				post := &url.URL{Scheme: base.Scheme, Host: base.Host, Path: match[1] + "/details.php", RawQuery: "id=" + match[2]}
				phpPost = post.String()
				continue
			}
		}
		if slices.Contains(enclosures, ref) {
			continue
		}
		if match := unitDownloadPath.FindStringSubmatch(u.Path); match != nil && strings.EqualFold(u.Host, base.Host) {
			downloadID = match[1]
			continue
		}
		lower := strings.ToLower(u.Path)
		q := u.Query()
		if (unit != nil && !unitPostPath.MatchString(u.Path)) || strings.Contains(lower, "download") || strings.HasSuffix(lower, ".torrent") ||
			q.Has("download") || q.Has("passkey") || q.Has("rsskey") || q.Has("action") && strings.EqualFold(q.Get("action"), "download") {
			continue
		}
		if unit != nil && !strings.EqualFold(u.Host, base.Host) {
			continue
		}
		// Keep the numeric post selector used by PHP trackers, stripping feed credentials.
		values := url.Values{}
		for _, key := range []string{"id", "tid", "torrent", "torrentid", "torrent_id", "details"} {
			if value := q.Get(key); tmdbPattern.MatchString(value) {
				values.Set(key, value)
			}
		}
		for _, key := range []string{"action", "do", "page"} {
			value := q.Get(key)
			switch strings.ToLower(value) {
			case "details", "view", "torrent", "torrent-details", "torrent_details":
				values.Set(key, value)
			}
		}
		u.RawQuery, u.Fragment, u.ForceQuery = values.Encode(), "", false
		// A permalink must not contain the private feed URL or its key.
		if rssFeedSecretIn(base, u) {
			continue
		}
		return u.String()
	}
	if unit != nil || downloadID != "" {
		id := strings.TrimSpace(entry.GUID)
		if !tmdbPattern.MatchString(id) {
			id = downloadID
		}
		if id != "" {
			prefix := ""
			if unit != nil {
				prefix = base.Path[:unit[0]]
			}
			return (&url.URL{Scheme: base.Scheme, Host: base.Host, Path: prefix + "/torrents/" + id}).String()
		}
	}
	return phpPost
}

func rssFeedSecretIn(base, post *url.URL) bool {
	if strings.EqualFold(post.Host, base.Host) {
		if post.Path == base.Path {
			return true
		}
		if unit := unitFeedPath.FindString(base.Path); unit != "" {
			_, secret, _ := strings.Cut(strings.TrimSuffix(unit, "/"), ".")
			if strings.Contains(post.Path, secret) {
				return true
			}
		}
	}
	for _, values := range base.Query() {
		for _, value := range values {
			if len(value) >= 8 && strings.Contains(post.String(), value) {
				return true
			}
		}
	}
	return false
}

func releaseCategory(category string) string {
	category = strings.ToLower(category)
	switch {
	case strings.Contains(category, "movie"), strings.Contains(category, "film"), strings.HasPrefix(category, "2") && len(category) == 4:
		return "movie"
	case strings.Contains(category, "tv"), strings.Contains(category, "series"), strings.Contains(category, "show"), strings.HasPrefix(category, "5") && len(category) == 4:
		return "tv"
	}
	return ""
}

func releaseFromRSS(base *url.URL, source rssSource, entry rssEntry) (rssRelease, bool) {
	post := trackerPost(base, entry)
	if post == "" || strings.TrimSpace(entry.Title) == "" {
		return rssRelease{}, false
	}
	id := sha256.Sum256([]byte(post))
	item := rssRelease{ID: fmt.Sprintf("%x", id[:16]), Title: strings.TrimSpace(entry.Title), Tracker: source.Name, URL: post, Published: feedTime(entry)}
	for _, category := range entry.Categories {
		name := strings.TrimSpace(category.Text + category.Term)
		if item.Category == "" {
			item.Category = name
		}
		if kind := releaseCategory(name); kind != "" {
			item.Kind = kind
			break
		}
	}
	meta := html.UnescapeString(entry.Description + " " + entry.Summary + " " + entry.Content + " " + entry.AtomContent)
	if match := rssTMDB.FindStringSubmatch(meta); match != nil {
		item.Kind = strings.ToLower(match[1])
		item.TMDBID, _ = strconv.Atoi(match[2])
	}
	if year := rssDescriptionYear.FindStringSubmatch(meta); year != nil {
		item.ReleaseYear = year[1]
	} else if marker := rssTitleMarker.FindStringSubmatch(item.Title); marker != nil && rssYear.MatchString(marker[1]) {
		item.ReleaseYear = marker[1]
	}
	if match := rssIMDb.FindStringSubmatch(meta); match != nil {
		item.IMDbID = strings.ToLower(match[1])
	} else {
		ids := rssIMDbID.FindAllString(strings.ToLower(meta), -1)
		if len(ids) > 0 {
			item.IMDbID = ids[0]
			for _, id := range ids[1:] {
				if id != item.IMDbID {
					item.IMDbID = ""
					break
				}
			}
		}
	}
	for _, attr := range entry.Attributes {
		switch strings.ToLower(attr.Name) {
		case "tmdbid":
			if item.TMDBID == 0 {
				item.TMDBID, _ = strconv.Atoi(attr.Value)
			}
		case "imdbid":
			value := strings.TrimPrefix(strings.ToLower(attr.Value), "tt")
			if n, err := strconv.Atoi(value); item.IMDbID == "" && err == nil && n > 0 {
				item.IMDbID = fmt.Sprintf("tt%07d", n)
			}
		case "category":
			if item.Kind == "" {
				item.Kind = releaseCategory(attr.Value)
			}
		}
	}
	artwork := []string{entry.Thumbnail.URL, entry.Thumbnail.Href, meta}
	for _, media := range entry.Media {
		artwork = append(artwork, media.URL)
	}
	for _, candidate := range artwork {
		if match := rssPosterURL.FindStringSubmatch(candidate); match != nil {
			item.Poster = "/" + match[1]
			break
		}
	}
	if item.Kind == "" && item.Category == "" {
		if rssTVMarker.MatchString(item.Title) {
			item.Kind = "tv"
		} else if match := rssTitleMarker.FindStringSubmatch(item.Title); match != nil && rssYear.MatchString(match[1]) {
			item.Kind = "movie"
		}
	}
	return item, true
}

func (s *rssService) fetchFeed(ctx context.Context, source rssSource) ([]rssRelease, error) {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, source.URL, nil)
	if err != nil {
		return nil, err
	}
	r.Header.Set("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.1")
	r.Header.Set("User-Agent", "Listarr (RSS reader)")
	resp, err := s.client.Do(r)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("feed returned an error")
	}
	var feed struct {
		XMLName xml.Name
		RSS     []rssEntry `xml:"channel>item"`
		RDF     []rssEntry `xml:"item"`
		Atom    []rssEntry `xml:"entry"`
	}
	decoder := xml.NewDecoder(io.LimitReader(resp.Body, 6<<20))
	decoder.CharsetReader = rssCharsetReader
	if err := decoder.Decode(&feed); err != nil {
		return nil, err
	}
	var entries []rssEntry
	switch feed.XMLName.Local {
	case "rss":
		entries = feed.RSS
	case "RDF":
		entries = feed.RDF
	case "feed":
		entries = feed.Atom
	default:
		return nil, errors.New("unsupported feed format")
	}
	base := r.URL
	if resp.Request != nil {
		base = resp.Request.URL
	}
	items := []rssRelease{}
	for _, entry := range entries {
		if item, ok := releaseFromRSS(base, source, entry); ok {
			items = append(items, item)
		}
	}
	slices.SortStableFunc(items, func(a, b rssRelease) int { return b.Published.Compare(a.Published) })
	return items, nil
}

func rssCharsetReader(label string, input io.Reader) (io.Reader, error) {
	switch strings.ToLower(strings.TrimSpace(label)) {
	case "iso-8859-1", "iso8859-1", "latin1", "latin-1":
		data, err := io.ReadAll(input)
		if err != nil {
			return nil, err
		}
		var utf8 strings.Builder
		utf8.Grow(len(data))
		for _, value := range data {
			utf8.WriteRune(rune(value))
		}
		return strings.NewReader(utf8.String()), nil
	default:
		return nil, fmt.Errorf("unsupported RSS encoding %q", label)
	}
}

func (s *rssService) releases(w http.ResponseWriter, r *http.Request) {
	feeds := s.snapshot()
	var pending sync.WaitGroup
	for _, feed := range feeds {
		pending.Go(func() {
			feed.mu.Lock()
			defer feed.mu.Unlock()
			interval := rssInterval
			if feed.failed {
				interval = 30 * time.Second
			}
			if time.Since(feed.checked) < interval {
				return
			}
			items, err := s.fetchFeed(r.Context(), feed.source)
			if r.Context().Err() != nil {
				return
			}
			feed.checked, feed.failed = time.Now(), err != nil
			if err == nil {
				feed.items = items
			}
		})
	}
	pending.Wait()
	result := struct {
		Items   []rssRelease      `json:"items"`
		Sources []publicRSSSource `json:"sources"`
		Failed  []string          `json:"failed"`
	}{Items: []rssRelease{}, Sources: []publicRSSSource{}, Failed: []string{}}
	seen := map[string]bool{}
	for _, feed := range s.snapshot() {
		result.Sources = append(result.Sources, publicSource(feed.source))
		feed.mu.Lock()
		if feed.failed {
			result.Failed = append(result.Failed, feed.source.Name)
		}
		for _, item := range feed.items {
			if !seen[item.ID] {
				seen[item.ID] = true
				result.Items = append(result.Items, item)
			}
		}
		feed.mu.Unlock()
	}
	slices.SortStableFunc(result.Items, func(a, b rssRelease) int { return b.Published.Compare(a.Published) })
	writeJSON(w, http.StatusOK, result)
}

func (s *rssService) cachedRelease(id string) (rssRelease, bool) {
	for _, feed := range s.snapshot() {
		feed.mu.Lock()
		i := slices.IndexFunc(feed.items, func(item rssRelease) bool { return item.ID == id })
		if i >= 0 {
			item := feed.items[i]
			feed.mu.Unlock()
			return item, true
		}
		feed.mu.Unlock()
	}
	return rssRelease{}, false
}

func (s *rssService) poster(w http.ResponseWriter, r *http.Request) {
	item, ok := s.cachedRelease(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "This release is no longer in the feed.")
		return
	}
	if s.tmdb.apiKey == "" {
		writeJSON(w, http.StatusOK, rssTitleMetadata{PosterPath: item.Poster})
		return
	}
	cacheKey := item.ID
	if item.TMDBID > 0 && validKind(item.Kind) {
		cacheKey = item.Kind + "/" + strconv.Itoa(item.TMDBID)
	} else if item.IMDbID != "" {
		cacheKey = item.Kind + "/" + item.IMDbID
	}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	select {
	case s.metadataSlots <- struct{}{}:
		defer func() { <-s.metadataSlots }()
	case <-ctx.Done():
		writeError(w, http.StatusServiceUnavailable, "Title lookup is busy.")
		return
	}
	s.mu.Lock()
	cached := s.titles[cacheKey]
	s.mu.Unlock()
	metadata := cached.metadata
	if !time.Now().Before(cached.expires) {
		var err error
		metadata, err = s.lookupReleaseTitle(ctx, item)
		if err != nil {
			writeError(w, http.StatusBadGateway, "Title lookups are temporarily unavailable.")
			return
		}
		s.mu.Lock()
		if len(s.titles) >= 3000 {
			clear(s.titles)
		}
		s.titles[cacheKey] = cachedRSSTitle{metadata, time.Now().Add(24 * time.Hour)}
		s.mu.Unlock()
	}
	if item.Poster != "" {
		metadata.PosterPath = item.Poster
	}
	writeJSON(w, http.StatusOK, metadata)
}

func releaseTitleMetadata(item title) rssTitleMetadata {
	date := item.Date
	if parsed, err := time.Parse(time.DateOnly, date); err != nil || parsed.IsZero() {
		date = ""
	}
	return rssTitleMetadata{PosterPath: item.PosterPath, ReleaseDate: date, Kind: item.Kind}
}

func (s *rssService) lookupReleaseTitle(ctx context.Context, item rssRelease) (rssTitleMetadata, error) {
	if item.TMDBID > 0 && validKind(item.Kind) {
		found, err := s.tmdb.details(ctx, item.Kind, item.TMDBID)
		if err != nil && !errors.Is(err, upstreamStatus(http.StatusNotFound)) {
			return rssTitleMetadata{}, err
		}
		if err == nil {
			return releaseTitleMetadata(found), nil
		}
	}
	if item.IMDbID != "" {
		found, err := s.tmdb.search(ctx, item.IMDbID, 1)
		if err != nil {
			return rssTitleMetadata{}, err
		}
		if len(found.Titles) == 1 {
			return releaseTitleMetadata(found.Titles[0]), nil
		}
		var candidates []title
		for _, title := range found.Titles {
			if item.Kind == "" || title.Kind == item.Kind {
				candidates = append(candidates, title)
			}
		}
		if len(candidates) == 1 {
			return releaseTitleMetadata(candidates[0]), nil
		}
	}
	name := item.Title
	year := ""
	if marker := rssTitleMarker.FindStringSubmatchIndex(name); marker != nil && marker[0] > 0 {
		value := name[marker[2]:marker[3]]
		if rssYear.MatchString(value) {
			year = value
		}
		name = name[:marker[0]]
	}
	normalize := func(value string) string {
		return strings.ToLower(strings.Join(strings.Fields(strings.NewReplacer(".", " ", "_", " ").Replace(value)), " "))
	}
	name = normalize(name)
	if name == "" {
		return rssTitleMetadata{}, nil
	}
	found, err := s.tmdb.search(ctx, "title:"+name, 1)
	if err != nil {
		return rssTitleMetadata{}, err
	}
	var match title
	for _, title := range found.Titles {
		if (item.Kind != "" && title.Kind != item.Kind) ||
			(year != "" && !strings.HasPrefix(title.Date, year+"-")) ||
			(name != normalize(title.Name) && name != normalize(title.OriginalName)) {
			continue
		}
		if match.ID != 0 && (match.ID != title.ID || match.Kind != title.Kind) {
			return rssTitleMetadata{}, nil
		}
		match = title
	}
	return releaseTitleMetadata(match), nil
}
