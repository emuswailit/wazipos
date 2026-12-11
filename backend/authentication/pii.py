"""
authentication/pii.py — people's personal details encrypted at rest, project-wide.

Names, phone numbers and emails of people (users, customers on orders, guests, passengers,
payers, members, applicants…) are stored encrypted (encrypted_model_fields, Fernet; key
FIELD_ENCRYPTION_KEY, several keys = rotation, the first one encrypts). Models read them back
decrypted, so serializers and API responses carry the plain values as before.

Declaring one: use the field classes below in place of CharField / EmailField and add its
companion column, which holds a keyed hash (HMAC-SHA256, key PII_HASH_KEY) for lookups:
    phone = EncryptedPhoneField(max_length=20, …)        phone_hash  (2547XXXXXXXX normalised)
    email = EncryptedEmailField(…) / EncryptedEmailTextField   email_hash (lower-cased)
    first_name = EncryptedNameField(…)                   first_name_tokens (one hash per word)
        (Users keeps one shared `name_tokens` for all its names)
    hash:   models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    tokens: models.TextField(blank=True, default="", editable=False)

Every query in the project is translated (install(), from AuthenticationConfig.ready()):
filter / exclude / get on these fields, on the model itself or through relations
(order__customer_phone, user__email…), with exact / iexact / in / (i)contains / (i)startswith,
become companion lookups. Saves, update(), bulk_create() and bulk_update() keep the companions
in step, and ModelSerializers with fields="__all__" leave them out.

What no longer works: part of a phone or email (the whole value matches), part of a name word
(whole words match), and sorting or grouping by these fields in the database (sort in Python).

Rows saved before encryption stay plain in the database (the field reads them as they are)
until `manage.py encrypt_pii` converts them; until then every translated lookup also matches
such rows by their plain value, so nothing breaks in between.
"""

import hashlib
import hmac
import re

from django.conf import settings
from django.core.exceptions import FieldDoesNotExist
from django.db import models
from django.db.models import Q
from encrypted_model_fields.fields import EncryptedCharField, EncryptedEmailField, EncryptedMixin

FERNET_PREFIX = "gAAAAA"  # every Fernet token starts like this


# ---------- field classes ----------

class EncryptedPhoneField(EncryptedCharField):
    pii_kind = "phone"


class EncryptedNameField(EncryptedCharField):
    pii_kind = "name"


class EncryptedEmailTextField(EncryptedCharField):
    """An email kept in a CharField (no email validation)."""
    pii_kind = "email"


def field_kind(field):
    if not isinstance(field, EncryptedMixin):
        return None
    kind = getattr(field, "pii_kind", None)
    if kind:
        return kind
    return "email" if isinstance(field, EncryptedEmailField) else None


# ---------- keys and normalising ----------

_KEY = None


def _key() -> bytes:
    global _KEY
    if _KEY is None:
        _KEY = str(settings.PII_HASH_KEY).encode("utf-8")  # backend/.env, required (settings)
    return _KEY


def _digest(kind: str, value: str) -> str:
    return hmac.new(_key(), f"{kind}:{value}".encode("utf-8"), hashlib.sha256).hexdigest()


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


_HASHERS = {"email": email_hash, "phone": phone_hash}


# ---------- which fields, which companions ----------

_SPECS = {}


def pii_spec(model) -> dict:
    """{field name: (kind, companion column)} for the model's encrypted personal fields."""
    spec = _SPECS.get(model)
    if spec is None:
        spec = {}
        for f in model._meta.concrete_fields:
            kind = field_kind(f)
            if not kind:
                continue
            names = [f"{f.name}_hash"] if kind in _HASHERS else [f"{f.name}_tokens", "name_tokens"]
            for comp in names:
                try:
                    model._meta.get_field(comp)
                except FieldDoesNotExist:
                    continue
                spec[f.name] = (kind, comp)
                break
        _SPECS[model] = spec
    return spec


def companion_names(model) -> set:
    return {comp for _, comp in pii_spec(model).values()}


def _groups(spec) -> dict:
    """{companion: [field names]} (several names can share one token column)."""
    out = {}
    for name, (_, comp) in spec.items():
        out.setdefault(comp, []).append(name)
    return out


def companion_values(obj, spec=None) -> dict:
    """The companion values for obj's current field values (deferred fields skipped)."""
    spec = spec if spec is not None else pii_spec(type(obj))
    deferred = obj.get_deferred_fields()
    out = {}
    for comp, names in _groups(spec).items():
        if any(n in deferred for n in names):
            continue
        kind = spec[names[0]][0]
        if kind in _HASHERS:
            out[comp] = _HASHERS[kind](getattr(obj, names[0]))
        else:
            out[comp] = name_tokens(*[getattr(obj, n) for n in names])
    return out


def fill_pii(obj) -> list:
    """Set obj's companion columns from its values; returns the ones that changed."""
    changed = []
    for comp, value in companion_values(obj).items():
        if getattr(obj, comp) != value:
            setattr(obj, comp, value)
            changed.append(comp)
    return changed


# ---------- translating lookups ----------

