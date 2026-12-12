"""Parent and administrator authentication endpoints."""

from __future__ import annotations

import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from backend import db
from backend.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    get_current_user,
    get_demo_auth_allowed_email,
    hash_password,
    is_demo_auth_enabled,
    is_production_mode,
    is_reset_token_exposure_enabled,
    rate_limit_login,
    rate_limit_password_reset_confirm,
    rate_limit_password_reset_request,
    rate_limit_refresh,
    sanitize_user,
    verify_password,
)


router = APIRouter(prefix="/auth", tags=["auth"])


def _validate_email(value: str) -> str:
    cleaned = value.strip().lower()
    if "@" not in cleaned or "." not in cleaned.split("@", 1)[-1]:
        raise ValueError("A valid email address is required.")
    return cleaned


class RegisterRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    full_name: str = Field(min_length=2, max_length=100)
    password: str = Field(min_length=8, max_length=128)
    child_ids: list[str] = Field(default_factory=list, max_length=20)
    admin_invite_code: str | None = Field(default=None, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _validate_email(value)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _validate_email(value)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=10, max_length=4096)


class PasswordResetRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _validate_email(value)


class PasswordResetConfirmRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    reset_token: str = Field(min_length=6, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _validate_email(value)


class DemoLoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=1, max_length=128)
    role: Literal["parent", "clinician"] = "parent"

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _validate_email(value)


def _auth_response(user: dict[str, Any], *, demo_mode: bool = False) -> dict[str, Any]:
    clean = sanitize_user(user)
    return {
        "access_token": create_access_token(clean),
        "refresh_token": create_refresh_token(clean),
        "token_type": "bearer",
        "user": clean,
        "child_ids": db.list_user_child_ids(clean["id"]),
        "demo_mode": demo_mode,
    }


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register_parent(payload: RegisterRequest) -> dict[str, Any]:
    if db.get_user_by_email(payload.email) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    role = "parent"
    configured_invite = os.getenv("ADMIN_INVITE_CODE", "").strip()
    if payload.admin_invite_code:
        if not configured_invite or not secrets.compare_digest(
            payload.admin_invite_code, configured_invite
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid administrator invite code.",
            )
        role = "admin"

    user = db.create_user(
        email=payload.email,
        full_name=payload.full_name,
        password_hash=hash_password(payload.password),
        role=role,
    )
    for child_id in payload.child_ids:
        db.link_parent_child(parent_id=int(user["id"]), child_id=child_id)

    return _auth_response(user)


@router.post("/login", dependencies=[Depends(rate_limit_login)])
def login(payload: LoginRequest) -> dict[str, Any]:
    user = db.get_user_by_email(payload.email)
    if user is None or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if not user.get("is_active", 1):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is deactivated.",
        )
    return _auth_response(user)


@router.post("/demo-login", dependencies=[Depends(rate_limit_login)])
def demo_login(payload: DemoLoginRequest) -> dict[str, Any]:
    if not is_demo_auth_enabled():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo authentication is disabled or not configured.",
        )

    if is_production_mode():
        allowed_email = get_demo_auth_allowed_email()
        if not allowed_email or not secrets.compare_digest(payload.email, allowed_email):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This account is not permitted to use demo login.",
            )
        if payload.role != "parent":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Demo login is restricted to the parent account.",
            )
        user = db.get_user_by_email(allowed_email)
        if user is None or not verify_password(payload.password, user["password_hash"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
            )
        if not user.get("is_active", 1):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account is deactivated.",
            )
        if user.get("role") != "parent":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="The configured demo account must have the parent role.",
            )
    else:
        user = db.get_user_by_email(payload.email)
        if user is None:
            role_label = "Clinician" if payload.role == "clinician" else "Parent"
            local_name = payload.email.split("@", 1)[0].replace(".", " ").title() or f"Demo {role_label}"
            user = db.create_user(
                email=payload.email,
                full_name=f"{local_name} (Demo)",
                password_hash=hash_password(payload.password),
                role=payload.role,
            )
        elif user.get("role") in {"parent", "clinician"} and user.get("role") != payload.role:
            user = db.update_user_role(int(user["id"]), payload.role) or user

    db.ensure_demo_children_linked(
        parent_id=int(user["id"]),
        count=10,
        relationship="demo_guardian",
    )
    return _auth_response(user, demo_mode=True)


@router.post("/refresh", dependencies=[Depends(rate_limit_refresh)])
def refresh_tokens(payload: RefreshRequest) -> dict[str, Any]:
    decoded = decode_token(payload.refresh_token, expected_type="refresh")
    user_id = int(decoded["sub"])
    user = db.get_user_by_id(user_id)
    if user is None or not user.get("is_active", 1):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or inactive.",
        )
    return _auth_response(user)


@router.post("/logout")
def logout(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, bool]:
    # Stateless JWT logout ack; clients discard access/refresh tokens and deregister FCM tokens separately.
    return {"logged_out": True}


@router.post(
    "/password-reset/request",
    dependencies=[Depends(rate_limit_password_reset_request)],
)
def request_password_reset(payload: PasswordResetRequest) -> dict[str, Any]:
    user = db.get_user_by_email(payload.email)
    response: dict[str, Any] = {
        "accepted": True,
        "message": "If an account exists for this email, a reset token has been generated.",
    }
    if user is None:
        return response

    raw_token = secrets.token_urlsafe(24)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()
    db.set_password_reset_token(int(user["id"]), token_hash, expires_at)

    # In development/test environments without an external SMTP relay, expose token only when EXPOSE_RESET_TOKEN=1 (blocked in production).
    if is_reset_token_exposure_enabled():
        response["reset_token"] = raw_token
        response["expires_at"] = expires_at
    return response


@router.post(
    "/password-reset/confirm",
    dependencies=[Depends(rate_limit_password_reset_confirm)],
)
def confirm_password_reset(payload: PasswordResetConfirmRequest) -> dict[str, bool]:
    user = db.get_user_by_email(payload.email)
    if user is None or not user.get("reset_token_hash") or not user.get("reset_expires_at"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset request.",
        )
    expires_at = datetime.fromisoformat(user["reset_expires_at"])
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password reset token has expired.",
        )
    provided_hash = hashlib.sha256(payload.reset_token.encode("utf-8")).hexdigest()
    if not secrets.compare_digest(provided_hash, user["reset_token_hash"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid password reset token.",
        )
    db.reset_user_password(int(user["id"]), hash_password(payload.new_password))
    return {"reset": True}


@router.get("/me")
def get_me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {
        "user": user,
        "child_ids": db.list_user_child_ids(int(user["id"])),
    }
