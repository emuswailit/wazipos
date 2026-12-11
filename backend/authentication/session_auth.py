# authentication/session_auth.py
#
# JWT authentication + one device at a time: the token's "sid" (sign-in session,
# authentication.UserSessions) must still be active. A session ends when the
# account signs in on another device, signs out, or is signed out from the app or
# the "this wasn't me" email (authentication/utils/sessions.py).
#
# Refused tokens get 401 {"detail": <why>, "code": "session_ended"}; the app signs
# the device out and shows the reason (frontend utils/sessionEvents.ts).

from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication

from authentication.utils import sessions

SESSION_ENDED = "session_ended"


class SessionJWTAuthentication(JWTAuthentication):
    def authenticate(self, request):
        result = super().authenticate(request)
        if result is None:
            return None
        user, token = result
        sid = token.get("sid")
        why = sessions.check(sid, user.pk)
        if why:
            raise AuthenticationFailed({"detail": why, "code": SESSION_ENDED})
        # For logout / "sign out other devices" (sessions.current_sid).
        request.wazipos_sid = str(sid)
        try:
            request._request.wazipos_sid = str(sid)
        except Exception:
            pass
        return user, token
