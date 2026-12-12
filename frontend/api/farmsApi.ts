// api/farmsApi.ts
//
// Farms (entity type Farm) — POST /farms/ {action, …}. Backend: farms/services.py, livestock.py,
// crops.py, books.py, agrovets.py, insights.py. Every call returns the result or throws with the
// server's words, so screens can use components/transport/ui (useLoad / useSubmit).
//
// Selling produce and buying from agrovets reuse the shops: listed produce is on the farm's stock
// and sells through shop orders / the point of sale; inputs are bought from agrovet shop fronts and
// booked into the store with ReceiveAgrovetOrder.

import client from './client';

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code ?? '0') === '0';

export function errorOf(res: any, fallback: string): string {
    const d = res?.data;
    const e = d?.errors;
    if (Array.isArray(e) && e.length) return e.join(' ');
    if (d?.response_message && String(d?.response_code) !== '0') return String(d.response_message);
    return res?.problem === 'NETWORK_ERROR' ? 'Could not reach the server.' : fallback;
}

async function call<T = any>(action: string, data: Record<string, any> = {}): Promise<T> {
    const res: any = await client.post('/farms/', { action, ...data });
    if (isOk(res)) return res.data?.result as T;
    throw new Error(errorOf(res, 'Something went wrong.'));
}

