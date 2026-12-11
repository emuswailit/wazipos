"""
authentication/pii.py — personal details on Users encrypted at rest.

first_name, last_name, phone and email are stored encrypted (encrypted_model_fields, Fernet;
key FIELD_ENCRYPTION_KEY, several keys = rotation, the first one encrypts). The model returns
them decrypted, so serializers and API responses carry the plain values as before.

Encrypted values can't be compared in the database (every encryption differs), so each one has
a keyed hash next to it (HMAC-SHA256, key PII_HASH_KEY), taken from the normalised value:
    email_hash   lower-cased email (unique: one account per email)
    phone_hash   phone as 2547XXXXXXXX, so 07…, +254…, 254… all match
    name_tokens  one short hash per word of the first and last name, " t1 t2 "
Users.objects translates lookups by itself (PiiUserQuerySet): filter(email=…), get(phone=…),
Q(phone__in=…), admin and DRF searches (icontains) all become hash lookups, so callers keep
writing what they always did. What can no longer work: part of an email or phone (search finds
the whole value only), part of a name word (whole words match), and sorting by name in the
database (sort in Python: users_sorted_by_name).

Lookups that go through another model (Wallet.objects.filter(user__phone=…)) are not seen by
Users.objects: build them with user_q("user", "phone", value).

Rows saved before encryption are still plain in the database (the field reads them as they are)
until `manage.py encrypt_user_pii` converts them; until then every translated lookup also
matches such rows by their plain value, so nothing breaks in between.
"""

import hashlib
import hmac
import re

from django.conf import settings
from django.db import models
from django.db.models import Q

PII_FIELDS = ("email", "phone", "first_name", "last_name")
NAME_FIELDS = ("first_name", "last_name")

_KEY = None


def _key() -> bytes:
    global _KEY
    if _KEY is None:
        _KEY = str(settings.PII_HASH_KEY).encode("utf-8")  # backend/.env, required (settings)
    return _KEY


def _digest(kind: str, value: str) -> str:
    return hmac.new(_key(), f"{kind}:{value}".encode("utf-8"), hashlib.sha256).hexdigest()


# ---------- normalising ----------

def normalize_email(value) -> str:
    return str(value or "").strip().lower()


def normalize_phone(value) -> str:
    """2547XXXXXXXX for Kenyan numbers in any usual form; other values (system users have
    their business code as phone) as they are, trimmed and upper-cased."""
    raw = str(value or "").strip()
    digits = re.sub(r"\D", "", raw)
    if len(digits) >= 9 and re.fullmatch(r"[+\d\s()-]+", raw):
        if digits.startswith("254"):
            return digits
        if digits.startswith("0") and len(digits) == 10:
            return "254" + digits[1:]
        if len(digits) == 9 and digits[0] in "17":
            return "254" + digits
        return digits
    return raw.upper()


def name_words(value) -> list:
    return [w for w in re.split(r"[^0-9a-z]+", str(value or "").lower()) if w]


# ---------- hashes ----------

def email_hash(value):
    v = normalize_email(value)
    return _digest("email", v) if v else None


def phone_hash(value):
    v = normalize_phone(value)
    return _digest("phone", v) if v else None


def word_token(word: str) -> str:
    return _digest("name", word)[:16]


def name_tokens(*names) -> str:
    """ ' t1 t2 ' (spaces around each token so a contains-lookup matches whole tokens only)."""
    tokens = []
    for n in names:
        for w in name_words(n):
            t = word_token(w)
            if t not in tokens:
                tokens.append(t)
    return f" {' '.join(tokens)} " if tokens else ""


# ---------- lookups ----------

_LOOKUP = re.compile(r"^(?:(?P<path>.+)__)?(?P<field>email|phone|first_name|last_name)(?:__(?P<op>exact|iexact|in|contains|icontains|startswith|istartswith))?$")


def user_q(path: str, field: str, value, op: str = "exact") -> Q:
    """
    A Q for a Users field through `path` ('' on Users itself, 'user', 'entity__owner'…):
    the hash lookup, plus the plain value for rows not yet encrypted.
    """
    p = f"{path}__" if path else ""
    if field in ("email", "phone"):
        hasher = email_hash if field == "email" else phone_hash
        values = list(value) if op == "in" else [value]
        hashes = sorted({h for h in (hasher(v) for v in values) if h})
        if not hashes:
            return Q(pk__in=[])
        plain_op = "in" if op == "in" else ("iexact" if op in ("exact", "iexact") else op)
        plain_value = values if op == "in" else value
        return Q(**{f"{p}{field}_hash__in": hashes}) | Q(**{f"{p}{field}_hash__isnull": True, f"{p}{field}__{plain_op}": plain_value})
    # Names: every word typed must be a word of the first or last name.
    if op == "in":
        out = Q(pk__in=[])
        for v in value:
            out |= user_q(path, field, v, "iexact")
        return out
    words = name_words(value)
    if not words:
        return Q()
    q = Q()
    for w in words:
        q &= Q(**{f"{p}name_tokens__contains": f" {word_token(w)} "})
    plain_op = "icontains" if op in ("contains", "icontains", "startswith", "istartswith") else "iexact"
    return q | Q(**{f"{p}name_tokens": "", f"{p}{field}__{plain_op}": value})


def _translate_q(q: Q, prefix_ok) -> Q:
    out = Q()
    out.connector = q.connector
    out.negated = q.negated
    children = []
    for child in q.children:
        if isinstance(child, Q):
            children.append(_translate_q(child, prefix_ok))
        else:
            children.append(_translate_pair(child[0], child[1], prefix_ok))
    out.children = children
    return out


