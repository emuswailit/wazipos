# core/access.py — who may act, for which business, as what kind of business.
#
# One person can hold roles in several businesses (they own a retailer and a wholesaler,
# or work at one and own another). A role only counts for the business that issued it,
# and only while the person is working in that business (user.entity). Checking role
# names alone lets a role from business A open business B's screens (cross-entity), or a
# wholesaler role open retailer actions (cross-type).
#
# Rules applied here:
#   * a role counts only if role.entity is the user's current business;
#   * a "<Type>SuperAdmin" role counts only if <Type> is that business's entity_type
#     (roles are issued as f"{entity_type}SuperAdmin"; one left over after a type change
#     does not carry over);
#   * the "Admin" role counts only when issued by the platform business (type "Default");
#   * platform admins are WaziPOS staff: is_staff or is_superuser
#     (authentication.utils.admin_users.is_platform_admin);
#   * for now a system superuser acts as the SuperAdmin of whatever business they are
#     set to (user.entity), so they can see every layout and flow of that entity type.
#     Only that business: never one they are not set to. Mirrored in the login token's
#     roles (authentication.models Users.tokens) so the app shows the same menus.
#
# Permission classes and services should ask these helpers instead of reading
# user.roles directly. Views must still scope querysets to user.entity (or check the
# record's entity) — a passing role check says nothing about which record is asked for.

from rest_framework import exceptions

PLATFORM_ENTITY_TYPE = "Default"
PLATFORM_ROLE = "Admin"


def entity_type_of(entity) -> str:
    return str(getattr(entity, "entity_type", "") or "")


def role_fits_entity(value, entity) -> bool:
    """May a role with this value, issued by `entity`, be used there?"""
    if not value or entity is None:
        return False
    etype = entity_type_of(entity)
    if value == PLATFORM_ROLE:
        return etype == PLATFORM_ENTITY_TYPE
    if value.endswith("SuperAdmin"):
        return value == f"{etype}SuperAdmin"
    return True


def superuser_admin_value(user):
    """`<Type>SuperAdmin` for a superuser set to a business of that type, else None."""
    if not user or not getattr(user, "is_authenticated", False) or not getattr(user, "is_superuser", False):
        return None
    entity = getattr(user, "entity", None)
    etype = entity_type_of(entity)
    if entity is None or not etype or etype == PLATFORM_ENTITY_TYPE:
        return None
    return f"{etype}SuperAdmin"


def current_roles(user):
    """The user's Roles rows issued by the business they are working in now, that fit it."""
    if not user or not getattr(user, "is_authenticated", False) or not getattr(user, "entity_id", None):
        return []
    cache_key = ("_current_roles", user.entity_id)
    cached = getattr(user, "_access_cache", None)
    if cached and cached[0] == cache_key:
        return cached[1]
    entity = user.entity
    rows = [r for r in user.roles.filter(entity_id=user.entity_id) if role_fits_entity(r.value, entity)]
    user._access_cache = (cache_key, rows)
    return rows


def current_role_values(user) -> set:
    values = {r.value for r in current_roles(user) if r.value}
    acting = superuser_admin_value(user)
    if acting:
        values.add(acting)
    return values


def holds_any(user, allowed) -> bool:
    """Does the user hold any of `allowed` (role values) in their current business?"""
    return bool(current_role_values(user) & set(allowed))


def is_platform_admin(user) -> bool:
    return bool(user and getattr(user, "is_authenticated", False) and (user.is_staff or user.is_superuser))


def holds_platform_role(user) -> bool:
    """Holds the "Admin" role issued by the platform business (not a look-alike elsewhere)."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    return user.roles.filter(value=PLATFORM_ROLE, entity__entity_type=PLATFORM_ENTITY_TYPE).exists()


def is_entity_super_admin(user, entity=None) -> bool:
    """Holds `entity`'s own super admin role (default: the business they're working in)."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    entity = entity if entity is not None else getattr(user, "entity", None)
    if entity is None:
        return False
    # A superuser is the admin of the business they are set to (and only that one).
    if getattr(user, "is_superuser", False) and str(getattr(entity, "pk", "")) == str(getattr(user, "entity_id", "")) \
            and entity_type_of(entity) != PLATFORM_ENTITY_TYPE:
        return True
    return user.roles.filter(entity=entity, value=f"{entity_type_of(entity)}SuperAdmin").exists()


def can_manage_entity(user, entity) -> bool:
    """
    May the user look at / manage this business's staff and roles? Platform admins; the
    business they are working in now; one they own; or, for an agent, one they registered
    or serve (authentication.utils.agents.agent_entities).
    """
    if not user or not getattr(user, "is_authenticated", False) or entity is None:
        return False
    if is_platform_admin(user):
        return True
    entity_id = getattr(entity, "pk", entity)
    if str(entity_id) == str(getattr(user, "entity_id", "")):
        return True
    from authentication.models import Entities

    if Entities.objects.filter(pk=entity_id, owner=user).exists():
        return True
    if getattr(user, "is_agent", False):
        try:
            from authentication.models import Agents
            from authentication.utils.agents import agent_entities

            agent = Agents.objects.filter(user=user).first()
            return bool(agent) and agent_entities(agent).filter(pk=entity_id).exists()
        except Exception:
            return False
    return False


def is_current_type(user, types) -> bool:
    """Is the business the user is working in one of these entity types?"""
    entity = getattr(user, "entity", None) if user else None
    return entity is not None and entity_type_of(entity) in set(types)


def require_current_type(user, types, message="Not permitted for your business type"):
    if not is_current_type(user, types):
        raise exceptions.ValidationError(message)
