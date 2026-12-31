// @/databases/types.ts

// ===========================================================================
// Existing app types
// ===========================================================================

export interface DBLineItemSchema {
    id: number;
    selectedProduct: string;
    selectedProductTitle: string;
    quantity: number;
    price: number;
    discount: number;
    searchQuery: string;
    isDropdownOpen: boolean;
}

export interface PaymentMethodItem {
    id: string;
    title: string;
    description?: string;
    active: boolean;
    updatedAt?: string;
}

// ===========================================================================
// Products
// ===========================================================================

export interface ProductImage {
    id: string;
    image: string;
    thumbnail: string;
    owner: string;
    product: string;
    entity: string;
    created: string;
    updated: string;
}

export interface ProductCategoryDetails {
    id: string;
    icon: string | null;
    icon_category: string | null;
    category_class: string;
    title: string;
    description: string;
    created: string;
    updated: string;
    subcategories: any[];
}

export interface ProductItem {
    /** Unit ladder (utils/units.ts). */
    units?: { code: string; name: string; plural?: string; base_qty: number; is_stock_unit: boolean; can_sell: boolean; can_buy: boolean }[] | null;
    /** Sold in parts (utils/parts.ts) */
    sold_in_parts?: boolean;
    measure?: string | null;
    content_per_unit?: string | null;
    part_size?: string | null;
    part_label?: string | null;
    id?: number;
    cached_at?: string;

    remote_id: string;
    remote_key?: string;
    url?: string;

    title: string;
    long_title: string;
    product_name: string;
    preparation: string | null;
    preparation_details: any | null;
    manufacturer: string;
    packaging: string;
    bar_code: string;
    category: string;
    sub_category: string | null;
    is_vatable: string;
    is_pom: boolean;
    images: ProductImage[];
    description: string;
    owner: string;
    units_per_pack: number;
    manufacturer_title: string;
    country_of_origin: string;
    preparation_title: string;
    long_preparation_title: string;
    formulation_title: string;
    category_details: ProductCategoryDetails;
    category_title: string;
    sub_category_details: any | null;
    origin_country: string;
    active: boolean;
    allowed_entities: string[];
    created: string;
    updated: string;
    /** kg per unit / per full pack, size in cm; weight_captured false = still the 0.5 kg default. */
    weight_kg?: string;
    pack_weight_kg?: string | null;
    length_cm?: string | null;
    width_cm?: string | null;
    height_cm?: string | null;
    weight_captured?: boolean;
}

// ===========================================================================
// Preparations 🌟 ADDED
// ===========================================================================

export interface PreparationItem {
    id?: number;
    remote_id: string;
    title: string;
    long_title: string;
    formulation_id: string;
    formulation_title: string;
    description: string;
    generics: string[];
    generics_string: string;
    gen_array: any[];
    active: boolean;
    created: string;
    updated: string;
    cached_at?: string;
}

// ===========================================================================
// Retailer receipts
// ===========================================================================

export interface RetailerReceiptImage {
    id: string;
    image: string;
    thumbnail: string;
    owner: string;
    product: string;
    entity: string;
    created: string;
    updated: string;
}

export interface RetailerReceipt {
    /** The business's SKU (products/skus.py) and its code; the till shows one row per SKU. */
    sku?: string | null;
    sku_code?: string | null;
    /** Grouped rows (utils/skuGroups.ts): the SKU's lines, the next sale's first. */
    sku_lines?: { id: string; qty: number; expiry: string | null }[];
    /** Unit ladder (utils/units.ts): tot / bottle / carton, kg / bag… with prices. */
    units?: { code: string; name: string; plural?: string; base_qty: number; is_stock_unit: boolean; can_sell: boolean; can_buy: boolean; price?: string | null }[] | null;
    /** How it may be sold: OTC, POM (prescription only), CONTROLLED (retailers/dispensing.py). */
    supply_class?: 'OTC' | 'POM' | 'CONTROLLED';
    use_domain?: 'HUMAN' | 'VETERINARY' | 'AGROCHEMICAL' | 'GENERAL';
    /** Veterinary withdrawal periods, e.g. "Withdrawal: meat 28 d, milk 7 d". */
    withdrawal?: string | null;
    /** Boutiques: the size / colour of this stock line. */
    variant?: string | null;
    variant_label?: string | null;
    size?: string | null;
    color?: string | null;
    /** Sold in parts (utils/parts.ts) */
    part_selling_price?: string;
    open_content?: string;
    parts?: import('@/utils/parts').PartsInfo | null;
    id?: number;
    cached_at?: string;
    local_created_at?: string;

    remote_id: string;
    remote_key?: string;
    server_id?: string | null;

    synced?: boolean;
    sync_error?: string | null;

    thumbnail_url?: string | null;
    image_url?: string | null;

    title: string;
    entity: string;
    entity_title: string;
    product: string;
    draft_id: string | null;
    preparation_title: string;
    product_title: string;
    formulation_title: string;
    long_title: string;
    received_from: string | null;
    unit_of_receipt: string;
    received_from_title: string;
    retailer_order: string | null;
    retailer_order_item: string | null;
    batch: string | null;
    bar_code: string;
    manufacture_date: string | null;
    expiry_date: string | null;
    unit_buying_price: string | null;
    unit_selling_price: string;
    unit_price_discount: string;
    current_unit_quantity: number;
    received_unit_quantity: number;
    in_placement: boolean;
    is_active: string;
    is_pom: boolean;
    supplier_invoice: string | null;
    origin_country: string;
    origin_country_title: string;
    final_unit_selling_price: string;
    images: RetailerReceiptImage[];
    created: string;
    updated: string;
    employee: string;
    owner: string;
    days_to_expiry: number | null;
    expiry_status: string | null;
    packaging: string;
    units_per_pack: number;
    manufacturer: string;
    manufacturer_title: string;
    category: string;             // ← add
    category_title: string;       // ← add
}

