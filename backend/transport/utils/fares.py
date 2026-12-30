# transport/utils/fares.py
#
# Fares are paid straight into the vehicle's own JamboPay wallet, its Vehicle
# Collection Account (transport/utils/collection_accounts.py):
#   charge_fare()       STK push (M-Pesa / Airtel) from the passenger's phone into the
#                       vehicle wallet. Only a vehicle whose wallet isn't open yet falls
#                       back to the WaziPOS collection account (then the payout ledger
#                       pays the administrator, as before).
#   record_fare()       the TicketPayment row, always tied to the vehicle, the trip and
#                       (when there is one) the vehicle collection account, so every fare,
#                       cash included, is traceable to the vehicle's wallet. The payout
#                       ledger (payments/utils/collection_payouts.py) skips fares that have a
#                       collection account: they are already in the vehicle wallet.

from transport.utils.fare_wallet_fields import fare_kwargs  # wallet links only once the fields exist
from decimal import Decimal

from transport import models
from transport.utils.collection_accounts import collection_account_of, entity_collection_account


RIDER_WALLET_MARK = "Rider wallet"


def fare_destination(vehicle):
    """
    (account_to, destination row | None) for a vehicle's fares:
      1. its own Vehicle Collection Account (required for intracity, optional intercity);
      2. else its sacco's collection wallet (intercity vehicles without their own);
      3. else the WaziPOS collection account (the payout ledger then pays the administrator).
    Bodabodas: the rider's own wallet (JambopayAccounts kind PERSONAL), else the WaziPOS collection account.
    """
    # Bodabodas: the rider's own WaziPOS wallet; without one, the WaziPOS collection
    # account (the payout ledger then pays the rider's payout account).
    from transport.utils.collection_accounts import rider_of, rider_paid

    if vehicle is not None and rider_paid(vehicle):
        from payments.models import JambopayAccounts

        rider = rider_of(vehicle)
        wallet = JambopayAccounts.objects.filter(kind="PERSONAL", holder=rider, status=JambopayAccounts.Status.ACTIVE).exclude(account_number=None).first() if rider else None
        if wallet:
            return wallet.account_number, wallet
        from payments.utils.collection import collection_account

        return collection_account(), None
    row = collection_account_of(vehicle) if vehicle else None
    if row:
        return row.account_number, row
    sacco = entity_collection_account(vehicle.entity) if vehicle else None
    if sacco:
        return sacco.account_number, sacco
    from payments.utils.collection import collection_account

    return collection_account(), None


def destination_number(row):
    """Account number of a destination row (vehicle wallet or sacco wallet)."""
    if row is None:
        return None
    return getattr(row, "account_number", None)


def charge_fare(vehicle, amount, phone, reference, description="FARE"):
    """STK push for a fare. Returns (errors, psp_result, collection_row, telco)."""
    from payments.utils.system_till import push_to_account

    try:
        account_to, row = fare_destination(vehicle)
        from payments.utils.collection import collect_all_on
        from payments.utils.entity_wallets import is_demo_pay_in, pay_in_target

        entity = getattr(vehicle, "entity", None) if vehicle is not None else None
        if collect_all_on() and not is_demo_pay_in(entity):
            # Collect-all mode: into the WaziPOS collection account, then paid out to the vehicle
            # holder's payout account by the payout ledger (fares sweep).
            from payments.utils.collection import collection_account

            account_to = pay_in_target(entity, reference, collection_account(), "COLLECT", amount=amount, payer=phone,
                                       order_kind="fare", order_id=str(getattr(vehicle, "pk", "") or ""))
            errors, result, telco = push_to_account(account_to, reference, Decimal(str(amount)), phone, description)
            return errors, result, None, telco
        if is_demo_pay_in(entity):
            row = None  # demo fares never reach a vehicle / rider wallet
        elif row is None:
            # No vehicle till, sacco wallet or rider wallet: no fares through WaziPOS (user rule,
            # 2026-12-15) — cash only.
            return ["This vehicle isn't taking M-Pesa or Airtel Money fares through WaziPOS yet. Pay the fare in cash."], None, None, None
        account_to = pay_in_target(entity, reference, account_to, "DIRECT" if row is not None else "FALLBACK", amount=amount,
                                   payer=phone, order_kind="fare", order_id=str(getattr(vehicle, "pk", "") or ""))
    except Exception as e:  # noqa: BLE001 - e.g. collection account not configured
        return [str(e)], None, None, None
    # A boda rider's fare loads the rider's own wallet; every other fare pays a collection account.
    errors, result, telco = push_to_account(account_to, reference, Decimal(str(amount)), phone, description,
                                            top_up=getattr(row, "kind", None) == "PERSONAL")
    return errors, result, row, telco


def record_fare(*, vehicle, trip, amount, reference, payment_method, status, owner, entity, row=None,
                psp_result=None, telco=None, msisdn=None, tickets=()):
    """Create the TicketPayment for these tickets (tied to the vehicle collection account)."""
    from payments.utils.collection import collect_all_on

    if row is None and vehicle is not None and status == "SUCCESS" and not collect_all_on():
        # Cash and other offline fares: attributed to the wallet the vehicle's fares go to.
        row = fare_destination(vehicle)[1] if (collection_account_of(vehicle) or entity_collection_account(vehicle.entity)) else None
    from payments.models import JambopayAccounts

    rider_wallet = row if (isinstance(row, JambopayAccounts) and row.kind == "PERSONAL") else None
    if rider_wallet is not None:
        row = None
    vehicle_row = row if (isinstance(row, JambopayAccounts) and row.kind == "VEHICLE") else None
    sacco_row = row if (row is not None and vehicle_row is None) else None
    payment = models.TicketPayment.objects.create(
        payment_method=payment_method,
        reference_number=reference,
        psp_reference_number=str((psp_result or {}).get("ref") or "")[:50] or None,
        currency=str((psp_result or {}).get("currency") or "KES"),
        amount=amount,
        status=status,
        entity=entity,
        owner=owner,
        trip=trip,
        vehicle=vehicle,
        telco=telco,
        msisdn=msisdn,
        **fare_kwargs(collection_account=vehicle_row, entity_collection_account=sacco_row),
        # A boda fare paid into the rider's own wallet: marked so the payout ledger skips it.
        description=f"{RIDER_WALLET_MARK} {rider_wallet.account_number}" if rider_wallet is not None else "",
        # Not marked settled: the status tasks follow unsettled PENDING fares to SUCCESS.
        # The payout ledger never pays fares that went to a vehicle or sacco wallet.
        is_settled=False,
    )
    for t in tickets:
        payment.tickets.add(t)
    return payment
