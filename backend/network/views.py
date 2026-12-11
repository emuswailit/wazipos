# network/views.py — /api/v1/network/  (rules: network/services.py, money: network/earnings.py)
#
#   me          any signed-in user: my role, identity checks, earnings; register / submit a super agent;
#               log support (agents, field assistants); rate support (business admins)
#   superagent  a super agent's owner / administrators: members, add / approve agents, network earnings
#   agent       active agents: businesses, tier, field assistants, leads, support, starter tokens
#   admin       WaziPOS admins: approve super agents, flagged businesses, clawbacks, held earnings, cycles
#   document    a super agent's certificate / CR12 (private files), for WaziPOS admins and its admins

from django.db.models import Q, Sum
from django.http import FileResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser

from core.responses import custom_errors_response, custom_success_message
from network import earnings as en
from network import models as nm
from network import services as sv

Role = nm.NetworkMembership.Role
MStatus = nm.NetworkMembership.Status


def _ok(msg, data, key="data"):
    return custom_success_message(0, msg, data, key)


def _err(e):
    return custom_errors_response(1, e.message, e.errors)


def _is_platform(user):
    return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


class PlatformAdminOnly(permissions.BasePermission):
    message = "Only WaziPOS admins can do this."

    def has_permission(self, request, view):
        return _is_platform(request.user)


def _role_identity(user, m):
    return sv.identity_checks(user, None if (m is not None and m.role == Role.SUPER_AGENT) or sv.my_super_agent(user) else "USER")


# ---------------------------------------------------------------- me

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([JSONParser, MultiPartParser, FormParser])
def meAPIView(request):
    user, data = request.user, request.data
    action = data.get("action")
    try:
        if action == "GetMyNetwork":
            m = sv.live_membership(user)
            if m is not None and m.role == Role.FIELD_ASSISTANT:
                sv.activate_if_ready(m)
            p = sv.my_super_agent(user)
            out = {
                "membership": sv.membership_out(m, with_identity=True) if m else None,
                "identity": _role_identity(user, m),
                "super_agent": sv.profile_out(p) if p else None,
                "can_register_super_agent": p is None and sv.join_problem(user, Role.SUPER_AGENT) is None,
                "register_problem": None if p else sv.join_problem(user, Role.SUPER_AGENT),
                "earnings": en.summary(nm.Earnings.objects.filter(user=user)),
            }
            if m is not None and m.role == Role.AGENT:
                out["referral"] = {"agent": str(m.agent_id)}
            out["next_of_kin"] = sv.next_of_kin_out(m)
            return _ok("My network", out)
        if action == "GetMyEarnings":
            return _ok("Earnings", en.summary(nm.Earnings.objects.filter(user=user)))
        if action == "RegisterSuperAgent":
            p = sv.register_super_agent(user, data, request.FILES)
            return _ok("Super agent saved: finish the checklist, then submit it", sv.profile_out(p), "super_agent")
        if action == "UpdateSuperAgent":
            return _ok("Saved", sv.profile_out(sv.update_super_agent(user, data, request.FILES)), "super_agent")
        if action == "SubmitSuperAgent":
            return _ok("Sent to WaziPOS for approval", sv.profile_out(sv.submit_super_agent(user, data)), "super_agent")
        if action == "GetNetworkTerms":
            from network.terms import terms_for

            m = sv.live_membership(user)
            role = str(data.get("role") or (m.role if m else Role.AGENT)).upper()
            t = terms_for(role)
            if t is None:
                raise sv.NetworkError("No terms for that role")
            return _ok("Terms", t, "terms")
        if action == "AcceptNetworkTerms":
            return _ok("Terms accepted", sv.membership_out(sv.accept_terms(user, data), True), "member")
        if action == "SetMyKraPin":
            return _ok("KRA PIN saved", sv.membership_out(sv.set_kra_pin(user, data)), "member")
        if action == "LeaveNetwork":
            return _ok("You have left the network", sv.membership_out(sv.leave_network(user, data)), "member")
        if action == "GetMyStatement":
            return _ok("Statement", en.statement(data, user=user), "statement")
        if action == "RaiseDispute":
            return _ok("Sent to WaziPOS: you'll be told the answer", sv.dispute_out(sv.raise_dispute(user, data, request.FILES)), "dispute")
        if action == "SetNextOfKin":
            return _ok("Next of kin saved", sv.set_next_of_kin(user, data), "next_of_kin")
        if action == "GetMyDisputes":
            rows = nm.Disputes.objects.filter(raised_by=user).select_related("raised_by", "super_agent__entity", "entity", "earning")[:50]
            return _ok("Disputes", [sv.dispute_out(d) for d in rows], "disputes")
        if action == "LogSupport":
            return _ok("Support logged", sv.support_out(sv.log_support(user, data)), "visit")
        if action == "GetSupportForMyBusiness":
            from billing.services import is_entity_admin

            entity = user.entity
            if not entity or not is_entity_admin(user, entity):
                raise sv.NetworkError("Only the business's admins see its support visits")
            visits = nm.SupportVisits.objects.filter(entity=entity).select_related("entity", "by")[:100]
            return _ok("Support visits", [sv.support_out(v) for v in visits], "visits")
        if action == "SetMyReferral":
            return _ok("Referral", sv.set_referral(user, data), "referral")
        if action == "RateSupport":
            return _ok("Thanks for rating", sv.support_out(sv.rate_support(user, data)), "visit")
    except sv.NetworkError as e:
        return _err(e)
    return custom_errors_response(1, "Unknown action", [f"Action {action} is unknown"])


