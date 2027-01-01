# authentication/tests.py — identity, personal data and account safety rules.
#
#   python manage.py test authentication
#
# Logic tests (SimpleTestCase): no database, no IPRS. What they cover:
#   pii.py             phone / email normalising, lookup hashes, name tokens, masks shown to admins
#   system_settings    validation of every kind of setting the super admin changes (numbers, tiers, bands)
#   utils/iprs.py      reading IPRS replies (names, gender, date of birth); without IPRS: test_id_documents.py
#   utils/sessions.py  one device at a time: why a signed-out device was signed out, report links

from datetime import date, timedelta
from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase
from django.utils import timezone

from authentication import pii
from authentication import system_settings as ss
from authentication.utils import iprs
from authentication.utils import sessions


class PhoneNormaliseTests(SimpleTestCase):
    def test_every_usual_kenyan_form_is_the_same_number(self):
        for raw in ("0712345678", "+254712345678", "254712345678", "712345678", "0712 345 678", "(0712) 345-678"):
            self.assertEqual(pii.normalize_phone(raw), "254712345678", raw)

    def test_01_numbers(self):
        self.assertEqual(pii.normalize_phone("0110123456"), "254110123456")
        self.assertEqual(pii.normalize_phone("110123456"), "254110123456")

    def test_codes_and_text_kept_upper_cased(self):
        self.assertEqual(pii.normalize_phone(" tes00007 "), "TES00007")
        self.assertEqual(pii.normalize_phone(None), "")


class PiiHashTests(SimpleTestCase):
    def test_same_number_same_hash_whatever_the_form(self):
        self.assertEqual(pii.phone_hash("0712345678"), pii.phone_hash("+254 712 345 678"))
        self.assertNotEqual(pii.phone_hash("0712345678"), pii.phone_hash("0712345679"))

    def test_email_hash_ignores_case_and_spaces(self):
        self.assertEqual(pii.email_hash(" Jane@Example.com "), pii.email_hash("jane@example.com"))

    def test_empty_values_have_no_hash(self):
        self.assertIsNone(pii.phone_hash(""))
        self.assertIsNone(pii.email_hash(None))

    def test_phone_and_email_hashes_never_collide(self):
        # the kind is part of what is hashed
        self.assertNotEqual(pii._digest("phone", "x"), pii._digest("email", "x"))

    def test_hash_is_not_the_number(self):
        h = pii.phone_hash("0712345678")
        self.assertNotIn("712345678", h)
        self.assertEqual(len(h), 64)


class NameTokenTests(SimpleTestCase):
    def test_words_split_on_anything_but_letters_and_digits(self):
        self.assertEqual(pii.name_words("Mary-Jane O'Neil"), ["mary", "jane", "o", "neil"])

    def test_tokens_are_whole_word_and_unique(self):
        t = pii.name_tokens("John", "john Doe")
        self.assertTrue(t.startswith(" ") and t.endswith(" "))
        self.assertEqual(len(t.split()), 2)
        self.assertIn(f" {pii.word_token('doe')} ", t)

    def test_no_names_no_tokens(self):
        self.assertEqual(pii.name_tokens("", None), "")


class MaskTests(SimpleTestCase):
    def test_email(self):
        self.assertEqual(pii.mask_email("jane@example.com"), "j***@example.com")

    def test_phone(self):
        self.assertEqual(pii.mask_phone("0712345678"), "0712****78")

    def test_text(self):
        self.assertEqual(pii.mask_text("Jane Wanjiru"), "J*** W******")
        self.assertEqual(pii.mask_text("Al"), "A**")


class SettingValidationTests(SimpleTestCase):
    def test_numbers_within_limits(self):
        self.assertEqual(ss._clean("network.payout_cycle_days", "14"), 14)
        self.assertEqual(ss._clean("network.wht_pct", "5.5"), 5.5)

    def test_out_of_range_refused(self):
        with self.assertRaises(ss.SettingError):
            ss._clean("network.payout_cycle_days", "0")
        with self.assertRaises(ss.SettingError):
            ss._clean("network.wht_pct", "31")

    def test_whole_numbers_where_needed(self):
        with self.assertRaises(ss.SettingError):
            ss._clean("network.payout_cycle_days", "7.5")
        with self.assertRaises(ss.SettingError):
            ss._clean("network.payout_cycle_days", "seven")

    def test_tiers_must_go_up(self):
        ok = ss._clean("network.tiers", [{"name": "Bronze", "min_active": 5, "bonus_pct": 1}, {"name": "Gold", "min_active": 20, "bonus_pct": 3}])
        self.assertEqual([t["min_active"] for t in ok], [5, 20])
        with self.assertRaises(ss.SettingError):
            ss._clean("network.tiers", [{"name": "A", "min_active": 20, "bonus_pct": 1}, {"name": "B", "min_active": 10, "bonus_pct": 2}])
        with self.assertRaises(ss.SettingError):
            ss._clean("network.tiers", [{"name": "A", "min_active": 5, "bonus_pct": 60}])
        with self.assertRaises(ss.SettingError):
            ss._clean("network.tiers", [])

    def test_bands_last_one_open_ended(self):
        ok = ss._clean("stocktake.bands", [{"max_skus": 300, "tokens": 3000}, {"max_skus": "", "tokens": 9000}])
        self.assertIsNone(ok[-1]["max_skus"])
        with self.assertRaises(ss.SettingError):
            ss._clean("stocktake.bands", [{"max_skus": 300, "tokens": 3000}, {"max_skus": 200, "tokens": 9000}])
        with self.assertRaises(ss.SettingError):
            ss._clean("stocktake.bands", [{"max_skus": 300, "tokens": 3000}])
        with self.assertRaises(ss.SettingError):
            ss._clean("stocktake.bands", [{"max_skus": None, "tokens": 0}])

    def test_every_default_passes_its_own_validation(self):
        for key, spec in ss.REGISTRY.items():
            if spec[0] == "date":  # no date = off
                self.assertIsNone(ss._clean(key, spec[1]), key)
                continue
            self.assertIsNotNone(ss._clean(key, spec[1]), key)

    def test_get_falls_back_to_the_default(self):
        with mock.patch.object(ss, "_model", side_effect=Exception("no table")):
            self.assertEqual(ss.get("network.payout_cycle_days"), ss.REGISTRY["network.payout_cycle_days"][1])
        with self.assertRaises(KeyError):
            ss.get("no.such.setting")


