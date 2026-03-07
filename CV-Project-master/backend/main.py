import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.database import engine, AsyncSessionLocal
from app.models.base import Base
from app.routers import camera_router
from app.routers import policy_router
from app.routers import detection_router
from app.routers import counting_router
from app.routers import auth_router
from app.routers import fall_detection_router
from app.models.user import User
from sqlalchemy import select


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Create tables if they don't exist (dev convenience). In production use Alembic."""
    db_ok = False
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        db_ok = True
    except Exception as e:
        print(f"[Startup] Database unavailable: {e}")
        print("[Startup] Server will run without DB. Set DATABASE_URL in .env to enable persistence.")

    if db_ok:
        # Create or normalize default admin user
        try:
            async with AsyncSessionLocal() as db:
                r = await db.execute(
                    select(User).where(
                        (User.username == "admin")
                        | (User.email.in_(["admin@gmail.com", "admin@visionguard.ai"]))
                    )
                )
                admin = r.scalar_one_or_none()
                from app.routers.auth_router import hash_password
                import uuid

                if admin is None:
                    admin = User(
                        id=str(uuid.uuid4()),
                        username="admin",
                        email="admin@gmail.com",
                        password_hash=hash_password("admin"),
                        role="admin",
                    )
                    db.add(admin)
                    await db.commit()
                    print("[Startup] Default admin user created (email: admin@gmail.com, password: admin)")
                else:
                    changed = False
                    if admin.email != "admin@gmail.com":
                        admin.email = "admin@gmail.com"
                        changed = True
                    if not admin.password_hash:
                        admin.password_hash = hash_password("admin")
                        changed = True
                    if admin.role != "admin":
                        admin.role = "admin"
                        changed = True
                    if changed:
                        await db.commit()
                        print("[Startup] Normalized existing admin user to email admin@gmail.com")
        except Exception as e:
            print(f"[Startup] Warning: Could not create/normalize default user: {e}")

        # Sync dress code policy to runtime on startup
        try:
            async with AsyncSessionLocal() as db:
                policy = await policy_router._get_or_create_policy(db)
                await policy_router._sync_policy_to_runtime(db, policy)
                await db.commit()
                print("[Startup] Dress code policy synced to runtime")
        except Exception as e:
            print(f"[Startup] Warning: Could not sync policy: {e}")

        # Load people counting configs from DB into in-memory cache
        try:
            await counting_router.load_counting_configs_from_db()
        except Exception as e:
            print(f"[Startup] Warning: Could not load counting configs: {e}")

        # Load fall detection configs from DB into in-memory cache
        try:
            await fall_detection_router.load_fall_detection_configs_from_db()
        except Exception as e:
            print(f"[Startup] Warning: Could not load fall detection configs: {e}")

    # Start background tasks only when DB is available
    task = asyncio.create_task(detection_router.violation_persistence_loop()) if db_ok else None
    snapshot_task = asyncio.create_task(counting_router.counting_snapshot_persistence_loop()) if db_ok else None

    yield

    # Cleanup
    if task is not None:
        task.cancel()
    if snapshot_task is not None:
        snapshot_task.cancel()


# Initialize App
app = FastAPI(title="CV-UI Backend", version="1.0.0", lifespan=lifespan)

# --- CORS ---
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Include Routers ---
app.include_router(camera_router.router)
app.include_router(policy_router.router)
app.include_router(detection_router.router)
app.include_router(counting_router.router)
app.include_router(auth_router.router)
app.include_router(fall_detection_router.router)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8000,
        reload=True,
        timeout_keep_alive=300,  # Keep connections alive longer for large uploads
    )