export const ksh = (v: string | number | null | undefined) => `KES ${Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export const num = (v: string | number | null | undefined, digits = 1) => Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: digits });

/* ---------------------------------------------------------------- types */

export interface Ref {
    id: string;
    title: string;
}
export interface Person {
    id: string;
    name: string;
}
export interface Alert {
    level: 'URGENT' | 'WARN' | 'INFO';
    kind: string;
    title: string;
    text: string;
    subject: Record<string, string> | null;
}
export interface Plot {
    id: string;
    title: string;
    kind: string;
    kind_label: string;
    size_acres: string | null;
    current_use: string;
    season: string;
    notes: string;
    is_active: boolean;
}
export interface Task {
    id: string;
    title: string;
    kind: string;
    kind_label: string;
    plot: Ref | null;
    assignee: { id: string; name: string } | null;
    due_on: string | null;
    status: 'TODO' | 'DOING' | 'DONE' | 'SKIPPED';
    status_label: string;
    labour_cost: string;
    notes: string;
    suggested_input: string;
    subject: { kind: string; id: string; title: string } | null;
    overdue: boolean;
}
export interface Equipment {
    id: string;
    title: string;
    category: string;
    category_label: string;
    serial_number: string;
    purchase_cost: string;
    purchase_date: string | null;
    condition: string;
    status: 'AVAILABLE' | 'ISSUED' | 'REPAIR' | 'RETIRED';
    status_label: string;
    holder: { id: string; name: string } | null;
    notes: string;
}
export interface Input {
    id: string;
    title: string;
    category: string;
    category_label: string;
    unit: string;
    quantity: string;
    unit_cost: string;
    value: string;
    reorder_level: string;
    low: boolean;
}
export interface Produce {
    id: string;
    title: string;
    category: string;
    category_label: string;
    unit: string;
    quantity: string;
    unit_price: string;
    unit_cost: string;
    description: string;
    image: string | null;
    is_listed: boolean;
    min_order: string;
}
export interface Flock {
    id: string;
    title: string;
    kind: string;
    kind_label: string;
    breed: string;
    house: Ref | null;
    hatched_on: string;
    placed_on: string;
    age_days: number;
    age_weeks: number;
    placed: number;
    alive: number;
    status: string;
    chick_cost: string;
    temp_band_c: [number, number];
    eggs_withdrawal_until: string | null;
    meat_withdrawal_until: string | null;
    project: Ref | null;
    recorded_today: boolean;
    days?: FlockDay[];
    kpis?: { mortality_pct: string; feed_kg_total: string; feed_g_per_bird_day: string | null; eggs_total: number; lay_pct_7_days: string | null; avg_weight_g: number | null };
    tasks?: Task[];
}
export interface FlockDay {
    day: string;
    mortality: number;
    culls: number;
    sold: number;
    feed_kg: string;
    water_litres: string | null;
    eggs: number;
    eggs_broken: number;
    avg_weight_g: number | null;
    temp_min_c: string | null;
    temp_max_c: string | null;
    humidity_pct: number | null;
    note: string;
}
export interface Animal {
    id: string;
    tag: string;
    name: string;
    species: string;
    purpose: string;
    breed: string;
    sex: 'F' | 'M';
    age_months: number | null;
    status: string;
    breeding_status: string;
    breeding_label: string;
    lactation_number: number;
    in_milk: boolean;
    days_in_milk: number | null;
    expected_calving_on: string | null;
    milk_withdrawal_until: string | null;
    meat_withdrawal_until: string | null;
    weight_kg: string | null;
    project: Ref | null;
    milk_30_days?: { day: string; litres: string }[];
    milk_avg_per_day?: string | null;
    events?: { id: string; kind: string; kind_label: string; happened_on: string; details: any; cost: string; note: string; input: string | null }[];
    tasks?: Task[];
}
export interface Planting {
    id: string;
    crop: string;
    variety: string;
    season: string;
    plot: Ref;
    area_acres: string | null;
    planted_on: string | null;
    days_since_planting: number | null;
    expected_harvest_on: string | null;
    safe_harvest_from: string | null;
    produce: Ref | null;
    project: Ref | null;
    status: string;
    status_label: string;
    harvested?: string;
    yield_per_acre?: string | null;
    money?: { inputs: string; labour: string; harvest_value: string; margin: string };
    tasks?: Task[];
}
export interface Project {
    id: string;
    title: string;
    kind: string;
    kind_label: string;
    status: 'PLANNED' | 'ACTIVE' | 'CLOSED';
    started_on: string;
    planned_end_on: string | null;
    closed_on: string | null;
    budget: string;
    target_revenue: string;
    notes: string;
    revenue?: string;
    costs?: string;
    net_profit?: string;
}
export interface Statement {
    project: Project;
    period: { from: string; to: string; days: number };
    revenue: { total: string; by_produce: { produce: string; unit: string; quantity: string; amount: string }[]; orders: number };
    costs: {
        inputs_used: string;
        inputs_by_category: Record<string, string>;
        chicks: string;
        animals_bought: string;
        labour: string;
        expenses: string;
        expenses_by_category: Record<string, string>;
        total: string;
    };
    gross_profit: string;
    net_profit: string;
    margin_pct: string | null;
    return_on_cost_pct: string | null;
    budget: { budget: string; spent_pct: string | null; target_revenue: string; revenue_pct: string | null };
    produced: any;
    unsold_produce_value: string;
    frozen: boolean;
}
export interface BalanceSheet {
    farm: string;
    as_of: string;
    assets: { group: string; title: string; amount: string; note: string }[];
    total_assets: string;
    liabilities: { group: string; title: string; amount: string; note: string }[];
    total_liabilities: string;
    equity: string;
    year: { from: string; to: string; sales: string; inputs_used: string; expenses: string; labour: string; depreciation: string; chicks_and_animals_bought: string; profit: string; note: string };
    note: string;
}
export interface Agrovet {
    id: string;
    title: string;
    phone: string | null;
    town: string;
    distance_km: number | null;
    matches: { count: number; items: { id: string; title: string; price: string }[] };
}

/* ---------------------------------------------------------------- calls */

export default {
    // console
    overview: () => call('FarmOverview'),
    alerts: () => call<Alert[]>('FarmAlerts'),
    team: () => call<Person[]>('GetFarmTeam'),
    myWork: () => call('MyFarmWork'),
    // plots & tasks
    plots: () => call<Plot[]>('GetPlots'),
    savePlot: (d: Record<string, any>) => call<Plot>('SavePlot', d),
    tasks: (d: Record<string, any> = {}) => call<Task[]>('GetTasks', d),
    saveTask: (d: Record<string, any>) => call<Task>('SaveTask', d),
    setTaskStatus: (task: string, status: string, notes?: string) => call<Task>('SetTaskStatus', { task, status, notes }),
    templates: (forKind: string, kind?: string) => call<{ key: string; title: string; steps: number }[]>('GetScheduleTemplates', { for: forKind, kind }),
    applySchedule: (d: Record<string, any>) => call<{ tasks_made: number }>('ApplySchedule', d),
    // equipment
    equipment: () => call<Equipment[]>('GetEquipment'),
    saveEquipment: (d: Record<string, any>) => call<Equipment>('SaveEquipment', d),
    issueEquipment: (equipment: string, employee: string, note?: string) => call('IssueEquipment', { equipment, employee, note }),
    returnEquipment: (equipment: string, condition?: string, note?: string) => call('ReturnEquipment', { equipment, condition, note }),
    repairEquipment: (d: Record<string, any>) => call('RepairEquipment', d),
    retireEquipment: (equipment: string, note?: string) => call('RetireEquipment', { equipment, note }),
    // inputs & agrovets
    inputs: () => call<Input[]>('GetInputs'),
    saveInput: (d: Record<string, any>) => call<Input>('SaveInput', d),
    receiveInput: (d: Record<string, any>) => call('ReceiveInput', d),
    issueInput: (d: Record<string, any>) => call('IssueInput', d),
    returnInput: (d: Record<string, any>) => call('ReturnInput', d),
    countInput: (item: string, quantity: string, note?: string) => call('CountInput', { item, quantity, note }),
    inputLog: (item?: string) => call<any[]>('GetInputLog', item ? { item } : {}),
    searchInputProducts: (q: string) => call<any[]>('SearchInputProducts', { q }),
    linkInputProduct: (item: string, product: string) => call<Input>('LinkInputProduct', { item, product }),
    nearbyAgrovets: (q?: string) => call<{ located: boolean; note: string | null; agrovets: Agrovet[] }>('NearbyAgrovets', q ? { q } : {}),
    whereToBuy: (item: string) => call<{ located: boolean; agrovets: Agrovet[]; input: Input }>('WhereToBuy', { item }),
    restockList: () => call<{ items: { input: Input; offers: Agrovet[] }[] }>('RestockList'),
    agrovetOrders: () => call<any[]>('GetAgrovetOrders'),
    receiveAgrovetOrder: (order: string) => call('ReceiveAgrovetOrder', { order }),
    // produce
    produce: () => call<Produce[]>('GetProduce'),
    saveProduce: (d: Record<string, any>) => call<Produce>('SaveProduce', d),
    recordHarvest: (d: Record<string, any>) => call('RecordHarvest', d),
    harvests: () => call<any[]>('GetHarvests'),
    countProduce: (produce: string, quantity: string, note?: string) => call('CountProduce', { produce, quantity, note }),
    // livestock
    animals: (d: Record<string, any> = {}) => call<Animal[]>('GetAnimals', d),
    saveAnimal: (d: Record<string, any>) => call<Animal>('SaveAnimal', d),
    animal: (animal: string) => call<Animal>('GetAnimal', { animal }),
    animalEvent: (d: Record<string, any>) => call('RecordAnimalEvent', d),
    recordMilk: (d: Record<string, any>) => call<{ sellable_litres: string; withheld_litres: string; note: string | null }>('RecordMilk', d),
    milkSummary: (days = 14) => call('MilkSummary', { days }),
    flocks: (status?: string) => call<Flock[]>('GetFlocks', status ? { status } : {}),
    saveFlock: (d: Record<string, any>) => call<Flock>('SaveFlock', d),
    flock: (flock: string) => call<Flock>('GetFlock', { flock }),
    recordFlockDay: (d: Record<string, any>) => call<{ flock: Flock; warnings: string[] }>('RecordFlockDay', d),
    treatFlock: (d: Record<string, any>) => call('TreatFlock', d),
    houseReading: (d: Record<string, any>) => call<{ status: string; band_c: [number, number] }>('RecordHouseReading', d),
    houseReadings: (house: string, hours = 48) => call('GetHouseReadings', { house, hours }),
    // crops
    plantings: (status?: string) => call<Planting[]>('GetPlantings', status ? { status } : {}),
    savePlanting: (d: Record<string, any>) => call<Planting & { tasks_made: number }>('SavePlanting', d),
    planting: (planting: string) => call<Planting>('GetPlanting', { planting }),
    recordSpray: (d: Record<string, any>) => call<{ note: string }>('RecordSpray', d),
    // money & books
    sales: (d: Record<string, any> = {}) => call('GetFarmSales', d),
    expenses: (d: Record<string, any> = {}) => call('GetExpenses', d),
    saveExpense: (d: Record<string, any>) => call('SaveExpense', d),
    removeExpense: (expense: string) => call('RemoveExpense', { expense }),
    projects: (status?: string) => call<Project[]>('GetProjects', status ? { status } : {}),
    saveProject: (d: Record<string, any>) => call<Project>('SaveProject', d),
    project: (project: string) => call<Statement & { linked?: any }>('GetProject', { project }),
    closeProject: (project: string, closed_on?: string) => call<Statement>('CloseProject', { project, closed_on }),
    reopenProject: (project: string) => call<Project>('ReopenProject', { project }),
    balanceSheet: (as_of?: string) => call<BalanceSheet>('GetBalanceSheet', as_of ? { as_of } : {}),
    balanceItems: () => call<{ items: any[]; kinds: { key: string; label: string }[] }>('GetBalanceItems'),
    saveBalanceItem: (d: Record<string, any>) => call('SaveBalanceItem', d),
    removeBalanceItem: (item: string) => call('RemoveBalanceItem', { item }),
    // monthly customers: standing orders, the delivery round, bills, payments, reminders (farms/accounts.py)
    customers: (d: Record<string, any> = {}) => call<CustomersList>('GetFarmCustomers', d),
    customer: (customer: string) => call<FarmCustomer>('GetFarmCustomer', { customer }),
    saveCustomer: (d: Record<string, any>) => call<FarmCustomer>('SaveFarmCustomer', d),
    saveBillingSettings: (d: Record<string, any>) => call('SaveFarmBillingSettings', d),
    round: (day?: string) => call<DeliveryRound>('GetDeliveryRound', day ? { day } : {}),
    deliver: (d: { customer: string; day?: string; items: { produce: string; quantity: string; unit_price?: string; carry?: boolean }[]; despite_hold?: boolean; note?: string }) =>
        call<{ customer: FarmCustomer; warnings: string[] }>('RecordFarmDelivery', d),
    missed: (d: { customer: string; day?: string; reason: string; note?: string; carry?: boolean; produce?: string[] }) =>
        call<{ customer: FarmCustomer; note: string }>('RecordFarmMissedDrop', d),
    clearCarry: (customer: string, produce: string) => call('ClearFarmCarry', { customer, produce }),
    removeDelivery: (delivery: string) => call('RemoveFarmDelivery', { delivery }),
    bills: (d: Record<string, any> = {}) => call<{ bills: FarmBill[]; total_open: string }>('GetFarmBills', d),
    billNow: (customer: string) => call<{ bill: FarmBill }>('BillFarmCustomerNow', { customer }),
    voidBill: (bill: string) => call('VoidFarmBill', { bill }),
    pay: (d: Record<string, any>) => call<{ customer: FarmCustomer }>('RecordFarmCustomerPayment', d),
    remind: (bill: string) => call<{ bill: FarmBill }>('SendFarmBillReminder', { bill }),
};

export interface StandingLine {
    id?: string;
    produce: { id: string; title: string; unit: string };
    quantity: string;
    days: string; // ISO weekdays "1234567"
    unit_price: string;
    agreed_price: string | null;
    note?: string;
}

export interface FarmBill {
    id: string;
    number: string;
    customer: { id: string; name: string; phone: string };
    period_from: string;
    period_to: string;
    issued_on: string;
    due_on: string;
    amount: string;
    paid: string;
    balance: string;
    status: 'OPEN' | 'PAID' | 'VOID';
    status_label: string;
    days_overdue: number;
    reminders_sent: number;
    reminder_stage: string;
    last_reminder_at: string | null;
}

export interface FarmCustomer {
    id: string;
    name: string;
    phone: string;
    kind: string;
    address: string;
    route: string;
    bill_day: number;
    pay_within_days: number;
    credit_limit: string;
    hold_after_days: number;
    status: 'ACTIVE' | 'PAUSED' | 'STOPPED';
    status_label: string;
    reminders_on: boolean;
    started_on: string | null;
    notes: string;
    is_user: boolean;
    next_bill_on: string;
    lines: StandingLine[];
    owes: string;
    billed: string;
    unbilled: string;
    overdue: string;
    days_overdue: number;
    credit: string;
    held: boolean;
    over_limit: boolean;
    bills?: FarmBill[];
    deliveries?: {
        id: string;
        produce: { id: string; title: string; unit: string };
        status: 'DELIVERED' | 'MISSED';
        reason: string;
        reason_label: string;
        ordered: string;
        carried_in: string;
        carry_forward: string;
        quantity: string;
        unit_price: string;
        amount: string;
        delivered_on: string;
        recorded_at: string | null;
        billed: boolean;
        note: string;
    }[];
    payments?: { id: string; amount: string; method: string; method_label: string; reference: string; paid_on: string; allocations: any[]; note: string }[];
}

export interface CustomersList {
    customers: FarmCustomer[];
    total_owed: string;
    total_overdue: string;
    defaulters: number;
    routes: string[];
    kinds: string[];
    settings: { pay_instructions: string; sms_bills: boolean; sms_reminders: boolean };
}

export interface RoundStop {
    customer: { id: string; name: string; phone: string; address: string; route: string; status: string; owes: string; days_overdue: number; held: boolean; over_limit: boolean };
    // quantity = ordered (this day's subscription) + carried_in (owed from a missed / short drop)
    items: { line: string | null; produce: { id: string; title: string; unit: string; in_store: string }; ordered: string; carried_in: string; quantity: string; unit_price: string; records: any[]; delivered: any[] }[];
    done: boolean;
    state: 'TO_DO' | 'PARTLY' | 'DELIVERED' | 'MISSED';
    missed: any[];
}

export interface DeliveryRound {
    day: string;
    stops: RoundStop[];
    to_load: { produce: string; unit: string; quantity: string; in_store: string }[];
    routes: string[];
    reasons: { key: string; label: string }[];
    summary: { stops: number; delivered: number; missed: number; to_do: number };
}