class PiiQ(Q):
    """A Q already translated: never translated again."""


_OPS = {"exact", "iexact", "in", "contains", "icontains", "startswith", "istartswith"}
_PII_NAMES = set()  # every encrypted field name in the project (filled by install())
_RESOLVED = {}


def _resolve(model, key):
    """(path, field, kind, companion, op) when `key` ends on an encrypted field, else None."""
    ck = (model, key)
    if ck in _RESOLVED:
        return _RESOLVED[ck]
    result = None
    parts = key.split("__")
    m = model
    for i, part in enumerate(parts):
        try:
            f = m._meta.get_field(part)
        except FieldDoesNotExist:
            break
        spec = pii_spec(m)
        if part in spec:
            rest = parts[i + 1:]
            op = rest[0] if rest else "exact"
            if len(rest) <= 1 and op in _OPS:
                kind, comp = spec[part]
                result = ("__".join(parts[:i]), part, kind, comp, op)
            break
        if not getattr(f, "is_relation", False) or not isinstance(getattr(f, "related_model", None), type):
            break
        m = f.related_model
    _RESOLVED[ck] = result
    return result


def _is_plain(v) -> bool:
    return isinstance(v, (str, int)) and not isinstance(v, bool)


def _empty_q(p, field, comp) -> Q:
    """Rows whose value is empty: no companion, and the column is null, '' or an encrypted ''."""
    return PiiQ(**{f"{p}{comp}__isnull": True}) & (
        PiiQ(**{f"{p}{field}__isnull": True}) | PiiQ(**{f"{p}{field}": ""})
        | PiiQ(**{f"{p}{field}__startswith": FERNET_PREFIX})
    )


def lookup_q(path, field, kind, comp, value, op="exact") -> Q:
    """The companion lookup for `path__field__op=value`, plus the plain value for rows not
    yet converted."""
    p = f"{path}__" if path else ""
    values = list(value) if op == "in" else [value]
    filled = [v for v in values if str(v).strip()]
    q = PiiQ(pk__in=[])
    if len(filled) < len(values):
        q = q | _empty_q(p, field, comp)
    if not filled:
        return q
    if kind in _HASHERS:
        hashes = sorted({h for h in (_HASHERS[kind](v) for v in filled) if h})
        if hashes:
            q = q | PiiQ(**{f"{p}{comp}__in": hashes})
        plain_op = "in" if op == "in" else ("iexact" if op in ("exact", "iexact") else op)
        plain = filled if op == "in" else filled[0]
        return q | PiiQ(**{f"{p}{comp}__isnull": True, f"{p}{field}__{plain_op}": plain})
    plain_op = "icontains" if op in ("contains", "icontains", "startswith", "istartswith") else "iexact"
    for v in filled:
        words = name_words(v)
        if not words:
            continue
        wq = PiiQ()
        for w in words:
            wq = wq & PiiQ(**{f"{p}{comp}__contains": f" {word_token(w)} "})
        q = q | wq | PiiQ(**{f"{p}{comp}": "", f"{p}{field}__{plain_op}": v})
    return q


def _translate_pair(model, key, value):
    if not _PII_NAMES or not (_PII_NAMES & set(key.split("__"))):
        return (key, value)
    r = _resolve(model, key)
    if r is None:
        return (key, value)
    path, field, kind, comp, op = r
    if op == "in":
        if not isinstance(value, (list, tuple, set, frozenset)) or not all(_is_plain(v) for v in value):
            return (key, value)
    elif not _is_plain(value):
        return (key, value)  # None, F(), subqueries…: left as they are
    return lookup_q(path, field, kind, comp, value, op)


def _translate_q(model, q: Q) -> Q:
    if isinstance(q, PiiQ):
        return q
    out = Q()
    out.connector = q.connector
    out.negated = q.negated
    out.children = [
        _translate_q(model, c) if isinstance(c, Q) else _translate_pair(model, c[0], c[1])
        for c in q.children
    ]
    return out


def translate_for(model, args, kwargs):
    """Rewrite the encrypted-field lookups in filter()/exclude() arguments on `model`."""
    if not _PII_NAMES:
        return args, kwargs
    new_args = [(_translate_q(model, a) if isinstance(a, Q) else a) for a in args]
    new_kwargs = {}
    for k, v in kwargs.items():
        t = _translate_pair(model, k, v)
        if isinstance(t, Q):
            new_args.append(t)
        else:
            new_kwargs[k] = v
    return new_args, new_kwargs


# ---------- installing (AuthenticationConfig.ready) ----------

_ORIG = {}


def raw_update(queryset, **kwargs):
    """QuerySet.update without the companion bookkeeping (encrypt_pii uses it)."""
    return _ORIG["update"](queryset, **kwargs)