# ---------------------------------------------------------------- super agent

def _members_out(p):
    rows = list(p.members.exclude(status=MStatus.ENDED).select_related("user", "agent__user", "super_agent__entity"))
    # Agents who left but still hold businesses: the super agent moves those businesses on.
    holding = set(nm.EntityNetwork.objects.filter(super_agent=p).exclude(status="CLAWED_BACK").values_list("agent_id", flat=True))
    live_agents = {m.agent_id for m in rows if m.role == Role.AGENT}
    seen = set()
    for m in p.members.filter(status=MStatus.ENDED, role=Role.AGENT, agent_id__in=holding - live_agents).select_related(
            "user", "agent__user", "super_agent__entity").order_by("-ended_at"):
        if m.agent_id not in seen:
            seen.add(m.agent_id)
            rows.append(m)
    totals = {r["user_id"]: r for r in nm.Earnings.objects.filter(user_id__in=[m.user_id for m in rows]).exclude(
        status=nm.Earnings.Status.CANCELLED).values("user_id").annotate(
        earned=Sum("amount"), paid=Sum("amount", filter=Q(status="PAID")))}
    out = []
    for m in rows:
        row = sv.membership_out(m, with_identity=m.status == MStatus.PENDING)
        t = totals.get(m.user_id) or {}
        row["earned"] = str(t.get("earned") or 0)
        row["paid"] = str(t.get("paid") or 0)
        if m.role == Role.AGENT and m.agent_id:
            row["businesses"] = nm.EntityNetwork.objects.filter(agent=m.agent).count()
        out.append(row)
    return out


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def superAgentAPIView(request):
    user, data = request.user, request.data
    action = data.get("action")
    p = sv.my_super_agent(user)
    if p is None:
        return custom_errors_response(1, "Not a super agent", ["Only a super agent's owner or administrator can do this"])
    try:
        if action == "GetSuperAgent":
            businesses = nm.EntityNetwork.objects.filter(super_agent=p).select_related("entity", "agent__user", "super_agent__entity")[:500]
            return _ok("Super agent", {
                "profile": sv.profile_out(p), "members": _members_out(p),
                "businesses": [sv.entity_network_out(b) for b in businesses],
                "earnings": en.summary(nm.Earnings.objects.filter(super_agent=p)),
                "network_earnings": {
                    "agents": str(nm.Earnings.objects.filter(user__network_memberships__super_agent=p).exclude(status="CANCELLED").aggregate(t=Sum("amount"))["t"] or 0),
                },
            })
        if action == "FindPerson":
            return _ok("Person", sv.find_person(user, {**data, "role": Role.AGENT}))
        if action == "AddAgent":
            return _ok("Agent added: approve them once their checks and wallet are done", sv.membership_out(sv.add_agent(user, data), True), "member")
        if action == "ApproveAgent":
            return _ok("Agent approved", sv.membership_out(sv.approve_agent(user, data)), "member")
        if action == "SetMemberStatus":
            return _ok("Saved", sv.membership_out(sv.set_member_status(user, data)), "member")
        if action == "MoveBusinesses":
            return _ok("Businesses moved", sv.move_businesses(user, data), "result")
        if action == "GetStatement":
            return _ok("Statement", en.statement(data, super_agent=p), "statement")
        if action == "GetAdministrators":
            return _ok("Administrators", {"administrators": sv.administrators_out(p), "is_owner": p.entity.owner_id == user.pk}, "data")
        if action == "AddAdministrator":
            return _ok("Administrator added", {"administrators": sv.add_administrator(user, data), "is_owner": True}, "data")
        if action == "RemoveAdministrator":
            return _ok("Administrator removed", {"administrators": sv.remove_administrator(user, data), "is_owner": True}, "data")
    except sv.NetworkError as e:
        return _err(e)
    return custom_errors_response(1, "Unknown action", [f"Action {action} is unknown"])


