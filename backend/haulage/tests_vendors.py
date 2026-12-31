# haulage/tests_vendors.py: pytest haulage/tests_vendors.py
# Businesses: finding and inviting pickup and lorry owners, and hiring one for an order.

from unittest import mock

import pytest
from django.contrib.gis.geos import Point
from django.utils import timezone

from authentication.models import Entities
from haulage.models import HaulOwner, HaulRequest, HaulVehicle
from haulage.tests import ask as post
from haulage.tests import outside, person, wazipos  # noqa: F401
from haulage.tests_hire import GIKOMBA, KAREN, MOMBASA, at, bad, customer, good, owner, said, work  # noqa: F401
from logistics.models import DeliveryAgent, DeliveryInvitation, LegStatus, Shipment, ShipmentLeg, ShipmentStatus
from logistics.utils import deliveries, delivery_team, recruit
from payments.models import OrderPayouts
from retailers.models import CustomerOrders

pytestmark = pytest.mark.django_db


def point(p):
    return Point(p[1], p[0], srid=4326)


@pytest.fixture
def shop(monkeypatch):
    boss = person("Mama")
    entity = Entities.objects.create(title="MAMA MBOGA SUPPLIES", entity_type="GeneralRetailer", owner=boss, town="Nairobi")
    type(boss).objects.filter(pk=boss.pk).update(entity=entity)
    boss.refresh_from_db()
    monkeypatch.setattr("logistics.utils.deliveries.entity_point", lambda e: point(GIKOMBA) if e.pk == entity.pk else None)
    monkeypatch.setattr("logistics.utils.fulfilment.is_ready_for_dispatch", lambda order, kind: True)
    boss.shop = entity
    return boss


def order(boss, kg=1200):
    o = CustomerOrders.objects.create(entity=boss.shop, owner=boss, status="READY", is_paid="true", delivery_method="DELIVERY", city_name="Karen", order_origin="CUSTOMER", reference_number=f"ORD{CustomerOrders.objects.count() + 1}")
    s = Shipment.objects.create(entity=boss.shop, owner=boss, customer_order=o, method="LOCAL", origin_point=point(GIKOMBA), destination_point=point(KAREN), recipient_name="Njeri", recipient_phone="254700111222", chargeable_weight_kg=kg, total_cost=900)
    ShipmentLeg.objects.create(shipment=s, entity=boss.shop, owner=boss, provider=boss.shop, kind="LOCAL", mode="TRUCK", origin_point=point(GIKOMBA), destination_point=point(KAREN), quoted_cost=900, cost=900)
    return s


def posted(boss, shipment):
    f = customer(boss, "OrderLoad", shipment=str(shipment.pk))
    return customer(boss, "PostRequest", shipment=f["shipment"], what="Order: 24 bags of flour", size=f["size"], origin=f["origin"], destination=f["destination"])


def hired(boss, driver, shipment):
    r = posted(boss, shipment)
    work(driver, "SendQuote", request=r["id"], vehicle=str(HaulVehicle.objects.get(owner__user=driver).vehicle_id), transport=6000, trips=1)
    r = customer(boss, "Get", request=r["id"])
    return customer(boss, "Pick", request=r["id"], quote=r["quotes"][0]["id"], total=6000)


def job(boss, shipment):
    return next(j for j in delivery_team.board(boss.shop, boss)["jobs"] if j["shipment"] == str(shipment.pk))


def to_the_road(boss, driver, r):
    for step in ("SetOff", "Arrived"):
        work(driver, step, request=r["id"])
    return work(driver, "Loaded", request=r["id"], code=customer(boss, "Get", request=r["id"])["start_code"])


# ---------------------------------------------------------------- finding and inviting

def verified(user):
    type(user).objects.filter(pk=user.pk).update(iprs_verified="true", phone_verified_at=timezone.now())
    return user


