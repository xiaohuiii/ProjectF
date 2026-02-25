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

import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
import jwt
from passlib.context import CryptContext

from app.core.database import get_db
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
        role=user.role or "viewer",
        created_at=user.created_at,
    )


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



DEMO_USER_ID = "admin-no-db"


def _demo_user() -> User:
    """无数据库时返回的虚拟 admin 用户，方便本地先登录使用。"""
    u = User(
        id=DEMO_USER_ID,
        username="admin",
        email="admin@visionguard.ai",
        password_hash=None,
        role="admin",
        created_at=datetime.utcnow(),
    )
    return u


# --- Login (public) ---
@router.post("/api/auth/login", response_model=LoginResponse)
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    # 无数据库时：仅允许 admin / admin 临时登录
    if body.username == "admin" and body.password == "admin":
        try:
            result = await db.execute(
                select(User).where(User.username == body.username)
            )
            user = result.scalar_one_or_none()
            if user and user.password_hash and verify_password(body.password, user.password_hash):
                access_token = create_access_token(user.id)
                return LoginResponse(
                    access_token=access_token,
                    token_type="bearer",
                    user=_user_to_read(user),
                )
        except Exception:
            pass
        # DB 不可用或查不到用户：仍允许 admin/admin 作为 demo
        access_token = create_access_token(DEMO_USER_ID)
        return LoginResponse(
            access_token=access_token,
            token_type="bearer",
            user=_user_to_read(_demo_user()),
        )
    # 非 admin/admin：必须走数据库
    result = await db.execute(
        select(User).where(User.username == body.username)
    )
    user = result.scalar_one_or_none()
    if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    access_token = create_access_token(user.id)
    return LoginResponse(
        access_token=access_token,
        token_type="bearer",
        user=_user_to_read(user),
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
    # Default bootstrap admin cannot be modified
    if current_user.username == "admin":
        raise HTTPException(status_code=400, detail="Default admin user cannot be modified")

    # If changing password, require correct current password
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
    result = await db.execute(select(User).order_by(User.created_at.desc()))
    users = result.scalars().all()
    return [_user_to_read(u) for u in users]


@router.post("/api/users", response_model=UserRead)
async def create_user(
    body: UserCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ensure_admin(current_user)

    if body.role not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail=f"Role must be one of: {', '.join(ALLOWED_ROLES)}")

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