# ---------------------------------------------------------------- agent

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def agentAPIView(request):
    user, data = request.user, request.data
    action = data.get("action")
    try:
        am = sv.agent_membership(user)
        if action == "GetAgentHome":
            tier, active = en.agent_tier(am.agent)
            tiers = sorted(sv._setting("network.tiers") or [], key=lambda t: t["min_active"])
            nxt = next((t for t in tiers if t["min_active"] > active), None)
            fas = nm.NetworkMembership.objects.filter(agent=am.agent, role=Role.FIELD_ASSISTANT).exclude(status=MStatus.ENDED).select_related("user", "agent__user", "super_agent__entity")
            businesses = nm.EntityNetwork.objects.filter(agent=am.agent).select_related("entity", "agent__user", "super_agent__entity")[:500]
            return _ok("Agent", {
                "membership": sv.membership_out(am),
                "tier": tier, "active_businesses": active, "next_tier": nxt,
                "businesses": [sv.entity_network_out(b) for b in businesses],
                "field_assistants": [sv.membership_out(m, with_identity=m.status == MStatus.PENDING) for m in fas],
                "leads": [sv.lead_out(l) for l in nm.Leads.objects.filter(agent=am.agent)[:300]],
                "earnings": en.summary(nm.Earnings.objects.filter(user=user)),
                "starter_tokens_max": int(sv._setting("network.starter_tokens_max")),
                "referral": {"agent": str(am.agent_id)},
            })
        if action == "FindPerson":
            return _ok("Person", sv.find_person(user, {**data, "role": Role.FIELD_ASSISTANT}))
        if action == "HireFieldAssistant":
            return _ok("Field assistant hired", sv.membership_out(sv.hire_field_assistant(user, data), True), "member")
        if action == "SetMemberStatus":
            return _ok("Saved", sv.membership_out(sv.set_member_status(user, data)), "member")
        if action == "SaveLead":
            return _ok("Lead saved", sv.lead_out(sv.save_lead(user, data)), "lead")
        if action == "GiveStarterTokens":
            return _ok("Starter tokens given", sv.entity_network_out(sv.give_starter_tokens(user, data)), "business")
        if action == "GetSupportVisits":
            ids = nm.EntityNetwork.objects.filter(agent=am.agent).values_list("entity_id", flat=True)
            visits = nm.SupportVisits.objects.filter(entity_id__in=list(ids)).select_related("entity", "by")[:300]
            return _ok("Support visits", [sv.support_out(v) for v in visits], "visits")
    except sv.NetworkError as e:
        return _err(e)
    return custom_errors_response(1, "Unknown action", [f"Action {action} is unknown"])


# ---------------------------------------------------------------- WaziPOS admins

# Changes logged (AdminActions, status DONE); the TWO_ADMINS ones only ever run once a second admin approves.
LOGGED = {"ReviewSuperAgent", "ClearFlags", "ClawBack", "ReleaseEarning", "MarkWhtRemitted", "SetSuperAgentVat", "ResolveDispute",
          "RunNetworkNow", "RetryNetworkPayout", "ReturnNetworkPayout"}


@api_view(["POST"])
@permission_classes([PlatformAdminOnly])
def adminAPIView(request):
    user, data = request.user, request.data
    action = str(data.get("action") or "")
    if action in sv.TWO_ADMINS:
        try:
            r = sv.request_two_admin_action(user, action, data)
        except sv.NetworkError as e:
            return _err(e)
        return _ok("Sent to a second WaziPOS admin to approve", sv.admin_action_out(r), "request")
    resp = _admin(request, user, data, action)
    if action in LOGGED and getattr(resp, "status_code", 500) < 300 and str((getattr(resp, "data", None) or {}).get("response_code")) == "0":
        sv.log_admin_action(user, action, data, (resp.data or {}).get("result"))
    return resp


