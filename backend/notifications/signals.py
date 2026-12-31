# notifications/signals.py
#
# Who hears about orders, payments and payouts — wired to the models, so every
# path that creates an order or completes a payment is covered (orders are
# created in many places). Messages go through core/notify.py after commit.
#
#   ORDERS (remote / online only — counter sales would flood inboxes)
#     new B2B order (retailer->wholesaler, wholesaler->distributor, distributor->manufacturer)
#         seller admins: email + push      buyer admins: email (confirmation)
#     new online shop / restaurant order
#         shop / restaurant admins: email + push      customer: email (confirmation)
#   PAY-INS (a payment turns SUCCESS)
#     B2B order payments            seller admins: email + push   buyer admins: email receipt
#     online shop / restaurant      seller admins: email + push   customer: email receipt
#     hotel stays                   hotel admins: email + push    guest: email receipt
#     barbershop / salon / garage / car wash bills
#                                   business admins: email + push customer: email receipt
#     (bookings themselves: salons/notify.py)
#     subscription / stock-take fee payer admins: email receipt
#     rent                          landlord admins: email
#     (bar tabs, counter sales, WiFi vouchers and fares are high-volume micro
#      payments: no per-payment email; they appear in payouts)
#     EVERY payment message names who paid and who received, business or individual
#     (core.notify.parties), in the text and as "Paid by" / "Paid to" lines.
#   PAYOUTS (payments.OrderPayouts)
#     paid      business: email          person: SMS + email
#     failed / waiting for a payout account    payee: SMS + email (they must act)
#   COLLECTION WALLET PAYOUTS (payments.EntityWalletPayouts)
#     waiting for maker / checker / administrator (OTP)   that person: SMS + email + push
#     paid / failed / rejected      business admins + wallet roles: email + push

from django.db.models.signals import post_save, pre_save
from django.db.models import Q as models_q
from django.utils import timezone

from core.notify import deliver_to_entity, deliver_to_users, later, money, parties, party, party_name


# ---------------------------------------------------------------- helpers

def _remember_status(sender, instance, **kwargs):
    """pre_save: keep the stored status so post_save can see a change."""
    if instance.pk:
        old = sender.objects.filter(pk=instance.pk).values_list("status", flat=True).first()
        instance._old_status = old
    else:
        instance._old_status = None


def _became(instance, created, value):
    return str(getattr(instance, "status", "")).upper() == value and (created or str(getattr(instance, "_old_status", "") or "").upper() != value)


def _fresh(model, pk):
    return model.objects.filter(pk=pk).first()


def _user_email_only(user):
    return [user] if user is not None else []


# ---------------------------------------------------------------- B2B orders

B2B = {
    # model label: (seller attr, buyer attr, total fields, reference fields, what)
    "wholesalers.RetailerOrders": ("wholesaler", "retailer", ("final_price_total", "shipping_amount"), ("reference_number", "document_number"), "retailer order"),
    "distributors.WholesalerOrders": ("distributor", "wholesaler", ("final_price_total", "shipping_amount"), ("reference_number",), "wholesaler order"),
    "manufacturers.DistributorPurchaseOrders": ("manufacturer", "distributor", ("final_price_total", "shipping_amount"), ("reference_number",), "purchase order"),
}


def _ref(obj, fields):
    for f in fields:
        v = getattr(obj, f, None)
        if v:
            return str(v)
    return str(obj.pk)[:8].upper()


def _total(obj, fields):
    from decimal import Decimal

    total = Decimal("0")
    for f in fields:
        try:
            total += Decimal(str(getattr(obj, f, 0) or 0))
        except Exception:
            pass
    return total


def _b2b_order_created(sender, instance, created, **kwargs):
    if not created:
        return
    label = sender._meta.label
    seller_attr, buyer_attr, totals, refs, what = B2B[label]
    if getattr(instance, buyer_attr + "_id", None) is None or str(getattr(instance, "status", "")).upper() in ("DRAFT", "CANCELLED"):
        return
    pk = instance.pk

    def build():
        o = _fresh(sender, pk)
        if not o:
            return
        seller, buyer = getattr(o, seller_attr), getattr(o, buyer_attr)
        ref, total = _ref(o, refs), _total(o, totals)
        delivery = "delivery" if str(getattr(o, "delivery_method", "")).upper() in ("COURIER", "DELIVERY") else "pickup"
        deliver_to_entity(
            seller, f"New order {ref} from {buyer.title}",
            [f"{buyer.title} placed {what} {ref} worth {money(total)} ({delivery}).",
             "Open Orders on WaziPOS to take payment and prepare it."],
            push=True, data={"type": "order", "order": str(o.pk)},
        )
        deliver_to_entity(
            buyer, f"Order {ref} placed with {seller.title}",
            [f"Your {what} {ref} to {seller.title} for {money(total)} was placed ({delivery}).",
             "Pay it by mobile money from Orders on WaziPOS; you will be told as it moves."],
        )

    later(build)


