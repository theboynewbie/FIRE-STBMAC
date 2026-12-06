package handler

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"time"

	"fire-stbmac/internal/auth"
	"fire-stbmac/internal/parser"
	"fire-stbmac/internal/store"
)

const maxImportBytes = 20 << 20 // 20 MB

type Handler struct {
	store  *store.Store
	webFS  fs.FS
	static http.Handler
}

func New(st *store.Store, webFS fs.FS) *Handler {
	return &Handler{
		store:  st,
		webFS:  webFS,
		static: http.FileServer(http.FS(webFS)),
	}
}

func (h *Handler) Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", h.handleHealth)
	mux.HandleFunc("GET /api/auth/status", h.handleAuthStatus)
	mux.HandleFunc("POST /api/auth/setup", h.handleAuthSetup)
	mux.HandleFunc("POST /api/auth/login", h.handleAuthLogin)
	mux.HandleFunc("POST /api/auth/logout", h.handleAuthLogout)
	mux.HandleFunc("POST /api/auth/password", h.requireAuth(h.handleChangePassword))

	mux.HandleFunc("GET /api/macs", h.requireAuth(h.handleListMacs))
	mux.HandleFunc("POST /api/macs/import", h.requireAuth(h.handleImportMacs))
	mux.HandleFunc("POST /api/macs/{id}/used", h.requireAuth(h.handleMarkUsed))
	mux.HandleFunc("POST /api/macs/{id}/toggle", h.requireAuth(h.handleToggleDisabled))
	mux.HandleFunc("DELETE /api/macs/portal", h.requireAuth(h.handleDeletePortal))
	mux.HandleFunc("DELETE /api/macs/{id}", h.requireAuth(h.handleDeleteOne))
	mux.HandleFunc("DELETE /api/macs", h.requireAuth(h.handleDeleteAll))

	mux.HandleFunc("/", h.handleStatic)

	return mux
}

func (h *Handler) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok",
		"app":    "FIRE STBMAC",
		"time":   time.Now().UTC().Format(time.RFC3339),
	})
}

func (h *Handler) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	hasAdmin := h.store.HasAdmin()
	if !hasAdmin {
		writeJSON(w, http.StatusOK, map[string]any{
			"setup_required": true,
			"authenticated":  false,
		})
		return
	}

	token := auth.GetSessionToken(r)
	sess, ok := h.store.GetSession(token)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"setup_required": false,
			"authenticated":  false,
		})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"setup_required": false,
		"authenticated":  true,
		"username":       sess.Username,
	})
}

func (h *Handler) handleAuthSetup(w http.ResponseWriter, r *http.Request) {
	if h.store.HasAdmin() {
		writeError(w, http.StatusConflict, "Akun admin sudah terdaftar. Silakan login.")
		return
	}

	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Format permintaan tidak valid.")
		return
	}

	username := strings.TrimSpace(req.Username)
	if len(username) < 3 {
		writeError(w, http.StatusBadRequest, "Username minimal 3 karakter.")
		return
	}
	if len(req.Password) < 6 {
		writeError(w, http.StatusBadRequest, "Password minimal 6 karakter.")
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal memproses password.")
		return
	}

	if err := h.store.CreateAdmin(username, hash); err != nil {
		if errors.Is(err, store.ErrAdminAlreadyExists) {
			writeError(w, http.StatusConflict, "Akun admin sudah terdaftar.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan akun admin.")
		return
	}

	token, err := auth.GenerateToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membuat sesi.")
		return
	}
	if err := h.store.SaveSession(token, username, time.Duration(auth.SessionTTLSeconds)*time.Second); err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan sesi.")
		return
	}

	auth.SetSessionCookie(w, token, isHTTPS(r))
	writeJSON(w, http.StatusCreated, map[string]any{
		"authenticated": true,
		"username":      username,
	})
}

func (h *Handler) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	admin := h.store.GetAdmin()
	if admin == nil {
		writeError(w, http.StatusPreconditionRequired, "Akun admin belum dibuat.")
		return
	}

	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Format permintaan tidak valid.")
		return
	}

	username := strings.TrimSpace(req.Username)
	if !strings.EqualFold(username, admin.Username) || !auth.VerifyPassword(req.Password, admin.PasswordHash) {
		writeError(w, http.StatusUnauthorized, "Username atau password salah.")
		return
	}

	token, err := auth.GenerateToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membuat sesi.")
		return
	}
	if err := h.store.SaveSession(token, admin.Username, time.Duration(auth.SessionTTLSeconds)*time.Second); err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan sesi.")
		return
	}

	auth.SetSessionCookie(w, token, isHTTPS(r))
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated": true,
		"username":      admin.Username,
	})
}