def _admin(request, user, data, action):
    try:
        if action == "GetSuperAgents":
            qs = nm.SuperAgentProfile.objects.select_related("entity__owner", "entity__county", "entity__sub_county")
            status = str(data.get("status") or "").upper()
            if status:
                qs = qs.filter(status=status)
            return _ok("Super agents", [sv.profile_out(p) for p in qs[:500]], "super_agents")
        if action == "GetSuperAgent":
            p = nm.SuperAgentProfile.objects.select_related("entity__owner").filter(id=str(data.get("super_agent") or "")).first()
            if p is None:
                raise sv.NetworkError("Super agent not found")
            out = sv.profile_out(p, with_docs=True)
            from authentication.utils.iprs import _photo_url, id_photo

            owner = p.entity.owner
            photos = {side: _photo_url(id_photo(owner, side)) for side in ("FRONT", "BACK")} if owner else {}
            out["owner_id_photos"] = {k: (request.build_absolute_uri(v) if v and v.startswith("/") else v) for k, v in photos.items()}
            out["members"] = _members_out(p)
            return _ok("Super agent", out, "super_agent")
        if action == "ReviewSuperAgent":
            return _ok("Saved", sv.profile_out(sv.review_super_agent(user, data)), "super_agent")
        if action == "GetNetworkBusinesses":
            qs = nm.EntityNetwork.objects.select_related("entity", "agent__user", "super_agent__entity")
            if str(data.get("flagged", "")).lower() in ("true", "1"):
                qs = qs.exclude(flags=[])
            return _ok("Businesses", [sv.entity_network_out(b) for b in qs[:1000]], "businesses")
        if action == "ClearFlags":
            return _ok("Flags cleared", sv.entity_network_out(sv.clear_flags(user, data)), "business")
        if action == "ClawBack":
            return _ok("Clawed back", sv.entity_network_out(en.clawback(user, data)), "business")
        if action == "GetEarnings":
            qs = nm.Earnings.objects.select_related("entity", "user", "super_agent__entity")
            status = str(data.get("status") or "").upper()
            if status:
                qs = qs.filter(status=status)
            totals = {r["status"]: str(r["t"]) for r in nm.Earnings.objects.values("status").annotate(t=Sum("amount"))}
            return _ok("Earnings", {"totals": totals, "earnings": [en.earning_out(e) for e in qs[:500]],
                                    "budget_left": str(en.budget_left()), "cycle": {"ends": en.current_cycle().ends.isoformat()}})
        if action == "ReleaseEarning":
            return _ok("Released into the next payout", en.earning_out(en.release_hold(user, data)), "earning")
        if action == "GetCycles":
            cycles = nm.PayoutCycles.objects.all()[:24]
            out = []
            for c in cycles:
                agg = c.payouts.aggregate(t=Sum("amount"), paid=Sum("amount", filter=Q(status="PAID")))
                out.append({"id": str(c.id), "starts": c.starts.isoformat(), "ends": c.ends.isoformat(), "status": c.status,
                            "payouts": c.payouts.count(), "total": str(agg["t"] or 0), "paid": str(agg["paid"] or 0)})
            return _ok("Cycles", {"cycles": out, "last_run": en.last_run()}, "data")
        if action == "GetWhtReport":
            return _ok("Withholding tax", en.wht_report(data), "report")
        if action == "MarkWhtRemitted":
            return _ok("Marked as paid to KRA", en.mark_wht_remitted(user, data), "result")
        if action == "GetDebts":
            return _ok("Owed", en.debts(), "debts")
        if action == "GetPerformance":
            return _ok("Performance", en.performance(), "rows")
        if action == "SetSuperAgentVat":
            return _ok("Saved", sv.profile_out(sv.set_super_agent_vat(user, data)), "super_agent")
        if action == "GetDisputes":
            qs = nm.Disputes.objects.select_related("raised_by", "super_agent__entity", "entity", "earning")
            status = str(data.get("status") or "OPEN").upper()
            if status != "ALL":
                qs = qs.filter(status=status)
            return _ok("Disputes", [sv.dispute_out(d) for d in qs[:300]], "disputes")
        if action == "ResolveDispute":
            return _ok("Answered", sv.dispute_out(sv.resolve_dispute(user, data)), "dispute")
        if action == "GetAdminActions":
            qs = nm.AdminActions.objects.select_related("requested_by", "decided_by")
            status = str(data.get("status") or "PENDING").upper()
            if status != "ALL":
                qs = qs.filter(status=status)
            return _ok("Admin actions", [sv.admin_action_out(r) for r in qs[:300]], "actions")
        if action == "DecideAdminAction":
            r = sv.decide_admin_action(user, data)
            msg = {"DONE": "Approved and done", "FAILED": "Approved, but it could not be done", "REJECTED": "Rejected", "CANCELLED": "Cancelled"}
            return _ok(msg.get(r.status, "Saved"), sv.admin_action_out(r), "request")
        if action == "GetFailedPayouts":
            return _ok("Failed payouts", en.failed_payouts(), "payouts")
        if action == "RetryNetworkPayout":
            return _ok("Sent to be paid again", en.retry_failed_payout(user, data), "result")
        if action == "ReturnNetworkPayout":
            return _ok("Its earnings go into the next payout", en.return_failed_payout(user, data), "result")
        if action == "GetMemberNextOfKin":
            m = nm.NetworkMembership.objects.filter(id=str(data.get("membership") or "")).select_related("payout_to").first()
            if m is None:
                raise sv.NetworkError("Member not found")
            return _ok("Next of kin", {"next_of_kin": sv.next_of_kin_out(m), "payout_to": sv._name(m.payout_to) if m.payout_to_id else None,
                                       "payout_to_note": m.payout_to_note}, "data")
        if action == "RunNetworkNow":
            if not user.is_superuser:
                raise sv.NetworkError("Only the system super admin can run it by hand")
            return _ok("Done", en.run_daily(), "result")
    except sv.NetworkError as e:
        return _err(e)
    return custom_errors_response(1, "Unknown action", [f"Action {action} is unknown"])


