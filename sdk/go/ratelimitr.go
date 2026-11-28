/*
Package ratelimitr is a Go client for the RateLimitr distributed rate limiting
service.

Usage:

	limiter, err := ratelimitr.New("rl_xxx", "http://localhost:3000")
	if err != nil {
		log.Fatal(err)
	}
	defer limiter.Close()

	result, err := limiter.Check(ctx, "user-123", "POST /api/checkout")
	if err != nil {
		log.Fatal(err)
	}
	if !result.Allowed {
		// handle rate limit
	}
*/
package ratelimitr

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// CheckResult is the result of a rate limit check.
type CheckResult struct {
	Allowed        bool     `json:"allowed"`
	Remaining      int      `json:"remaining"`
	Algorithm      string   `json:"algorithm"`
	Limit          *int     `json:"-"`
	RetryAfterMs   *int     `json:"retryAfterMs"`
	Reason         string   `json:"reason,omitempty"`
	FailedOpen     bool     `json:"-"`
	rawRule        json.RawMessage `json:"-"`
}

// Client is a RateLimitr API client.
type Client struct {
	apiKey   string
	baseURL  string
	httpClient *http.Client
}

// New creates a new RateLimitr client.
func New(apiKey, baseURL string) (*Client, error) {
	if apiKey == "" {
		return nil, errors.New("ratelimitr: apiKey is required")
	}
	if baseURL == "" {
		baseURL = "http://localhost:3000"
	}
	baseURL = trimSuffix(baseURL, "/")

	return &Client{
		apiKey:     apiKey,
		baseURL:    baseURL,
		httpClient: &http.Client{Timeout: 5 * time.Second},
	}, nil
}

// Close closes the client's underlying HTTP connection pool.
func (c *Client) Close() {
	c.httpClient.CloseIdleConnections()
}

// Check performs a rate limit check.
func (c *Client) Check(ctx context.Context, identifier, endpoint string) (*CheckResult, error) {
	body, err := json.Marshal(map[string]string{
		"identifier": identifier,
		"endpoint":   endpoint,
	})
	if err != nil {
		return nil, fmt.Errorf("ratelimitr: marshal request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/api/v1/check", bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("ratelimitr: create request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-API-Key", c.apiKey)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		// Fail open: don't block users if our service is down
		return &CheckResult{
			Allowed:   true,
			Algorithm: "unknown",
			FailedOpen: true,
			Reason:    err.Error(),
		}, nil
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("ratelimitr: read response: %w", err)
	}

	var raw struct {
		Allowed       bool              `json:"allowed"`
		Remaining     int               `json:"remaining"`
		Algorithm     string            `json:"algorithm"`
		RetryAfterMs  *int              `json:"retryAfterMs"`
		Reason        string            `json:"reason"`
		Rule          json.RawMessage   `json:"rule"`
	}
	if err := json.Unmarshal(respBody, &raw); err != nil {
		return nil, fmt.Errorf("ratelimitr: unmarshal response: %w", err)
	}

	result := &CheckResult{
		Allowed:      raw.Allowed,
		Remaining:    raw.Remaining,
		Algorithm:    raw.Algorithm,
		RetryAfterMs: raw.RetryAfterMs,
		Reason:       raw.Reason,
		rawRule:      raw.Rule,
	}

	// Parse rule limit if present
	if len(raw.Rule) > 0 {
		var rule struct {
			Limit *int `json:"limit"`
		}
		if err := json.Unmarshal(raw.Rule, &rule); err == nil && rule.Limit != nil {
			result.Limit = rule.Limit
		}
	}

	return result, nil
}

// Middleware returns an http.Handler middleware that rate limits requests.
// The identifier function extracts the end-user identifier from the request.
func (c *Client) Middleware(endpoint string, getIdentifier func(*http.Request) string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		identifier := getIdentifier(r)
		if identifier == "" {
			identifier = r.RemoteAddr
		}

		result, err := c.Check(r.Context(), identifier, endpoint)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		// Forward rate limit headers
		if result.Limit != nil {
			w.Header().Set("X-RateLimit-Limit", fmt.Sprintf("%d", *result.Limit))
		}
		if result.Remaining >= 0 {
			w.Header().Set("X-RateLimit-Remaining", fmt.Sprintf("%d", result.Remaining))
		}
		if result.Algorithm != "" {
			w.Header().Set("X-RateLimit-Algorithm", result.Algorithm)
		}
		if result.RetryAfterMs != nil {
			w.Header().Set("Retry-After", fmt.Sprintf("%d", (result.RetryAfterMs+999)/1000)) // ceil to seconds
		}

		if !result.Allowed {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			json.NewEncoder(w).Encode(map[string]interface{}{
				"error":          "Too Many Requests",
				"retryAfterMs":   result.RetryAfterMs,
				"algorithm":      result.Algorithm,
				"failedOpen":     result.FailedOpen,
			})
			return
		}

		next.ServeHTTP(w, r)
	})
}

func trimSuffix(s, suffix string) string {
	if len(s) >= len(suffix) && s[len(s)-len(suffix):] == suffix {
		return s[:len(s)-len(suffix)]
	}
	return s
}
