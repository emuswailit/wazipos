# farms/views.py
#
# POST /api/v1/farms/   (signed in; multipart for photos)   {action, ...}
# The actions are listed in farms/services.py, livestock.py, crops.py, books.py, agrovets.py and
# insights.py. Farm admins (owner, FarmSuperAdmin, WaziPOS staff) do everything; farm staff record
# work (tasks, harvests, milk, flock days, readings, issues and returns). Buying from agrovets and
# selling produce go through the shops (retailers.CustomerOrders).

import logging

from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes, renderer_classes, throttle_classes
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import UserRateThrottle

from core.responses import custom_errors_response, custom_success_message
from farms import accounts as ac
from farms import agrovets as ag
from farms import books as bk
from farms import crops as cr
from farms import insights as ins
from farms import livestock as lv
from farms import services as fs

log = logging.getLogger(__name__)


class FarmsThrottle(UserRateThrottle):
    rate = "300/min"


ROUTES = {
    # console
    "FarmOverview": (fs.overview, "Farm", "result"),
    "FarmAlerts": (ins.get_alerts, "Today on the farm", "result"),
    "GetFarmTeam": (fs.team, "Team", "result"),
    "MyFarmWork": (fs.my_work, "My work", "result"),
    # plots & tasks
    "GetPlots": (fs.get_plots, "Plots", "result"),
    "SavePlot": (fs.save_plot, "Plot saved", "result"),
    "GetTasks": (fs.get_tasks, "Tasks", "result"),
    "SaveTask": (fs.save_task, "Task saved", "result"),
    "SetTaskStatus": (fs.set_task_status, "Task updated", "result"),
    "GetScheduleTemplates": (lv.get_templates, "Schedules", "result"),
    "ApplySchedule": (lv.apply_schedule, "Schedule added", "result"),
    # equipment
    "GetEquipment": (fs.get_equipment, "Equipment", "result"),
    "SaveEquipment": (fs.save_equipment, "Equipment saved", "result"),
    "IssueEquipment": (fs.issue_equipment, "Equipment issued", "result"),
    "ReturnEquipment": (fs.return_equipment, "Equipment returned", "result"),
    "RepairEquipment": (fs.repair_equipment, "Repair recorded", "result"),
    "RetireEquipment": (fs.retire_equipment, "Equipment retired", "result"),
    "GetEquipmentLog": (fs.equipment_log, "Equipment log", "result"),
    # inputs & agrovets
    "GetInputs": (fs.get_inputs, "Inputs", "result"),
    "SaveInput": (fs.save_input, "Input saved", "result"),
    "ReceiveInput": (fs.receive_input, "Received into the store", "result"),
    "IssueInput": (fs.issue_input, "Issued", "result"),
    "ReturnInput": (fs.return_input, "Returned to the store", "result"),
    "CountInput": (fs.count_input, "Count saved", "result"),
    "GetInputLog": (fs.input_log, "Input log", "result"),
    "SearchInputProducts": (ag.search_input_products, "Products", "result"),
    "LinkInputProduct": (ag.link_input_product, "Input linked", "result"),
    "NearbyAgrovets": (ag.nearby_agrovets, "Agrovets", "result"),
    "WhereToBuy": (ag.where_to_buy, "Where to buy", "result"),
    "RestockList": (ag.restock_list, "Restock", "result"),
    "GetAgrovetOrders": (ag.get_agrovet_orders, "Agrovet orders", "result"),
    "ReceiveAgrovetOrder": (ag.receive_agrovet_order, "Booked into the store", "result"),
    # produce
    "GetProduce": (fs.get_produce, "Produce", "result"),
    "SaveProduce": (fs.save_produce, "Produce saved", "result"),
    "RecordHarvest": (fs.record_harvest, "Harvest recorded", "result"),
    "GetHarvests": (fs.get_harvests, "Harvests", "result"),
    "CountProduce": (fs.count_produce, "Count saved", "result"),
    # livestock
    "GetAnimals": (lv.get_animals, "Animals", "result"),
    "SaveAnimal": (lv.save_animal, "Animal saved", "result"),
    "GetAnimal": (lv.get_animal, "Animal", "result"),
    "RecordAnimalEvent": (lv.record_animal_event, "Recorded", "result"),
    "RecordMilk": (lv.record_milk, "Milk recorded", "result"),
    "MilkSummary": (lv.milk_summary, "Milk", "result"),
    "GetFlocks": (lv.get_flocks, "Flocks", "result"),
    "SaveFlock": (lv.save_flock, "Flock saved", "result"),
    "GetFlock": (lv.get_flock, "Flock", "result"),
    "RecordFlockDay": (lv.record_flock_day, "Day recorded", "result"),
    "TreatFlock": (lv.treat_flock, "Treatment recorded", "result"),
    "RecordHouseReading": (lv.record_house_reading, "Reading saved", "result"),
    "GetHouseReadings": (lv.get_house_readings, "Readings", "result"),
    # crops
    "GetPlantings": (cr.get_plantings, "Plantings", "result"),
    "SavePlanting": (cr.save_planting, "Planting saved", "result"),
    "GetPlanting": (cr.get_planting, "Planting", "result"),
    "RecordSpray": (cr.record_spray, "Spray recorded", "result"),
    # money & books
    "GetFarmSales": (fs.get_sales, "Sales", "result"),
    "GetExpenses": (fs.get_expenses, "Expenses", "result"),
    "SaveExpense": (fs.save_expense, "Expense saved", "result"),
    "RemoveExpense": (fs.remove_expense, "Expense removed", "result"),
    "GetProjects": (bk.get_projects, "Projects", "result"),
    "SaveProject": (bk.save_project, "Project saved", "result"),
    "GetProject": (bk.get_project, "Project", "result"),
    "CloseProject": (bk.close_project, "Project closed", "result"),
    "ReopenProject": (bk.reopen_project, "Project reopened", "result"),
    "GetBalanceSheet": (bk.get_balance_sheet, "Balance sheet", "result"),
    "GetBalanceItems": (bk.get_balance_items, "Balance items", "result"),
    "SaveBalanceItem": (bk.save_balance_item, "Saved", "result"),
    "RemoveBalanceItem": (bk.remove_balance_item, "Removed", "result"),
    # monthly customers (standing orders, deliveries, bills, payments, reminders)
    "GetFarmCustomers": (ac.get_customers, "Customers", "result"),
    "GetFarmCustomer": (ac.get_customer, "Customer", "result"),
    "SaveFarmCustomer": (ac.save_customer, "Customer saved", "result"),
    "SaveFarmBillingSettings": (ac.save_billing_settings, "Saved", "result"),
    "GetDeliveryRound": (ac.get_round, "Delivery round", "result"),
    "RecordFarmDelivery": (ac.record_delivery, "Delivery recorded", "result"),
    "RecordFarmMissedDrop": (ac.record_missed, "Marked not delivered", "result"),
    "ClearFarmCarry": (ac.clear_carry, "Make-up dropped", "result"),
    "RemoveFarmDelivery": (ac.remove_delivery, "Delivery removed", "result"),
    "GetFarmBills": (ac.get_bills, "Bills", "result"),
    "BillFarmCustomerNow": (ac.bill_now, "Bill made", "result"),
    "VoidFarmBill": (ac.void_bill, "Bill cancelled", "result"),
    "RecordFarmCustomerPayment": (ac.record_payment, "Payment recorded", "result"),
    "SendFarmBillReminder": (ac.send_reminder, "Reminder sent", "result"),
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@throttle_classes([FarmsThrottle])
def farmsAPIView(request):
    data = request.data if hasattr(request.data, "get") else {}
    action = data.get("action")
    if action not in ROUTES:
        return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
    fn, message, key = ROUTES[action]
    try:
        return custom_success_message(0, message, fn(request.user, data), key)
    except fs.FarmError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001
        log.exception("Farms %s failed", action)
        return custom_errors_response(1, "Something went wrong", [str(e)[:200]])
