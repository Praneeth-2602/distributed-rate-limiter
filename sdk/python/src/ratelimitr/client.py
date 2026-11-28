"""
RateLimitr Python SDK
=====================

Drop-in client for the RateLimitr distributed rate limiting service.

Usage:

    from ratelimitr import RateLimitr

    limiter = RateLimitr(api_key="rl_xxx", base_url="http://localhost:3000")

    result = await limiter.check(identifier="user-123", endpoint="POST /api/checkout")
    if not result.allowed:
        # handle rate limit
        ...

    # As a decorator (e.g. with FastAPI/Flask)
    @limiter.limit(endpoint="POST /api/checkout", identifier=lambda req: req.client.host)
    async def checkout(req):
        ...
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Optional

import httpx


@dataclass
class CheckResult:
    """Result of a rate limit check."""

    allowed: bool
    remaining: int
    algorithm: str
    limit: Optional[int] = None
    retry_after_ms: Optional[int] = None
    reason: Optional[str] = None
    failed_open: bool = False


class RateLimitr:
    """
    RateLimitr client.

    Parameters
    ----------
    api_key : str
        The tenant API key obtained from POST /api/v1/auth/register.
    base_url : str
        Base URL of the RateLimitr service (default: http://localhost:3000).
    timeout : float
        Request timeout in seconds (default: 5.0).
    """

    def __init__(self, api_key: str, base_url: str = "http://localhost:3000", timeout: float = 5.0):
        if not api_key:
            raise ValueError("RateLimitr: api_key is required")
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._client = httpx.AsyncClient(timeout=timeout)

    async def check(self, identifier: str, endpoint: str) -> CheckResult:
        """
        Check if a request is allowed under the rate limit.

        Parameters
        ----------
        identifier : str
            End-user identifier (IP address, userId, sessionId, etc.).
        endpoint : str
            The route being protected (e.g. "POST /api/checkout").

        Returns
        -------
        CheckResult
            Whether the request is allowed and related metadata.

        Notes
        -----
        Fails open on network errors (returns allowed=True) so your users
        are never blocked if RateLimitr is temporarily unavailable.
        """
        try:
            response = await self._client.post(
                f"{self.base_url}/api/v1/check",
                headers={
                    "Content-Type": "application/json",
                    "X-API-Key": self.api_key,
                },
                json={"identifier": identifier, "endpoint": endpoint},
            )
            data = response.json()
            return CheckResult(
                allowed=data.get("allowed", True),
                remaining=data.get("remaining", 0),
                algorithm=data.get("algorithm", "unknown"),
                limit=data.get("rule", {}).get("limit") if data.get("rule") else None,
                retry_after_ms=data.get("retryAfterMs"),
                reason=data.get("reason"),
            )
        except Exception as exc:  # noqa: BLE001
            # Fail open: don't block users if our service is down
            return CheckResult(
                allowed=True,
                remaining=0,
                algorithm="unknown",
                reason=str(exc),
                failed_open=True,
            )

    async def close(self) -> None:
        """Close the underlying HTTP client."""
        await self._client.aclose()

    async def __aenter__(self) -> "RateLimitr":
        return self

    async def __aexit__(self, *args) -> None:
        await self.close()


def limit(
    endpoint: str,
    identifier: Optional[Callable] = None,
    *,
    api_key: str,
    base_url: str = "http://localhost:3000",
):
    """
    Decorator factory for ASGI frameworks (FastAPI, etc.).

    Example:

        limiter = RateLimitr(api_key="rl_xxx")

        @app.post("/checkout")
        @limiter.limit(endpoint="POST /api/checkout", identifier=lambda req: req.client.host)
        async def checkout(req):
            ...
    """
    limiter = RateLimitr(api_key=api_key, base_url=base_url)

    def decorator(func):
        async def wrapper(*args, **kwargs):
            # Extract identifier from the request object (first positional arg)
            req = args[0] if args else None
            ident = identifier(req) if identifier and req else "unknown"
            result = await limiter.check(identifier=ident, endpoint=endpoint)
            if not result.allowed:
                raise _RateLimitExceeded(result)
            return await func(*args, **kwargs)

        return wrapper

    return decorator


class _RateLimitExceeded(Exception):
    def __init__(self, result: CheckResult):
        self.result = result
        super().__init__(
            f"Rate limit exceeded (algorithm={result.algorithm}, "
            f"retry_after_ms={result.retry_after_ms})"
        )
