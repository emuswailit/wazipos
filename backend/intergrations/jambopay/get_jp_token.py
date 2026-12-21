# intergrations/jambopay/get_jp_token.py — the shared JamboPay token for the older integration code.
# Thin wrapper over intergrations/jambopay/client.py (one cached token for every process).


def get_auth_token():
    """Cached JamboPay bearer token (str), or None."""
    from intergrations.jambopay import client

    error, token = client.get_token()
    if error:
        from utils.logging import create_log

        create_log("error", f"JamboPay token: {error}")
        return None
    return token


def invalidate_auth_token(rejected_token=None):
    """JamboPay answered 401 to `rejected_token`: retire that token (only that one)."""
    from intergrations.jambopay import client

    client.invalidate_token(rejected_token)