// ===========================================================================
// Retailer indent
// ===========================================================================

export interface RetailerIndentItemImage {
    id: string;
    image: string;
    thumbnail: string;
    owner: string;
    product: string;
    entity: string;
    created: string;
    updated: string;
}

export interface RetailerIndentItem {
    id?: number;
    remote_id: string | null;
    draft_id: string | null;

    entity: string;
    entity_title: string;

    source: 'PREDICTION' | 'MANUAL' | 'IMPORTED' | string;
    source_label: string;

    retailer_indent: string;
    wholesale_receipt: string | null;
    wholesale_receipt_title: string;
    wholesaler: string | null;
    wholesaler_title: string;

    wholesaler_price_discount: string | null;
    wholesaler_price_discount_title: string;
    wholesaler_quantity_discount: string | null;
    wholesaler_quantity_discount_title: string;

    campaign_item: string | null;
    campaign_item_details: any | null;

    required_quantity: number;
    total_quantity: number;

    bonus_quantity_earned: number;
    bonus_blocks_earned: number;
    bonus_rule_buy_quantity: number | null;
    bonus_rule_free_quantity: number | null;

    supplier_unit_selling_price: string | null;
    final_supplier_unit_selling_price: string | null;
    recommended_retail_price: string | null;
    markup_percentage_used: string | null;

    final_unit_price: string | null;
    item_gross_total_amount: string | null;
    item_net_total_amount: string | null;

    profit_estimate: {
        cost_per_unit?: number;
        sell_per_unit?: number;
        pricing_source?: string;
        profit_per_unit?: number;
        margin_percent?: number;
        total_cost?: number;
        total_revenue?: number;
        total_profit?: number;
        [key: string]: any;
    } | null;

    cost_per_unit: number | null;
    sell_per_unit: number | null;
    profit_per_unit: number | null;
    total_profit: number | null;
    total_revenue: number | null;
    margin_percent: number | null;
    pricing_source: string | null;

    lead_time_days: number;
    lead_time_variance_days: number;
    lead_time_source: string;

    manufacture_date: string | null;
    expiry_date: string | null;
    images: RetailerIndentItemImage[];

    created: string;
    updated: string;
    owner: string;
}

export interface RetailerIndent {
    id?: number;
    cached_at?: string;

    remote_id: string;
    draft_id: string | null;

    is_open: string;
    indent_number: string;
    entity: string;
    entity_title: string;

    lead_time: number;
    order_days: number;
    budget_amount: string | null;
    budget_enforced: string;
    pricing_percentage: string;

    average_lead_time_days: string;
    average_variance_days: string;
    min_lead_time_days: number;
    max_lead_time_days: number;
    lead_time_updated_at: string | null;

    total_cost: string;
    total_revenue: string;
    total_profit: string;
    included_item_count: number;
    excluded_item_count: number;
    over_budget: boolean;

    has_items: boolean;
    active_item_count: number;

    config_snapshot: any | null;

    retailer_indent_items: RetailerIndentItem[];

    created: string;
    updated: string;
    owner: string;
}

// ===========================================================================
// Customer orders
// ===========================================================================

export interface CustomerOrderItemImage {
    id: string;
    image: string;
    thumbnail: string;
    owner: string;
    product: string;
    entity: string;
    created: string;
    updated: string;
}

export interface CustomerOrderItemReceiptDetails {
    id: string;
    /** The SKU this row is (one per product + size / colour). */
    sku?: string | null;
    title: string;
    entity: string;
    entity_title: string;
    product: string;
    draft_id: string | null;
    preparation_title: string;
    product_title: string;
    formulation_title: string;
    long_title: string;
    received_from: string | null;
    unit_of_receipt: string;
    received_from_title: string;
    retailer_order: string | null;
    retailer_order_item: string | null;
    batch: string | null;
    bar_code: string;
    manufacture_date: string | null;
    expiry_date: string | null;
    unit_buying_price: string | null;
    unit_selling_price: string;
    unit_price_discount: string;
    current_unit_quantity: number;
    received_unit_quantity: number;
    in_placement: boolean;
    is_active: string;
    is_pom: boolean;
    supplier_invoice: string | null;
    origin_country: string;
    origin_country_title: string;
    final_unit_selling_price: string;
    images: CustomerOrderItemImage[];
    created: string;
    updated: string;
    employee: string;
    owner: string;
    days_to_expiry: number | null;
    expiry_status: string | null;
    packaging: string;
    units_per_pack: number;
    manufacturer: string;
    manufacturer_title: string;
}

export interface CustomerOrderItem {
    id: string;
    title: string;
    customer_order: string;
    retailer_receipt: string;
    purchased_quantity: number;
    discount_quantity: string;
    total_quantity: string;
    unit_of_issue: string;
    quantity: string;
    item_price: string;
    item_price_total: string;
    item_tax: string;
    item_tax_total: string;
    item_price_discount: string;
    item_price_discount_total: string;
    item_net_price: string;
    item_net_price_total: string;
    item_counter_price_discount: string | null;
    item_counter_price_discount_amount: string | null;
    item_counter_price_discount_amount_total: string;
    receipt_details: CustomerOrderItemReceiptDetails;
    created: string;
    updated: string;
    images: CustomerOrderItemImage[];
}

