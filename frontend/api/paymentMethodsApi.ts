import { ApiResponse } from "apisauce";
import client from "./client";
import clientWithCache from "./clientWithCache";

interface PaymentMethodItem {
    id: string;
    title: string;
    description?: string;
}

interface PaymentAccountItem {
    id: string;
    account_name: string;
    account_number: string;
    provider_name: string;
}

interface PaymentsApiContract {
    getPaymentMethodsAction: (data?: Record<string, any>) => Promise<ApiResponse<PaymentMethodItem[]>>;
    getPaymentAccountsAction: (data?: Record<string, any>) => Promise<ApiResponse<PaymentAccountItem[]>>;
    sellerTakesMobileMoney: (seller: string) => Promise<ApiResponse<any>>;
}

const getPaymentMethodsAction = (data?: Record<string, any>): Promise<ApiResponse<any>> => {
    return clientWithCache.post("/payments/methods/filter", data);
};

const getPaymentAccountsAction = (data?: Record<string, any>): Promise<ApiResponse<any>> => {
    return client.post("/payments/accounts", data);
};

/** Does this business take mobile money (it has an open business wallet)? Reply key: seller. */
const sellerTakesMobileMoney = (seller: string): Promise<ApiResponse<any>> =>
    client.post("/payments/methods/filter", { action: "GetSellerTakesMobileMoney", seller });

const apiExportInstance: PaymentsApiContract = {
    getPaymentMethodsAction,
    getPaymentAccountsAction,
    sellerTakesMobileMoney,
};

export default apiExportInstance;
