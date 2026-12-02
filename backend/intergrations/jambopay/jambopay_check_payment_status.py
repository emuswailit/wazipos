# Payment status by JamboPay reference — through the shared, cached client
# (intergrations/jambopay/client.py), so pollers never call JamboPay twice for the same payment.
from intergrations.jambopay import client as jambopay


def _status(ref, max_age=15):
    result_json = jambopay.transaction_status(ref, max_age=max_age)
    if not result_json:
        return ["No result json"], None
    if "message" in result_json and not result_json.get("status"):
        message = result_json["message"]
        return (list(message) if isinstance(message, list) else [str(message)]), None
    return [], result_json


def jambopay_check_payment_status(ref, max_age=15):
    return _status(ref, max_age=max_age)


def check_payment_status(ref, token=None, max_age=15):
    """`token` is ignored (the client holds the shared token); kept for existing callers."""
    return _status(ref, max_age=max_age)
