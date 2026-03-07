"""
User / Auth business logic. Used by auth_router; no HTTP layer here.
All functions preserve existing behavior (same return values, same exceptions).
"""

import asyncio
import json
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, List

import jwt
from passlib.context import CryptContext
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.user import User
from app.schemas.user import (
    LoginRequest,
    LoginResponse,
    UserCreate,
    UserRead,
    UserUpdate,
)

# ---------------------------------------------------------------------------
# Constants (same as router)
# ---------------------------------------------------------------------------
LOGIN_DB_TIMEOUT = 2
DEMO_USER_ID = "admin-no-db"
ALLOWED_ROLES = ("admin", "staff")
LOCAL_USERS_PATH = Path(__file__).resolve().parent.parent / "data" / "users_local.json"
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


# ---------------------------------------------------------------------------
# Password & JWT (same behavior as router)
# ---------------------------------------------------------------------------
def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_access_token(user_id: str) -> str:
    expire = datetime.utcnow() + timedelta(minutes=settings.JWT_EXPIRE_MINUTES)
    payload = {"sub": user_id, "exp": expire}
    return jwt.encode(
        payload,
        settings.SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


# ---------------------------------------------------------------------------
# User <-> UserRead (same as router _user_to_read / _demo_user)
# ---------------------------------------------------------------------------
def user_to_read(user: User) -> UserRead:
    return UserRead(
        id=user.id,
        username=user.username,
        email=user.email,
        role=user.role or "staff",
        created_at=user.created_at,
    )


def demo_user() -> User:
    return User(
        id=DEMO_USER_ID,
        username="admin",
        email="admin@gmail.com",
        password_hash=None,
        role="admin",
        created_at=datetime.utcnow(),
    )


def _load_local_users() -> List[Dict]:
    try:
        if not LOCAL_USERS_PATH.exists():
            return []
        data = json.loads(LOCAL_USERS_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_local_users(users: List[Dict]) -> None:
    try:
        LOCAL_USERS_PATH.parent.mkdir(parents=True, exist_ok=True)
        LOCAL_USERS_PATH.write_text(json.dumps(users, default=str, indent=2), encoding="utf-8")
    except Exception:
        pass


def _userdict_to_read(data: Dict) -> UserRead:
    return UserRead(
        id=str(data.get("id")),
        username=data.get("username"),
        email=data.get("email"),
        role=str(data.get("role") or "staff"),
        created_at=None,
    )


# ---------------------------------------------------------------------------
# Auth: get user by token (for get_current_user dependency)
# ---------------------------------------------------------------------------
async def get_user_by_token(token: str, db: AsyncSession) -> User:
    from fastapi import HTTPException

    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
        )
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=401, detail="Invalid token")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    if user_id == DEMO_USER_ID:
        return demo_user()
    try:
        result = await db.execute(select(User).where(User.id == user_id))
        user = result.scalar_one_or_none()
    except Exception:
        if user_id == DEMO_USER_ID:
            return demo_user()
        raise HTTPException(status_code=503, detail="Database unavailable")
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


def ensure_admin(user: User) -> None:
    from fastapi import HTTPException

    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")


# ---------------------------------------------------------------------------
# Login (same logic as router login)
# ---------------------------------------------------------------------------
async def login(body: LoginRequest) -> LoginResponse:
    from fastapi import HTTPException

    identifier = (body.email or body.username or "").strip()
    if identifier in ("admin", "admin@gmail.com") and body.password == "admin":
        async def _admin_from_db():
            async with AsyncSessionLocal() as db:
                result = await db.execute(
                    select(User).where(
                        (User.username == "admin") | (User.email == "admin@gmail.com")
                    )
                )
                user = result.scalar_one_or_none()
                if user and user.password_hash and verify_password(body.password, user.password_hash):
                    return ("db", user)
                return ("demo", None)

        try:
            outcome = await asyncio.wait_for(_admin_from_db(), timeout=LOGIN_DB_TIMEOUT)
        except (asyncio.TimeoutError, Exception):
            outcome = ("demo", None)

        if outcome[0] == "db":
            return LoginResponse(
                access_token=create_access_token(outcome[1].id),
                token_type="bearer",
                user=user_to_read(outcome[1]),
            )
        return LoginResponse(
            access_token=create_access_token(DEMO_USER_ID),
            token_type="bearer",
            user=user_to_read(demo_user()),
        )
    if not identifier:
        raise HTTPException(status_code=400, detail="Email or username is required")

    async def _normal_login():
        async with AsyncSessionLocal() as db:
            stmt = (
                select(User).where(User.email == identifier)
                if "@" in identifier
                else select(User).where(User.username == identifier)
            )
            result = await db.execute(stmt)
            user = result.scalar_one_or_none()
            if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
                raise HTTPException(status_code=401, detail="Invalid username or password")
            return LoginResponse(
                access_token=create_access_token(user.id),
                token_type="bearer",
                user=user_to_read(user),
            )

    try:
        return await asyncio.wait_for(_normal_login(), timeout=LOGIN_DB_TIMEOUT)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=503, detail="Login timed out.")