# ---------------------------------------------------------------- private documents

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def documentAPIView(request):
    """{super_agent, doc: certificate|cr12} -> the file, for WaziPOS admins and the super agent's own admins."""
    p = nm.SuperAgentProfile.objects.filter(id=str(request.data.get("super_agent") or "")).first()
    doc = str(request.data.get("doc") or "")
    if p is None or doc not in ("certificate", "cr12"):
        return custom_errors_response(1, "Not found", ["Document not found"])
    if not (_is_platform(request.user) or sv.is_superagent_admin(request.user, p)):
        return custom_errors_response(1, "Not allowed", ["You can't see this document"])
    f = getattr(p, doc)
    if not f:
        return custom_errors_response(1, "Not found", ["Not attached"])
    return FileResponse(f.open("rb"), as_attachment=False, filename=f.name.rsplit("/", 1)[-1])


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
def privateFileAPIView(request):
    """GET ?t=<signed link from PrivateStorage.url> -> the private file (ID photos), while the link is fresh."""
    import mimetypes

    from django.http import HttpResponseNotFound

    from network.storage import name_from_token, private_storage

    name = name_from_token(str(request.GET.get("t") or ""))
    if not name or ".." in name.replace("\\", "/").split("/") or not private_storage.exists(name):
        return HttpResponseNotFound("Not found or link expired")
    kind = mimetypes.guess_type(name)[0] or "application/octet-stream"
    resp = FileResponse(private_storage.open(name, "rb"), content_type=kind, as_attachment=False,
                        filename=name.rsplit("/", 1)[-1])
    resp["Cache-Control"] = "private, max-age=600"
    return resp


# ---------------------------------------------------------------- CSV downloads

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def exportAPIView(request):
    """{kind: my_statement | super_agent_statement | wht, from?, to?, cycle?} -> a CSV file."""
    from django.http import HttpResponse

    user, data = request.user, request.data
    kind = str(data.get("kind") or "")
    if kind == "my_statement":
        body, name = en.statement_csv(en.statement(data, user=user)), "wazipos-earnings-statement.csv"
    elif kind == "super_agent_statement":
        p = sv.my_super_agent(user)
        if p is None:
            return custom_errors_response(1, "Not allowed", ["Only a super agent's owner or administrator can download this"])
        body, name = en.statement_csv(en.statement(data, super_agent=p)), "wazipos-super-agent-statement.csv"
    elif kind == "wht":
        if not _is_platform(user):
            return custom_errors_response(1, "Not allowed", ["Only WaziPOS admins can download this"])
        body, name = en.wht_csv(en.wht_report(data)), "wazipos-withholding-tax.csv"
    elif kind == "wht_statement":
        from django.utils import timezone as tz

        year = int(str(data.get("year") or tz.now().year)[:4])
        if str(data.get("who") or "") == "super_agent":
            p = sv.my_super_agent(user)
            if p is None:
                return custom_errors_response(1, "Not allowed", ["Only a super agent's owner or administrator can download this"])
            st = en.wht_statement(year, super_agent=p)
        else:
            st = en.wht_statement(year, user=user)
        resp = HttpResponse(en.wht_statement_html(st), content_type="text/html; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="wazipos-withholding-tax-{year}.html"'
        return resp
    else:
        return custom_errors_response(1, "Unknown", ["Pick what to download"])
    resp = HttpResponse(body, content_type="text/csv; charset=utf-8")
    resp["Content-Disposition"] = f'attachment; filename="{name}"'
    return resp
