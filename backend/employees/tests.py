# employees/tests.py — jobs board token rules (user rule, 2026-12-12). Logic tests, no database:
#   python manage.py test employees
#
# Businesses pay WaziPOS tokens to post a vacancy (once) and to open a shortlisted applicant's CV;
# job seekers' CVs are free.

from datetime import datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase

from billing import services as billing
from employees import jobs


class JobTokenPriceTests(SimpleTestCase):
    def test_every_business_pays_for_job_services(self):
        maker = SimpleNamespace(entity_type="PharmaceuticalManufacturer")
        shop = SimpleNamespace(entity_type="GeneralRetailer")
        self.assertGreater(billing.service_cost(shop, "JOB_ADVERT"), 0)
        self.assertGreater(billing.service_cost(shop, "CV_ACCESS"), 0)
        self.assertGreater(billing.service_cost(maker, "JOB_ADVERT"), 0)  # unlike ID checks
        self.assertEqual(billing.service_cost(maker, "IPRS_CHECK"), 0)
        self.assertEqual(billing.service_cost(SimpleNamespace(entity_type="Default"), "JOB_ADVERT"), 0)  # WaziPOS itself


class PostingTests(SimpleTestCase):
    def _advert(self, **kw):
        a = SimpleNamespace(pk="a1", title="Cashier", entity=SimpleNamespace(entity_type="GeneralRetailer"), posted_at=None, status="OPEN", **kw)
        a.save = mock.Mock()
        return a

    def test_publishing_takes_tokens_once(self):
        a = self._advert()
        with mock.patch("billing.services.service_problem", return_value=None), mock.patch("billing.services.charge_service") as charge:
            jobs._pay_to_post(a)
            jobs._pay_to_post(a)  # re-opening later: free
        charge.assert_called_once()
        self.assertIsNotNone(a.posted_at)

    def test_drafts_are_free(self):
        a = self._advert()
        a.status = "DRAFT"
        with mock.patch("billing.services.charge_service") as charge:
            jobs._pay_to_post(a)
        charge.assert_not_called()

    def test_not_enough_tokens_refuses(self):
        a = self._advert()
        with mock.patch("billing.services.service_problem", return_value="Top up"), mock.patch("billing.services.charge_service") as charge:
            with self.assertRaises(jobs.JobError):
                jobs._pay_to_post(a)
        charge.assert_not_called()


class CvLockTests(SimpleTestCase):
    def _app(self, unlocked, status="SUBMITTED"):
        user = SimpleNamespace(id="u1", first_name="Asha", middle_name="", last_name="K", email="a@x.ke", phone="254700000001", education_level="Diploma")
        advert = SimpleNamespace(id="a1", title="Cashier", share_code="X", entity=SimpleNamespace(title="Shop", entity_type="GeneralRetailer"))
        now = datetime(2026, 12, 12)
        return SimpleNamespace(
            id="p1", status=status, advert=advert, advert_id="a1", cover_note="", phone="254700000001", email="a@x.ke",
            license_number=None, years_experience=2, available_from=None, expected_pay=None, cv=None, wazi_cv_id="cv1",
            interview_at=None, interview_location=None, message_to_applicant=None, created=now, updated=now,
            applicant=user, employer_notes="", cv_unlocked_at=now if unlocked else None,
        )

    def test_contacts_and_cv_hidden_until_opened(self):
        with mock.patch.object(jobs, "_wazi_cv_link", return_value="https://cv"):
            out = jobs.application_out(self._app(False), for_employer=True)
        self.assertFalse(out["cv_unlocked"])
        self.assertIsNone(out["phone"])
        self.assertIsNone(out["email"])
        self.assertIsNone(out["wazi_cv"])
        self.assertIsNone(out["applicant"]["phone"])
        self.assertTrue(out["has_cv"])
        self.assertFalse(out["can_unlock"])  # shortlist first
        self.assertEqual(Decimal(out["unlock_cost"]), billing.service_cost(self._app(False).advert.entity, "CV_ACCESS"))

    def test_opened_cv_shows_everything(self):
        with mock.patch.object(jobs, "_wazi_cv_link", return_value="https://cv"):
            out = jobs.application_out(self._app(True, "SHORTLISTED"), for_employer=True)
        self.assertTrue(out["cv_unlocked"])
        self.assertEqual(out["phone"], "254700000001")
        self.assertEqual(out["wazi_cv"], "https://cv")

    def test_applicants_always_see_their_own_application(self):
        with mock.patch.object(jobs, "_wazi_cv_link", return_value="https://cv"):
            out = jobs.application_out(self._app(False))
        self.assertEqual(out["phone"], "254700000001")
        self.assertEqual(out["wazi_cv"], "https://cv")