def test_finds_owners_by_distance_type_tonnes_and_market(wazipos, shop):
    near, far = verified(owner(wazipos)), verified(owner(wazipos, kind="Pickup", tonnes="1", where=MOMBASA))
    HaulOwner.objects.filter(user=far).update(parks_at="Kongowea market")
    find = lambda **d: good(post(shop, "Owners", door="vendor", **d))["vehicles"]  # noqa: E731
    row, = find()
    assert row["tonnage"] == "5" and row["parks_at"] == "Gikomba" and row["km_away"] == 0
    assert "registration" not in row and near.phone not in str(row)
    assert find(vehicle_type="Pickup") == [] and find(tonnes=7) == [] and len(find(tonnes=3)) == 1
    assert [v["vehicle_type"] for v in find(market="kongowea")] == ["Pickup"]
    HaulOwner.objects.filter(user=near).update(blocked=True)
    assert find() == []


def test_only_ready_owners_and_only_for_admins(wazipos, shop):
    verified(owner(wazipos, wallet=False))
    assert good(post(shop, "Owners", door="vendor"))["vehicles"] == []
    worker = person("Clerk")
    type(worker).objects.filter(pk=worker.pk).update(entity=shop.shop)
    worker.refresh_from_db()
    bad(post(worker, "Owners", door="vendor"), "admins")


def test_an_invited_owner_joins_with_the_one_vehicle_record(wazipos, shop):
    driver = verified(owner(wazipos))
    vehicle = HaulVehicle.objects.get(owner__user=driver).vehicle
    good(post(shop, "Invite", door="vendor", vehicle=str(vehicle.pk), message="Call me 0712345678"))
    row = DeliveryInvitation.objects.get()
    assert row.vehicle == vehicle and row.mode == "TRUCK" and row.max_weight_kg == 5000 and "0712" not in row.message
    assert good(post(shop, "Owners", door="vendor"))["vehicles"][0]["invited"]
    bad(post(shop, "Invite", door="vendor", vehicle=str(vehicle.pk)), "already has your invitation")
    recruit.respond(driver, {"invitation": str(row.pk), "accept": True})
    agent = DeliveryAgent.objects.get(entity=shop.shop, user=driver)
    assert agent.vehicle == vehicle
    member, = delivery_team.board(shop.shop, shop)["team"]
    assert member["vehicle"] == "Isuzu NQR" and member["vehicle_registration"] == vehicle.registration


# ---------------------------------------------------------------- one order

def test_a_hired_lorry_delivers_an_order_and_is_paid_in_cash(wazipos, shop):
    driver, s = owner(wazipos), order(shop)
    f = customer(shop, "OrderLoad", shipment=str(s.pk))
    assert f["size"] == "SMALL" and f["weight_kg"] == 1200 and f["delivery_fee"] == 900
    assert job(shop, s)["can_hire"]
    r = posted(shop, s)
    seen = work(driver, "Get", request=r["id"])
    assert "Njeri" not in str(seen) and "MBOGA" not in str(seen["order"])
    on = job(shop, s)
    assert on["hire"]["status"] == "OPEN" and on["hire"]["mine"] and not on["can_hire"] and on["can_assign"]
    bad(post(shop, "OrderLoad", door="customer", shipment=str(s.pk)), "already asked", "ASKED")
    work(driver, "SendQuote", request=r["id"], vehicle=str(HaulVehicle.objects.get().vehicle_id), transport=6000, trips=1)
    q = customer(shop, "Get", request=r["id"])["quotes"][0]
    customer(shop, "Pick", request=r["id"], quote=q["id"], total=6000)
    s.refresh_from_db()
    assert s.status == ShipmentStatus.CONFIRMED and s.delivery_code and s.customer_order.status == "DISPATCHED"
    on = job(shop, s)
    assert on["stage"] == "ASSIGNED" and not on["can_assign"] and on["hire"]["plate"]
    leg = s.legs.get()
    assert deliveries.assign_leg({"leg": str(leg.pk), "agent": None}, shop)[0] == ["A hired vehicle has this order. Cancel that job first."]
    assert deliveries.update_leg({"leg": str(leg.pk), "status": "PICKED_UP"}, shop)[0]
    with mock.patch("payments.utils.order_payouts.release_goods") as gone:
        got = to_the_road(shop, driver, r)
    assert gone.called and got["order"]["recipient_phone"] and got["order"]["business"] == "MAMA MBOGA SUPPLIES"
    bad(post(driver, "Delivered", door="work", request=r["id"], code="0"), "code", "WRONG_CODE")
    work(driver, "Delivered", request=r["id"], code=s.delivery_code)
    s.refresh_from_db()
    assert s.status == ShipmentStatus.DELIVERED and s.customer_order.status == "DELIVERED"
    row = OrderPayouts.objects.get(payee_kind="DELIVERY_PERSON")
    assert (row.amount, row.status, row.payee_user) == (6000, "SELLER_PAYS", driver)
    bad(post(shop, "PayMobile", door="customer", request=r["id"], phone=shop.phone), "business wallet", "CASH_ONLY")
    work(driver, "CashReceived", request=r["id"])
    row.refresh_from_db()
    assert row.status == "PAID" and HaulRequest.objects.get().status == "COMPLETED"
    assert not DeliveryAgent.objects.exists()