# ---------------------------------------------------------------- online shop / restaurant orders

def _customer_order_created(sender, instance, created, **kwargs):
    if not created or str(getattr(instance, "order_origin", "")).upper() != "CUSTOMER":
        return
    pk = instance.pk

    def build():
        o = _fresh(sender, pk)
        if not o:
            return
        ref = str(o.order_number or o.reference_number or str(o.pk)[:8].upper())
        total = o.order_net_price_total or o.order_price_total
        who = o.customer_name or "A customer"
        deliver_to_entity(
            o.entity, f"New online order {ref}",
            [f"{who} ordered {money(total)} online ({'delivery' if str(o.delivery_method).upper() in ('COURIER', 'DELIVERY') else 'pickup'}).",
             "Prepare it once it is paid; WaziPOS tells you when the payment lands."],
            push=True, data={"type": "customer_order", "order": str(o.pk)},
        )
        if o.customer_id:
            deliver_to_users(_user_email_only(o.customer), f"Order {ref} placed with {o.entity.title}",
                             [f"Your order {ref} with {o.entity.title} for {money(total)} was placed.", "Track it in the WaziPOS app."])

    later(build)


def _food_order_created(sender, instance, created, **kwargs):
    if not created or str(getattr(instance, "order_origin", "")).upper() != "CUSTOMER":
        return
    pk = instance.pk

    def build():
        o = _fresh(sender, pk)
        if not o:
            return
        ref = str(o.document_number or str(o.pk)[:8].upper())
        total = o.order_total or o.order_items_cost
        deliver_to_entity(
            o.entity, f"New food order {ref}",
            [f"{o.customer_name or 'A customer'} ordered {money(total)} ({str(o.service_type or o.delivery_method or '').lower() or 'order'}).",
             "It shows on your kitchen board."],
            push=True, data={"type": "food_order", "order": str(o.pk)},
        )
        if o.customer_id:
            deliver_to_users(_user_email_only(o.customer), f"Order {ref} placed with {o.entity.title}",
                             [f"Your order {ref} with {o.entity.title} for {money(total)} was placed."])

    later(build)


# ---------------------------------------------------------------- pay-ins

PAYMENTS = {
    # model label: (order attr, seller attr on order, buyer attr on order | None, what)
    "wholesalers.RetailerOrderPayments": ("retailer_order", "wholesaler", "retailer", "retailer order"),
    "distributors.DistributorPayments": ("wholesaler_order", "distributor", "wholesaler", "wholesaler order"),
    "manufacturers.ManufacturerOrderPayments": ("order", "manufacturer", "distributor", "purchase order"),
}


def _customer(name, user, fallback="A customer"):
    """The paying customer: the name on the order or bill, else their account's name."""
    return party_name(name, "") or party_name(user, fallback)