export interface CustomerOrderItemLine {
    retailer_receipt: string;
    purchased_quantity: number;
    unit_selling_price: number;
    final_unit_selling_price: number;
    item_discount: number;
}

export interface CustomerOrder {
    id?: number;
    cached_at: string;

    remote_id: string;
    remote_key?: string;
    draft_id: string | null;

    synced?: 'TRUE' | 'FALSE';

    customerName?: string;
    customerPhone?: string;
    dueDate?: string;
    deliveryMethod?: string;
    shippingCost?: number;
    selectedPaymentMethodId?: string;
    paymentAccountNumber?: string;
    customerOrderItems?: CustomerOrderItemLine[];

    status: string;
    reference_number: string | null;
    psp_reference_number: string;
    provider_reference_number: string | null;
    employee: string | null;
    order_number: string;
    order_type: string;
    payment_account_number: string;
    order_price_discount_total: number;
    order_net_price_total: string;
    order_origin: string;
    order_price_total: string;
    order_tax_total: number;
    shipping_cost: string;
    is_quoted: string;
    is_paid: string;
    paid_at: string;
    due_date: string;
    is_delivered: string;
    is_delivered_string: string;
    is_packed_string: string;
    delivered_at: string;
    delivered_by: string | null;
    is_packed: string;
    packed_at: string;
    packed_by: string | null;
    is_received: string;
    received_at: string;
    received_by: string | null;
    delivery_method: string;
    customer: string | null;
    coupon: string | null;
    entity: string;
    entity_title: string;
    vendor: string;
    user: string;
    phone: string;
    email: string;
    bodaboda_latitude: number | null;
    bodaboda_longitude: number | null;
    origin_latitude: number | null;
    origin_longitude: number | null;
    destination_latitude: number | null;
    destination_longitude: number | null;
    created: string;
    updated: string;
    owner: string;
    customer_name: string;
    customer_phone: string;
    recipient_name: string | null;
    recipient_phone: string | null;
    selected_payment_method: string;
    selected_payment_method_title: string;
    payment_status: string;
    payment_description: string;
    order_items: CustomerOrderItem[];
    images: any[];
    shipping_address: string | null;
    origin_point: any | null;
    destination_point: any | null;
    farness: string;
    bodaboda: string | null;
    bodaboda_title: string;
    bodaboda_farness: string;
    city_name: string | null;

    total_amount: string;
    fulfillment_status: string;
    updated_at?: string;
}

// ===========================================================================
// Entity
// ===========================================================================
// ===========================================================================
// Entity
// ===========================================================================

export interface EntityCategory {
    id: string;
    icon: string | null;
    icon_category: string | null;
    category_class: string;
    title: string;
    description: string;
    created: string;
    updated: string;
    subcategories: any[];
}

// Single declaration (a second, conflicting copy used to be merged in below).
export interface EntityItem {
    /** Server UUID, or the local cache row id (number) for cached rows. */
    id?: string | number;
    cached_at?: string;

    /** Server UUID when `id` is the local cache row id. */
    remote_id: string;

    entity_code: string | null;
    bank_code: string | null;
    bank_title?: string | null;
    /** Not sent by the backend yet (its bank account model is disabled). */
    account_name?: string | null;
    account_number?: string | null;

    title: string;
    entity_title: string;
    rating: number;
    /** Only present on nearby-entity search results. */
    distance_km?: number;
    administrator: string | null;

    owner: string | null;
    owner_details: string;

    registration: string | null;
    phone: string | null;
    phone1: string | null;
    phone2: string | null;
    phone3: string | null;
    email: string | null;

    entity_type: string;
    entity_ownership: string;

    categories: string[]; // Array of UUIDs
    categories_array: EntityCategory[];

    town: string;
    country: string; // UUID
    county: string | null; // UUID
    sub_county: string | null; // UUID
    constituency: string | null; // UUID

    road: string | null;
    building: string | null;
    sub_county_title?: string;

    images: any[];
    logos: any[];
    licences: any[];

    is_subscribed: boolean;
    is_verified: string; // "true" | "false"
    /** Saccos: what it does (utils/saccoActivities); missing = nobody has picked. */
    sacco_activities?: ('SAVINGS' | 'MATATU' | 'BODABODA')[];
    /** false = deactivated by a WaziPOS admin (nobody can work in it). */
    is_active?: boolean;

    trial_from: string | null;
    trial_to: string | null;

    registration_fee: string;
    commission_percentage: string;
    registration_fee_paid: string;
    monthly_subscription: string;
    offer_trial: string;

    created: string;
    updated: string;
    description: string | null;

    // Serialized Titles
    country_title: string;
    county_title: string;
    constituency_title: string;

    plan: any | null;
    plan_title?: string; // Marked optional in case it's missing from payload
    departments?: any | null; // Marked optional in case it's missing from payload

    postal_address: string | null;
    postal_code: string | null;
    postal_town: string | null;

    // 🌟 Newly added Location & Pharmacy fields
    point: [number, number] | number[] | null; // [longitude, latitude]
    farness: string;
    is_pharmacy: boolean;
}

export interface EntityCategory {
    id: string;
    icon: string | null;
    icon_category: string | null;
    category_class: string;
    title: string;
    description: string;
    created: string;
    updated: string;
    subcategories: any[];
}


// ===========================================================================
// Retailer Out of Stocks
// ===========================================================================

interface OutOfStockCategory {
    id: string;
    icon: null;
    icon_category: null;
    category_class: string;
    title: string;
    description: string;
    created: string;
    updated: string;
    subcategories: never[];
}

