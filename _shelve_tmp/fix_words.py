import sys
r=sys.argv[1]+'/frontend/'
E=[('components/billing/BillingHub.tsx',"Up to {n} of them can go to SMS, ID checks and WaziPOS AI.","Up to {n} welcome tokens can go to SMS, ID checks and WaziPOS AI."),
('utils/i18n/sw/billing.ts','"Up to {n} of them can go to SMS, ID checks and WaziPOS AI.": "Hadi {n} kati ya hizo zinaweza','"Up to {n} welcome tokens can go to SMS, ID checks and WaziPOS AI.": "Hadi tokeni {n} za kukaribisha zinaweza'),
('components/network/SystemSettingsScreen.tsx','charged {tokens} tokens from {count} businesses.','charged {tokens} tokens. Businesses: {count}.'),
('utils/i18n/sw/network.ts','charged {tokens} tokens from {count} businesses.": "Kwa siku 30 zilizopita ingetoza tokeni {tokens} kutoka kwa biashara {count}."','charged {tokens} tokens. Businesses: {count}.": "Kwa siku 30 zilizopita ingetoza tokeni {tokens}. Biashara: {count}."'),
('components/network/SystemSettingsScreen.tsx','is {day}. Until then it stays free.','is {day}. Until then nothing changes.'),
('utils/i18n/sw/network.ts','is {day}. Until then it stays free.": "','is {day}. Until then nothing changes.": "'),
('utils/i18n/sw/network.ts','Hadi wakati huo ni bure.','Hadi wakati huo hakuna kinachobadilika.')]
for f,a,b in E:
    t=open(r+f,'rb').read(); assert t.count(a.encode())==1,(f,a); open(r+f,'wb').write(t.replace(a.encode(),b.encode()))
print('ok')