def test_paid_from_the_business_wallet(wazipos, shop):
    from payments.models import EntityWalletPayouts, JambopayAccounts
    from payments.utils import delivery_pay
    from payments.utils.order_payouts import _on_paid

    driver, s = owner(wazipos), order(shop)
    r = hired(shop, driver, s)
    to_the_road(shop, driver, r)
    s.refresh_from_db()
    work(driver, "Delivered", request=r["id"], code=s.delivery_code)
    board = delivery_pay.board(shop.shop)
    assert board["owed_total"] in ("6000", "6000.00") and board["payees"][0]["wallet_ready"]
    wallet = JambopayAccounts.objects.create(kind="BUSINESS", entity=shop.shop, status="ACTIVE", account_number="B1")
    paying = EntityWalletPayouts.objects.create(entity=shop.shop, wallet=wallet, requested_by=shop, amount=6000, destination_number="9", status="PROCESSING", reference_number="REF1")
    OrderPayouts.objects.update(wallet_payout=paying)
    assert customer(shop, "Get", request=r["id"])["order"]["paying"]
    bad(post(driver, "CashReceived", door="work", request=r["id"]), "from its wallet now", "CHECKING")
    OrderPayouts.objects.update(status="PAID", paid_at=timezone.now(), reference_number="REF1")
    _on_paid(OrderPayouts.objects.get(payee_kind="DELIVERY_PERSON"))
    done = customer(shop, "Get", request=r["id"])
    assert done["status"] == "COMPLETED" and done["payment"]["amount"] == 6000


def test_the_order_is_free_again_when_the_owner_cancels(wazipos, shop):
    driver, s = owner(wazipos), order(shop)
    r = hired(shop, driver, s)
    work_home = post(driver, "CancelJob", door="work", request=r["id"], reason="My vehicle has a problem")
    good(work_home)
    s.refresh_from_db()
    code = s.delivery_code
    assert s.legs.get().status == LegStatus.PENDING and job(shop, s)["can_assign"]
    second = owner(wazipos)
    work(second, "SendQuote", request=r["id"], vehicle=str(HaulVehicle.objects.get(owner__user=second).vehicle_id), transport=5000, trips=1)
    q = customer(shop, "Get", request=r["id"])["quotes"][0]
    customer(shop, "Pick", request=r["id"], quote=q["id"], total=5000)
    s.refresh_from_db()
    assert s.legs.get().status == LegStatus.ASSIGNED and s.delivery_code == code
    customer(shop, "Cancel", request=r["id"], reason="My plans changed")
    assert s.legs.get().status == LegStatus.PENDING and job(shop, s)["can_hire"]


def test_own_team_taking_the_order_closes_the_request(wazipos, shop):
    s = order(shop)
    posted(shop, s)
    rider = person("Rider")
    agent = DeliveryAgent.objects.create(entity=shop.shop, owner=shop, user=rider, mode="TRUCK")
    errors, _ = deliveries.dispatch_order({"customer_order": str(s.customer_order_id), "agent": str(agent.pk)}, shop)
    assert errors == [] and HaulRequest.objects.get().status == "CANCELLED" and job(shop, s)["hire"] is None


def test_other_businesses_and_unready_orders_are_refused(wazipos, shop):
    s = order(shop)
    bad(post(person("Stranger"), "OrderLoad", door="customer", shipment=str(s.pk)), "not found", "GONE")
    CustomerOrders.objects.filter(pk=s.customer_order_id).update(is_paid="false")
    bad(post(shop, "OrderLoad", door="customer", shipment=str(s.pk)), "paid", "NOT_READY")
    assert not job(shop, s)["can_hire"]
