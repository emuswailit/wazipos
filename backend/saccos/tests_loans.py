# saccos/tests_loans.py: committees, the score, the committee's vote, paying a loan and repaying it.
#
#   python manage.py test saccos.tests_loans

from datetime import timedelta
from decimal import Decimal
from unittest import mock

from django.utils import timezone

from payments.models import EntityWalletPayouts, JambopayAccounts, UserWalletTransactions
from saccos import committees, loan_payouts, loans, payouts, scoring
from saccos.models import Members, SaccoCommitteeSeats, SaccoContributions, SaccoLoans, SaccoOfficers
from saccos.tests import MoneyTests as _Money

C = SaccoContributions


class LoanTests(_Money):
    """Jane borrows. Ann, Ben and Cate sit on the loans committee; Abe is the administrator."""

    def setUp(self):
        super().setUp()
        self.people = {}
        for i, name in enumerate(("Ann", "Ben", "Cate", "Dan", "Gina", "Vice", "Abe")):
            self.people[name] = self.join(self.person(name, f"072234560{i}"))
        self.ann, self.ben, self.cate, self.dan, self.gina, self.vice, self.abe = self.people.values()
        SaccoOfficers.objects.create(sacco=self.nif, user=self.abe.user, role="ADMIN")
        self.committee = committees.loans_committee(self.nif)
        for m in (self.ann, self.ben, self.cate):
            self.seat(m)
        self.save_up(self.member, 20000)
        SaccoContributions.objects.filter(member=self.member).update(created=timezone.now())
        self.in_wallet(50000)
        self.product = self.call(self.jane, "LoanProducts")["result"]["products"][0]
        self.jane_wallet = self.wallet_for(self.jane, "JANEW1")

    # -- helpers
    def join(self, user):
        m = Members(entity=self.nif, user=user, owner=user, isActive="true")
        m.save_base()
        return m

    def seat(self, m):
        return SaccoCommitteeSeats.objects.create(committee=self.committee, member=m, started_on=timezone.localdate(), note="AGM")

    def wallet_for(self, user, number):
        w = JambopayAccounts(kind="PERSONAL", holder=user, account_number=number, status="ACTIVE", phone=user.phone)
        w.save_base()
        return w

    def save_up(self, member, amount, months=1):
        for i in range(months):
            c = C.objects.create(sacco=self.nif, member=member, kind="IMPROMPTU", narrative="SAVINGS", amount=Decimal(amount) / months,
                                 status="SUCCESS", method="RECORDED")
            C.objects.filter(pk=c.pk).update(created=timezone.now() - timedelta(days=31 * i))

    def in_wallet(self, amount, narrative="SAVINGS", member=None):
        """Money that really came into the SACCO's wallet by phone."""
        from payments.models import WalletCollections

        ref = f"IN{C.objects.count()}{narrative}"
        WalletCollections.objects.create(reference=ref, account_number="NIFW", entity=self.nif)
        C.objects.create(sacco=self.nif, member=member or self.ann, kind="IMPROMPTU", narrative=narrative, amount=amount, status="SUCCESS",
                         method="MOBILE", reference_number=ref)

    def ok(self, res, key="loan"):
        self.assertEqual(res["response_code"], 0, res)
        return res[key]

    def refused(self, res, text):
        self.assertEqual(res["response_code"], 1, res)
        self.assertIn(text.lower(), (res["response_message"] + str(res["errors"])).lower())

    def apply(self, user=None, amount=10000, **data):
        return self.call(user or self.jane, "ApplyLoan", **{
            "product": self.product["id"], "amount": amount, "months": 10, "purpose": "Stock", "monthly_income": 30000, "payout": {"type": "WALLET"}, **data})

    def vote(self, member, loan, decision="APPROVE", **data):
        return self.call(member.user, "DecideLoan", loan=loan["id"], decision=decision, **data)

    def approved(self, **data):
        loan = self.ok(self.apply(**data))
        note = {"note": "We know them"}
        self.ok(self.vote(self.ann, loan, **note))
        return self.ok(self.vote(self.ben, loan, **note))

    def status(self, loan):
        return SaccoLoans.objects.get(pk=loan["id"]).status

    # -- committees
    def test_only_the_administrator_changes_committees(self):
        add = {"committee": str(self.committee.pk), "member": str(self.dan.pk), "note": "Elected at the AGM"}
        for user in (self.chair, self.treasurer, self.jane, self.ann.user):  # the treasurer owns this sacco
            self.assertEqual(self.call(user, "AddCommitteeMember", **add)["response_code"], 1, user.first_name)
        self.refused(self.call(self.abe.user, "AddCommitteeMember", **{**add, "note": ""}), "election")
        self.refused(self.call(self.abe.user, "AddCommitteeMember", **{**add, "member": str(self.abe.pk)}), "yourself")
        c = self.ok(self.call(self.abe.user, "AddCommitteeMember", **add), "committee")
        self.assertEqual(len(c["members"]), 4)
        self.refused(self.call(self.abe.user, "AddCommitteeMember", **add), "already")
        seat = c["saved_seat"]["id"]
        self.refused(self.call(self.abe.user, "RemoveCommitteeMember", seat=seat), "why")
        self.ok(self.call(self.abe.user, "RemoveCommitteeMember", seat=seat, reason="Resigned"), "committee")
        past = self.ok(self.call(self.abe.user, "CommitteeHistory", committee=str(self.committee.pk)), "result")
        gone = next(s for s in past if s["id"] == seat)
        self.assertEqual((gone["note"], gone["end_reason"], gone["added_by"]), ("Elected at the AGM", "Resigned", "Abe X"))

    def test_an_administrator_in_an_open_loan_cannot_change_the_loans_committee(self):
        self.save_up(self.abe, 20000)
        loan = self.ok(self.apply(self.abe.user, payout={"type": "TILL", "number": "12345", "name": "Shop", "why": "Stock"}))
        add = {"committee": str(self.committee.pk), "member": str(self.dan.pk), "note": "AGM"}
        self.refused(self.call(self.abe.user, "AddCommitteeMember", **add), "not decided")
        self.ok(self.call(self.abe.user, "CancelLoan", loan=loan["id"]))
        self.ok(self.call(self.abe.user, "AddCommitteeMember", **add), "committee")

    def test_owner_chairperson_cannot_change_committees(self):
        type(self.nif).objects.filter(pk=self.nif.pk).update(owner=self.chair)
        self.refused(self.call(self.chair, "SaveSaccoCommittee", title="Education", kind="EDUCATION"), "chairperson")
        self.ok(self.call(self.abe.user, "SaveSaccoCommittee", title="Education", kind="EDUCATION"), "committee")

    # -- the score
    def test_ineligible_applications_still_reach_the_committee(self):
        loan = self.ok(self.apply(amount=90000, months=36, monthly_income=2000))  # above 3 x 20,000 and nobody guarantees it
        self.assertEqual(loan["status"], "PENDING_GUARANTORS")
        loan = self.ok(self.call(self.jane, "SubmitLoan", loan=loan["id"]))
        self.assertEqual((loan["status"], loan["eligible"]), ("SUBMITTED", False))
        failed = {c["key"] for c in loan["review"]["checks"] if not c["ok"]}
        self.assertEqual(failed, {"LIMIT", "GUARANTORS"})
        self.assertTrue(any("limit" in r for r in loan["review"]["reasons"]))
        self.refused(self.vote(self.ann, loan), "why you approve")
        self.ok(self.vote(self.ann, loan, note="Long-standing member"))

    def test_the_points(self):
        self.save_up(self.member, 6000, months=6)
        Members.objects.filter(pk=self.member.pk).update(created=timezone.now() - timedelta(days=800))
        loan = self.ok(self.apply(amount=20000, months=10, monthly_income=20000))
        points = {f["key"]: f["points"] for f in loan["review"]["factors"]}
        # Savings 26,000 >= half the loan; 6 of 12 months; no past loan; instalment 2,112 = 10.6% of pay; no guarantor needed.
        self.assertEqual(points, {"SAVINGS": 25, "REGULAR": 10, "REPAYMENT": 10, "INCOME": 15, "GUARANTORS": 10, "TENURE": 10})
        self.assertEqual((loan["score"], loan["eligible"]), (80, True))
        self.member.refresh_from_db()
        self.assertEqual(self.member.internalCreditScore, 770)

    def test_late_repayment_counts_and_arrears_fail_the_check(self):
        old = self.old_loan(paid=0)
        share, due = scoring.repayment_record(self.member)
        self.assertEqual((share, due), (0, 2))
        loan = self.ok(self.apply(amount=5000))
        self.assertIn("ARREARS", {c["key"] for c in loan["review"]["checks"] if not c["ok"]})
        self.assertGreater(loans.state(old)["arrears"], 0)

    def old_loan(self, paid):
        today = timezone.localdate()
        loan = SaccoLoans.objects.create(
            sacco=self.nif, member=self.member, product_id=self.product["id"], loan_type="BOSA", amount=3000, months=3, interest_rate=0,
            instalment=1000, total_payable=3000, status="DISBURSED", first_due_on=loans.add_months(today - timedelta(days=10), -1))
        if paid:
            C.objects.create(sacco=self.nif, member=self.member, kind="IMPROMPTU", narrative="LOAN_REPAYMENT", amount=paid, status="SUCCESS",
                             method="RECORDED", loan=loan)
        return loan

    def test_sacco_changes_its_rules(self):
        weights = {**scoring.WEIGHTS, "SAVINGS": 30}
        self.refused(self.call(self.chair, "SaveLoanRules", weights=weights), "100")
        rules = self.ok(self.call(self.chair, "SaveLoanRules", weights={**weights, "TENURE": 5}, pass_mark=95, keep_back=5000), "rules")
        self.assertEqual((rules["pass_mark"], Decimal(rules["keep_back"])), (95, 5000))
        self.assertFalse(self.ok(self.apply())["eligible"])
        self.assertEqual(self.call(self.secretary, "SaveLoanRules", pass_mark=1)["response_code"], 1)

    # -- voting
    def test_more_than_half_approve(self):
        loan = self.ok(self.apply())
        self.assertEqual(loan["status"], "SUBMITTED")
        for user in (self.chair, self.treasurer, self.secretary, self.dan.user):
            self.refused(self.call(user, "DecideLoan", loan=loan["id"], decision="APPROVE"), "loans committee")
        seen = self.ok(self.vote(self.ann, loan, note="Fine"))
        self.assertEqual((seen["status"], seen["voting"]["needed"], seen["voting"]["approve"]), ("SUBMITTED", 2, 1))
        self.refused(self.vote(self.ann, loan, "REJECT", note="Changed my mind"), "already voted")
        self.ok(self.vote(self.ann, loan))  # the same vote again changes nothing
        self.assertEqual(self.status(loan), "SUBMITTED")
        self.assertEqual(self.ok(self.vote(self.ben, loan, note="Fine"))["status"], "APPROVED")
        self.refused(self.vote(self.cate, loan), "not waiting")

    def test_rejected_once_half_cannot_be_reached(self):
        loan = self.ok(self.apply())
        self.refused(self.vote(self.ann, loan, "REJECT"), "why")
        self.assertEqual(self.ok(self.vote(self.ann, loan, "REJECT", note="Too much"))["status"], "SUBMITTED")
        self.assertEqual(self.ok(self.vote(self.ben, loan, "REJECT", note="No plan"))["status"], "REJECTED")
        mine = self.ok(self.call(self.jane, "LoanDetail", loan=loan["id"]))
        self.assertEqual((mine["decision_note"], mine["approvals"]), ("No plan", []))  # not who voted what

    def test_borrower_and_guarantors_do_not_vote(self):
        self.seat(self.member)
        self.save_up(self.ann, 50000)
        loan = self.ok(self.apply(amount=30000, guarantors=[{"member": str(self.ann.pk), "amount": 10000}]))
        self.assertEqual(loan["status"], "PENDING_GUARANTORS")
        self.refused(self.call(self.jane, "SubmitLoan", loan=loan["id"]), "not answered")
        self.ok(self.call(self.ann.user, "RespondGuarantee", loan=loan["id"], accept=True))
        self.assertEqual(self.status(loan), "SUBMITTED")
        self.refused(self.vote(self.member, loan), "you asked for it")
        self.refused(self.vote(self.ann, loan), "guarantee")
        self.assertEqual(self.ok(self.vote(self.ben, loan, note="x"))["voting"]["voters"], 2)
        self.assertEqual(self.status(loan), "SUBMITTED")  # with two voters both must approve
        self.assertEqual(self.ok(self.vote(self.cate, loan, note="x"))["status"], "APPROVED")

    def test_too_few_voters_wait_for_the_administrator(self):
        SaccoCommitteeSeats.objects.exclude(member=self.ann).update(ended_on=timezone.localdate())
        loan = self.ok(self.apply())
        self.assertTrue(loan["voting"]["waiting_for_members"])
        self.refused(self.vote(self.ann, loan, note="x"), "at least two")

    def test_a_removal_never_decides_a_loan(self):
        for m in (self.dan, self.gina):
            self.seat(m)
        loan = self.ok(self.apply())
        for m in (self.ann, self.ben):
            self.ok(self.vote(m, loan, note="x"))  # 2 of 5
        for m in (self.dan, self.gina):  # now 2 of 3 have approved
            seat = m.committee_seats.get(ended_on=None)
            self.ok(self.call(self.abe.user, "RemoveCommitteeMember", seat=str(seat.pk), reason="Term ended"), "committee")
        self.assertEqual(self.status(loan), "SUBMITTED")
        seen = self.ok(self.call(self.ann.user, "LoanDetail", loan=loan["id"]))
        self.assertIn("confirm_vote", seen["can"])
        self.assertEqual(self.ok(self.vote(self.ann, loan))["status"], "APPROVED")

    def test_a_removed_members_vote_stays_on_record_but_does_not_count(self):
        loan = self.ok(self.apply())
        self.ok(self.vote(self.ann, loan, note="x"))
        self.ok(self.call(self.abe.user, "RemoveCommitteeMember", seat=str(self.ann.committee_seats.get().pk), reason="Left"), "committee")
        self.refused(self.vote(self.ann, loan), "loans committee")
        seen = self.ok(self.vote(self.ben, loan, note="x"))
        self.assertEqual((seen["status"], seen["voting"]["approve"], [v["counts"] for v in seen["voting"]["votes"]]), ("SUBMITTED", 1, [False, True]))

    # -- privacy
    def test_a_guarantor_does_not_see_income_score_or_payout(self):
        self.save_up(self.gina, 50000)
        loan = self.ok(self.apply(amount=30000, guarantors=[{"member": str(self.gina.pk), "amount": 10000}]))
        seen = self.ok(self.call(self.gina.user, "LoanDetail", loan=loan["id"]))
        self.assertEqual([seen[k] for k in ("monthly_income", "payout", "score", "voting", "savings_at_application")], [None] * 5)
        self.assertEqual(self.call(self.dan.user, "LoanDetail", loan=loan["id"])["response_code"], 1)

    # -- where it is paid
    def test_payout_details_are_checked_and_flagged(self):
        d = loan_payouts.declared
        self.assertEqual(d(self.member, {"type": "WALLET", "number": "SOMEONEELSE"})["payout_number"], "JANEW1")
        self.assertTrue(d(self.member, {"type": "MOBILE", "number": "0722111222"})["payout_flags"])
        type(self.jane).objects.filter(pk=self.jane.pk).update(phone_verified_at=timezone.now())
        self.jane.refresh_from_db()
        self.member.refresh_from_db()
        self.assertEqual(d(self.member, {"type": "MOBILE", "number": self.jane.phone})["payout_flags"], [])
        for bad in ({}, {"type": "TILL", "number": "123"}, {"type": "PAYBILL", "paybill": "1", "number": "2", "name": "Shop"}, {"type": "BANK", "name": "Jane X"}):
            self.assertRaises(loan_payouts.SaccoError, d, self.member, bad)
        self.assertIn("Shop", d(self.member, {"type": "TILL", "number": "123", "name": "Shop", "why": "Stock"})["payout_flags"][0])
        self.assertTrue(loan_payouts._same_person("JANE X.", self.jane) or loan_payouts._same_person("Jane", self.jane))
        self.assertFalse(loan_payouts._same_person("John Doe", self.jane))

    def test_changed_payout_details_need_a_new_vote(self):
        loan = self.approved()
        self.assertEqual(self.ok(self.call(self.jane, "ChangeLoanPayout", loan=loan["id"], payout={"type": "WALLET"}))["status"], "APPROVED")
        new = {"type": "TILL", "number": "555", "name": "Shop", "why": "Stock"}
        self.assertEqual(self.ok(self.call(self.jane, "ChangeLoanPayout", loan=loan["id"], payout=new))["status"], "SUBMITTED")
        self.refused(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "approved")
        seen = self.ok(self.vote(self.ann, loan, note="x"))
        self.assertEqual((seen["status"], seen["voting"]["approve"], len(seen["voting"]["votes"])), ("SUBMITTED", 1, 3))
        self.assertEqual(self.ok(self.vote(self.cate, loan, note="x"))["status"], "APPROVED")

    # -- paying it
    def pay_loan(self, loan, authorizers=None):
        p = self.ok(self.call(self.treasurer, "PayLoan", loan=loan["id"], amount=1, account_number="EVIL"), "payout")
        for user in authorizers or (self.chair, self.secretary):
            p = self.ok(self.call(user, "ApproveSaccoPayout", payout=p["id"]), "payout")
        return p

    def test_loan_is_paid_into_the_members_wallet(self):
        loan = self.approved()
        for user in (self.chair, self.secretary, self.jane, self.ann.user):
            self.assertEqual(self.call(user, "PayLoan", loan=loan["id"])["response_code"], 1)
        p = self.pay_loan(loan)
        self.assertEqual((p["amount"], p["destination_type"], p["destination_number"], p["status"]), ("10000.00", "WALLET", "JANEW1", "PENDING_ADMIN"))
        self.assertEqual(p["loan"]["member_name"], "Jane X")
        self.refused(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "already being paid")
        self.refused(self.call(self.chair, "DisburseLoan", loan=loan["id"], reference="X"), "already being paid")
        self.refused(self.call(self.jane, "ChangeLoanPayout", loan=loan["id"], payout={"type": "TILL", "number": "1", "name": "a", "why": "b"}), "already paying")
        self.pay_out(p)
        row = SaccoLoans.objects.get(pk=loan["id"])
        self.assertEqual((row.status, row.first_due_on, row.disbursed_by), ("DISBURSED", loans.add_months(timezone.localdate(), 1), self.treasurer))
        line = UserWalletTransactions.objects.get(wallet=self.jane_wallet)
        self.assertEqual((line.kind, line.amount, line.status), ("RECEIVED", 10000, "SUCCESS"))
        self.assertEqual([h[:4] for h in self.jp.held], [("NIFW", Decimal("10000"), "WALLET", "JANEW1")])
        loan_payouts.follow()  # again: nothing changes twice
        self.assertEqual(UserWalletTransactions.objects.count(), 1)

    def test_failed_payment_returns_the_loan_to_approved(self):
        loan = self.approved()
        p = self.pay_loan(loan)
        self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])
        self.ok(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234"), "payout")
        self.states[EntityWalletPayouts.objects.get(pk=p["id"]).reference_number] = "FAILED"
        self.call(self.treasurer, "RefreshSaccoPayout", payout=p["id"])
        self.assertEqual(self.status(loan), "APPROVED")
        self.ok(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "payout")

    def test_unclear_answer_locks_the_loan(self):
        loan = self.approved()
        p = self.pay_loan(loan)
        self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])
        self.jp.drop = True
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 1)
        self.jp.drop = False
        self.refused(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "already being paid")
        self.assertEqual(self.call(self.treasurer, "CancelSaccoPayout", payout=p["id"])["response_code"], 1)
        self.states[EntityWalletPayouts.objects.get(pk=p["id"]).reference_number] = "SUCCESS"
        loan_payouts.refresh_open()  # as Celery does
        self.assertEqual(self.status(loan), "DISBURSED")

    def test_rejected_payout_frees_the_loan(self):
        loan = self.approved()
        p = self.ok(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "payout")
        self.ok(self.call(self.secretary, "RejectSaccoPayout", payout=p["id"], reason="Wait"), "payout")
        self.assertFalse(self.ok(self.call(self.jane, "LoanDetail", loan=loan["id"]))["being_paid"])

    def test_vice_chairperson_stands_in_for_a_borrowing_chairperson(self):
        chair = self.join(self.chair)
        self.save_up(chair, 20000)
        self.wallet_for(self.chair, "CHAIRW1")
        loan = self.ok(self.apply(self.chair))
        for m in (self.ann, self.ben):
            self.ok(self.vote(m, loan, note="x"))
        self.refused(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "vice chairperson")
        SaccoOfficers.objects.create(sacco=self.nif, user=self.vice.user, role="VICE_CHAIR")
        p = self.ok(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "payout")
        self.assertEqual({w["name"] for w in p["waiting_for"]}, {"Vice X", "Secretary X"})
        self.assertEqual(self.call(self.chair, "ApproveSaccoPayout", payout=p["id"])["response_code"], 1)
        self.assertEqual(self.call(self.chair, "RejectSaccoPayout", payout=p["id"])["response_code"], 1)
        self.ok(self.call(self.vice.user, "ApproveSaccoPayout", payout=p["id"]), "payout")
        p = self.ok(self.call(self.secretary, "ApproveSaccoPayout", payout=p["id"]), "payout")
        self.assertEqual(p["status"], "PENDING_ADMIN")
        # The vice chairperson has no say on any other payout.
        other = self.ask(100, fund="SAVINGS")["payout"]
        self.assertEqual(self.call(self.vice.user, "ApproveSaccoPayout", payout=other["id"])["response_code"], 1)

    def test_only_savings_and_repayments_are_lent(self):
        C.objects.filter(method="MOBILE").delete()
        self.in_wallet(90000, "WELFARE")
        self.in_wallet(7000, "SAVINGS")
        self.in_wallet(5000, "LOAN_REPAYMENT")
        loan = self.approved()
        self.call(self.chair, "SaveLoanRules", keep_back=3000)
        self.refused(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "9,000")
        self.call(self.chair, "SaveLoanRules", keep_back=2000)
        self.ok(self.call(self.treasurer, "PayLoan", loan=loan["id"]), "payout")
        funds = payouts.funds(self.wallet)
        self.assertEqual((funds["LOAN_REPAYMENT"]["available"], funds["SAVINGS"]["available"], funds["WELFARE"]["available"]), (0, 2000, 90000))
        w = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual((Decimal(w["lending"]["available"]), w["payouts"][0]["loan"]["id"]), (0, loan["id"]))

    # -- repaying from the member's wallet
    def running(self):
        loan = self.approved()
        self.pay_out(self.pay_loan(loan))
        return loan

    def test_repay_from_own_wallet(self):
        loan = self.running()
        c = self.ok(self.call(self.jane, "PaySacco", loan=loan["id"], amount=1500, kind="IMPROMPTU", method="MY_WALLET"), "contribution")
        self.assertEqual((c["status"], Decimal(c["fee"])), ("AWAITING_PIN", 0))
        self.assertEqual(self.jp.held[-1][:4], ("JANEW1", Decimal("1500"), "WALLET", "NIFW"))
        self.refused(self.call(self.jane, "AuthorizeSaccoPayment", contribution=c["id"], otp="0000"), "otp")
        self.ok(self.call(self.jane, "AuthorizeSaccoPayment", contribution=c["id"], otp="1234"), "contribution")
        self.states[C.objects.get(pk=c["id"]).wallet_transaction.reference_number] = "SUCCESS"
        self.assertEqual(self.ok(self.call(self.jane, "RefreshSaccoPayment", contribution=c["id"]), "contribution")["status"], "SUCCESS")
        self.assertEqual(self.ok(self.call(self.jane, "LoanDetail", loan=loan["id"]))["paid"], "1500.00")
        self.assertEqual(payouts.funds(self.wallet)["LOAN_REPAYMENT"]["available"], 1500)  # and can be lent again

    def test_unclear_wallet_payment_is_not_sent_twice(self):
        loan = self.running()
        c = self.ok(self.call(self.jane, "PaySacco", loan=loan["id"], amount=1500, kind="IMPROMPTU", method="MY_WALLET"), "contribution")
        self.jp.drop = True
        self.assertEqual(self.call(self.jane, "AuthorizeSaccoPayment", contribution=c["id"], otp="1234")["response_code"], 1)
        self.jp.drop = False
        for action in ("ResendSaccoPaymentOtp", "CancelSaccoPayment"):
            self.assertEqual(self.call(self.jane, action, contribution=c["id"])["response_code"], 1, action)
        self.refused(self.call(self.jane, "PaySacco", loan=loan["id"], amount=1500, kind="IMPROMPTU", method="MY_WALLET"), "being confirmed")
        self.assertEqual(self.call(self.jane, "RefreshSaccoPayment", contribution=c["id"])["contribution"]["status"], "PENDING")

    # -- reminders and getting paid
    def test_reminders(self):
        self.old_loan(paid=1000)  # the next instalment fell due 10 days ago
        with mock.patch.object(loans, "_tell") as tell:
            today = timezone.localdate()
            self.assertEqual(loans.remind(today), 0)
            self.assertEqual(loans.remind(today + timedelta(days=4)), 1)
            self.assertEqual(loans.remind(today + timedelta(days=4)), 0)  # once a day
        self.assertIn("14 days late", tell.call_args_list[0].args[3][0])
        self.assertEqual(len(tell.call_args_list), 3)  # borrower, guarantors, officials

    def test_get_paid(self):
        from payments.utils import user_wallets as uw

        with mock.patch("payments.utils.system_till.push_to_account", lambda *a, **k: self.jp.push(*a)):
            tx = uw.ask_payment({"phone": "0722999888", "amount": 200, "reason": "Eggs"}, self.jane)
            self.assertEqual(self.jp.prompts[-1][0], "JANEW1")
            self.assertRaises(uw.WalletError, uw.ask_payment, {"phone": "0722999888", "amount": 200}, self.jane)
        self.states[tx.reference_number] = "SUCCESS"
        self.assertEqual(uw.refresh(tx).status, "SUCCESS")

    def test_home_shows_the_loans_tab(self):
        self.ok(self.apply())
        page = self.ok(self.call(self.ann.user, "MemberSacco"), "page")
        self.assertIn("LOANS", page["sections"])
        self.assertEqual(page["loans_waiting"]["votes"], 1)
        self.assertEqual(len(self.ok(self.call(self.ann.user, "CommitteeLoans"), "result")), 1)
        self.assertEqual(self.call(self.jane, "CommitteeLoans")["response_code"], 1)

    def test_banks_a_loan_can_be_paid_to(self):
        rows = self.ok(self.call(self.jane, "LoanBanks"), "result")
        self.assertTrue(all(set(r) == {"id", "title"} for r in rows))


for _name in [n for n in dir(_Money) if n.startswith("test")]:
    setattr(LoanTests, _name, None)  # only the set-up is shared, not its tests
del _Money
