from django.urls import path
from . import sku_views, variants_views, views


urlpatterns = [
    # Sizes & colours at every tier (products/variants.py).
    path("variants", variants_views.variantsAPIView, name="products-variants-apiview"),
    # A business's SKUs: price, code, reorder level, listing; buyers' SKU listings (products/skus.py).
    path("skus", sku_views.skusAPIView, name="products-skus-apiview"),
    # Products urls HERE
    # path(
    #     "products",
    #     views.ProductListAPIView.as_view(),
    #     name=views.ProductListAPIView.name,
    # ),
    path("", views.productsAPIView, name="products-api-view"),
    path(
        "products/wholesalers/receipts",
        views.ProductWholesalerReceiptsListAPIView.as_view(),
        name=views.ProductWholesalerReceiptsListAPIView.name,
    ),
    path(
        "products/manufacturer",
        views.ManufacturerProductListAPIView.as_view(),
        name=views.ManufacturerProductListAPIView.name,
    ),
    path(
        "products/preparations/<uuid:pk>",
        views.ProductsByPreparationId.as_view(),
        name=views.ProductsByPreparationId.name,
    ),
    path(
        "products/categories/<uuid:pk>",
        views.ProductsByCategoryId.as_view(),
        name=views.ProductsByCategoryId.name,
    ),
    path(
        "products/<uuid:pk>",
        views.ProductDetailAPIView.as_view(),
        name=views.ProductDetailAPIView.name,
    ),
    path(
        "products/<uuid:pk>/update",
        views.ProductUpdateAPIView.as_view(),
        name=views.ProductUpdateAPIView.name,
    ),
    path(
        "products/create",
        views.ProductCreateAPIView.as_view(),
        name=views.ProductCreateAPIView.name,
    ),

    path(
        "products/<uuid:pk>/images",
        views.ProductImageList.as_view(),
        name=views.ProductImageList.name,
    ),
    path(
        "product-images/<uuid:pk>",
        views.ProductImageDetail.as_view(),
        name=views.ProductImageDetail.name,
    ),
]