export interface OutOfStockReceivedFromDetails {
    id: string;
    entity_code: string;
    bank_code: null;
    title: string;
    rating: number;
    administrator: null;
    owner: string;
    registration: null;
    phone: null;
    phone1: null;
    phone2: null;
    phone3: null;
    email: null;
    entity_type: string;
    entity_ownership: string;
    categories: string[];
    town: string;
    country: string;
    county: string | null;
    constituency: null;
    road: string | null;
    building: string | null;
    images: never[];
    logos: never[];
    licences: never[];
    is_subscribed: boolean;
    is_verified: string;
    trial_from: null;
    trial_to: null;
    registration_fee: string;
    commission_percentage: string;
    registration_fee_paid: string;
    offer_trial: string;
    created: string;
    updated: string;
    departments: null;
    description: string | null;
    categories_array: OutOfStockCategory[];
    owner_details: string;
    country_title: string;
    county_title: string;
    constituency_title: string;
    plan: null;
    plan_title: string;
    postal_address: null;
    postal_code: null;
    postal_town: null;
}

export interface RetailerOutOfStockImage {
    id: string;
    image: string;
    thumbnail: string;
    owner: string;
    product: string;
    entity: string;
    created: string;
    updated: string;
}

interface OutOfStockBonusRatio {
    buy: number;
    free: number;
    display: string;
}

interface OutOfStockQuantityDiscountBanner {
    id: string;
    quantity_discount_banner: string;
    thumbnail: string | null;
    owner: string;
    wholesaler_quantity_discount: string;
    entity: string;
    created: string;
    updated: string;
}

export interface OutOfStockQuantityDiscount {
    id: string;
    entity: string;
    entity_title: string;
    wholesaler_receipt: string;
    wholesaler_receipt_title: string;
    quantity_discount_banners: OutOfStockQuantityDiscountBanner[];
    title: string;
    limit_quantity: number;
    awarded_quantity: number;
    awarded_quantity_str: string;
    limit_quantity_str: string;
    bonus_ratio: OutOfStockBonusRatio;
    start: string;
    end: string;
    is_active: string;
    is_currently_active: boolean;
    created: string;
    updated: string;
    owner: string;
}

interface OutOfStockPriceDiscountBanner {
    id: string;
    price_discount_banner: string;
    thumbnail: string | null;
    owner: string;
    wholesaler_price_discount: string;
    entity: string;
    created: string;
    updated: string;
}

export interface OutOfStockPriceDiscount {
    id: string;
    entity: string;
    entity_title: string;
    wholesaler_receipt: string;
    wholesaler_receipt_title: string;
    receipt_unit_selling_price: string;
    receipt_final_unit_selling_price: string;
    title: string;
    percent: string;
    normal_price: string;
    offer_price: string;
    start: string;
    end: string;
    is_active: string;
    is_currently_active: boolean;
    price_discount_banners: OutOfStockPriceDiscountBanner[];
    created: string;
    updated: string;
    owner: string;
}

export interface RetailerOutOfStockWholesalerOffer {
    id: string;
    title: string;
    unit_of_receipt: string;
    product_title: string;
    preparation_title: string;
    product: string;
    bar_code: string | null;
    wholesaler_variation: string;
    received_from: string | null;
    wholesaler_order_item: null;
    retailer_order_item: null;
    retailer_order_item_details: null;
    batch: string | null;
    employee: string;
    manufacture_date: string | null;
    days_to_expiry: number | null;
    expiry_date: string | null;
    unit_buying_price: string;
    unit_selling_price: string;
    final_unit_selling_price: string;
    discount_unit_selling_price: string;
    current_unit_quantity: number;
    received_unit_quantity: number;
    received_pack_quantity: number;
    recommended_retail_price: null;
    in_placement: string;
    description: string;
    created: string;
    updated: string;
    expiry_status: string | null;
    received_from_details: OutOfStockReceivedFromDetails | null;
    manufacturer: string | null;
    manufacturer_title: string | null;
    origin_country: string | null;
    packaging: string | null;
    units_per_pack: number;
    quantity_discounts: OutOfStockQuantityDiscount[] | null;
    price_discount: OutOfStockPriceDiscount | null;
    images: RetailerOutOfStockImage[];
    owner: string;
}

export interface RetailerOutOfStock {
    id: string;
    entity: string;
    product: string;
    unit_of_receipt: string;
    product_title: string;
    units_per_pack: number;

    customer: null;
    customer_name: string | null;
    customer_phone: string | null;

    required_quantity: number;
    is_special_order: string;
    is_ordered: string;
    retailer_indent: null;

    created: string;
    updated: string;
    owner: string;

    images: RetailerOutOfStockImage[];
    wholesaler_offers: RetailerOutOfStockWholesalerOffer[];
}

export interface RetailerOutOfStockNormalized {
    cached_at: string;
    remote_id: string;

    draft_id?: string;
    is_pending?: boolean;

    entity: string;
    product: string;
    unit_of_receipt: string;
    product_title: string;
    units_per_pack: number;

    customer: null;
    customer_name: string | null;
    customer_phone: string | null;

    required_quantity: number;
    is_special_order: boolean;
    is_ordered: boolean;
    retailer_indent: null;

    images: RetailerOutOfStockImage[];
    wholesaler_offers: RetailerOutOfStockWholesalerOffer[];

    created: string;
    updated: string;
    owner: string;
}

