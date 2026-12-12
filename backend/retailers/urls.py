from django.urls import path
from . import boutique_views, rx_counter_views, views

urlpatterns = [
    # Boutiques: sizes & colours (retailers/boutique.py); pharmacies / agrovets: dispensing register.
    path("boutique", boutique_views.boutiqueAPIView, name="retailers-boutique-apiview"),
    path("dispensing", boutique_views.dispensingAPIView, name="retailers-dispensing-apiview"),
    # Variation retailer-receipts urls
    path(
        "receipts/super-admin",
        views.retailerReceiptsSuperAdminAPIView,
        name="retailer-receipts-super-admin-apiview",
    ),
    path(
        "receipts/admin",
        views.retailerReceiptsAdminAPIView,
        name="retailer-receipts-admin-apiview",
    ),
    path(
        "receipts/joint",
        views.retailerReceiptsJointAPIView,
        name="retailer-receipts-joint-apiview",
    ),
    path(
        "orders/client",
        views.clientOrdersAPIView,
        name="client-orders-apiview",
    ),
    path(
        "invoices",
        views.retailerInvoicesAPIView,
        name="retailer-invoices-apiview",
    ),
    
    # 🟢 Routes to customerOrdersAPIView which handles MakeCustomerOrderPayment
    path(
        "orders",
        views.customerOrdersAPIView,
        name="customer-orders-apiview", 
    ),
    path(
        "orders/staff",
        views.customerOrdersStaffAPIView,
        name="customer-orders-staff-apiview",
    ),
    path(
        "orders/admin",
        views.customerOrdersAdminAPIView,
        name="customer-orders-admin-apiview",
    ),
    path(
        "orders/superadmin",
        views.customerOrdersSuperAdminAPIView,
        name="customer-orders-superadmin-apiview",
    ),
    
    # --- Shipping Rates ---
    path(
        "rates/shipping",
        views.retailersShippinRatesAPIView,
        name="entity-shipping-rates-apiview",
    ),
    path(
        "shipping/calculate",
        views.calculate_checkout_shipping,
        name="calculate-checkout-shipping",
    ),

    # --- Prescriptions ---
    path(
        "prescriptions",
        views.remoteRetailPrescriptionsAPIView,
        name="retail-prescriptions-apiview",
    ),
    path(
        "prescriptions/admin/",
        views.adminRetailPrescriptionsAPIView,
        name="admin-retail-prescriptions-apiview",
    ),
    # Paper prescriptions photographed at the counter (retailers/utils/rx_counter.py)
    path(
        "prescriptions/counter/",
        rx_counter_views.prescriptionCounterAPIView,
        name="retail-prescriptions-counter",
    ),
    path(
        "prescriptions/create",
        views.RetailPrescriptionsCreateAPIView.as_view(),
        name=views.RetailPrescriptionsCreateAPIView.name,
    ),

    # --- Indents ---
    path(
        "indents/current/",
        views.RetailerIndentDetailView.as_view(),
        name="retailer-indent-current",
    ),
    path(
        "indents/<uuid:indent_id>/params/",
        views.RetailerIndentParamsUpdateView.as_view(),
        name="retailer-indent-params-update",
    ),
    path(
        "indents/<uuid:indent_id>/items/",
        views.RetailerIndentItemCreateView.as_view(),
        name="retailer-indent-item-create",
    ),
    path(
        'procurement/ordering', 
        views.RetailerCloseAndOrderIndentAPIView.as_view(), 
        name='inventory-prediction-ordering'
    ),

    # --- Indent Items ---
    path(
        "indent-items/<uuid:item_id>/params/",
        views.RetailerIndentItemParamsUpdateView.as_view(),
        name="retailer-indent-item-params-update",
    ),
    path(
        "indent-items/<uuid:item_id>/",
        views.RetailerIndentItemUpdateView.as_view(),
        name="retailer-indent-item-update",
    ),
    path(
        "indent-items/<uuid:item_id>/delete/",
        views.RetailerIndentItemDeleteView.as_view(),
        name="retailer-indent-item-delete",
    ),

    # --- Product Requests ---
    path(
        "product-requests",
        views.productRequestsAPIView,
        name="retailer-product-requests",
    ),
]