class IprsReplyTests(SimpleTestCase):
    def test_names_read_from_any_known_shape(self):
        rec = iprs._normalise({"data": {"IDNumber": "12345678", "First_Name": "JANE", "Other_Name": "W", "Surname": "DOE", "Gender": "F",
                                        "Date_of_Birth": "1990-05-17T00:00:00"}})
        self.assertEqual((rec["id_number"], rec["first_name"], rec["middle_name"], rec["last_name"]), ("12345678", "JANE", "W", "DOE"))

    def test_no_names_no_record(self):
        self.assertIsNone(iprs._normalise({"data": {"idNumber": "1"}}))
        self.assertIsNone(iprs._normalise("error"))

    def test_gender(self):
        self.assertEqual([iprs._gender(g) for g in ("M", "female", "x", "")], ["Male", "Female", "Other", None])

    def test_date_of_birth_formats(self):
        self.assertEqual(iprs._dob("1990-05-17"), date(1990, 5, 17))
        self.assertEqual(iprs._dob("17/05/1990"), date(1990, 5, 17))
        self.assertEqual(iprs._dob("17-05-1990"), date(1990, 5, 17))
        self.assertEqual(iprs._dob("05-04-1990"), date(1990, 4, 5))  # day first
        self.assertEqual(iprs._dob("1990-05-17T00:00:00"), date(1990, 5, 17))
        self.assertIsNone(iprs._dob("31-02-1990"))
        self.assertIsNone(iprs._dob("1990-13-40"))
        self.assertIsNone(iprs._dob(None))

    def test_title_case_names(self):
        self.assertEqual(iprs._title("JANE  wanjiru"), "Jane Wanjiru")

    def test_name_tokens_for_matching(self):
        self.assertEqual(iprs._tokens("Mary-Jane", "O'Neil K"), {"mary", "jane", "neil"})

    def test_accepted_documents(self):
        self.assertEqual(iprs.accepted_id_types(), ("NationalId",) if not iprs.PASSPORTS_ACCEPTED else ("NationalId", "Passport"))

    def test_verified_flag_is_a_string(self):
        self.assertTrue(iprs.is_verified(SimpleNamespace(iprs_verified="true")))
        self.assertFalse(iprs.is_verified(SimpleNamespace(iprs_verified="false")))
        self.assertFalse(iprs.is_verified(SimpleNamespace()))


class OneDeviceTests(SimpleTestCase):
    """sessions.check(): every request; a device signed out elsewhere is told why."""

    def _check(self, row, sid="sid-1"):
        model = sessions._model()
        qs = mock.MagicMock()
        qs.values.return_value.first.return_value = row
        with mock.patch.object(model, "objects") as objects:
            objects.filter.return_value = qs
            return sessions.check(sid, "user-1")

    def test_active_and_recently_seen(self):
        self.assertIsNone(self._check({"ended_at": None, "end_reason": "", "last_seen_at": timezone.now()}))

    def test_no_session_id(self):
        self.assertIn("expired", sessions.check("", "user-1"))

    def test_unknown_session(self):
        self.assertIn("expired", self._check(None))

    def test_replaced_by_a_newer_sign_in(self):
        R = sessions._model().EndReason
        msg = self._check({"ended_at": timezone.now(), "end_reason": R.REPLACED, "last_seen_at": None})
        self.assertIn("another device", msg)

    def test_reported_sign_in(self):
        R = sessions._model().EndReason
        self.assertIn("reported", self._check({"ended_at": timezone.now(), "end_reason": R.REPORTED, "last_seen_at": None}))

    def test_report_link_round_trip_and_forgery(self):
        user, session = SimpleNamespace(pk="u1"), SimpleNamespace(pk="s1")
        link = sessions.report_link(user, session)
        payload, err = sessions.read_report(link.split("t=", 1)[1])
        self.assertIsNone(err)
        self.assertEqual(payload, {"u": "u1", "s": "s1"})
        self.assertEqual(sessions.read_report("forged")[1], "This link is not valid.")

    def test_ago_wording(self):
        now = timezone.now()
        self.assertEqual(sessions._ago(now - timedelta(seconds=30), now), "just now")
        self.assertEqual(sessions._ago(now - timedelta(minutes=5), now), "5 min ago")
        self.assertEqual(sessions._ago(now - timedelta(hours=3), now), "3 h ago")
        self.assertEqual(sessions._ago(None, now), "")
