from utils.logging import create_log


def jambopay_mobile_checkout(data):
    """Disabled legacy checkout: makes no JamboPay call (STK pushes go through
    payments.utils.system_till / intergrations.jambopay.client). Kept for old callers."""
    create_log("info", data)
    return [], None
