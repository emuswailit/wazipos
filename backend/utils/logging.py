import logging
import re

# Never write PINs, OTPs, passwords or secrets to the logs, whatever a caller passes in (a request's
# data, a dict, or text that contains them): their values are replaced with "***" first.
_SECRET_KEYS = (
    "pin", "wallet_pin", "current_pin", "new_pin", "confirm_pin", "otp", "password", "password2",
    "client_secret", "secret", "token", "access_token", "refresh", "api_key",
)
_SECRET_RE = re.compile(
    r"""(?P<key>["']?(?:%s)["']?\s*[:=]\s*)(?P<q>["']?)(?P<val>[^"',}\s&]+)(?P=q)""" % "|".join(map(re.escape, _SECRET_KEYS)),
    re.IGNORECASE,
)


def _redact(message):
    try:
        if hasattr(message, "items"):  # dicts, QueryDicts, request.data
            return {k: ("***" if str(k).lower() in _SECRET_KEYS else _redact(v)) for k, v in message.items()}
        if isinstance(message, (list, tuple)):
            return type(message)(_redact(m) for m in message)
        if isinstance(message, str):
            return _SECRET_RE.sub(lambda m: f"{m.group('key')}{m.group('q')}***{m.group('q')}", message)
        if hasattr(message, "data") and hasattr(message, "method"):  # a request object
            return f"<{message.method} {getattr(message, 'path', '')}>"
    except Exception:
        return "<log message hidden: could not be checked for secrets>"
    return message


def create_log(level, message):
    logger = logging.getLogger("wazi log")
    message = _redact(message)
    if level=="critical":
        logger.critical(message)
        return
    elif level=="debug":
        logger.debug(message)
        return
    elif level=="info":
        logger.info(message)
        return
    elif level=="error":
        logger.error(message)
        return
    elif level=="warning":
        logger.warning(message)
        return