export interface PendingOutOfStockCreate {
    id: string;
    draft_id: string;
    local_row_id: string;
    params: {
        product: string;
        required_quantity: number;
        is_special_order: boolean | string;
        customer_name?: string | null;
        customer_phone?: string | null;
        unit_of_receipt?: string | null;
    };
    created_at: string;
}

export interface PendingOutOfStockEdit {
    id: string;
    remote_id: string;
    params: Partial<RetailerOutOfStockNormalized>;
    created_at: string;
}

// ===========================================================================
// Forecast feature — normalized view models
// ===========================================================================

export interface RetailerForecastDailyRow {
    forecast_date: string;
    horizon_days: number;
    point_forecast: number;
    p10: number | null;
    p50: number | null;
    p90: number | null;
    model_name: string;
    segment: string;
}

export interface RetailerForecastOffer {
    receipt_id: string;
    wholesaler_id: string;
    wholesaler_title: string;
    batch: string | null;
    expiry_date: string | null;
    days_to_expiry: number | null;
    current_quantity: number;
    list_unit_price: string;
    effective_unit_price: string;
    price_discount_percent: number;
    wholesaler_price_discount_id: string | null;
    quantity_discount: {
        limit_quantity: number;
        awarded_quantity: number;
        bonus_pct: number;
    } | null;
    wholesaler_quantity_discount_id: string | null;
    effective_unit_cost_after_bonus: string;
    score: number;
    rationale: string;

    in_placement: boolean;
    placement_note: string | null;
}

export interface RetailerForecastCampaign {
    campaign_id: string;
    campaign_title: string;
    campaign_status: string;
    campaign_end: string;
    days_remaining: number;
    wholesaler_id: string;
    wholesaler_title: string;
    receipt_id: string;
    batch: string | null;
    days_to_expiry: number | null;
    published_unit_price: string;
    published_bonus_quantity: number;
    suggested_quantity: number;
    per_retailer_limit: number | null;
    expected_margin_estimate: string | null;
    opted_in: boolean;
    score: number;
    rationale: string;
}

export interface RetailerForecastNormalized {
    remote_id: string;

    entity: string;
    entity_title: string;

    product_title: string;

    total_forecast: number;
    total_p10: number;
    total_p90: number;
    avg_daily_forecast: number;

    days_covered: number;

    daily: RetailerForecastDailyRow[];

    wholesaler_offers: RetailerForecastOffer[];

    wholesaler_campaigns: RetailerForecastCampaign[];

    /** Units to order: forecast + safety stock − on hand − on order (0 = covered). */
    required_quantity: number;
    on_hand?: number | null;
    on_order?: number | null;
    safety_stock?: number | null;
    days_of_stock?: number | null;
    /** Days past the forecast horizon estimated from the last week. */
    days_extrapolated?: number;

    has_offers: boolean;
    has_campaigns: boolean;

    best_offer_score: number;

    created: string;

    /* Demand analytics (mapped by ForecastContext's normalizer). */
    demand_pattern?: string | null;
    demand_cv?: number | null;
    zero_demand_pct?: number | null;
    history_days?: number | null;
    trend_direction?: string | null;
    trend_pct?: number | null;
}

// ===========================================================================
// Product Request feature — normalized view models
// ===========================================================================

export interface ProductRequestOffer {
    id: string;
    request_item: string;
    wholesaler: string;
    wholesaler_title: string;
    wholesaler_receipt: string | null;
    wholesaler_receipt_title: string;
    offered_quantity: number;
    offered_unit_price: string | null;
    batch: string | null;
    expiry_date: string | null;
    manufacture_date: string | null;
    is_placement: boolean;
    status: string;
    status_display: string;
    retailer_confirmed_at: string | null;
    retailer_response_note: string;
    responded_by_user: string | null;
    responded_by_user_name: string | null;
    responded_at: string | null;
    response_note: string;
    resulting_order_item: string | null;
    created: string;
    updated: string;
}

export interface ProductRequestItem {
    id: string;
    request: string;
    product: string;
    product_title: string;
    product_bar_code: string;
    requested_quantity: number;
    urgency: string;
    urgency_display: string;
    note: string;
    status: string;
    status_display: string;
    offer_count: number;
    total_offered_quantity: number;
    confirmed_quantity: number;
    offers: ProductRequestOffer[];
    created: string;
    updated: string;
}

export interface ProductRequestResponse {
    id: string;
    request: string;
    wholesaler: string;
    wholesaler_title: string;
    response_type: string;
    response_type_display: string;
    note: string;
    offered_line_count: number;
    rejected_line_count: number;
    resulting_orders: string[];
    created: string;
}

export interface ProductRequest {
    id: string;
    request_number: string;
    entity: string;
    entity_title: string;
    urgency: string;
    urgency_display: string;
    note: string;
    status: string;
    status_display: string;
    total_line_count: number;
    fulfilled_line_count: number;
    pending_line_count: number;
    expires_at: string | null;
    fulfilled_at: string | null;
    cancelled_at: string | null;
    items: ProductRequestItem[];
    responses: ProductRequestResponse[];
    created: string;
    updated: string;
}

export interface WholesalerProductRequestTargetWholesaler {
    id: string;
    title: string;
}

export interface ProductRequestSummaryLineItem {
    id?: string;
    request?: string;
    product_id: string;
    product_title?: string;
    requested_quantity?: number;

    urgency?: 'low' | 'medium' | 'high';
    urgency_display?: string;

    note?: string;
    status?: string;
    status_display?: string;

    offer_count?: number;
    total_offered_quantity?: number;
    confirmed_quantity?: number;

    offers?: ProductRequestOffer[];

