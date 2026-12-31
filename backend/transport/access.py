# transport/access.py
#
# Who may call which transport action (POST /transport/ticketing), checked before the
# action runs (views.transportAPIView):
#   OPERATOR  the business's own admins: a Sacco / TransportCompany the user is signed in to,
#             and they are its owner / administrator or hold its {entity_type}SuperAdmin role.
#             Routes, fares, charges, vehicles, crew, subscriptions, settlement accounts,
#             trips, tickets and takings, transfers, journeys and their bookings.
#   CREW      the operator's admins or its active crew (SaccoPersonnel): what a driver or
#             conductor needs on the road (routes and fares, trips, selling tickets).
#   STAFF     WaziPOS system admins only (cross-business searches).
# Everything else keeps its own checks (passenger fares, wallet payouts by the wallet's
# holder, a person's own profile / dues / tickets).
#
# While an OPERATOR or CREW action runs, every id it names must belong to that business
# (transport_validators.scoped_to): no one can touch another operator's routes, vehicles,
# trips or crew by sending their ids.

TRANSPORT_TYPES = ("Sacco", "TransportCompany")

OPERATOR_ACTIONS = frozenset({
    # routes, fares and extra charges
    "CreateOperationalRoute", "UpdateOperationalRoute", "CreateDestination", "UpdateDestination",
    "CreateCharge", "UpdateCharge",
    # fleet and crew
    "CreateVehicle", "UpdateVehicle", "AttachVehiclePersonnel", "DetachVehiclePersonnel",
    "GetVehicleRegistrationFlags", "FilterEntityVehicles",
    "CreateSaccoPersonnel", "UpdateSaccoPersonnel", "GetSaccoPersonnel", "GetSaccoPersonnelByOwner", "GetSaccoDrivers",
    # subscriptions and settlement accounts
    "CreateSaccoSubscription", "UpdateSaccoSubscription", "GetSaccoSubscriptionPayments",
    "GetSaccoSettlementAccounts", "CreateSaccoSettlementAccount", "UpdateSaccoSettlementAccount",
    "OpenEntityCollectionAccount",
    # trips, tickets and takings
    "GetEntityTrips", "GetEntityTickets", "GetEntityTicketPayments", "GetEntityTicketPaymentSettlements",
    "GetEntityTicketCount",
    # intercity: transfer points, transfers, journeys and their bookings
    "CreateTransferPoint", "UpdateTransferPoint", "CreateTransfer", "UpdateTransfer", "GetAllTransfers",
    "GetAllTransferBookings", "CreateJourney", "UpdateJourney", "GetAllJourneys", "GetAllJourneyBookings",
    # console (transport/utils/console.py)
    "GetTransportOverview", "GetVehicleWallets",
    # the sacco's records of its vehicles' fares (transport/utils/matatu.py)
    "GetSaccoTakings", "AssignFareVehicle",
    # matatu owners asking to join the sacco (haulage/services/saccos.py)
    "GetJoinRequests", "DecideJoinRequest",
    # offices and the fare between every pair (transport/utils/office_fares.py)
    "SaveFareOffice", "SaveOfficeFares", "FillApproximateFares", "GetFareGaps",
})

CREW_ACTIONS = frozenset({
    "GetEntityRoutes", "GetRouteDestinations", "GetEntityDestinations", "GetEntityCharges",
    "GetEntityVehicles", "GetSaccoSubscriptions",
    "CreateTrip", "UpdateTrip", "GetCurrentTrip", "GetTripDetails", "SearchEntityTrips", "SearchEntityTripsByVehicle",
    "GetVehicleConductor", "GetVehicleDriver",
    "CreateSingleTicket", "CreateBatchedTickets", "GetUserTickets",
    "GetEntityTransferPoints", "GetCityTransferPoints", "GetTowns",
    "SearchVehicleByRegistration",
    # a matatu's takings, fares and dues; only its own crew, checked in transport/utils/matatu.py
    "GetVehicleTakings", "CollectFare", "GetVehicleDues",
    # offices and fares, to sell seats between offices
    "GetFareOffices", "GetOfficeFares",
})

# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# STAFF_ACTIONS = frozenset({"SearchAllTrips", "FilterAllVehicles", "GetUserTicketsById"})
STAFF_ACTIONS = frozenset({"SearchAllTrips", "FilterAllVehicles", "GetUserTicketsById", "GetTripTokenSettings", "SaveTripTokenSettings"})

# About one matatu, by its owner or its own crew, whichever business they are signed in to: a matatu
# whose owner registered it themselves (transport/utils/freelance.py).
OWN_MATATU_ACTIONS = frozenset({"CreateTrip", "UpdateTrip", "GetVehicleTakings", "CollectFare", "GetVehicleDues"})


def is_platform_admin(user):
    return bool(user and (user.is_staff or user.is_superuser))


def transport_entity(user):
    """The Sacco / TransportCompany the user is signed in to, or None."""
    entity = getattr(user, "entity", None)
    return entity if entity is not None and str(entity.entity_type or "") in TRANSPORT_TYPES else None


def is_operator(user, entity=None):
    entity = entity or transport_entity(user)
    if not entity or not user or not user.is_authenticated:
        return False
    if entity.owner_id == user.pk or getattr(entity, "administrator_id", None) == user.pk:
        return True
    return _entity_admin(user, entity)


def is_crew(user, entity=None):
    from transport.models import SaccoPersonnel

    entity = entity or transport_entity(user)
    return bool(entity and SaccoPersonnel.objects.filter(user=user, entity=entity, is_active="true").exists())


# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# def check(action, user):
def check(action, user, data=None):
    """(refusal or None, entity id to scope ids to or None)."""
    if action in STAFF_ACTIONS:
        return (None, None) if is_platform_admin(user) else ("Only WaziPOS admins can search across businesses", None)
    if action not in OPERATOR_ACTIONS and action not in CREW_ACTIONS:
        return None, None
    if action in OWN_MATATU_ACTIONS and data is not None:
        from transport.utils.freelance import named_in
        from transport.utils.matatu import on_vehicle

        vehicle = named_in(data)
        if vehicle is not None and on_vehicle(user, vehicle):
            return None, vehicle.entity_id
    entity = transport_entity(user)
    if entity is None:
        return "Sign in to your sacco or transport company first", None
    if is_operator(user, entity):
        return None, entity.pk
    if action in CREW_ACTIONS and is_crew(user, entity):
        return None, entity.pk
    if action in CREW_ACTIONS:
        return f"Only {entity.title}'s admins and active crew can do this", None
    return f"Only {entity.title}'s admins can do this", None


def _entity_admin(user, entity):
    """Holds the business's own SuperAdmin role (superusers: the business they're set to)."""
    from core.access import is_entity_super_admin

    return is_entity_super_admin(user, entity)
