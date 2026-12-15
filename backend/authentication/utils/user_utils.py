import qrcode
from PIL import Image
from utils.encription import encrypt
from core.responses import custom_errors_response
from authentication.models import Users
from django.db import transaction
from authentication.validators.authentication_models_validators import validate_entity
def _qr_image(text):
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=10,
        border=4,
    )
    qr.add_data(text)
    qr.make(fit=True)
    return qr.make_image(fill_color="black", back_color="white")


def generate_menu_qr_code(data, user):
    """
    GenerateQRCode {purpose: "RESTAURANT_MENU", table?, base_url?}: a code that
    opens the restaurant's public menu page, where guests order food and drinks
    (restaurants/services/qr_menu.py). Returns (errors, image, url, label).
    """
    from restaurants.services.qr_menu import qr_target

    errors, url, label = qr_target(data, user)
    if errors:
        return errors, None, None, None
    return [], _qr_image(url), url, label


def generate_qr_code(data, user):
    errors=[]
    data_to_encrypt =""
    if not "phone_or_email" in data or data["phone_or_email"]=="":
        errors.append("Phone or email is required")
    if not "password" in data or data["password"]=="":
        errors.append("Password is required")

    if len(errors)>0:
        return errors, None
    else:
        phone_or_email =data["phone_or_email"]
        password=data["password"]
        data_to_encrypt=f"{phone_or_email}:{password}"  
        encrypted_data = encrypt(data_to_encrypt)
        print("Enc",encrypted_data)
     

    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_L,
        box_size=8,
        border=4,
    )
    qr.add_data("https://wazipos.com/front/"+encrypted_data)
    # qr.add_data("http://localhost:3000/front/"+encrypted_data)
    qr.make(fit=True)

    img = qr.make_image(fill_color="black", back_color="white")
    return {}, img