# ---------------------------------------------------------------------------
# Current user: update me (same as router update_me)
# ---------------------------------------------------------------------------
async def update_me(body: UserUpdate, db: AsyncSession, current_user: User) -> UserRead:
    from fastapi import HTTPException

    if current_user.username == "admin":
        raise HTTPException(status_code=400, detail="Default admin user cannot be modified")
    if body.password is not None and body.password.strip():
        if current_user.password_hash and not verify_password(body.current_password or "", current_user.password_hash):
            raise HTTPException(status_code=400, detail="Current password is incorrect")
        current_user.password_hash = hash_password(body.password)
    if body.username is not None:
        current_user.username = body.username
    if body.email is not None:
        current_user.email = body.email
    await db.flush()
    await db.refresh(current_user)
    return user_to_read(current_user)


# ---------------------------------------------------------------------------
# User list (same as router list_users)
# ---------------------------------------------------------------------------
async def list_users(db: AsyncSession) -> list[UserRead]:
    users_out: list[UserRead] = []
    try:
        result = await db.execute(select(User).order_by(User.created_at.desc()))
        users = result.scalars().all()
        if users:
            users_out = [user_to_read(u) for u in users]
    except Exception:
        pass
    if not users_out:
        local_users = _load_local_users()
        if local_users:
            users_out = [_userdict_to_read(u) for u in local_users]
    has_admin = any(
        (u.username or "").lower() == "admin"
        and (u.email or "").lower() == "admin@gmail.com"
        for u in users_out
    )
    if not has_admin:
        users_out.insert(0, user_to_read(demo_user()))
    return users_out


# ---------------------------------------------------------------------------
# Create user (same as router create_user)
# ---------------------------------------------------------------------------
async def create_user(body: UserCreate, db: AsyncSession) -> UserRead:
    from fastapi import HTTPException

    if body.role not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail=f"Role must be one of: {', '.join(ALLOWED_ROLES)}")
    try:
        existing = await db.execute(select(User).where(User.username == body.username))
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Username already exists")
        user = User(
            id=str(uuid.uuid4()),
            username=body.username,
            email=body.email or None,
            password_hash=hash_password(body.password),
            role=body.role,
        )
        db.add(user)
        await db.flush()
        await db.refresh(user)
        return user_to_read(user)
    except Exception:
        # Database unavailable or username exists – fall back to local JSON
        users = _load_local_users()
        if any(u.get("username") == body.username for u in users):
            raise HTTPException(status_code=400, detail="Username already exists")
        new_user = {
            "id": str(uuid.uuid4()),
            "username": body.username,
            "email": body.email or None,
            "role": body.role,
            "created_at": datetime.utcnow().isoformat(),
        }
        users.append(new_user)
        _save_local_users(users)
        return _userdict_to_read(new_user)


# ---------------------------------------------------------------------------
# Update user by id (same as router update_user)
# ---------------------------------------------------------------------------
async def update_user(user_id: str, body: UserUpdate, db: AsyncSession) -> UserRead:
    from fastapi import HTTPException

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.username == "admin":
        raise HTTPException(status_code=400, detail="Default admin user cannot be modified")
    if body.username is not None:
        user.username = body.username
    if body.email is not None:
        user.email = body.email
    if body.password is not None and body.password.strip():
        user.password_hash = hash_password(body.password)
    if body.role is not None:
        if body.role not in ALLOWED_ROLES:
            raise HTTPException(status_code=400, detail=f"Role must be one of: {', '.join(ALLOWED_ROLES)}")
        user.role = body.role
    await db.flush()
    await db.refresh(user)
    return user_to_read(user)


# ---------------------------------------------------------------------------
# Delete user (same as router delete_user)
# ---------------------------------------------------------------------------
async def delete_user(user_id: str, current_user_id: str, db: AsyncSession) -> dict:
    from fastapi import HTTPException

    if user_id == current_user_id:
        raise HTTPException(status_code=400, detail="Cannot delete yourself")
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.username == "admin":
        raise HTTPException(status_code=400, detail="Default admin user cannot be deleted")
    await db.delete(user)
    await db.flush()
    return {"ok": True}