# SHELVED 2026-12-30: original code, kept to restore
# def _credit_lender(p):
#     """The lender's name when WaziPOS Credit paid this order (credit/adapters.py settle), else None."""
#     if getattr(p, "telco", None) != "WAZIPOS_CREDIT":
#         return None
#     return str(p.description or "").partition(" - ")[2].strip() or "The lender"
# END SHELVED
def _b2b_payment_success(sender, instance, created, **kwargs):
    if not _became(instance, created, "SUCCESS"):
        return
    order_attr, seller_attr, buyer_attr, what = PAYMENTS[sender._meta.label]
    pk = instance.pk

    def build():
        p = _fresh(sender, pk)
        order = getattr(p, order_attr, None) if p else None
        if not order:
            return
        from payments.utils.entity_wallets import is_with_business

        seller, buyer = getattr(order, seller_attr), getattr(order, buyer_attr)
        ref = _ref(order, ("reference_number", "document_number"))
        method = p.payment_method.title if getattr(p, "payment_method_id", None) else "Mobile money"
        held = bool(getattr(p, "pay_in_reference_number", None))
        # SHELVED 2026-12-30: original code, kept to restore
        # lender = _credit_lender(p)
        # payer = f"{party(lender, business=True)}, for {party(buyer)}" if lender else buyer
        # who = f"{lender} (WaziPOS Credit) paid {seller.title}" if lender else f"{buyer.title} paid {seller.title}"
        # deliver_to_entity(
        #     seller, f"Payment received · {ref}",
        #     [f"{who} {money(p.amount)} ({method}) for {what} {ref}{f' of {buyer.title}' if lender else ''}.",
        #      *parties(payer, seller),
        # END SHELVED
        who = f"{buyer.title} paid {seller.title}"
        deliver_to_entity(
            seller, f"Payment received · {ref}",
            [f"{who} {money(p.amount)} ({method}) for {what} {ref}.",
             *parties(buyer, seller),
             ("It is in your business wallet, goods and delivery together." if is_with_business(getattr(p, "pay_in_reference_number", None))
              else "WaziPOS holds it and pays it to you." if held else "Recorded as paid directly to you."),
             "Prepare the order now."],
            push=True, data={"type": "payment", "order": str(order.pk)},
        )
        deliver_to_entity(
            buyer, f"Payment receipt · {ref}",
            [f"{who} {money(p.amount)} ({method}) for {what} {ref}.",
             # SHELVED 2026-12-30: original code, kept to restore
             # *parties(payer, seller),
             *parties(buyer, seller),
             f"Reference: {getattr(p, 'pay_in_reference_number', None) or getattr(p, 'reference', '') or p.pk}"],
        )

    later(build)


def _customer_payment_success(sender, instance, created, **kwargs):
    if not _became(instance, created, "SUCCESS"):
        return
    pk = instance.pk

    def build():
        p = _fresh(sender, pk)
        o = p.customer_order if p else None
        if not o or str(o.order_origin).upper() != "CUSTOMER":
            return  # counter sales: no email per sale
        ref = str(o.order_number or o.reference_number or str(o.pk)[:8].upper())
        # SHELVED 2026-12-30: original code, kept to restore
        # who, lender = _customer(o.customer_name, o.customer), _credit_lender(p)
        # payer = f"{party(lender, business=True)}, for {party(who)}" if lender else party(who)
        # paid = f"{lender} (WaziPOS Credit)" if lender else who
        # deliver_to_entity(o.entity, f"Payment received · order {ref}",
        #                   [f"{paid} paid {o.entity.title} {money(p.amount)} for online order {ref}.",
        # END SHELVED
        who = _customer(o.customer_name, o.customer)
        payer = party(who)
        deliver_to_entity(o.entity, f"Payment received · order {ref}",
                          [f"{who} paid {o.entity.title} {money(p.amount)} for online order {ref}.",
                           *parties(payer, o.entity), "Prepare it now."],
                          push=True, data={"type": "customer_order", "order": str(o.pk)})
        if o.customer_id:
            deliver_to_users(_user_email_only(o.customer), f"Payment receipt · order {ref}",
                             # SHELVED 2026-12-30: original code, kept to restore
                             # [f"{paid} paid {o.entity.title} {money(p.amount)} for order {ref}.",
                             [f"{who} paid {o.entity.title} {money(p.amount)} for order {ref}.",
                              *parties(payer, o.entity), f"Reference: {p.reference_number or p.pk}"])

    later(build)


def _food_payment_success(sender, instance, created, **kwargs):
    if not _became(instance, created, "SUCCESS"):
        return
    pk = instance.pk

    def build():
        p = _fresh(sender, pk)
        o = p.food_order if p else None
        if not o or str(o.order_origin).upper() != "CUSTOMER":
            return
        ref = str(o.document_number or str(o.pk)[:8].upper())
        who = _customer(o.customer_name, o.customer)
        lines = [f"{who} paid {o.entity.title} {money(p.amount)} for order {ref}.", *parties(party(who), o.entity)]
        deliver_to_entity(o.entity, f"Payment received · food order {ref}", lines, push=True,
                          data={"type": "food_order", "order": str(o.pk)})
        if o.customer_id:
            deliver_to_users(_user_email_only(o.customer), f"Payment receipt · {o.entity.title}", lines)

    later(build)


