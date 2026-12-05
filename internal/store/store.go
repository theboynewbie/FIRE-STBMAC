package store

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"fire-stbmac/internal/auth"
	"fire-stbmac/internal/parser"
)

var (
	ErrAdminAlreadyExists = errors.New("admin account already exists")
	ErrNotFound           = errors.New("entry not found")
)

type AdminUser struct {
	Username     string    `json:"username"`
	PasswordHash string    `json:"password_hash"`
	CreatedAt    time.Time `json:"created_at"`
}

type Session struct {
	Token     string    `json:"token"`
	Username  string    `json:"username"`
	ExpiresAt time.Time `json:"expires_at"`
}

type MacEntry struct {
	ID         string     `json:"id"`
	Portal     string     `json:"portal"`
	MAC        string     `json:"mac"`
	ExpRaw     string     `json:"exp_raw"`
	ExpAt      *time.Time `json:"exp_at,omitempty"`
	Channels   int        `json:"channels"`
	IsUsed     bool       `json:"is_used"`
	UsedAt     *time.Time `json:"used_at,omitempty"`
	IsDisabled bool       `json:"is_disabled"`
	CreatedAt  time.Time  `json:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at"`
}

type DBData struct {
	Admin    *AdminUser          `json:"admin,omitempty"`
	Sessions map[string]*Session `json:"sessions"`
	Entries  []MacEntry          `json:"entries"`
}

type QueryParams struct {
	Search string
	Portal string
	Status string
	Sort   string
}

type Stats struct {
	Total       int `json:"total"`
	Active      int `json:"active"`
	Disabled    int `json:"disabled"`
	Used        int `json:"used"`
	Unused      int `json:"unused"`
	Expired     int `json:"expired"`
	PortalCount int `json:"portal_count"`
}

type PortalGroup struct {
	Portal   string     `json:"portal"`
	Total    int        `json:"total"`
	Active   int        `json:"active"`
	Disabled int        `json:"disabled"`
	Used     int        `json:"used"`
	Unused   int        `json:"unused"`
	Expired  int        `json:"expired"`
	Entries  []MacEntry `json:"entries"`
}

type QueryResult struct {
	Stats   Stats         `json:"stats"`
	Portals []string      `json:"portals"`
	Groups  []PortalGroup `json:"groups"`
	Total   int           `json:"filtered_total"`
}

type Store struct {
	mu       sync.RWMutex
	filePath string
	data     DBData
}

// NewStore initializes the JSON store from dataDir/store.json and optionally seeds admin from env vars.
func NewStore(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data directory: %w", err)
	}

	filePath := filepath.Join(dataDir, "store.json")
	s := &Store{
		filePath: filePath,
		data: DBData{
			Sessions: make(map[string]*Session),
			Entries:  make([]MacEntry, 0),
		},
	}

	if raw, err := os.ReadFile(filePath); err == nil {
		if len(strings.TrimSpace(string(raw))) > 0 {
			if err := json.Unmarshal(raw, &s.data); err != nil {
				return nil, fmt.Errorf("decode store.json: %w", err)
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read store.json: %w", err)
	}

	if s.data.Sessions == nil {
		s.data.Sessions = make(map[string]*Session)
	}
	if s.data.Entries == nil {
		s.data.Entries = make([]MacEntry, 0)
	}

	// Optional headless admin seeding when both ADMIN_USER and ADMIN_PASS are set.
	envUser := strings.TrimSpace(os.Getenv("ADMIN_USER"))
	envPass := os.Getenv("ADMIN_PASS")
	if s.data.Admin == nil && envUser != "" && envPass != "" {
		hash, err := auth.HashPassword(envPass)
		if err != nil {
			return nil, fmt.Errorf("hash env admin password: %w", err)
		}
		s.data.Admin = &AdminUser{
			Username:     envUser,
			PasswordHash: hash,
			CreatedAt:    time.Now().UTC(),
		}
		if err := s.saveLocked(); err != nil {
			return nil, fmt.Errorf("save seeded admin: %w", err)
		}
	}

	return s, nil
}

func (s *Store) saveLocked() error {
	payload, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal store: %w", err)
	}

	dir := filepath.Dir(s.filePath)
	tmp, err := os.CreateTemp(dir, "store-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp store file: %w", err)
	}
	tmpName := tmp.Name()

	if _, err := tmp.Write(payload); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return fmt.Errorf("write temp store file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return fmt.Errorf("close temp store file: %w", err)
	}
	if err := os.Rename(tmpName, s.filePath); err != nil {
		os.Remove(tmpName)
		return fmt.Errorf("rename store file: %w", err)
	}
	return nil
}

func (s *Store) HasAdmin() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.data.Admin != nil
}

func (s *Store) GetAdmin() *AdminUser {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.data.Admin == nil {
		return nil
	}
	cp := *s.data.Admin
	return &cp
}

func (s *Store) CreateAdmin(username, passHash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.Admin != nil {
		return ErrAdminAlreadyExists
	}
	s.data.Admin = &AdminUser{
		Username:     username,
		PasswordHash: passHash,
		CreatedAt:    time.Now().UTC(),
	}
	return s.saveLocked()
}

