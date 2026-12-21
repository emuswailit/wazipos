# charities/views.py
#
# POST /api/v1/charities/   (signed in; services in charities/services.py)
#   Donors (Community -> Charities):
#     FindCharities {q?, category?} · OpenCampaigns · CharityPage {charity}
#     Donate {charity, amount, method: WALLET | MOBILE, appeal?, phone?, is_anonymous?, message?}
#     AuthorizeDonation {donation, otp} · ResendDonationOtp {donation} · CancelDonation {donation} · RefreshDonation {donation}
#     MyDonations
#   Charity officials (owner, CharitySuperAdmin, officers), every action takes {charity}:
#     MyCharityConsoles · CharityConsole · OpenCharityWallet (owner)
#     SaveCharityProfile {category?, registration_number?, tagline?, about?, website?, is_listed?}
#     SaveCampaign {appeal?, title, story?, minimum_amount, suggested_amounts?, target_amount?, ends_on?, is_active?}
#     CampaignDetail {appeal} · CharityDonationsList {appeal?, status?}
#     RequestCharityPayout {amount, destination_type: MOBILE | TILL | PAYBILL | BANK | WALLET,
#                           destination_number, business_number?, bank? | bank_code?, destination_name?, purpose?, appeal?}
#     AuthorizeCharityPayout {payout, otp} (wallet holder) · ResendCharityPayoutOtp {payout} · CancelCharityPayout {payout} · CharityPayoutsList
#     CharityOfficers · SaveCharityOfficer {phone, role} · RemoveCharityOfficer {officer}
#   WaziPOS admins: CharityDesk {verification?} · DecideCharity {charity, decision: VERIFY | REJECT, note?}

import logging

from django.http import JsonResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes, renderer_classes, throttle_classes
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import UserRateThrottle

from charities import services as ch
from core.responses import custom_errors_response, custom_success_message

log = logging.getLogger(__name__)


class CharityThrottle(UserRateThrottle):
    rate = "240/min"


ROUTES = {
    "FindCharities": (ch.find_charities, "Charities", "result"),
    "OpenCampaigns": (ch.open_campaigns, "Campaigns", "result"),
    "CharityPage": (ch.charity_page, "Charity", "page"),
    "Donate": (ch.donate, "Donation started", "donation"),
    "AuthorizeDonation": (ch.authorize_donation, "Donation sent", "donation"),
    "ResendDonationOtp": (ch.resend_donation_otp, "OTP sent", "donation"),
    "CancelDonation": (ch.cancel_donation, "Donation cancelled", "donation"),
    "RefreshDonation": (ch.refresh_donation, "Donation", "donation"),
    "MyDonations": (ch.my_donations, "My donations", "result"),
    "MyCharityConsoles": (ch.my_consoles, "Charities you run", "result"),
    "CharityConsole": (ch.console, "Charity", "console"),
    "OpenCharityWallet": (ch.open_wallet, "The charity wallet is open", "wallet"),
    "SaveCharityProfile": (ch.save_profile, "Charity details saved", "charity"),
    "SaveCampaign": (ch.save_campaign, "Campaign saved", "campaign"),
    "CampaignDetail": (ch.campaign_detail, "Campaign", "campaign"),
    "CharityDonationsList": (ch.donations, "Donations", "result"),
    "RequestCharityPayout": (ch.request_payout, "Payout prepared", "payout"),
    "AuthorizeCharityPayout": (ch.authorize_payout, "Payout sent", "payout"),
    "CancelCharityPayout": (ch.cancel_payout, "Payout cancelled", "payout"),
    "ResendCharityPayoutOtp": (ch.resend_payout_otp, "OTP sent", "payout"),
    "CharityPayoutsList": (ch.payouts, "Payouts", "result"),
    "CharityOfficers": (ch.officers, "Officers", "result"),
    "SaveCharityOfficer": (ch.save_officer, "Officer saved. They see the Charity console after signing in again.", "officer"),
    "RemoveCharityOfficer": (ch.remove_officer, "Officer removed", "result"),
    "CharityDesk": (ch.desk, "Charities", "result"),
    "DecideCharity": (ch.decide, "Charity updated", "charity"),
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@throttle_classes([CharityThrottle])
def charityAPIView(request):
    data = request.data if hasattr(request.data, "get") else {}
    action = data.get("action")
    if action not in ROUTES:
        return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
    fn, message, key = ROUTES[action]
    try:
        return custom_success_message(0, message, fn(request.user, data), key)
    except ch.CharityError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001 - last line of defence
        log.exception("charities %s failed for %s", action, getattr(request.user, "pk", None))
        try:
            from utils.logging import create_log

            create_log("error", f"Charities {action} failed: {e}")
        except Exception:
            pass
        return JsonResponse({"response_code": 1, "response_message": "Server problem", "errors": ["Something went wrong on our side. Please try again shortly."]}, status=500)