func (h *Handler) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	token := auth.GetSessionToken(r)
	if token != "" {
		_ = h.store.DeleteSession(token)
	}
	auth.ClearSessionCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	admin := h.store.GetAdmin()
	if admin == nil {
		writeError(w, http.StatusNotFound, "Akun admin tidak ditemukan.")
		return
	}

	var req struct {
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Format permintaan tidak valid.")
		return
	}

	if !auth.VerifyPassword(req.CurrentPassword, admin.PasswordHash) {
		writeError(w, http.StatusUnauthorized, "Password saat ini salah.")
		return
	}
	if len(req.NewPassword) < 6 {
		writeError(w, http.StatusBadRequest, "Password baru minimal 6 karakter.")
		return
	}

	hash, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal memproses password baru.")
		return
	}
	if err := h.store.UpdateAdminPassword(hash); err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal memperbarui password.")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleListMacs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	res := h.store.Query(store.QueryParams{
		Search: q.Get("q"),
		Portal: q.Get("portal"),
		Status: q.Get("status"),
		Sort:   q.Get("sort"),
	})
	writeJSON(w, http.StatusOK, res)
}

func (h *Handler) handleImportMacs(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxImportBytes)
	ct := strings.ToLower(r.Header.Get("Content-Type"))

	var rawText string
	if strings.Contains(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(maxImportBytes); err != nil {
			writeError(w, http.StatusBadRequest, "Gagal membaca file upload (maksimal 20MB).")
			return
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			rawText = r.FormValue("text")
		} else {
			defer file.Close()
			b, readErr := io.ReadAll(file)
			if readErr != nil {
				writeError(w, http.StatusBadRequest, "Gagal membaca isi file.")
				return
			}
			rawText = string(b)
		}
	} else {
		var req struct {
			Text string `json:"text"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Format JSON tidak valid.")
			return
		}
		rawText = req.Text
	}

	if strings.TrimSpace(rawText) == "" {
		writeError(w, http.StatusBadRequest, "Teks atau file kosong.")
		return
	}

	entries, skipped := parser.ParseText(rawText)
	if len(entries) == 0 {
		writeError(w, http.StatusUnprocessableEntity, "Tidak ada MAC address valid yang terdeteksi dari input.")
		return
	}

	added, updated, err := h.store.Import(entries)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan data MAC.")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"detected": len(entries),
		"added":    added,
		"updated":  updated,
		"skipped":  skipped,
	})
}

func (h *Handler) handleMarkUsed(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	used := true

	if r.Body != nil && r.ContentLength > 0 {
		var req struct {
			Used *bool `json:"used"`
		}
		if err := decodeJSON(r, &req); err == nil && req.Used != nil {
			used = *req.Used
		}
	}

	entry, err := h.store.MarkUsed(id, used)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Data MAC tidak ditemukan.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Gagal memperbarui status pakai.")
		return
	}
	writeJSON(w, http.StatusOK, entry)
}

func (h *Handler) handleToggleDisabled(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var explicit *bool

	if r.Body != nil && r.ContentLength > 0 {
		var req struct {
			Disabled *bool `json:"disabled"`
		}
		if err := decodeJSON(r, &req); err == nil && req.Disabled != nil {
			explicit = req.Disabled
		}
	}

	entry, err := h.store.SetDisabled(id, explicit)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Data MAC tidak ditemukan.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Gagal mengubah status aktif MAC.")
		return
	}
	writeJSON(w, http.StatusOK, entry)
}

func (h *Handler) handleDeleteOne(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := h.store.DeleteOne(id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Data MAC tidak ditemukan.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Gagal menghapus data MAC.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": 1})
}

func (h *Handler) handleDeletePortal(w http.ResponseWriter, r *http.Request) {
	portal := strings.TrimSpace(r.URL.Query().Get("portal"))
	if portal == "" {
		writeError(w, http.StatusBadRequest, "Parameter portal wajib diisi.")
		return
	}
	removed, err := h.store.DeleteByPortal(portal)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menghapus data portal.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": removed})
}

func (h *Handler) handleDeleteAll(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("X-Confirm-Delete") != "ALL" {
		writeError(w, http.StatusBadRequest, "Konfirmasi hapus semua diperlukan.")
		return
	}
	removed, err := h.store.DeleteAll()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menghapus semua data.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": removed})
}

func (h *Handler) handleStatic(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeError(w, http.StatusNotFound, "Endpoint tidak ditemukan.")
		return
	}

	reqPath := strings.TrimPrefix(r.URL.Path, "/")
	if reqPath == "" {
		reqPath = "index.html"
	}

	w.Header().Set("Cache-Control", "no-cache, must-revalidate")

	if _, err := fs.Stat(h.webFS, reqPath); err != nil {
		// SPA fallback to index.html
		raw, readErr := fs.ReadFile(h.webFS, "index.html")
		if readErr != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(raw)
		return
	}

	h.static.ServeHTTP(w, r)
}

func (h *Handler) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !h.store.HasAdmin() {
			writeError(w, http.StatusUnauthorized, "Akun admin belum terdaftar.")
			return
		}
		token := auth.GetSessionToken(r)
		if _, ok := h.store.GetSession(token); !ok {
			writeError(w, http.StatusUnauthorized, "Sesi berakhir. Silakan login kembali.")
			return
		}
		next(w, r)
	}
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<20))
	return dec.Decode(dst)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]any{
		"error": message,
	})
}

func isHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}
