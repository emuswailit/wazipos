from django.contrib import admin

from farms import models as m

for model in (m.FarmPlot, m.FarmTask, m.FarmEquipment, m.FarmInput, m.FarmProduce, m.FarmHarvest, m.Animal,
              m.AnimalEvent, m.MilkRecord, m.Flock, m.FlockDaily, m.HouseReading, m.Planting, m.FarmProject,
              m.FarmBalanceItem):
    admin.site.register(model)
