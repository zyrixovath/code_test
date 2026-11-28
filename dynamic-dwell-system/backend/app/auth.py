"""Small API-key boundary for the runnable prototype.

Replace with railway identity-provider/OIDC authorization and station-scoped
roles before any non-demo deployment. Defaults are development-only.
"""

from __future__ import annotations

import hmac
import os

from fastapi import Header, HTTPException, status

OPS_API_KEY = os.getenv("OPS_API_KEY", "dev-ops-key-change-me")
CAB_API_KEY = os.getenv("CAB_API_KEY", "dev-cab-key-change-me")
CRM_API_KEY = os.getenv("CRM_API_KEY", "dev-crm-key-change-me")
STATION_MASTER_API_KEY = os.getenv("STATION_MASTER_API_KEY", "dev-station-master-key-change-me")
GUARD_API_KEY = os.getenv("GUARD_API_KEY", "dev-guard-key-change-me")


def _check(received: str | None, expected: str, label: str) -> None:
    if not received or not hmac.compare_digest(received, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=f"Invalid {label} API key")


def require_ops_api_key(x_ops_api_key: str | None = Header(default=None)) -> None:
    _check(x_ops_api_key, OPS_API_KEY, "ops")


def require_crm_api_key(x_crm_api_key: str | None = Header(default=None)) -> None:
    _check(x_crm_api_key, CRM_API_KEY, "CRM")


def require_station_master_key(x_station_master_key: str | None = Header(default=None)) -> None:
    _check(x_station_master_key, STATION_MASTER_API_KEY, "Station Master")


def require_guard_key(x_guard_key: str | None = Header(default=None)) -> None:
    _check(x_guard_key, GUARD_API_KEY, "Guard")


def websocket_token_valid(token: str | None, *, cab: bool = False) -> bool:
    expected = CAB_API_KEY if cab else OPS_API_KEY
    return bool(token and hmac.compare_digest(token, expected))


def validate_security_config() -> None:
    """Disallow known development secrets when ENVIRONMENT=production."""
    if os.getenv("ENVIRONMENT", "development").lower() == "production":
        defaults = {
            "OPS_API_KEY": (OPS_API_KEY, "dev-ops-key-change-me"),
            "CAB_API_KEY": (CAB_API_KEY, "dev-cab-key-change-me"),
            "CRM_API_KEY": (CRM_API_KEY, "dev-crm-key-change-me"),
            "STATION_MASTER_API_KEY": (STATION_MASTER_API_KEY, "dev-station-master-key-change-me"),
            "GUARD_API_KEY": (GUARD_API_KEY, "dev-guard-key-change-me"),
        }
        weak = [
            name for name, (value, default) in defaults.items()
            if value == default or "change-before-use" in value or "replace-with" in value
        ]
        if weak:
            raise RuntimeError(f"Production requires non-default API secrets: {', '.join(weak)}")
