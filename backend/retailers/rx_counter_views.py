# retailers/rx_counter_views.py — paper prescriptions at the pharmacy counter (multipart).
#
# POST /api/v1/retailers/prescriptions/counter/
#   CounterAccess             {}                            -> allowed + reason (screen opens with it)
#   FindPrescriptionPatient   {phone}                       -> the account + dependants, or found=false
#   CounterPrescription       form fields + images[]        -> the new prescription
# Pharmacists / pharmaceutical technologists of the pharmacy they're signed in to only
# (retailers/utils/rx_counter.py). After this the prescription is in the pharmacy's list: the
# AI's draft to approve, or medicines to type in, then MarkPrescriptionDigitized as usual.

import logging

from rest_framework import permissions
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser

from core.responses import custom_errors_response, custom_success_message

from . import serializers
from .utils import rx_counter

log = logging.getLogger(__name__)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def prescriptionCounterAPIView(request):
    data = request.data
    action = data.get("action")
    if action == "CounterAccess":
        _, result = rx_counter.counter_access(data, request.user)
        return custom_success_message(0, "Access checked", result, "result")
    if action == "FindPrescriptionPatient":
        errors, result = rx_counter.find_patient(data, request.user)
        if errors:
            return custom_errors_response(1, "Patient not looked up", errors)
        return custom_success_message(0, "Patient looked up", result, "result")
    if action == "CounterPrescription":
        files = request.FILES.getlist("images") if hasattr(request, "FILES") else []
        errors, prescription = rx_counter.counter_prescription(data, files, request.user)
        if errors:
            return custom_errors_response(1, "Prescription not saved", errors)
        out = serializers.RetailPrescriptionsSerializer(prescription, many=False, context={"request": request}).data
        return custom_success_message(0, "Prescription received", out, "prescription")
    return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