def _stay_payment_success(sender, instance, created, **kwargs):
    if not _became(instance, created, "SUCCESS"):
        return
    pk = instance.pk

    def build():
        p = _fresh(sender, pk)
        b = p.booking if p else None
        if not b:
            return
        ref = str(b.document_number or str(b.pk)[:8].upper())
        who = _customer(b.guest_name, b.customer, "A guest")
        lines = [f"{who} paid {b.entity.title} {money(p.amount)} for stay {ref} ({b.nights} night(s)).", *parties(party(who), b.entity)]
        deliver_to_entity(b.entity, f"Payment received · stay {ref}", lines, push=True,
                          data={"type": "room_booking", "booking": str(b.pk)})
        if b.customer_id:
            deliver_to_users(_user_email_only(b.customer), f"Payment receipt · {b.entity.title}", lines)

    later(build)


def _salon_payment_success(sender, instance, created, **kwargs):
    if not _became(instance, created, "SUCCESS"):
        return
    pk = instance.pk

    def build():
        p = _fresh(sender, pk)
        inv = p.invoice if p else None
        if not inv:
            return
        a = inv.appointment if inv.appointment_id else None
        what = ", ".join(l.title for l in inv.lines.filter(is_void=False)[:6]) or "bill"
        vehicle = f" ({a.vehicle_reg})" if a is not None and getattr(a, "vehicle_reg", None) else ""
        method = p.payment_method.title if p.payment_method_id else "payment"
        who = _customer(inv.customer_name, inv.customer)
        deliver_to_entity(inv.entity, f"Payment received · {inv.reference}",
                          [f"{who}{vehicle} paid {inv.entity.title} {money(p.amount)} by {method} for {what}.",
                           *parties(party(who), inv.entity),
                           f"Bill total {money(inv.total)}."], push=True,
                          data={"type": "SALON_INVOICE", "invoice": str(inv.pk)})
        if inv.customer_id:
            deliver_to_users(_user_email_only(inv.customer), f"Payment receipt · {inv.entity.title}",
                             [f"{who} paid {inv.entity.title} {money(p.amount)} for {what} (bill {inv.reference}).",
                              *parties(party(who), inv.entity),
                              f"Reference: {p.psp_reference_number or p.reference_number or '-'}"])

    later(build)


def _subscription_payment_success(sender, instance, created, **kwargs):
    if not _became(instance, created, "SUCCESS"):
        return
    pk = instance.pk

    def build():
        p = _fresh(sender, pk)
        if not p or not getattr(p, "entity_id", None):
            return
        purpose = str(getattr(p, "purpose", "") or "").upper()
        tokens = int(getattr(p, "tokens", 0) or 0)
        if purpose == "STOCK_TAKE":
            what = "the stock take"
        elif purpose in ("TOKENS", "USER_TOKENS"):
            # Token top-ups: what was bought is tokens, used up as the business works (not a period of time).
            kind = "personal WaziPOS tokens" if purpose == "USER_TOKENS" else "WaziPOS tokens"
            what = f"{tokens:,} {kind}" if tokens else kind
            if purpose == "TOKENS":
                # Bought business tokens expire (billing.pricing.TOKEN_DAYS), oldest used first.
                try:
                    from billing.services import topup_expiry

                    what += f", valid until {timezone.localtime(topup_expiry(p)):%d %b %Y}"
                except Exception:
                    pass
            elif tokens:
                try:
                    from billing.pricing import TOKEN_DAYS

                    what += f", valid {TOKEN_DAYS} days"
                except Exception:
                    pass
        else:
            what = f"{p.months or 1} month(s) of WaziPOS"
        wazipos = party("WaziPOS", business=True)
        if purpose == "USER_TOKENS":
            # A person's own AI tokens, recorded against the platform business: this goes to WaziPOS's
            # admins (money in). The buyer's receipt is sent by aiconsole.services.credit_user_topup.
            buyer = party_name(p.owner, "A WaziPOS user")
            deliver_to_entity(p.entity, "Payment received · personal WaziPOS tokens",
                              [f"{buyer} paid WaziPOS {money(p.amount)} for {what}.",
                               *parties(party(buyer), wazipos), f"Reference: {p.reference_number}"])
            return
        made_by = party_name(p.owner, "") if p.owner_id else ""
        deliver_to_entity(p.entity, "Payment receipt · WaziPOS",
                          [f"{p.entity.title} paid WaziPOS {money(p.amount)} for {what}. Thank you.",
                           *parties(party(p.entity.title, business=True), wazipos),
                           f"Payment made by: {made_by}" if made_by else "", f"Reference: {p.reference_number}"])

    later(build)


