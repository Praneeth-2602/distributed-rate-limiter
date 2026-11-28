# RateLimitr Go SDK

Install:

```bash
go get github.com/your-username/ratelimitr/sdk/go
```

Or copy the `sdk/go/ratelimitr` directory into your module.

Quick start:

```go
package main

import (
	"context"
	"fmt"
	"log"

	ratelimitr "github.com/your-username/ratelimitr/sdk/go/ratelimitr"
)

func main() {
	limiter, err := ratelimitr.New("rl_abc123", "http://localhost:3000")
	if err != nil {
		log.Fatal(err)
	}
	defer limiter.Close()

	result, err := limiter.Check(context.Background(), "user-123", "POST /api/checkout")
	if err != nil {
		log.Fatal(err)
	}

	if result.Allowed {
		fmt.Printf("Allowed — %d remaining\n", result.Remaining)
	} else {
		fmt.Printf("Denied — retry after %vms\n", *result.RetryAfterMs)
	}
}
```

As HTTP middleware:

```go
limiter, _ := ratelimitr.New("rl_abc123", "http://localhost:3000")

mux := http.NewServeMux()
mux.HandleFunc("/checkout", checkoutHandler)

wrapped := limiter.Middleware(
	"POST /api/checkout",
	func(r *http.Request) string { return r.RemoteAddr },
	mux,
)

http.ListenAndServe(":8080", wrapped)
```

The SDK fails open on network errors — if RateLimitr is unreachable, requests
are allowed so your users are never blocked by our downtime.