class ContactScrubTests(SimpleTestCase):
    """Phone numbers, emails and chat links typed into job talks are hidden (employees/job_talk.py)."""

    def setUp(self):
        from employees import job_talk

        self.talk = job_talk

    def test_kenyan_phones_hidden(self):
        for t in ["call 0712 345 678", "call 0712345678", "call +254712345678", "call 254 712-345-678", "call 0110.123.456", "07 12 34 56 78 now"]:
            out, hit = self.talk.scrub(t)
            self.assertTrue(hit, t)
            self.assertIn(self.talk.HIDDEN, out, t)
            self.assertNotRegex(out, r"\d{3}\D?\d{3}", t)

    def test_emails_and_chat_links_hidden(self):
        for t in ["mail asha@gmail.com", "asha (at) gmail (dot) com", "whatsapp wa.me/254712345678", "t.me/asha", "https://instagram.com/asha"]:
            out, hit = self.talk.scrub(t)
            self.assertTrue(hit, t)
            self.assertIn(self.talk.HIDDEN, out, t)

    def test_plain_text_and_money_untouched(self):
        for t in ["Pay is KES 35,000 a month", "Come at 10:00 on 2026-12-20", "We need 2 cashiers with 3 years experience"]:
            out, hit = self.talk.scrub(t)
            self.assertFalse(hit, t)
            self.assertEqual(out, t)

    def test_video_links_only_where_allowed(self):
        t = "Interview on https://meet.google.com/abc-defg-hij"
        self.assertTrue(self.talk.scrub(t)[1])
        self.assertEqual(self.talk.scrub(t, allow_links=True), (t, False))
        self.assertTrue(self.talk.scrub("https://wa.me/254712345678", allow_links=True)[1])  # chat links never pass

    def test_who_can_write(self):
        app = SimpleNamespace(status="REJECTED")
        self.assertFalse(self.talk._can_write(app, "APPLICANT"))
        self.assertTrue(self.talk._can_write(app, "EMPLOYER"))
        app.status = "WITHDRAWN"
        self.assertFalse(self.talk._can_write(app, "EMPLOYER"))
        app.status = "INTERVIEW"
        self.assertTrue(self.talk._can_write(app, "APPLICANT"))

    def test_seeker_sees_advert_text_without_contacts(self):
        self.assertEqual(jobs._seeker_text("Apply by calling 0712 345 678"), f"Apply by calling {self.talk.HIDDEN}")


class OpenCvBeforeInterviewTests(SimpleTestCase):
    """No interview, offer or hire without opening (paying for) the CV: no hiring around the tokens."""

    def _run(self, status, unlocked):
        from contextlib import nullcontext

        app = CvLockTests()._app(unlocked, "SHORTLISTED")
        qs = mock.MagicMock()
        qs.select_for_update.return_value.select_related.return_value.filter.return_value.first.return_value = app
        with mock.patch.object(jobs, "_employer_entity", return_value=app.advert.entity), \
                mock.patch.object(jobs.transaction, "atomic", return_value=nullcontext()), \
                mock.patch.object(jobs.JobApplications, "objects", qs), \
                mock.patch.object(jobs, "cv_cost", return_value=Decimal("20")):
            return jobs.update_application(SimpleNamespace(id="boss"), {"application_id": "p1", "status": status, "interview_at": "2026-12-20T10:00:00Z"})

    def test_contact_stages_need_the_cv_open(self):
        for status in ("INTERVIEW", "OFFERED"):
            with self.assertRaises(jobs.JobError) as e:
                self._run(status, unlocked=False)
            self.assertEqual(e.exception.message, "Open the CV first")