    created?: string;
    updated?: string;

    target_wholesalers?: WholesalerProductRequestTargetWholesaler[];
    target_wholesaler_ids?: string[];

    wholesalers?: Array<{ id: string; title: string }>;

    /** @deprecated kept for backward compat; prefer `wholesalers`. */
    wholesaler_titles?: string[];
}

export interface ProductRequestSummary {
    /** Line items embedded in list payloads; the sync context exposes them as `items`. */
    items_preview?: ProductRequestSummaryLineItem[];
    remote_id: string | null;

    request_number: string;
    entity: string;
    entity_title: string;

    urgency: string;
    urgency_display: string;
    note: string;

    status: string;
    status_display: string;

    total_line_count: number;
    fulfilled_line_count: number;
    pending_line_count: number;

    expires_at: string | null;
    fulfilled_at: string | null;
    cancelled_at: string | null;

    created: string;
    updated?: string;
    cached_at: string;

    is_pending: boolean;
    draft_id?: string;

    items?: ProductRequestSummaryLineItem[];
}

export interface PendingWholesalerOffer {
    id: string;
    request_id: string;
    line_id: string;
    offered_quantity: number;
    offered_unit_price: number;
    note?: string;
    created_at: string;
}

export interface PendingRequestCreate {
    id: string;
    draft_id: string;
    local_row_id: string;
    params: {
        items: RequestDraftItem[];
        urgency?: 'low' | 'medium' | 'high';
        note?: string;
    };
    created_at: string;
}

export type PendingOfferActionType =
    | 'CREATE'
    | 'UPDATE'
    | 'WITHDRAW';

export interface PendingOfferAction {
    id: string;
    action: PendingOfferActionType;

    request_id: string;
    line_id: string;

    offer_id?: string;

    offered_quantity?: number;
    offered_unit_price?: number;

    note?: string;
    withdraw_reason?: string;

    created_at: string;
}

export interface RequestDraftItem {
    product_id: string;
    product_title?: string;
    quantity: number;
    urgency: 'low' | 'medium' | 'high';
    note: string;
    target_wholesaler_ids: string[];
    target_wholesaler_titles?: string[];
    wholesalers?: Array<{ id: string; title: string }>;
    added_at: string;
    best_forecast_quantity?: number;
}

// ===========================================================================
// Wholesaler receipts
// ===========================================================================

export interface WholesalerReceiptImage {
    id: string;
    image: string;
    thumbnail: string | null;
    owner: string;
    product: string;
    entity: string;
    created: string;
    updated: string;
}

interface WholesalerReceiptDiscountBanner {
    id: string;
    price_discount_banner?: string;
    quantity_discount_banner?: string;
    thumbnail: string | null;
    owner: string;
    wholesaler_price_discount?: string;
    wholesaler_quantity_discount?: string;
    entity: string;
    created: string;
    updated: string;
}

export interface WholesalerReceiptQuantityDiscount {
    id: string;
    entity: string;
    entity_title: string;
    wholesaler_receipt: string;
    wholesaler_receipt_title: string;
    quantity_discount_banners: WholesalerReceiptDiscountBanner[];
    title: string;
    limit_quantity: number;
    awarded_quantity: number;
    awarded_quantity_str: string;
    limit_quantity_str: string;
    bonus_ratio: {
        buy: number;
        free: number;
        display: string;
    };
    start: string;
    end: string;
    is_active: string;
    is_currently_active: boolean;
    created: string;
    updated: string;
    owner: string;
}

export interface WholesalerReceiptPriceDiscount {
    id: string;
    entity: string;
    entity_title: string;
    wholesaler_receipt: string;
    wholesaler_receipt_title: string;
    receipt_unit_selling_price: string;
    receipt_final_unit_selling_price: string;
    title: string;
    percent: string;
    normal_price: string;
    offer_price: string;
    start: string;
    end: string;
    is_active: string;
    is_currently_active: boolean;
    price_discount_banners: WholesalerReceiptDiscountBanner[];
    created: string;
    updated: string;
    owner: string;
}

export interface WholesalerReceipt {
    /** Unit ladder (utils/units.ts) with this wholesaler's prices. */
    units?: { code: string; name: string; plural?: string; base_qty: number; is_stock_unit: boolean; can_sell: boolean; can_buy: boolean; price?: string | null }[] | null;
    /** The business's SKU (products/skus.py) and size / colour. */
    sku?: string | null;
    sku_code?: string | null;
    variant?: string | null;
    variant_label?: string | null;
    sku_lines?: { id: string; qty: number; expiry: string | null }[];
    /** Sold in parts (utils/parts.ts) */
    part_selling_price?: string;
    open_content?: string;
    parts?: import('@/utils/parts').PartsInfo | null;
    id?: number;
    cached_at: string;
    synced: boolean;
    sync_error: string | null;
    thumbnail_url: string | null;
    image_url: string | null;

    remote_id: string;
    remote_key?: string;
    draft_id: string | null;

    title: string;
    long_title: string;
    product_title: string;
    product_id: string;

    entity: string;
    entity_title: string;
    preparation_title: string;
    formulation_title: string;

    category: string;
    category_title: string;

    received_from: string | null;
    received_from_title: string;
    manufacturer: string;
    manufacturer_title: string;
    origin_country: string;
    origin_country_title: string;

    unit_of_receipt: string;
    retailer_order: string | null;
    retailer_order_item: string | null;
    wholesaler_order: string | null;
    wholesaler_order_item: string | null;

    batch: string | null;
    bar_code: string;

