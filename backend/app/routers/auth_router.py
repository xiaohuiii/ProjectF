"""
User / Auth API (same pattern as policy_router, camera_router).

POST /api/auth/login       -- login with username/password, returns JWT + user
GET  /api/users/me         -- current user (requires token)
PUT  /api/users/me         -- update current user profile / password
GET  /api/users            -- list all users (requires token)
POST /api/users            -- create user (requires token)
PUT  /api/users/{id}       -- update user (requires token)
DELETE /api/users/{id}     -- delete user (requires token)
"""

import asyncio
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import List, Dict
import json

# 登录时数据库查询超时（秒），避免 DB 慢或不可用时长时间挂起
LOGIN_DB_TIMEOUT = 4

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
import jwt
from passlib.context import CryptContext

from app.core.database import get_db, AsyncSessionLocal
from app.core.config import settings
from app.models.user import User
from app.schemas.user import (
    UserRead,
    UserCreate,
    UserUpdate,
    LoginRequest,
    LoginResponse,
)

router = APIRouter()
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer(auto_error=False)
ALLOWED_ROLES = ("admin", "staff")

LOCAL_USERS_PATH = Path(__file__).resolve().parent.parent / "data" / "users_local.json"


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


def _user_to_read(user: User) -> UserRead:
    return UserRead(
        id=user.id,
        username=user.username,
        email=user.email,
        role=user.role or "staff",
        created_at=user.created_at,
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


DEMO_USER_ID = "admin-no-db"


def _demo_user() -> User:
    """Virtual admin user when DB is unavailable."""
    u = User(
        id=DEMO_USER_ID,
        username="admin",
        email="admin@gmail.com",
        password_hash=None,
        role="admin",
        created_at=datetime.utcnow(),
    )
    return u


async def get_current_user(
    db: AsyncSession = Depends(get_db),
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
) -> User:
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Not authenticated")
    token = credentials.credentials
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
        return _demo_user()
    try:
        result = await db.execute(select(User).where(User.id == user_id))
        user = result.scalar_one_or_none()
    except Exception:
        if user_id == DEMO_USER_ID:
            return _demo_user()
        raise HTTPException(status_code=503, detail="Database unavailable")
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


def _ensure_admin(user: User) -> None:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")


# --- Login (public) ---
# 默认 admin 登录不访问数据库，立即返回，避免 DB 慢导致整页卡住
@router.post("/api/auth/login", response_model=LoginResponse)
async def login(body: LoginRequest):
    identifier = (body.email or body.username or "").strip()
    if identifier in ("admin", "admin@gmail.com") and body.password == "admin":
        return LoginResponse(
            access_token=create_access_token(DEMO_USER_ID),
            token_type="bearer",
            user=_user_to_read(_demo_user()),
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
                user=_user_to_read(user),
            )

    try:
        return await asyncio.wait_for(_normal_login(), timeout=LOGIN_DB_TIMEOUT)
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=503,
            detail="Login timed out. Database may be slow or unreachable.",
        )


# --- Current user (protected) ---
@router.get("/api/users/me", response_model=UserRead)
async def get_me(current_user: User = Depends(get_current_user)):
    return _user_to_read(current_user)


@router.put("/api/users/me", response_model=UserRead)
async def update_me(
    body: UserUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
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
    return _user_to_read(current_user)


# --- User list and CRUD (protected) ---
@router.get("/api/users", response_model=list[UserRead])
async def list_users(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ensure_admin(current_user)

    users_out: list[UserRead] = []

    try:
        result = await db.execute(select(User).order_by(User.created_at.desc()))
        users = result.scalars().all()
        if users:
            users_out = [_user_to_read(u) for u in users]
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
        users_out.insert(0, _user_to_read(_demo_user()))

    return users_out


@router.post("/api/users", response_model=UserRead)
async def create_user(
    body: UserCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ensure_admin(current_user)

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
        return _user_to_read(user)
    except Exception:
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


@router.put("/api/users/{user_id}", response_model=UserRead)
async def update_user(
    user_id: str,
    body: UserUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ensure_admin(current_user)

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
    return _user_to_read(user)


@router.delete("/api/users/{user_id}")
async def delete_user(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ensure_admin(current_user)

    if user_id == current_user.id:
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


async def ensure_default_admin(db: AsyncSession) -> None:
    """Create or normalize default admin (username admin, email admin@gmail.com) if missing."""
    try:
        result = await db.execute(
            select(User).where(
                (User.username == "admin") | (User.email == "admin@gmail.com")
            )
        )
        existing = result.scalar_one_or_none()
        if existing:
            if not existing.password_hash:
                existing.password_hash = hash_password("admin")
            if not existing.username:
                existing.username = "admin"
            if not existing.email:
                existing.email = "admin@gmail.com"
            await db.flush()
            return
        admin = User(
            id=str(uuid.uuid4()),
            username="admin",
            email="admin@gmail.com",
            password_hash=hash_password("admin"),
            role="admin",
        )
        db.add(admin)
        await db.flush()
    except Exception:
        pass
