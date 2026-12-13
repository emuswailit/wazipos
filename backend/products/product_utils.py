from products.models import Products
from django.db import transaction
from itertools import product
from rest_framework import exceptions
from .models import Products
from authentication.models import Categories, Entities
from drugs.models import Preparation
from django.db.models import Q
from utils.logging import create_log

def validate_weights(details, required=True):
    """
    Unit weight (kg, required when creating), optional pack weight, optional
    dimensions (all three or none, cm). Returns (errors, fields to set).
    """
    from decimal import Decimal, InvalidOperation

    errors, out = [], {}

    def num(key, label, low, high):
        v = details.get(key)
        if v in (None, ""):
            return None
        try:
            d = Decimal(str(v))
        except (InvalidOperation, ValueError):
            errors.append(f"Enter the {label} as a number")
            return None
        if not (low < d <= high):
            errors.append(f"The {label} must be above {low} and at most {high}")
            return None
        return d

    unit = num("weight_kg", "unit weight (kg)", Decimal("0"), Decimal("5000"))
    if unit is None and required and not errors:
        errors.append("Enter the weight of one unit in kg (e.g. 0.25 for 250 g) — deliveries are planned from it")
    if unit is not None:
        out["weight_kg"] = unit
    pack = num("pack_weight_kg", "pack weight (kg)", Decimal("0"), Decimal("20000"))
    if pack is not None:
        if unit is not None and pack < unit:
            errors.append("A full pack can't weigh less than one unit")
        out["pack_weight_kg"] = pack
    elif "pack_weight_kg" in details:
        out["pack_weight_kg"] = None
    dims = [num(k, f"{k.split('_')[0]} (cm)", Decimal("0"), Decimal("1000")) for k in ("length_cm", "width_cm", "height_cm")]
    given = [d for d in dims if d is not None]
    if given and len(given) != 3:
        errors.append("Give length, width and height together (or none)")
    elif len(given) == 3:
        out.update({"length_cm": dims[0], "width_cm": dims[1], "height_cm": dims[2]})
    if "weight_kg" in out:
        out["weight_captured"] = True
    return errors, out


def validate_product_data(data):
    errors = []
    preparation = None
    category = None
    try:
        product_details = data["product_details"]

    except KeyError:
        errors.append("Product details are required")
    try:
        title = data["product_details"]["title"]
        if Products.objects.filter(title=title).exists():
            errors.append('Product with similar title exists')
        if data["product_details"]["title"] == "":
            errors.append("Title cannot be empty")

    except KeyError:
        errors.append("Entity title is required")
    try:
        units_per_pack = data["product_details"]["units_per_pack"]
        if int(units_per_pack) < 1:
            errors.append("Units per pack must be a number greater than 1")

    except KeyError:
        errors.append("Units per pack is required")
    try:
        manufacturer = data["product_details"]["manufacturer"]
        if manufacturer:
            # 🌟 Check if the entity is EITHER a General or Pharmaceutical Manufacturer
            if Entities.objects.filter(
                id=manufacturer, 
                entity_type__in=["GeneralManufacturer", "PharmaceuticalManufacturer", "AgrovetManufacturer", "Publisher"]
            ).exists():
                pass
            else:
                errors.append("Manufacturer with provided ID does not exist or is not a valid manufacturer type.")
        else:
            errors.append("Manufacturer ID is required")
    except KeyError:
        errors.append("Manufacturer ID is required")

    try:
        category_id = data["product_details"]["category"]
        if category_id:
            if Categories.objects.filter(id=category_id).exists():
                category = Categories.objects.filter(id=category_id).first()
                pass
            else:
                errors.append("Category with provided ID does not exist")

    except KeyError:
        errors.append("Category ID is required")

    if 'preparation' in data["product_details"] and data["product_details"]["preparation"]:
        preparation_id = data["product_details"]["preparation"]
        if preparation_id:
            if Preparation.objects.filter(id=preparation_id).exists():
                preparation = Preparation.objects.filter(id=preparation_id).first()
                
                # 🌟 Define all valid pharmaceutical entity types
                PHARMA_ENTITY_TYPES = {
                    "PharmaceuticalRetailer", 
                    "PharmaceuticalWholesaler", 
                    "PharmaceuticalDistributor", 
                    "PharmaceuticalManufacturer",
                    "Clinic",
                    "Hospital",
                    "Dispensary",
                    # The agrovet chain stocks veterinary preparations.
                    "AgrovetRetailer",
                    "AgrovetWholesaler",
                    "AgrovetDistributor",
                    "AgrovetManufacturer",
                }
                
                # Get the allowed entities sent from the frontend
                allowed_entities = data["product_details"].get("allowed_entities", [])
                
                # Check if any non-pharma entities were selected
                invalid_entities = [e for e in allowed_entities if e not in PHARMA_ENTITY_TYPES]
                
                if preparation and invalid_entities:
                    errors.append(
                        f"Drug products can only be assigned to pharmaceutical entity types. Invalid: {', '.join(invalid_entities)}"
                    )
            else:
                errors.append(
                    "Drug preparation with provided ID does not exist"
                )

    if len(errors) > 0:
        raise exceptions.ValidationError(errors)
    else:
        return


