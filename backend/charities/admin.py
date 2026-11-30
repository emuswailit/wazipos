from django.contrib import admin

from charities import models

for _m in (models.CharityProfiles, models.CharityWallets, models.CharityOfficers, models.CharityAppeals, models.CharityDonations, models.CharityPayouts):
    admin.site.register(_m)
