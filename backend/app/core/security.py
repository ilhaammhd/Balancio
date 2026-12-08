from dataclasses import dataclass
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import ExpiredSignatureError, JWTError, jwt

from app.core.config import Settings, get_settings, parse_api_keys

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedUser:
    """Server-verified identity extracted from Supabase JWT."""

    user_id: str
    email: Optional[str] = None
    role: str = "authenticated"


def decode_supabase_jwt(token: str, settings: Settings) -> AuthenticatedUser:
    """Verify a Supabase access token and return the authenticated user identity."""
    if not settings.supabase_jwt_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service is not configured on the server.",
        )

    try:
        payload = jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=["HS256"],
            audience="authenticated",
        )
    except ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
        ) from exc
    except JWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        ) from exc

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token missing subject claim.",
        )

    return AuthenticatedUser(
        user_id=str(user_id),
        email=payload.get("email"),
        role=str(payload.get("role", "authenticated")),
    )


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """FastAPI dependency enforcing authenticated access."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return decode_supabase_jwt(credentials.credentials, settings)


LOCAL_SINGLE_USER_ID = "00000000-0000-0000-0000-000000000001"


async def get_effective_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """
    Resolve the authenticated user.

    - If SUPABASE_JWT_SECRET is configured (or running in production), strictly verifies
      the Supabase Bearer JWT and extracts `sub` server-side.
    - In local development/test without Supabase JWT configured, returns the dedicated
      local single-user identity so the private desktop/local workflow works immediately.
    """
    jwt_secrets = parse_api_keys(settings.supabase_jwt_secret)
    if jwt_secrets:
        if credentials is None or not credentials.credentials:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required.",
            )
        return decode_supabase_jwt(credentials.credentials, settings)

    if settings.app_env == "production":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SUPABASE_JWT_SECRET must be configured in production.",
        )

    return AuthenticatedUser(
        user_id=LOCAL_SINGLE_USER_ID,
        email="local@personal-accountant.local",
        role="authenticated",
    )
