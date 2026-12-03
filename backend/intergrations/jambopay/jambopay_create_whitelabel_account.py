from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
import requests
from decouple import config

from intergrations.jambopay.get_jp_token import get_auth_token  # the one cached JamboPay token

def create_white_label_account(data):
    errors =[]
    token = get_auth_token()
    
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/account",
            data=data,
            headers=headers,
        )
    result_json=result.json()
    print("RSJ",result_json)
    if "accountNo" in result_json:
        # created=EntityPSPCollectionAccount.objects.create(
        #     entity=user.entity,
        #     psp=psp,
        #     account_number=result_json["accountNo"],
        #     owner=user,
        #     account_type=result_json["accountType"],
        # )

        
        return [], result_json
    else:
        if "message" in result_json:
            for m in result_json["message"]:
                errors.append(m)

            return errors, None