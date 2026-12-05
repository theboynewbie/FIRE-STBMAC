package parser

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ParsedEntry represents one detected STB MAC record from pasted or uploaded text.
type ParsedEntry struct {
	Portal   string
	MAC      string
	ExpRaw   string
	ExpAt    *time.Time
	Channels int
}

var (
	macRegex       = regexp.MustCompile(`(?i)\b([0-9A-F]{2}(?:[:-][0-9A-F]{2}){5})\b`)
	urlRegex       = regexp.MustCompile(`(?i)\b(https?://[^\s]+)`)
	separatorRegex = regexp.MustCompile(`^={3,}.*={3,}$|^-{5,}$|^\*{5,}$`)
)

var expLayouts = []string{
	"January 2, 2006, 3:04 pm",
	"January 2, 2006, 3:04 PM",
	"January 2, 2006, 15:04",
	"January 2, 2006",
	"Jan 2, 2006, 3:04 pm",
	"Jan 2, 2006, 3:04 PM",
	"Jan 2, 2006, 15:04",
	"Jan 2, 2006",
	"2006-01-02 15:04:05",
	"2006-01-02 15:04",
	"2006-01-02",
	"02-01-2006 15:04",
	"02-01-2006",
	"02/01/2006 15:04",
	"02/01/2006",
	time.RFC3339,
}

type parseState struct {
	portal     string
	mac        string
	expRaw     string
	expAt      *time.Time
	channels   int
	hasMAC     bool
	hasContent bool
}

// ParseText auto-detects STB MAC entries from pasted text or uploaded .txt files.
// It returns the parsed entries and the count of non-empty blocks that lacked a valid MAC.
func ParseText(raw string) ([]ParsedEntry, int) {
	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	normalized = strings.ReplaceAll(normalized, "\r", "\n")
	lines := strings.Split(normalized, "\n")

	var entries []ParsedEntry
	skipped := 0
	lastPortal := ""
	cur := parseState{}

	flush := func() {
		if cur.hasMAC {
			portal := strings.TrimSpace(cur.portal)
			if portal == "" {
				portal = strings.TrimSpace(lastPortal)
			}
			if portal == "" {
				portal = "Unknown Portal"
			}
			entries = append(entries, ParsedEntry{
				Portal:   portal,
				MAC:      cur.mac,
				ExpRaw:   cur.expRaw,
				ExpAt:    cur.expAt,
				Channels: cur.channels,
			})
		} else if cur.hasContent {
			skipped++
		}
		cur = parseState{}
	}

	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}

		if separatorRegex.MatchString(line) {
			flush()
			continue
		}

		key, val, hasColon := splitKeyValue(line)
		if hasColon {
			switch classifyKey(key) {
			case "portal":
				if cur.hasMAC {
					flush()
				}
				portalVal := strings.TrimSpace(val)
				if portalVal != "" {
					cur.portal = portalVal
					lastPortal = portalVal
				}
				cur.hasContent = true
				continue

			case "mac":
				if cur.hasMAC {
					flush()
				}
				if mac, ok := extractMAC(val); ok {
					cur.mac = mac
					cur.hasMAC = true
				}
				cur.hasContent = true
				continue

			case "exp":
				expVal := strings.TrimSpace(val)
				cur.expRaw = expVal
				cur.expAt = parseExpDate(expVal)
				cur.hasContent = true
				continue

			case "channels":
				cur.channels = parseChannels(val)
				cur.hasContent = true
				continue
			}
		}

		// Fallback for standalone URL or standalone MAC lines without labels.
		if mac, ok := extractMAC(line); ok {
			if cur.hasMAC {
				flush()
			}
			cur.mac = mac
			cur.hasMAC = true
			if u := extractURL(line); u != "" {
				cur.portal = u
				lastPortal = u
			}
			cur.hasContent = true
			continue
		}

		if u := extractURL(line); u != "" {
			if cur.hasMAC {
				flush()
			}
			cur.portal = u
			lastPortal = u
			cur.hasContent = true
			continue
		}

		cur.hasContent = true
	}

	flush()
	return entries, skipped
}

func splitKeyValue(line string) (string, string, bool) {
	idx := strings.Index(line, ":")
	if idx <= 0 {
		return "", "", false
	}
	// Avoid treating a bare "http://..." or MAC "00:1A:..." as key:value.
	prefix := strings.TrimSpace(line[:idx])
	lowerPrefix := strings.ToLower(prefix)
	if lowerPrefix == "http" || lowerPrefix == "https" {
		return "", "", false
	}
	if len(prefix) == 2 && isHexPair(prefix) {
		return "", "", false
	}
	return lowerPrefix, strings.TrimSpace(line[idx+1:]), true
}

func isHexPair(s string) bool {
	if len(s) != 2 {
		return false
	}
	for i := 0; i < 2; i++ {
		c := s[i]
		isHex := (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
		if !isHex {
			return false
		}
	}
	return true
}

func classifyKey(key string) string {
	k := strings.ToLower(strings.TrimSpace(key))
	k = strings.ReplaceAll(k, "_", " ")
	switch {
	case strings.Contains(k, "portal") || k == "host" || k == "url" || k == "server" || k == "link":
		return "portal"
	case strings.Contains(k, "mac"):
		return "mac"
	case strings.Contains(k, "exp"):
		return "exp"
	case strings.Contains(k, "channel") || k == "ch":
		return "channels"
	default:
		return ""
	}
}

func extractMAC(s string) (string, bool) {
	match := macRegex.FindString(s)
	if match == "" {
		return "", false
	}
	normalized := strings.ToUpper(strings.ReplaceAll(match, "-", ":"))
	return normalized, true
}

func extractURL(s string) string {
	return strings.TrimSpace(urlRegex.FindString(s))
}

func parseExpDate(raw string) *time.Time {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return nil
	}
	// Collapse multiple internal spaces into single spaces.
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	for _, layout := range expLayouts {
		if t, err := time.Parse(layout, cleaned); err == nil {
			utc := t.UTC()
			return &utc
		}
	}
	return nil
}

func parseChannels(raw string) int {
	var digits strings.Builder
	for _, r := range raw {
		if r >= '0' && r <= '9' {
			digits.WriteRune(r)
		}
	}
	if digits.Len() == 0 {
		return 0
	}
	n, err := strconv.Atoi(digits.String())
	if err != nil {
		return 0
	}
	return n
}