func (s *Store) UpdateAdminPassword(passHash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.Admin == nil {
		return ErrNotFound
	}
	s.data.Admin.PasswordHash = passHash
	return s.saveLocked()
}

func (s *Store) SaveSession(token, username string, ttl time.Duration) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UTC()
	for k, sess := range s.data.Sessions {
		if sess.ExpiresAt.Before(now) {
			delete(s.data.Sessions, k)
		}
	}

	s.data.Sessions[token] = &Session{
		Token:     token,
		Username:  username,
		ExpiresAt: now.Add(ttl),
	}
	return s.saveLocked()
}

func (s *Store) GetSession(token string) (*Session, bool) {
	if token == "" {
		return nil, false
	}
	s.mu.RLock()
	sess, ok := s.data.Sessions[token]
	if !ok || sess == nil {
		s.mu.RUnlock()
		return nil, false
	}
	if time.Now().UTC().After(sess.ExpiresAt) {
		s.mu.RUnlock()
		s.mu.Lock()
		delete(s.data.Sessions, token)
		_ = s.saveLocked()
		s.mu.Unlock()
		return nil, false
	}
	cp := *sess
	s.mu.RUnlock()
	return &cp, true
}

func (s *Store) DeleteSession(token string) error {
	if token == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.data.Sessions, token)
	return s.saveLocked()
}

// Import inserts new MAC entries or updates existing ones matching (portal, mac).
// Existing IsUsed, UsedAt, and IsDisabled flags are preserved on update.
func (s *Store) Import(entries []parser.ParsedEntry) (added, updated int, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	index := make(map[string]int, len(s.data.Entries))
	for i, e := range s.data.Entries {
		index[entryKey(e.Portal, e.MAC)] = i
	}

	now := time.Now().UTC()
	for _, p := range entries {
		k := entryKey(p.Portal, p.MAC)
		if idx, exists := index[k]; exists {
			cur := &s.data.Entries[idx]
			cur.Portal = p.Portal
			if p.ExpRaw != "" {
				cur.ExpRaw = p.ExpRaw
				cur.ExpAt = p.ExpAt
			}
			if p.Channels > 0 {
				cur.Channels = p.Channels
			}
			cur.UpdatedAt = now
			updated++
			continue
		}

		id, idErr := generateID()
		if idErr != nil {
			return added, updated, idErr
		}
		item := MacEntry{
			ID:        id,
			Portal:    p.Portal,
			MAC:       p.MAC,
			ExpRaw:    p.ExpRaw,
			ExpAt:     p.ExpAt,
			Channels:  p.Channels,
			CreatedAt: now,
			UpdatedAt: now,
		}
		s.data.Entries = append(s.data.Entries, item)
		index[k] = len(s.data.Entries) - 1
		added++
	}

	if err := s.saveLocked(); err != nil {
		return added, updated, err
	}
	return added, updated, nil
}

// Query filters, sorts, and groups MAC entries by Portal URL.
func (s *Store) Query(params QueryParams) QueryResult {
	s.mu.RLock()
	defer s.mu.RUnlock()

	now := time.Now().UTC()
	globalStats := Stats{}
	portalSet := make(map[string]struct{})
	grouped := make(map[string]*PortalGroup)

	search := strings.ToLower(strings.TrimSpace(params.Search))
	portalFilter := strings.TrimSpace(params.Portal)
	statusFilter := strings.ToLower(strings.TrimSpace(params.Status))
	if statusFilter == "" {
		statusFilter = "all"
	}

	for _, e := range s.data.Entries {
		portalSet[e.Portal] = struct{}{}
		isExpired := e.ExpAt != nil && e.ExpAt.Before(now)

		globalStats.Total++
		if e.IsDisabled {
			globalStats.Disabled++
		} else {
			globalStats.Active++
		}
		if e.IsUsed {
			globalStats.Used++
		} else {
			globalStats.Unused++
		}
		if isExpired {
			globalStats.Expired++
		}

		if portalFilter != "" && e.Portal != portalFilter {
			continue
		}
		if !matchesStatus(e, isExpired, statusFilter) {
			continue
		}
		if search != "" && !matchesSearch(e, search) {
			continue
		}

		grp, ok := grouped[e.Portal]
		if !ok {
			grp = &PortalGroup{
				Portal:  e.Portal,
				Entries: make([]MacEntry, 0),
			}
			grouped[e.Portal] = grp
		}
		grp.Total++
		if e.IsDisabled {
			grp.Disabled++
		} else {
			grp.Active++
		}
		if e.IsUsed {
			grp.Used++
		} else {
			grp.Unused++
		}
		if isExpired {
			grp.Expired++
		}
		grp.Entries = append(grp.Entries, e)
	}

	globalStats.PortalCount = len(portalSet)

	portals := make([]string, 0, len(portalSet))
	for p := range portalSet {
		portals = append(portals, p)
	}
	sort.Strings(portals)

	groupKeys := make([]string, 0, len(grouped))
	for p := range grouped {
		groupKeys = append(groupKeys, p)
	}
	sort.Strings(groupKeys)

	sortMode := strings.ToLower(strings.TrimSpace(params.Sort))
	if sortMode == "" {
		sortMode = "exp_asc"
	}

	groups := make([]PortalGroup, 0, len(groupKeys))
	filteredTotal := 0
	for _, k := range groupKeys {
		grp := grouped[k]
		sortEntries(grp.Entries, sortMode)
		filteredTotal += len(grp.Entries)
		groups = append(groups, *grp)
	}

	return QueryResult{
		Stats:   globalStats,
		Portals: portals,
		Groups:  groups,
		Total:   filteredTotal,
	}
}

