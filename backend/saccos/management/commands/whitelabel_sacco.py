# python manage.py whitelabel_sacco --sacco <code, id or exact title> --app-name "NIF SACCO" --site nifsacco.co.ke
#        [--primary "#1F5A2E"] [--secondary "#C9A227"] [--logo-url https://...] [--tagline "..."]
#        [--support-email ...] [--support-phone ...] [--terms-url ...] [--privacy-url ...] [--off] [--dry-run]
#
# Turns a SACCO's own website / app on (saccos/whitelabel.py), or off with --off. Safe to run again:
# only what is given changes. --site is repeatable; the first one is where messages send members.
# From then on phone payments to the SACCO go into its OWN collection wallet, so open that first
# (Profile -> Business wallet, by the SACCO's owner). Until it is open, phone prompts are refused.
# The treasurer holds the wallet (saccos/payouts.py), so make them the SACCO's owner before opening it,
# on a mobile-money number registered to the SACCO (saccos/wallet_handover.py).

import uuid

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q

TEXT = ("app_name", "tagline", "logo_url", "support_email", "support_phone", "terms_url", "privacy_url")


class Command(BaseCommand):
    help = "Turn a SACCO's white-label website / app on or off."

    def add_arguments(self, parser):
        parser.add_argument("--sacco", required=True, help="Entity code, id or exact title")
        parser.add_argument("--site", action="append", help="Hostname of its website (repeatable)")
        parser.add_argument("--primary")
        parser.add_argument("--secondary")
        for name in TEXT:
            parser.add_argument(f"--{name.replace('_', '-')}")
        parser.add_argument("--off", action="store_true", help="Back to plain WaziPOS")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **o):
        from authentication.models import Entities
        from payments.utils.entity_wallets import collection_wallet
        from saccos import whitelabel as wl
        from saccos.community import SaccoError, ensure_profile
        from saccos.models import SaccoBrands
        from saccos.payouts import gate_problem
        from saccos.signup import _host, _sites

        q = Q(entity_code__iexact=o["sacco"]) | Q(title__iexact=o["sacco"])
        try:
            q |= Q(pk=uuid.UUID(o["sacco"]))
        except ValueError:
            pass
        found = list(Entities.objects.filter(q, entity_type=wl.SACCO_TYPE)[:2])
        if len(found) != 1:
            raise CommandError(f"{'More than one' if found else 'No'} SACCO matches {o['sacco']}")
        sacco = found[0]
        row = SaccoBrands.objects.filter(sacco=sacco).first() or SaccoBrands(sacco=sacco)

        with transaction.atomic():
            if o["off"]:
                if row.pk and not row._state.adding:
                    row.is_active = False
                    row.save()
                self.stdout.write(f"{sacco.title}: white-label is off")
            else:
                sites = [h for h in (_host(s) for s in o["site"] or []) if h]
                values = {k: o[k] for k in TEXT if o.get(k) is not None}
                values.update({f"{k}_color": o[k] for k in ("primary", "secondary") if o.get(k)})
                first = next((h for h in sites if h != "localhost"), None)
                if first:
                    values["site_url"] = f"https://{first}"
                if row._state.adding and "app_name" not in values:
                    raise CommandError("--app-name is needed the first time")
                try:
                    wl.apply_fields(row, values, {**wl.STYLE_FIELDS, **wl.STAFF_FIELDS})
                except SaccoError as e:
                    raise CommandError("; ".join(e.errors))
                profile = ensure_profile(sacco)
                for host in sites:
                    other = wl._by_host(host)
                    if other is not None and other.pk != sacco.pk and host != "localhost":
                        raise CommandError(f"{host} already belongs to {other.title}")
                kept = [s.strip() for s in str(profile.signup_sites or "").split(",") if s.strip()]
                profile.signup_sites = ", ".join(kept + [h for h in sites if h not in _sites(profile)])
                profile.save()
                row.is_active = True
                row.save()
                self.stdout.write(self.style.SUCCESS(f"{sacco.title} is white-labelled as {row.app_name}; code {sacco.entity_code}; sites: {profile.signup_sites or 'none'}"))
                wallet = collection_wallet(sacco)
                problem = gate_problem(wallet) if wallet else None
                if problem:
                    self.stdout.write(self.style.WARNING(f"Payouts are refused for now: {problem}"))
                if wallet is None:
                    self.stdout.write(self.style.WARNING(
                        "Its own collection wallet is not open: phone prompts are refused until its owner opens it (Profile -> Business wallet). "
                        "Make the treasurer the owner first, and open it on a mobile-money number registered to the SACCO."))
                elif not wallet.entity_number:
                    self.stdout.write(self.style.WARNING(
                        "If the wallet's number is registered to the SACCO, say so in the console (Money and payouts): "
                        "the wallet then carries on when the treasurer changes."))
            if o["dry_run"]:
                transaction.set_rollback(True)
                self.stdout.write("Dry run: nothing was saved")
