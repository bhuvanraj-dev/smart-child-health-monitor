import ipaddress
import os
import secrets

from fastapi import HTTPException, Request, status


def _is_localhost(request: Request) -> bool:
    if request.client is None:
        return False
    host = request.client.host
    if host.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def require_admin(request: Request) -> None:
    admin_token = os.getenv("ADMIN_TOKEN")
    if admin_token:
        provided_token = request.headers.get("X-Admin-Token", "")
        if secrets.compare_digest(provided_token, admin_token):
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A valid X-Admin-Token is required.",
        )
    if not _is_localhost(request):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint is available only from localhost until ADMIN_TOKEN is configured.",
        )