func (s *Store) MarkUsed(id string, used bool) (*MacEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i := range s.data.Entries {
		if s.data.Entries[i].ID == id {
			now := time.Now().UTC()
			s.data.Entries[i].IsUsed = used
			if used {
				s.data.Entries[i].UsedAt = &now
			} else {
				s.data.Entries[i].UsedAt = nil
			}
			s.data.Entries[i].UpdatedAt = now
			if err := s.saveLocked(); err != nil {
				return nil, err
			}
			cp := s.data.Entries[i]
			return &cp, nil
		}
	}
	return nil, ErrNotFound
}

func (s *Store) SetDisabled(id string, disabled *bool) (*MacEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i := range s.data.Entries {
		if s.data.Entries[i].ID == id {
			next := !s.data.Entries[i].IsDisabled
			if disabled != nil {
				next = *disabled
			}
			s.data.Entries[i].IsDisabled = next
			s.data.Entries[i].UpdatedAt = time.Now().UTC()
			if err := s.saveLocked(); err != nil {
				return nil, err
			}
			cp := s.data.Entries[i]
			return &cp, nil
		}
	}
	return nil, ErrNotFound
}

func (s *Store) DeleteOne(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i := range s.data.Entries {
		if s.data.Entries[i].ID == id {
			s.data.Entries = append(s.data.Entries[:i], s.data.Entries[i+1:]...)
			return s.saveLocked()
		}
	}
	return ErrNotFound
}

func (s *Store) DeleteByPortal(portal string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	kept := make([]MacEntry, 0, len(s.data.Entries))
	removed := 0
	for _, e := range s.data.Entries {
		if e.Portal == portal {
			removed++
			continue
		}
		kept = append(kept, e)
	}
	s.data.Entries = kept
	if err := s.saveLocked(); err != nil {
		return 0, err
	}
	return removed, nil
}

func (s *Store) DeleteAll() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	count := len(s.data.Entries)
	s.data.Entries = make([]MacEntry, 0)
	if err := s.saveLocked(); err != nil {
		return 0, err
	}
	return count, nil
}

func entryKey(portal, mac string) string {
	return strings.ToLower(strings.TrimSpace(portal)) + "|" + strings.ToUpper(strings.TrimSpace(mac))
}

func matchesStatus(e MacEntry, isExpired bool, status string) bool {
	switch status {
	case "unused":
		return !e.IsUsed
	case "used":
		return e.IsUsed
	case "active":
		return !e.IsDisabled
	case "disabled":
		return e.IsDisabled
	case "expired":
		return isExpired
	default:
		return true
	}
}

func matchesSearch(e MacEntry, search string) bool {
	if strings.Contains(strings.ToLower(e.MAC), search) {
		return true
	}
	if strings.Contains(strings.ToLower(e.Portal), search) {
		return true
	}
	if strings.Contains(strings.ToLower(e.ExpRaw), search) {
		return true
	}
	if strings.Contains(strconv.Itoa(e.Channels), search) {
		return true
	}
	return false
}

func sortEntries(entries []MacEntry, mode string) {
	sort.SliceStable(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		switch mode {
		case "exp_desc":
			if a.ExpAt == nil && b.ExpAt == nil {
				return a.MAC < b.MAC
			}
			if a.ExpAt == nil {
				return false
			}
			if b.ExpAt == nil {
				return true
			}
			if !a.ExpAt.Equal(*b.ExpAt) {
				return a.ExpAt.After(*b.ExpAt)
			}
			return a.MAC < b.MAC

		case "channels_desc":
			if a.Channels != b.Channels {
				return a.Channels > b.Channels
			}
			return compareExpAsc(a, b)

		case "created_desc":
			if !a.CreatedAt.Equal(b.CreatedAt) {
				return a.CreatedAt.After(b.CreatedAt)
			}
			return a.MAC < b.MAC

		default: // exp_asc
			return compareExpAsc(a, b)
		}
	})
}

func compareExpAsc(a, b MacEntry) bool {
	if a.ExpAt == nil && b.ExpAt == nil {
		return a.MAC < b.MAC
	}
	if a.ExpAt == nil {
		return false
	}
	if b.ExpAt == nil {
		return true
	}
	if !a.ExpAt.Equal(*b.ExpAt) {
		return a.ExpAt.Before(*b.ExpAt)
	}
	return a.MAC < b.MAC
}

func generateID() (string, error) {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("generate id: %w", err)
	}
	return hex.EncodeToString(b), nil
}