def get_product_details(data, user):
    try:
        product_id = data["product"]
        if Products.objects.filter(id=product_id).exists():
            product = Products.objects.filter(id=product_id).first()

            return product

    except KeyError:
        raise exceptions.ValidationError("Product ID is required")


def _tax_code(details):
    """The product's VAT class (core/tax.py): A, B, C or E; "" when not sent (is_vatable decides)."""
    code = str(details.get("tax_code") or "").strip().upper()
    return code if code in ("A", "B", "C", "E") else ""


def create_product(data, user):
    preparation = None
    if data["product_details"]["preparation"]:
        preparation_id = data["product_details"]["preparation"]
        if preparation_id:
            if Preparation.objects.filter(id=preparation_id).exists():
                preparation = Preparation.objects.filter(
                    id=preparation_id).first()
    try:
        # Weight is optional (2026-12-13): left blank, the model default stands and
        # weight_captured stays False, so the product shows as not yet weighed.
        weight_errors, weights = validate_weights(data["product_details"], required=False)
        if weight_errors:
            raise exceptions.ValidationError(weight_errors)
        created = Products.objects.create(
            **weights,
            title=data["product_details"]["title"],
            units_per_pack=data["product_details"]["units_per_pack"],
            is_vatable=data["product_details"]["is_vatable"],
            tax_code=_tax_code(data["product_details"]),
            preparation=preparation,
            category_id=data["product_details"]["category"],
            manufacturer_id=data["product_details"]["manufacturer"],
            owner=user,
            entity=user.entity,
        )
        if created:
            # Sold in parts (e.g. by the tot / kg): products/units.py
            from products.units_admin import apply_parts_settings

            errors = apply_parts_settings(created, data["product_details"])
            errors += apply_regulatory_fields(created, data["product_details"])
            if data["product_details"].get("sizes") or data["product_details"].get("colors"):
                created.has_variants = True
            if "is_pom" in data["product_details"] and not created.supply_class:
                created.is_pom = bool(data["product_details"]["is_pom"])
            if errors:
                raise exceptions.ValidationError(errors)
            created.save()
            # Sizes / colours (products/variants.py) chosen on the product form.
            from products.variants import apply_grid_from_details

            apply_grid_from_details(created, data["product_details"], user)
            # Units: base unit and the units that hold it (products/ladder.py).
            if data["product_details"].get("units"):
                from products.ladder import LadderError, save_ladder

                try:
                    save_ladder(created, data["product_details"]["units"], data["product_details"].get("base_content"), data["product_details"].get("base_measure"))
                except LadderError as e:
                    raise exceptions.ValidationError([str(e)])
            return created
        else:
            return None
    except exceptions.ValidationError:
        raise
    except Exception as e:
        raise exceptions.ValidationError(e)