def _translate_pair(key, value, prefix_ok):
    m = _LOOKUP.match(key)
    if not m or value is None or not prefix_ok(m.group("path") or ""):
        return (key, value)
    return user_q(m.group("path") or "", m.group("field"), value, m.group("op") or "exact")


def pii_q(q: Q, *paths) -> Q:
    """Translate the Users PII lookups inside q that go through one of `paths`:
    Wallet.objects.filter(pii_q(Q(user__phone=p) | Q(user__email__icontains=t), "user"))."""
    allowed = set(paths)
    return _translate_q(q, lambda path: path in allowed)


def translate(args, kwargs, prefix_ok=lambda path: path == ""):
    """Rewrite PII lookups in filter()/exclude() arguments (Users itself by default)."""
    new_args = [(_translate_q(a, prefix_ok) if isinstance(a, Q) else a) for a in args]
    new_kwargs = {}
    for k, v in kwargs.items():
        t = _translate_pair(k, v, prefix_ok)
        if isinstance(t, Q):
            new_args.append(t)
        else:
            new_kwargs[k] = v
    return new_args, new_kwargs


def fill_hashes(user) -> list:
    """Set the hash fields from the plain values; returns the fields that changed."""
    changed = []
    for field, value in (
        ("email_hash", email_hash(user.email)),
        ("phone_hash", phone_hash(user.phone)),
        ("name_tokens", name_tokens(user.first_name, user.last_name)),
    ):
        if getattr(user, field) != value:
            setattr(user, field, value)
            changed.append(field)
    return changed


class PiiUserQuerySet(models.QuerySet):
    """Users queries: lookups on the encrypted fields become hash lookups (see module doc)."""

    def _filter_or_exclude_inplace(self, negate, args, kwargs):
        args, kwargs = translate(args, kwargs)
        super()._filter_or_exclude_inplace(negate, args, kwargs)

    def update(self, **kwargs):
        # update() skips save(): keep the hashes in step.
        if any(f in kwargs for f in PII_FIELDS):
            if any(f in kwargs for f in NAME_FIELDS):
                n = 0
                for user in self:
                    for k, v in kwargs.items():
                        setattr(user, k, v)
                    user.save()
                    n += 1
                return n
            if "email" in kwargs:
                kwargs["email_hash"] = email_hash(kwargs["email"])
            if "phone" in kwargs:
                kwargs["phone_hash"] = phone_hash(kwargs["phone"])
        return super().update(**kwargs)

    def bulk_create(self, objs, *args, **kwargs):
        objs = list(objs)
        for o in objs:
            fill_hashes(o)
        return super().bulk_create(objs, *args, **kwargs)


def users_sorted_by_name(users):
    """Sort users by first then last name (the database can't sort encrypted names)."""
    return sorted(users, key=lambda u: (str(u.first_name or "").lower(), str(u.last_name or "").lower()))


class PiiAdminSearchMixin:
    """For ModelAdmins whose search_fields reach Users PII through a relation ("user__email",
    "entity__owner__phone"): also match the whole search term by hash. Put it first:
    class WalletsAdmin(PiiAdminSearchMixin, admin.ModelAdmin)."""

    def get_search_results(self, request, queryset, search_term):
        qs, may_have_duplicates = super().get_search_results(request, queryset, search_term)
        term = str(search_term or "").strip()
        if not term:
            return qs, may_have_duplicates
        extra = None
        for name in self.get_search_fields(request):
            m = _LOOKUP.match(str(name).lstrip("^=@"))
            if m and m.group("path") and not m.group("op"):
                q = user_q(m.group("path"), m.group("field"), term, "icontains")
                extra = q if extra is None else extra | q
        if extra is None:
            return qs, may_have_duplicates
        return qs | queryset.filter(extra), True


# ---------- masking (Django admin shows these instead of the decrypted values) ----------

def mask_email(value) -> str:
    v = str(value or "").strip()
    if "@" not in v:
        return mask_text(v)
    local, domain = v.split("@", 1)
    return f"{local[:1]}***@{domain}"


def mask_phone(value) -> str:
    v = str(value or "").strip()
    digits = re.sub(r"\D", "", v)
    if len(digits) < 7:
        return mask_text(v)
    return f"{v[:4]}****{v[-2:]}"


def mask_text(value) -> str:
    """Each word: first letter, then stars."""
    words = str(value or "").split()
    return " ".join(w[:1] + "*" * min(max(len(w) - 1, 2), 6) for w in words)


def in_admin() -> bool:
    """True while serving a Django admin page (users are then shown masked)."""
    from core.current_request import get_current_request

    request = get_current_request()
    return bool(request is not None and str(getattr(request, "path", "")).startswith("/admin/"))


class MaskedUserAdminMixin:
    """UsersAdmin: names, phone and email shown masked, read-only, in the list and the form."""

    masked_fields = ("masked_first_name", "masked_last_name", "masked_phone", "masked_email")

    def get_exclude(self, request, obj=None):
        return tuple(super().get_exclude(request, obj) or ()) + PII_FIELDS

    def get_readonly_fields(self, request, obj=None):
        return tuple(super().get_readonly_fields(request, obj) or ()) + self.masked_fields

    def masked_first_name(self, obj):
        return mask_text(obj.first_name)
    masked_first_name.short_description = "First name"

    def masked_last_name(self, obj):
        return mask_text(obj.last_name)
    masked_last_name.short_description = "Last name"

    def masked_phone(self, obj):
        return mask_phone(obj.phone)
    masked_phone.short_description = "Phone"

    def masked_email(self, obj):
        return mask_email(obj.email)
    masked_email.short_description = "Email"
