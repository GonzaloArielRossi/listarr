package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const unitRSSFixture = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Example</title>
<item><title>Summer.Signal.2024.1080p</title><category>Movies</category>
<link>https://unit.example/tracker/torrent/download/42.private-rss-key</link><guid>42</guid>
<description><![CDATA[TMDB link: <a href="https://anon.to?https://www.themoviedb.org/movie/42">42</a>]]></description>
<pubDate>Fri, 4 Dec 2026 12:00:00 +0000</pubDate></item>
</channel></rss>`

const atomRSSFixture = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
<entry><title>Night Signal S01</title><category term="TV"/><updated>2026-12-05T10:00:00Z</updated>
<link rel="enclosure" href="https://atom.example/download?id=8"/>
<link rel="alternate" href="details.php?id=8&amp;token=another-secret" />
<media:thumbnail url="https://image.tmdb.org/t/p/w342/night.jpg"/>
</entry><entry><title>Download only</title><link rel="enclosure" href="https://atom.example/download/99"/></entry>
</feed>`

func fixtureRSS(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Hostname() {
	case "unit.example":
		if r.URL.Path != "/tracker/rss/1.private-rss-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		fmt.Fprint(w, unitRSSFixture)
	case "atom.example":
		fmt.Fprint(w, atomRSSFixture)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func TestRSSAggregation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rss.json")
	service, err := openRSS(path, tmdb{base: "https://tmdb.test", apiKey: "test-key", client: &http.Client{Transport: fakeTMDBTransport{}}})
	if err != nil {
		t.Fatal(err)
	}
	service.client.Transport = prowlarrTestTransport(func(r *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		fixtureRSS(rec, r)
		return rec.Result(), nil
	})
	a := app{rss: service}
	handler := a.handler()
	call := func(method, path, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != status || strings.Contains(rec.Body.String(), "private-rss-key") || strings.Contains(rec.Body.String(), "another-secret") {
			t.Fatalf("%s %s returned %d or exposed a key: %s", method, path, rec.Code, rec.Body.String())
		}
		return rec
	}
	call("GET", "/releases", "", http.StatusOK)
	call("POST", "/api/rss/sources", `{"name":"Unit","url":"https://unit.example/tracker/rss/1.private-rss-key"}`, http.StatusCreated)
	call("POST", "/api/rss/sources", `{"name":"Other","url":"https://atom.example/feeds/latest?token=another-secret"}`, http.StatusCreated)
	call("POST", "/api/rss/sources", `{"url":"https://unit.example/tracker/rss/1.private-rss-key"}`, http.StatusConflict)
	call("GET", "/api/rss/sources", "", http.StatusOK)
	body := call("GET", "/api/releases", "", http.StatusOK).Body
	var data struct {
		Items   []rssRelease
		Sources []publicRSSSource
		Failed  []string
	}
	if err := json.Unmarshal(body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	if len(data.Items) != 2 || len(data.Sources) != 2 || len(data.Failed) != 0 {
		t.Fatalf("unexpected aggregate: %s", body)
	}
	show, movie := data.Items[0], data.Items[1]
	if show.URL != "https://atom.example/feeds/details.php?id=8" || show.Kind != "tv" || show.Poster != "/night.jpg" ||
		movie.URL != "https://unit.example/tracker/torrents/42" || movie.Kind != "movie" || movie.Published.IsZero() {
		t.Fatalf("incorrect post links or metadata: %s", body)
	}
	poster := call("GET", "/api/releases/"+movie.ID+"/poster", "", http.StatusOK).Body.String()
	if !strings.Contains(poster, "/signal.jpg") {
		t.Fatalf("TMDB poster was missing: %s", poster)
	}

	loaded, err := openRSS(path, tmdb{})
	if err != nil || len(loaded.snapshot()) != 2 {
		t.Fatalf("settings did not survive restart: %v", err)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("RSS settings must be private: %v", err)
	}
	service.snapshot()[0].checked = time.Time{}
	service.client.Transport = prowlarrTestTransport(func(r *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		rec.WriteHeader(http.StatusServiceUnavailable)
		return rec.Result(), nil
	})
	stale := call("GET", "/api/releases", "", http.StatusOK).Body.String()
	if !strings.Contains(stale, `"failed":["Unit"]`) || !strings.Contains(stale, movie.ID) || !strings.Contains(stale, show.ID) {
		t.Fatalf("failed feed should retain its last results and leave other feeds visible: %s", stale)
	}
	call("DELETE", "/api/rss/sources/"+data.Sources[0].ID, "", http.StatusNoContent)
	call("GET", "/api/releases/"+movie.ID+"/poster", "", http.StatusNotFound)
}

func TestUNIT3DKeySetup(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rss.json")
	service, err := openRSS(path, tmdb{})
	if err != nil {
		t.Fatal(err)
	}
	client := prowlarrTestTransport(func(r *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		switch r.URL.String() {
		case "https://unit.example/tracker/rss/1.private-rss-key", "https://unit.example/tracker/rss/1.rotated-rss-key":
			fmt.Fprint(rec, unitRSSFixture)
		default:
			rec.WriteHeader(http.StatusUnauthorized)
		}
		return rec.Result(), nil
	})
	service.client.Transport = client
	post := func(body string, want int) publicRSSSource {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/api/rss/sources", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		(app{rss: service}).handler().ServeHTTP(rec, req)
		if rec.Code != want || strings.Contains(rec.Body.String(), "-rss-key") {
			t.Fatalf("unexpected key setup response %d: %s", rec.Code, rec.Body.String())
		}
		var result publicRSSSource
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}

	post(`{"unit3d":true,"rss_key":"private-rss-key"}`, http.StatusBadRequest)
	saved := post(`{"name":"Unit","unit3d":true,"tracker_url":"https://unit.example/tracker/","feed_id":"1","rss_key":"private-rss-key"}`, http.StatusCreated)
	if saved.Unit3D == nil || saved.Unit3D.TrackerURL != "https://unit.example/tracker" || saved.Unit3D.FeedID != "1" {
		t.Fatalf("unexpected saved UNIT3D location: %+v", saved.Unit3D)
	}
	service, err = openRSS(path, tmdb{})
	if err != nil {
		t.Fatal(err)
	}
	service.client.Transport = client
	post(`{"unit3d":true,"rss_key":"rejected-rss-key"}`, http.StatusBadGateway)
	if service.snapshot()[0].source.URL != "https://unit.example/tracker/rss/1.private-rss-key" {
		t.Fatal("an invalid key changed the saved feed")
	}
	rotated := post(`{"unit3d":true,"rss_key":"rotated-rss-key"}`, http.StatusOK)
	if rotated.ID != saved.ID || rotated.Name != "Unit" || len(service.snapshot()) != 1 ||
		service.snapshot()[0].source.URL != "https://unit.example/tracker/rss/1.rotated-rss-key" {
		t.Fatal("a key-only update must replace the existing feed and preserve its identity")
	}
}