def get_all_products(user):
    if user.is_staff:
        # Return all products for admin user
        return Products.objects.filter(active=True)
    else:
        # return Products.objects.filter(active=True)
        queryset = Products.objects.filter(active=True)
        # Products private to a business (products/unify.py) show only to that business.
        queryset = queryset.filter(Q(private_to__isnull=True) | Q(private_to_id=getattr(user, "entity_id", None)))

        # Safely check if the user has an entity
        if not user.entity:
            return queryset.none()

        entity_type = str(user.entity.entity_type).strip()
        create_log("info",f"User entity typr { str(user.entity.entity_type).strip()}")

        if entity_type:
            # 🌟 Use __overlap for ArrayField. It checks if the array contains the entity_type.
            queryset = queryset.filter(allowed_entities__overlap=[entity_type])

        return queryset
    
def get_client_products(user):
    print
    if user.is_staff:
        # Return all product for admin user
        return Products.objects.filter(active=True)
    else:
        # Return only products for caegories assigned to user

        authorized_products = []

        if Products.objects.filter(is_pom=False, active=True).exists():
            authorized_products = Products.objects.filter(
                is_pom=False, active=True).all()
        return authorized_products


def get_products_by_category(data):
    if not data['category_id'] or data['category_id'] == "":
        raise exceptions.ValidationError('Category id is required')
    else:
        if Products.objects.filter(category_id=data['category_id']).exists():
            return Products.objects.filter(category_id=data['category_id']).all()
        else:
            return None


from rest_framework import exceptions
from django.db import transaction

@transaction.atomic
def update_product(data, user=None):
    # 🌟 1. Extract the details. If wrapped in 'product_details' (from frontend), unwrap it.
    product_details = data.get("product_details", data)
    
    # Get ID safely from either root or details
    product_id = data.get("id") or product_details.get("id")
    if not product_id:
        raise exceptions.ValidationError("Product ID is required")

    # Fetch the product once
    product = Products.objects.filter(id=product_id).first()
    if not product:
        raise exceptions.ValidationError("Product not found")

    try:
        # Update preparation safely
        if "preparation" in product_details:
            if product_details["preparation"]:
                product.preparation_id = product_details["preparation"]
            else:
                product.preparation = None

        # Update standard fields (checking inside product_details)
        if "category" in product_details:
            product.category_id = product_details["category"]
        if "manufacturer" in product_details:
            product.manufacturer_id = product_details["manufacturer"]
        if "title" in product_details:
            product.title = product_details["title"]
        if "description" in product_details:
            product.description = product_details["description"]
        if "is_pom" in product_details:
            product.is_pom = product_details["is_pom"]
        reg_errors = apply_regulatory_fields(product, product_details)
        if reg_errors:
            raise exceptions.ValidationError(reg_errors)
        if product_details.get("sizes") or product_details.get("colors"):
            from products.variants import apply_grid_from_details

            apply_grid_from_details(product, product_details, user)
            product.has_variants = True

        # 🌟 RESET & ADD ALLOWED ENTITIES FRESH
        # Check inside product_details now!
        if "allowed_entities" in product_details:
            new_entities = product_details.get("allowed_entities")
            if isinstance(new_entities, list) and len(new_entities) > 0:
                # Completely replace old entities with the new unique list
                product.allowed_entities = list(set(new_entities))
            else:
                # If the list is empty or invalid, clear the array completely
                product.allowed_entities = []

        # Weights (deliveries are planned from them)
        if any(k in product_details for k in ("weight_kg", "pack_weight_kg", "length_cm", "width_cm", "height_cm")):
            weight_errors, weights = validate_weights(product_details, required=False)
            if weight_errors:
                raise exceptions.ValidationError(weight_errors)
            for key, value in weights.items():
                setattr(product, key, value)

        # Sold in parts (e.g. by the tot / kg): products/units.py
        from products.units_admin import apply_parts_settings

        parts_errors = apply_parts_settings(product, product_details)
        if parts_errors:
            raise exceptions.ValidationError(parts_errors)

        # Save the product once at the end
        product.save()
        if product_details.get("units"):
            from products.ladder import LadderError, save_ladder

            try:
                save_ladder(product, product_details["units"], product_details.get("base_content"), product_details.get("base_measure"))
            except LadderError as e:
                raise exceptions.ValidationError([str(e)])

        return product

    except exceptions.ValidationError:
        raise
    except Exception as e:
        # Catch specific error so the frontend knows exactly what broke
        raise exceptions.ValidationError(f"Product not updated: {str(e)}")