def install():
    if _ORIG:
        return
    from django.apps import apps
    from django.db.models.query import QuerySet

    for model in apps.get_models():
        _PII_NAMES.update(pii_spec(model))

    _ORIG["filter"] = QuerySet._filter_or_exclude_inplace
    _ORIG["update"] = QuerySet.update
    _ORIG["bulk_create"] = QuerySet.bulk_create
    _ORIG["bulk_update"] = QuerySet.bulk_update
    _ORIG["save"] = models.Model.save

    def _filter_or_exclude_inplace(self, negate, args, kwargs):
        args, kwargs = translate_for(self.model, args, kwargs)
        return _ORIG["filter"](self, negate, args, kwargs)

    def update(self, **kwargs):
        spec = pii_spec(self.model)
        touched = [f for f in kwargs if f in spec and not hasattr(kwargs[f], "resolve_expression")]
        if not touched:
            return _ORIG["update"](self, **kwargs)
        groups = _groups(spec)
        rowwise = False
        for f in touched:
            kind, comp = spec[f]
            if kind in _HASHERS:
                kwargs[comp] = _HASHERS[kind](kwargs[f])
            elif all(n in kwargs for n in groups[comp]):
                kwargs[comp] = name_tokens(*[kwargs[n] for n in groups[comp]])
            else:
                rowwise = True  # shared token column: the row's other names are needed
        if not rowwise:
            return _ORIG["update"](self, **kwargs)
        n = 0
        for obj in self:
            for k in touched:
                setattr(obj, k, kwargs[k])
            n += _ORIG["update"](self.model._base_manager.filter(pk=obj.pk), **{**kwargs, **companion_values(obj, spec)})
        return n

    def bulk_create(self, objs, *args, **kwargs):
        objs = list(objs)
        if pii_spec(self.model):
            for o in objs:
                fill_pii(o)
        return _ORIG["bulk_create"](self, objs, *args, **kwargs)

    def bulk_update(self, objs, fields, *args, **kwargs):
        spec = pii_spec(self.model)
        objs = list(objs)
        if spec and any(f in spec for f in fields):
            for o in objs:
                fill_pii(o)
            fields = list(fields) + sorted({spec[f][1] for f in fields if f in spec} - set(fields))
        return _ORIG["bulk_update"](self, objs, fields, *args, **kwargs)

    def save(self, *args, **kwargs):
        spec = pii_spec(type(self))
        if spec:
            fill_pii(self)
            uf = kwargs.get("update_fields")
            if uf is not None:
                uf = set(uf)
                kwargs["update_fields"] = uf | {spec[f][1] for f in uf if f in spec}
        return _ORIG["save"](self, *args, **kwargs)

    QuerySet._filter_or_exclude_inplace = _filter_or_exclude_inplace
    QuerySet.update = update
    QuerySet.bulk_create = bulk_create
    QuerySet.bulk_update = bulk_update
    models.Model.save = save

    # API: companion columns never go out with fields="__all__".
    try:
        from rest_framework import serializers
    except ImportError:
        return
    orig_names = serializers.ModelSerializer.get_default_field_names

    def get_default_field_names(self, declared_fields, model_info):
        names = orig_names(self, declared_fields, model_info)
        hidden = companion_names(self.Meta.model)
        return [n for n in names if n not in hidden] if hidden else names

    serializers.ModelSerializer.get_default_field_names = get_default_field_names


# ---------- Users helpers (phase 1 names kept) ----------

PII_FIELDS = ("email", "phone", "first_name", "middle_name", "last_name")


def fill_hashes(user) -> list:
    return fill_pii(user)


class PiiUserQuerySet(models.QuerySet):
    """Users queries (translation is project-wide now: see install())."""


def pii_q(q: Q, *paths) -> Q:
    """Kept for older call sites: lookups through relations are translated everywhere now."""
    return q


def users_sorted_by_name(users):
    """Sort users by first then last name (the database can't sort encrypted names)."""
    return sorted(users, key=lambda u: (str(u.first_name or "").lower(), str(u.last_name or "").lower()))


def sorted_by(rows, *fields):
    """Sort model rows in Python by (decrypted) fields: sorted_by(qs, "last_name", "first_name")."""
    return sorted(rows, key=lambda r: tuple(str(getattr(r, f, "") or "").lower() for f in fields))


class PiiAdminSearchMixin:
    """Kept for older admins: admin searches are translated project-wide now."""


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

    masked_fields = ("masked_first_name", "masked_middle_name", "masked_last_name", "masked_phone", "masked_email")

    def get_exclude(self, request, obj=None):
        return tuple(super().get_exclude(request, obj) or ()) + PII_FIELDS

    def get_readonly_fields(self, request, obj=None):
        return tuple(super().get_readonly_fields(request, obj) or ()) + self.masked_fields

    def masked_first_name(self, obj):
        return mask_text(obj.first_name)
    masked_first_name.short_description = "First name"

    def masked_middle_name(self, obj):
        return mask_text(obj.middle_name)
    masked_middle_name.short_description = "Middle name"

    def masked_last_name(self, obj):
        return mask_text(obj.last_name)
    masked_last_name.short_description = "Last name"

    def masked_phone(self, obj):
        return mask_phone(obj.phone)
    masked_phone.short_description = "Phone"

    def masked_email(self, obj):
        return mask_email(obj.email)
    masked_email.short_description = "Email"
