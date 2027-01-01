# wazi/celery.py

from __future__ import absolute_import, unicode_literals
import os
from celery import Celery
from celery.schedules import crontab
from decouple import config # 👈 Import config to use .env

# set the default Django settings module for the 'celery' program.
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "wazi.settings.production")

app = Celery("wazi")

app.config_from_object("django.conf:settings", namespace="CELERY")

# 🟢 Fix 1: Read Broker URL from .env or fallback to localhost
app.conf.broker_url = config("CELERY_BROKER_URL", default="redis://127.0.0.1:6379/0")
app.conf.enable_utc = False
app.conf.update(timezone="Africa/Nairobi")

app.autodiscover_tasks()


@app.task(bind=True)
def debug_task(self):
    print("Request: {0!r}".format(self.request))


app.conf.beat_schedule = {
    # ID and passport photos kept while Claude couldn't be reached: their numbers compared (10 minutes).
    "check_pending_id_photos": {"task": "authentication.tasks.check_pending_id_photos", "schedule": 600.0},
    # Broadcasts: scheduled business messages go out when their time comes.
    "send_due_broadcasts": {"task": "broadcasts.tasks.send_due_broadcasts", "schedule": 60.0},
    # Farms: the morning brief (tasks, vaccinations, temperature, egg / milk drops, withdrawals) at 06:00.
    "farm_morning_brief": {"task": "farms.tasks.farm_morning_brief", "schedule": crontab(hour=6, minute=0)},
    # Farms' monthly customers: bills on each customer's bill day (07:00), payment reminders (09:00).
    "farm_monthly_bills": {"task": "farms.tasks.farm_monthly_bills", "schedule": crontab(hour=7, minute=0)},
    "farm_bill_reminders": {"task": "farms.tasks.farm_bill_reminders", "schedule": crontab(hour=9, minute=0)},
    # WaziPOS AI daily check (opt-in): what is due or not recorded, sent to the business at 06:30.
    "assistant_daily_checks": {"task": "assistant.tasks.assistant_daily_checks", "schedule": crontab(hour=6, minute=30)},
    # JamboPay accounts screen (system super user): new balances every 5 minutes, only while it is open.
    "refresh_jambopay_accounts": {"task": "payments.tasks.refresh_jambopay_accounts", "schedule": 300.0},
    # Optional payout reminders: wallet holders who asked to be reminded to pay out (08:00).
    "send_payout_reminders": {"task": "payments.tasks.send_payout_reminders", "schedule": crontab(hour=8, minute=0)},
    # Charities: donations into charity wallets and payouts out of them followed to done / failed.
    "reconcile_charity_money": {"task": "charities.tasks.reconcile_charity_money", "schedule": 120.0},
    # Saccos: due contributions prepared for members on scheduled payments (07:00); pending payments followed.
    "sacco_due_requests": {"task": "saccos.tasks.sacco_due_requests", "schedule": crontab(hour=7, minute=0)},
    "sacco_reminders": {"task": "saccos.tasks.sacco_reminders", "schedule": crontab(hour=8, minute=0)},
    "reconcile_sacco_payments": {"task": "saccos.tasks.reconcile_sacco_payments", "schedule": 120.0},
    # SHELVED 2026-12-30: original code, kept to restore
    # # WaziPOS Credit: repayments into lenders' wallets + float top-ups followed; daily reminders at 08:00.
    # "reconcile_credit_payments": {"task": "credit.tasks.reconcile_credit_payments", "schedule": 60.0},
    # "credit_daily": {"task": "credit.tasks.credit_daily", "schedule": crontab(hour=8, minute=0)},
    # WaziPOS Credit is shelved (credit/services.py): only payments already started are followed.
    "reconcile_credit_payments": {"task": "credit.tasks.reconcile_credit_payments", "schedule": 60.0},
    # Boda rides: unanswered offers move to the next rider; pending payments and silent riders; old routes deleted.
    "sweep_ride_searches": {"task": "rides.tasks.sweep_searches", "schedule": 10.0},
    "rides_minute": {"task": "rides.tasks.rides_minute", "schedule": 60.0},
    # Pickups and lorries for hire: payments followed and old requests closed; forgotten check-ins ended.
    "haulage_minute": {"task": "haulage.tasks.haulage_minute", "schedule": 60.0},
    "haulage_midnight": {"task": "haulage.tasks.haulage_midnight", "schedule": crontab(hour=0, minute=5)},
    "forget_ride_routes": {"task": "rides.tasks.forget_ride_routes", "schedule": crontab(hour=3, minute=30)},
    "billing_daily": {"task": "billing.tasks.billing_daily", "schedule": crontab(hour=9, minute=0)},
    # Owners told when an employee signs out (sign-ins are told at once).
    "staff_sign_outs": {"task": "notifications.tasks.staff_sign_outs", "schedule": 60.0},
    # Unsent work left on staff devices whose sign-in ended or lapsed: the admins are emailed.
    "unsent_work_sweep": {"task": "authentication.tasks.unsent_work_sweep", "schedule": 900.0},
    # Agent network: activation, retention, usage share; closes the payout cycle when it's due.
    "network_daily": {"task": "network.tasks.network_daily", "schedule": crontab(hour=2, minute=30)},
    # Tax: an invoice for every paid sale (taxes/invoices.py); reminders, turnover and deadlines daily.
    "tax_invoices": {"task": "taxes.tasks.tax_invoices", "schedule": crontab(minute="*/20")},
    "tax_daily": {"task": "taxes.tasks.tax_daily", "schedule": crontab(hour=6, minute=30)},
    # WaziPOS Cover: premium prompts followed to paid / failed; ended policies expire.
    "reconcile_policy_payments": {"task": "insurance.tasks.reconcile_policy_payments", "schedule": 60.0},
    "expire_insurance_policies": {"task": "insurance.tasks.expire_insurance_policies", "schedule": crontab(minute=15)},
    # Jobs board: adverts past their closing date close (daily, just after midnight).
    "close_expired_job_adverts": {
        "task": "employees.tasks.close_expired_job_adverts",
        "schedule": crontab(hour=0, minute=10),
    },
    # Buyers' order payments paid onward: vendors once goods are released, delivery
    # persons on delivery, couriers on receipt at their dispatch office.
    # Owner-away protection: idle-shop alerts, open shifts, employee commissions.
    # Distributors' orders on manufacturers: mobile-money payments followed to SUCCESS / FAILED.
    "reconcile_purchase_order_payments": {
        "task": "manufacturers.tasks.reconcile_purchase_order_payments",
        "schedule": 60.0,
        "args": None,
    },
    "run_shop_watch": {
        "task": "shopguard.tasks.run_shop_watch",
        "schedule": 600.0,
        "args": None,
    },
    "reconcile_commission_payments": {
        "task": "shopguard.tasks.reconcile_commission_payments",
        "schedule": 60.0,
        "args": None,
    },
    "sync_employee_commissions": {
        "task": "shopguard.tasks.sync_employee_commissions",
        "schedule": 900.0,
        "args": None,
    },
    "monitor_wifi_payments": {
        "task": "wifi.tasks.monitor_wifi_payments",
        "schedule": 30.0,
        "args": None,
    },
    # The ONLY scheduled payout run (payments/utils/order_payouts.run_payouts): every 2 minutes.
    # Also run when the JamboPay screen connects, and by Pay out now / Retry.
    "process_order_payouts": {
        "task": "payments.tasks.process_order_payouts",
        "schedule": 120.0,
        "args": None,
    },
    # Delivery jobs offered to riders / drivers: expire unanswered offers, ask the next people.
    "sweep_delivery_offers": {
        "task": "logistics.tasks.sweep_delivery_offers",
        "schedule": 60.0,
        "args": None,
    },
    # Riders check in every day: yesterday's open shifts close, platform riders go off duty.
    "close_duty_day": {
        "task": "logistics.tasks.close_duty_day",
        "schedule": 900.0,
        "args": None,
    },
    # Delivery companies' ratings (active, verified riders; reliability; acceptance).
    "rate_delivery_companies": {
        "task": "logistics.tasks.rate_delivery_companies",
        "schedule": 3600.0,
        "args": None,
    },
    "deactivate_expired_price_discounts": {
        "task": "wholesalers.tasks.deactivate_expired_price_discounts",
        "schedule": 60.0,
        "args": None,
    },
    "load_customer_orders": {
        "task": "retailers.tasks.load_customer_orders",
        "schedule": 30.0,
        "args": None,
    },
    "load_inventory_predictions": {
        "task": "retailers.tasks.load_inventory_predictions",
        "schedule": 120.0,
        "args": None,
    },
    "load_retailer_receipts": {
        "task": "retailers.tasks.load_retailer_receipts",
        "schedule": 120.0,
        "args": None,
    },
    "load_retailer_indents": {
        "task": "retailers.tasks.load_retailer_indents",
        "schedule": 60.0,
        "args": None,
    },
    "load_out_of_stocks": {
        "task": "retailers.tasks.load_out_of_stock_items",
        "schedule": 120.0,
        "args": None,
    },
    "load_retailer_requisitions": {
        "task": "retailers.tasks.load_retailer_requisitions",
        "schedule": 120.0,
        "args": None,
    },

    # ── Analytics ──────────────────────────────────────────────────
    "analytics-nightly-pipeline": {
        "task": "analytics.tasks.run_nightly_pipeline",
        "schedule": crontab(hour=0, minute=0),
        "args": None,
    },
    "analytics-refresh-alerts": {
        "task": "analytics.tasks.load_analytics_alerts",
        "schedule": 120.0,
        "args": None,
    },
    "analytics-refresh-overview": {
        "task": "analytics.tasks.load_analytics_overview",
        "schedule": 300.0,
        "args": None,
    },

    # WHOLESALERS
    "load_wholesaler_receipts": {
        "task": "wholesalers.tasks.load_wholesaler_receipts",
        "schedule": 120.0,
        "args": None,
    },
    "load_retailer_orders": {
        "task": "wholesalers.tasks.load_retailer_orders",
        "schedule": 120.0,
        "args": None,
    },
    "load_filtered_retailer_orders": {
        "task": "wholesalers.tasks.load_filtered_retailer_orders",
        "schedule": 120.0,
        "args": None,
    },
    "load_wholesaler_product_requests": {
        "task": "wholesalers.tasks.load_wholesaler_product_requests",
        "schedule": 120.0,
        "args": None,
    },
    "load_retailer_product_requests": {
        "task": "retailers.tasks.load_retailer_product_requests",
        "schedule": 120.0,
        "args": None,
    },

    # ── Retailer variation metrics ─────────────────────────────────
    "retailers-update-variation-metrics-daily": {
        "task": "retailers.tasks.update_variation_metrics",
        "schedule": crontab(hour=2, minute=0),
        "args": None,
    },

    # ── Prescription refill reminders (7 / 3 / 1 day(s) before a partly-bought medicine runs out)
    "send-prescription-refill-reminders-daily": {
        "task": "retailers.tasks.send_prescription_refill_reminders",
        "schedule": crontab(hour=8, minute=0),
        "args": None,
    },

    # ── AI prescription drafts safety net (retailers/utils/rx_ai.py) ──
    "retry-pending-prescription-extractions": {
        "task": "retailers.tasks.retry_pending_prescription_extractions",
        "schedule": 300.0, 
        "args": None,
    },

    # ── Subscription Payments Reconciliation ───────────────────────
    # 🟢 FIXED: Changed from 3.0s to 60.0s to prevent CPU exhaustion
    "check-pending-subscription-payments": {
        "task": "subscriptions.tasks.check_pending_subscription_payments",
        "schedule": 60.0, 
        "args": None,
    },

    # Bodaboda riders whose wallet JamboPay hasn't opened yet: tried again for 3 days.
    "open-rider-wallets": {"task": "transport.tasks.open_rider_wallets", "schedule": 300.0},

    # ── Matatu / boda fares and sacco dues ─────────────────────────
    # Pending M-Pesa prompts and wallet fares, vehicles' dues, and JamboPay offline
    # (paybill) notices still to be verified (transport/utils/follow_up.py).
    "follow-transport-fares": {
        "task": "transport.tasks.follow_fares",
        "schedule": 60.0,
        "args": None,
    },

    # ── Requisition (Retailer Order) Payments Reconciliation ───────
    # Mobile money collected into the system till; the socket handles
    # live status, this catches the rest and expires stale payments.
    "reconcile-retailer-order-payments": {
        "task": "wholesalers.tasks.reconcile_retailer_order_payments",
        "schedule": 60.0,
        "args": None,
    },

    # ── Wholesaler orders on distributors: payments reconciliation ──
    # Same split: the client follows live (RefreshPayment); this catches the
    # rest and expires stale pushes (distributors/services/payments.py).
    "reconcile-wholesaler-order-payments": {
        "task": "distributors.tasks.reconcile_wholesaler_order_payments",
        "schedule": 60.0,
        "args": None,
    },

    # ── Customer Order Payments Reconciliation ─────────────────────
    # 🟢 FIXED: Changed from 5.0s to 60.0s. 
    # The WebSocket handles real-time (5s) for active users.
    # Celery handles cleanup (60s) for abandoned users.
    "check-pending-customer-order-payments": {
        "task": "retailers.tasks.check_jambopay_payment_status",
        "schedule": 60.0, 
        "args": None,
    },

    # ── Hourly Subscription Push ───────────────────────────────────
    "push-hourly-subscriptions": {
        "task": "subscriptions.tasks.push_hourly_subscriptions",
        "schedule": 60.0, 
        "args": None,
    },
}