def search_products(data, user):
    products = []
    # Search through all products for admin users
    if user.is_staff:
        products = Products.objects.filter(
            Q(title__icontains=data['searchQuery']) | Q(
                preparation__title__icontains=data['searchQuery'])
        )
    else:
        # Search through only products products within allowed categories for user entity for non admin users
        products = Products.objects.filter(Q(category__in=user.entity.categories.all()) &
                                           Q(title__icontains=data['searchQuery']) | Q(
            preparation__title__icontains=data['searchQuery'])
        )
    # products = Products.objects.filter(
    #     Q(title__icontains=data['searchQuery']) | Q(
    #         preparation__title__icontains=data['searchQuery'])
    # )
    return products

def search_products_by_customer(data, user):
    products = Products.objects.filter(
            Q(title__icontains=data['searchQuery'])).filter(is_pom=False)

    return products



def search_drug_products(data,user):
    filtered=[]
    if "searchQuery" in data and not data["searchQuery"]==None and len(data["searchQuery"])>=2:
        if Products.objects.filter(
            Q(category__title="PHARMACEUTICALS")&
        Q(title__icontains=data["searchQuery"])
        | Q(preparation__title__icontains=data["searchQuery"])
        | Q(manufacturer__title__icontains=data["searchQuery"])
        
        ).exists():
            filtered = Products.objects.filter(
                Q(category__title="PHARMACEUTICALS")& 
            Q(title__icontains=data["searchQuery"])
            | Q(preparation__title__icontains=data["searchQuery"])
            | Q(manufacturer__title__icontains=data["searchQuery"])
            
        ).all()
    
    return filtered


# ---- supply class, use, veterinary details, sizes (Products fields) ----
REGULATORY_FIELDS = ("supply_class", "use_domain", "target_species", "withdrawal_meat_days",
                     "withdrawal_milk_days", "withdrawal_eggs_days", "size_scale")


def apply_regulatory_fields(product, details):
    """Set the optional dispensing / veterinary / size fields from the form. Returns errors."""
    errors = []
    if "supply_class" in details:
        v = str(details.get("supply_class") or "").upper() or None
        if v and v not in ("OTC", "POM", "CONTROLLED"):
            errors.append("Supply class must be OTC, POM or CONTROLLED")
        product.supply_class = v
    if "use_domain" in details:
        v = str(details.get("use_domain") or "").upper() or None
        if v and v not in ("HUMAN", "VETERINARY", "AGROCHEMICAL", "GENERAL"):
            errors.append("Use must be HUMAN, VETERINARY, AGROCHEMICAL or GENERAL")
        product.use_domain = v
    if "target_species" in details:
        product.target_species = str(details.get("target_species") or "").strip()[:120] or None
    for key in ("withdrawal_meat_days", "withdrawal_milk_days", "withdrawal_eggs_days"):
        if key in details:
            raw = details.get(key)
            if raw in (None, ""):
                setattr(product, key, None)
            else:
                try:
                    days = int(raw)
                    if not 0 <= days <= 365:
                        raise ValueError
                    setattr(product, key, days)
                except (TypeError, ValueError):
                    errors.append("Withdrawal periods are whole days, 0–365")
    if "size_scale" in details:
        v = str(details.get("size_scale") or "").upper() or None
        if v and v not in ("CLOTHING", "SHOES_EU", "WAIST", "KIDS", "ONE_SIZE", "CUSTOM"):
            errors.append("Unknown size scale")
        product.size_scale = v
    return errors
