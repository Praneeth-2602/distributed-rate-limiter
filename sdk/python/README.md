# RateLimitr Python SDK

Install:

```bash
pip install ratelimitr
```

Or from source:

```bash
pip install -e sdk/python
```

Quick start:

```python
import asyncio
from ratelimitr import RateLimitr

async def main():
    limiter = RateLimitr(api_key="rl_abc123", base_url="http://localhost:3000")
    result = await limiter.check(
        identifier="user-123",
        endpoint="POST /api/checkout",
    )
    if result.allowed:
        print(f"Allowed — {result.remaining} remaining")
    else:
        print(f"Denied — retry after {result.retry_after_ms}ms")
    await limiter.close()

asyncio.run(main())
```

As a decorator (FastAPI example):

```python
from fastapi import FastAPI, Request
from ratelimitr import RateLimitr

app = FastAPI()
limiter = RateLimitr(api_key="rl_abc123", base_url="http://localhost:3000")

@app.post("/checkout")
@limiter.limit(endpoint="POST /api/checkout", identifier=lambda req: req.client.host)
async def checkout(req: Request):
    return {"status": "ok"}
```

The SDK fails open on network errors — if RateLimitr is unreachable, requests
are allowed so your users are never blocked by our downtime.