    manufacture_date: string | null;
    expiry_date: string | null;
    days_to_expiry: number | null;
    expiry_status: string | null;

    unit_buying_price: string | null;
    unit_selling_price: string;
    final_unit_selling_price: string;
    discount_unit_selling_price: string;
    recommended_retail_price: string | null;
    unit_price_discount: string;

    current_unit_quantity: number;
    received_unit_quantity: number;
    received_pack_quantity: number;

    in_placement: boolean;
    is_active: string;
    is_pom: boolean;
    supplier_invoice: string | null;

    quantity_discounts: WholesalerReceiptQuantityDiscount[] | null;
    price_discount: WholesalerReceiptPriceDiscount | null;
    images: WholesalerReceiptImage[];

    description: string;

    created: string;
    updated: string;
    employee: string;
    owner: string;

    /** Alias of product_id (several screens and the order payload read `product`). */
    product?: string;

    /* Optional extras: passed through by the sync normalizer when the API sends them. */
    packaging?: string;
    units_per_pack?: number;
    notes?: string | null;
    is_expired?: boolean;
    is_near_expiry?: boolean;
    batches?: any[];
    placements?: any[];
    price_tiers?: any[];
}

// ===========================================================================
// Wholesaler offers / tagged requests
// ===========================================================================

// ===========================================================================
// Retailer Orders
// ===========================================================================

export interface RetailerOrderItemImage {
    id: string;
    image: string;
    thumbnail: string;
    owner: string;
    product: string;
    entity: string;
    created: string;
    updated: string;
}

export interface RetailerOrderItem {
    /** Server id as sent by the API. */
    id?: string;
    /** Same server id, set by the normalizer (RetailerOrdersSyncContext). */
    remote_id: string;
    entity: string;
    title: string;
    units_per_pack: number;
    retailer_order: string;
    retailer_indent_item: string | null;
    product_title: string;
    preparation_title: string;

    wholesaler_receipt: string;
    product: string;

    purchased_quantity: number;
    discount_quantity: number;
    total_quantity: number;
    unit_quantity: number;

    item_price: string | null;
    item_price_total: string;
    item_net_price: string;
    item_net_price_total: string | null;
    item_price_discount: string | null;
    item_price_discount_total: string | null;
    item_tax: string | null;
    item_tax_total: string | null;
    item_counter_price_discount: string | null;
    item_counter_price_discount_amount: string | null;
    item_counter_price_discount_amount_total: string;
    item_final_price: string | null;
    item_final_price_total: string | null;
    intended_retail_unit_price: string | null;
    intended_retail_unit_price_source: string;
    line_margin: string | null;
    pricing_source_label: string;

    stakeholders: any[];

    is_received: string;
    is_issued: string;

    item_paid_amount: string;
    item_pending_amount: string | null;

    batch: string | null;
    manufacture_date: string | null;
    expiry_date: string | null;

    wholesaler: string;
    retailer: string;
    facilitator: string;

    images: RetailerOrderItemImage[];

    created: string;
    updated: string;
    owner: string;

    cached_at?: string;
}

export interface RetailerOrderPaymentSummary {
    paid_total: number;
    balance_due: number;
    is_paid: boolean;
}

export interface RetailerOrder {
    id?: number;
    remote_id: string;
    draft_id: string | null;

    wholesaler: string | null;
    wholesaler_title: string | null;
    retailer: string;
    retailer_title: string;
    owner: string;
    owner_title: string;
    employee: string | null;

    title: string;

    payment_method: string | null;
    payment_method_title: string;

    order_origin: string;
    order_terms: string;
    order_type?: string;

    document_number: string | null;
    document_number_display: string;
    reference_number: string | null;
    /** Retailer indent this requisition was raised from (id), if any. */
    retailer_indent?: string | null;
    /** That indent's display number. */
    retailer_indent_number?: string | null;
    provider_reference_number: string | null;
    psp_reference_number: string;
    telco: string;

    status: string;

    shipping_amount: string;
    order_discount_total: string;
    order_gross_price_total: string;
    order_tax_total: string;
    final_price: string;
    final_price_total: string;

    is_paid: string;
    is_delivered: string;
    is_processed: string;
    is_packed: string;
    is_received: string;
    is_approved: string;
    is_dispatched: string;
    is_committed: string;

    paid_at: string | null;
    delivered_at: string | null;
    delivered_by: string | null;
    processed_at: string | null;
    processed_by: string | null;
    packed_at: string | null;
    packed_by: string | null;
    received_at: string | null;
    received_by: string | null;
    approved_at: string | null;
    approved_by: string | null;
    dispatched_at: string | null;
    dispatched_by: string | null;
    committed_at: string | null;
    cancelled_at: string | null;

    commit_type: string | null;
    commit_type_display: string | null;
    committed_by_entity: string | null;
    committed_by_title: string | null;
    committed_by_user: string | null;
    commit_note: string;

    delivery_method: string;
    actual_lead_time_days: number | null;

    payment_summary: RetailerOrderPaymentSummary;

    description: string | null;

    order_items: RetailerOrderItem[];

    retailer_postal_town: string | null;
    retailer_postal_code: string | null;
    retailer_postal_address: string | null;
    retailer_phone: string | null;
    retailer_email: string | null;

    wholesaler_postal_town: string | null;
    wholesaler_postal_code: string | null;
    wholesaler_postal_address: string | null;
    wholesaler_phone: string | null;
    wholesaler_email: string | null;

    created: string;
    updated: string;

    cached_at?: string;
}

// ===========================================================================
// Pending indent operations queue
// ===========================================================================