def _rent_payment_success(sender, instance, created, **kwargs):
    if not _became(instance, created, "SUCCESS"):
        return
    pk = instance.pk

    def build():
        p = _fresh(sender, pk)
        if not p or not getattr(p, "entity_id", None):
            return
        from payments.utils.entity_wallets import is_with_business

        unit = getattr(p.property_unit, "title", None) if getattr(p, "property_unit_id", None) else None
        let = p.property_unit.unit_tenants.filter(is_active="true").select_related("tenant").order_by("-created").first() if p.property_unit_id else None
        who = party_name(let.tenant if let else None, "A tenant")
        deliver_to_entity(p.entity, "Rent received",
                          [f"{who} paid {p.entity.title} {money(p.amount)} rent{f' for {unit}' if unit else ''} ({p.months or 1} month(s)).",
                           *parties(party(who), p.entity),
                           "It is in your business wallet." if is_with_business(getattr(p, "reference_number", None))
                           else "It is paid out to your payout account."])

    later(build)


# ---------------------------------------------------------------- payouts

_OUR_SIDE_WORDS = (
    "collection account", "system till", "wazipos_", "jambopay_", "authoris", "authoriz", "pin",
    "credentials", "not allowed to transact", "payouts stopped", "otp",
)


def _payout_failed_on_our_side(note):
    """The failure is WaziPOS's (till, its PIN, JamboPay permissions), not the payee's account details."""
    text = str(note or "").lower()
    return any(w in text for w in _OUR_SIDE_WORDS)


def _payee_safe(note):
    """A failure reason fit for a payee: no settings names, references or admin instructions."""
    import re

    text = str(note or "")
    text = re.sub(r"\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b", "", text)                 # env names
    text = re.sub(r"\(?\bref\s*[A-Za-z0-9-]{6,}\)?", "", text, flags=re.I)  # JamboPay references
    text = re.sub(r"[,;.]?\s*(check|set)\b[^.]*\bthen press retry\.?", "", text, flags=re.I)
    return re.sub(r"\s{2,}", " ", text).strip(" .;:,")


