# retailers/boutique.py — boutiques use the shared sizes & colours module (products/variants.py);
# POST /api/v1/retailers/boutique is kept as an alias of /api/v1/products/variants.
from products.variants import (  # noqa: F401
    VariantError as BoutiqueError,
    catalogue,
    create_product,
    receive,
    save_variants,
    set_prices,
    size_scales,
    update_variant,
    variant_stock,
)
