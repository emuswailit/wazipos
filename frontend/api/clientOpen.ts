import { create } from "apisauce";
import { withClientHeaders } from "@/utils/clientContext";

const apiClient = create({
    baseURL: "https://api.wazipos.co.ke/api/v1/",
    // baseURL: "http://127.0.0.1:8000/api/v1/",
    headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
    },
});

// Source (web / Android / iOS): sign-ins record which kind of device they came from.
withClientHeaders(apiClient);

export default apiClient;