def notify_payout(row):
    """A payout was paid, failed or is waiting for a payout account: tell the payee."""
    from payments.models import OrderPayouts

    status = row.status
    payee_user = row.payee_user if row.payee_user_id else None
    person = payee_user is not None
    what = f"{row.get_payee_kind_display().lower()} · {row.order_reference}"
    # These leave WaziPOS's own accounts; `seller` is the business the money was earned from.
    payee = payee_user or (row.payee_entity if row.payee_entity_id else None)
    to = party_name(payee, "The payee")
    earned = row.seller if row.seller_id and row.seller_id != row.payee_entity_id else None
    both = parties(party("WaziPOS", business=True), party(payee, "The payee"), done=status == OrderPayouts.Status.PAID)
    if earned is not None and str(earned.entity_type or "").lower() != "default":
        both.append(f"On behalf of: {party(earned)}")
    if status == OrderPayouts.Status.PAID:
        subject = f"Paid out {money(row.amount)}"
        lines = [f"WaziPOS paid {to} {money(row.amount)} ({what}).", *both,
                 f"Reference: {row.psp_reference or row.reference_number or '-'}"]
        sms = person
    elif status == OrderPayouts.Status.FAILED:
        note = row.note or ""
        if _payout_failed_on_our_side(note):
            # WaziPOS's side (the till, its PIN, JamboPay permissions): the payee can't fix it, and
            # must never see our settings or references. WaziPOS admins are alerted separately.
            subject = f"Payout of {money(row.amount)} delayed"
            lines = [f"The payout of {money(row.amount)} from WaziPOS to {to} ({what}) is delayed by a problem on WaziPOS's side.", *both,
                     "Nothing is needed from you; we will pay it as soon as it is fixed."]
        else:
            subject = f"Payout of {money(row.amount)} failed"
            lines = [f"WaziPOS could not pay {to} {money(row.amount)} ({what}): {_payee_safe(note) or 'the payment was rejected'}.", *both,
                     "Check your payout account details on WaziPOS; we will retry once they are correct."]
        sms = True
    elif status == OrderPayouts.Status.NO_ACCOUNT:
        subject = f"Open your WaziPOS wallet to receive {money(row.amount)}"
        lines = [f"{money(row.amount)} from WaziPOS is waiting for {to} ({what}).", *both,
                 ("Open your business collection wallet on WaziPOS (Profile → Business wallet) and it is paid into it automatically."
                  if row.payee_entity_id else
                  "Open your WaziPOS wallet (Shopping → My Wallet) and it is paid into it automatically.")]
        sms = True
    else:
        return
    sms_text = f"{subject}. {lines[0]}"
    if status == OrderPayouts.Status.PAID:
        # A receipt for money paid out: add the WaziPOS help line (core.notify prefixes "WaziPOS: ").
        from core.email_layout import sms_receipt

        sms_text = sms_receipt(sms_text, limit=300 - len("WaziPOS: "))
    channels = dict(email=True, sms=sms, push=True, sms_text=sms_text, data={"type": "payout", "payout": str(row.pk)})
    if person:
        deliver_to_users([payee_user], subject, lines, **channels)
    elif row.payee_entity_id and str(row.payee_entity.entity_type or "").lower() == "default":  # the platform business
        # WaziPOS's own money (settlements, token income): its admins are the WaziPOS
        # staff, who usually hold no WAZIPOS super admin role.
        from authentication.models import Users
        from core.notify import entity_admins

        people = {u.pk: u for u in entity_admins(row.payee_entity)}
        for u in Users.objects.filter(is_active=True).filter(models_q(is_staff=True) | models_q(is_superuser=True)):
            people.setdefault(u.pk, u)
        deliver_to_users(list(people.values()), subject, lines, **channels)
    elif row.payee_entity_id:
        deliver_to_entity(row.payee_entity, subject, lines, **channels)


def _payout_saved(sender, instance, created, **kwargs):
    from payments.models import OrderPayouts

    status = instance.status
    if status == OrderPayouts.Status.NO_ACCOUNT and not (created or instance._old_status != status):
        return
    if status in (OrderPayouts.Status.PAID, OrderPayouts.Status.FAILED, OrderPayouts.Status.NO_ACCOUNT) and (created or instance._old_status != status):
        if status == OrderPayouts.Status.PAID and (instance.note or "").startswith("Paid manually"):
            return
        pk = instance.pk
        later(lambda: (lambda r: notify_payout(r) if r else None)(_fresh(sender, pk)))


def _wallet_payee(p):
    """Who a business wallet payout goes to, as a party(...) text."""
    name = p.destination_name or p.destination_number
    kind = str(p.destination_type or "").upper()
    if p.payout_account_id:  # the business's own registered payout account
        return party(p.entity) if name == p.entity.title else f"{party(p.entity)}, account {name}"
    if kind == "WALLET":
        from payments.models import JambopayAccounts

        a = JambopayAccounts.objects.filter(account_number=p.destination_number).select_related("entity", "holder").first()
        if a is not None:
            return party(a.entity) if a.entity_id else party(a.holder, name)
    if kind == "BANK":  # a bank does not tell us whose kind of account it is
        return f"{name} (bank account)"
    return party(name, business=kind in ("TILL", "PAYBILL"))