export type PendingIndentOpKind =
    | 'ITEM_ADD'
    | 'ITEM_SET_QTY'
    | 'ITEM_REMOVE'
    | 'INDENT_CLOSE';

export interface PendingIndentOp {
    id?: number;
    client_op_id: string;
    kind: PendingIndentOpKind;
    indent_local_id: string;
    indent_remote_id: string | null;
    item_id?: string | null;
    wholesale_receipt?: string | null;
    quantity?: number;
    item_snapshot?: Partial<RetailerIndentItem> | null;
    close_note?: string | null;
    attempts: number;
    last_error: string | null;
    created_at: string;
    updated_at: string;
}

// ===========================================================================
// Locations — Countries, Counties, SubCounties
// ===========================================================================

export interface SubCounty {
    id: string;
    sub_county_code: string;
    title: string;
    description: string;
    created: string;
    updated: string;
    county: string;
}

export interface County {
    id: string;
    county_code: string;
    country: string;
    title: string;
    description: string;
    sub_counties: SubCounty[];
}

export interface Country {
    id: string;
    country_code: string;
    iso_code_two: string;
    iso_code_three: string;
    title: string;
    currency_name: string;
    currency_symbol: string;
    flag_png: string;
    flag_svg: string;
    flag_alt: string;
    description: string;
    created: string;
    updated: string;
    counties?: County[];
}

export interface LocationOption {
    value: string;
    label: string;
    count: number;
}

// ===========================================================================
// Other Models
// ===========================================================================

export interface EmployeeNormalized {
    id: string;
    user_id: string;
    name: string;
    email: string;
    phone: string;
    is_active: boolean;
    can_deliver: boolean;
    entity: string;
    images?: any[];
}

export type SubscriptionType = "TRIAL" | "PAID";

export interface SubscriptionNormalized {
    id: string;
    owner: string;
    entity: string;
    entity_title: string;
    months: number;
    startDate: string;
    endDate: string;
    type: SubscriptionType;
    isActive: boolean;
    created: string;
    updated: string;
}

export interface SubscriptionPaymentNormalized {
    id: string;
    entity: string;
    entity_title: string;
    reference_number: string;
    psp_reference_number: string | null;
    provider_reference_number: string | null;
    description: string | null;
    amount: number;
    status: "PENDING" | "SUCCESS" | "FAILED" | "CANCELLED";
    created: string;
    updated: string;
}

// @/databases/types.ts

// ... existing types ...

export interface RouteItem {
    id?: number;
    remote_id: string;
    title: string;
    description: string;
    active: boolean;
    created: string;
    updated: string;
    cached_at?: string;
}

export interface FrequencyItem {
    id?: number;
    remote_id: string;
    title: string;
    numerical: number; // e.g., 2 for twice daily
    description: string;
    active: boolean;
    created: string;
    updated: string;
    cached_at?: string;
}


export interface EmployeeRoleRef {
    id: string;
    entity: string;
    entity_title: string;
    cluster: string;
    cluster_title: string;
    title: string;
    description?: string;
    level?: string | null;
    value: string;
    owner: string;
}

export interface EmployeeItem {
    id: string;
    entity: string;
    entity_title: string;
    attached_entity?: string;
    attached_entity_title?: string;

    user_id: string;
    user_title: string;
    title: string; // Display name

    email?: string | null;
    phone?: string;

    designation?: string;
    designation_title?: string;
    department?: string;
    department_title?: string;

    advert?: string | null;
    advert_title?: string | null;

    hire_date?: string;
    terminal_date?: string | null;

    roles: EmployeeRoleRef[]; // 🟢 Now an array of objects

    images?: string | null;
    is_active: string;
    is_authorized: string;
    can_deliver: boolean;

    counter_discount_limit?: string;
    current_branch?: string | null;
    current_branch_title?: string | null;

    basic_salary?: number;
    house_allowance?: number;
    other_allowance?: number;

    owner: string;
    created?: string;
    updated?: string;
}



// databases/types.ts

export interface RoleItem {
    id: string;
    entity?: string;
    entity_title?: string;
    cluster?: string;
    cluster_title?: string;
    title: string;
    description?: string;
    level?: string | null;
    value: string;
    owner?: string;
}


// databases/types.ts

export interface DesignationItem {
    id: string;
    entity?: string;
    entity_title?: string;
    title: string;
    code?: string;
    description?: string;
    level?: string | null;
    cadre?: string | null;
    cadre_title?: string | null;
    tenure?: string;
    total_slots?: number;
    duration_in_months?: number;
    created?: string;
}


// databases/types.ts




// databases/types.ts

export interface CadreItem {
    id: string;
    cluster: string;
    cluster_title: string;
    title: string;
    description: string | null;
    cadre_title?: string;
    cluster_details?: {
        id: string;
        entity: string;
        title: string;
        value: string;
    };
    created?: string;
}

// databases/types.ts

export interface DepartmentItem {
    id: string;
    entity: string;
    title: string;
    department_type: string;
    description: string;
    owner: string;
    created: string;
    updated: string;
}


// databases/types.ts

export interface ClusterItem {
    id: string;
    entity?: string;
    entity_title?: string;
    title: string;
    value: string;
    created?: string;
}
/** A customer order normalized for picker/select UIs (see CustomerOrderSelect.normalizeOrder). */
export interface CustomerOrderOption {
    id: string;
    label: string;
    description: string;
    /** The original record (WS-context row or serializer payload). */
    raw: any;
}

/** Catalog product as consumed by ProductPickerAutocomplete and its callers. */
export type Product = ProductItem;