def notify_wallet_payout(p):
    """
    A payout from a business's collection wallet (payments.EntityWalletPayouts) moved on:
    whoever must act next (maker / checker / administrator) gets SMS + push + email; the
    outcome (paid / failed / rejected) is emailed to the business admins and the wallet's roles.
    """
    from payments.models import EntityWalletPayouts as W
    from payments.utils.entity_wallets import _person, administrator_of, checker_ids, maker_ids, waiting_for

    from saccos.whitelabel import brand_of, own_wallet

    w = p.wallet
    title = p.entity.title
    brand, sacco_rules = brand_of(p.entity), own_wallet(p.entity)
    what = f"{money(p.amount)} to {p.destination_name or p.destination_number}"
    both = parties(p.entity, _wallet_payee(p), done=p.status == W.Status.SUCCESS)
    data = {"type": "collection_wallet_payout", "payout": str(p.pk)}
    verbs = {W.Status.PENDING_MAKER: "consent to (as a maker)", W.Status.PENDING_CHECKER: "check",
             W.Status.PENDING_BIZ_ADMIN: "consent to (as the business administrator)", W.Status.PENDING_ADMIN: "release (generate the OTP for)"}
    if p.status in verbs:
        # Whoever asked is already looking at it, except a SACCO's treasurer, who releases it days later.
        people = [u for u in waiting_for(p)[1] if u.pk != p.requested_by_id or (sacco_rules and p.status == W.Status.PENDING_ADMIN)]
        if not people:
            return
        subject = f"{title}: payout waiting for you"
        lines = [f"Please {verbs[p.status]} the payout of {what} from {title}'s collection wallet.",
                 *both, "Open WaziPOS → Profile → Business wallet."]
        if sacco_rules:  # a SACCO: the treasurer asks, the chairperson and the secretary authorise
            by = _person(p.requested_by)["name"] if p.requested_by_id else "The treasurer"
            ask = "Both have authorised it. Please release it with the OTP" if p.status == W.Status.PENDING_ADMIN else "Please authorise or reject it"
            lines = [f"{by} asked to pay {what}. {ask}.",
                     *both, f"Open {brand.where}." if brand else "Open WaziPOS → Sacco console → Money."]
        deliver_to_users(people, subject, lines, email=True, sms=True, push=True, sms_text=f"{subject}. {lines[0]}", data=data, brand=brand)
        return
    if p.status not in (W.Status.SUCCESS, W.Status.FAILED, W.Status.REJECTED):
        return
    subject = {W.Status.SUCCESS: f"{title}: paid out {money(p.amount)}",
               W.Status.FAILED: f"{title}: payout of {money(p.amount)} failed",
               W.Status.REJECTED: f"{title}: payout of {money(p.amount)} rejected"}[p.status]
    lines = [f"Payout of {what} from {title}'s collection wallet: {p.get_status_display().lower()}.", *both]
    if p.note:
        lines.append(_payee_safe(p.note))
    from core.notify import entity_admins

    people = {u.pk: u for u in entity_admins(p.entity)}
    from authentication.models import Users

    for u in [p.requested_by, administrator_of(w)] + list(Users.objects.filter(pk__in=maker_ids(w) | checker_ids(w))):
        if u is not None:
            people.setdefault(u.pk, u)
    deliver_to_users(list(people.values()), subject, lines, email=True, sms=False, push=True, data=data, brand=brand)


def _wallet_payout_saved(sender, instance, created, **kwargs):
    if created or instance._old_status != instance.status:
        pk = instance.pk
        later(lambda: (lambda r: notify_wallet_payout(r) if r else None)(_fresh(sender, pk)))


# ---------------------------------------------------------------- wiring

def connect():
    from django.apps import apps

    def model(label):
        try:
            return apps.get_model(label)
        except LookupError:
            return None

    for label in B2B:
        m = model(label)
        if m:
            post_save.connect(_b2b_order_created, sender=m, dispatch_uid=f"notify-order-{label}")
    for label, handler in (("retailers.CustomerOrders", _customer_order_created), ("restaurants.FoodOrder", _food_order_created)):
        m = model(label)
        if m:
            post_save.connect(handler, sender=m, dispatch_uid=f"notify-order-{label}")

    watched = [(label, _b2b_payment_success) for label in PAYMENTS] + [
        ("retailers.CustomerOrderPayment", _customer_payment_success),
        ("restaurants.FoodOrderPayment", _food_payment_success),
        ("restaurants.RoomBookingPayment", _stay_payment_success),
        ("salons.SalonPayment", _salon_payment_success),
        ("subscriptions.SubscriptionPayment", _subscription_payment_success),
        ("properties.PropertyUnitPayments", _rent_payment_success),
        ("payments.OrderPayouts", _payout_saved),
        ("payments.EntityWalletPayouts", _wallet_payout_saved),
    ]
    for label, handler in watched:
        m = model(label)
        if m:
            pre_save.connect(_remember_status, sender=m, dispatch_uid=f"notify-status-{label}")
            post_save.connect(handler, sender=m, dispatch_uid=f"notify-{label}")
