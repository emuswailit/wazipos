# WaziPOS hotspot - walled garden (sites a device may open BEFORE it has paid / logged in)
#
# Run once on each MikroTik router: paste into Terminal (Winbox / WebFig / SSH), or upload
# this file to Files and run:   /import file-name=walled-garden.rsc
# Safe to run again: it first removes the entries it added last time (matched by comment).
#
# Why: the portal footer (wifi/templates/wifi/hotspot/_base.html) and the router's
# login.html link to WaziPOS's WhatsApp, Facebook, Instagram and TikTok. Without these
# entries those links fail until the device is logged in. Calling 0700 829 309 and
# emailing info@wazipos.co.ke need no entries (tel:/mailto: open the phone's own apps).
#
# Limits (be honest with customers):
# - These let the WEB pages load. The WhatsApp / Facebook / Instagram / TikTok APPS use
#   many other servers and mostly won't work until the device is logged in.
# - Phones often show the portal in a small "sign in to network" window that can't open
#   other apps; the links work best when the portal is opened in the normal browser.
# - The big sites change their CDN hosts from time to time; if a page loads half-styled,
#   add the missing host below (the router's /ip hotspot host list shows blocked ones).
#
# To undo:  /ip hotspot walled-garden remove [find comment~"WaziPOS social"]
#           /ip hotspot walled-garden ip remove [find comment~"WaziPOS social"]

# Wrapped in { } so the :local values survive when the script is pasted into Terminal.
{
:local tag "WaziPOS social"

/ip hotspot walled-garden remove [find comment~$tag]
/ip hotspot walled-garden ip remove [find comment~$tag]

# Hosts allowed before login. The portal itself (api.wazipos.co.ke) is set up separately
# and left untouched.
:local hosts {
    "wa.me";
    "api.whatsapp.com";
    "web.whatsapp.com";
    "www.whatsapp.com";
    "static.whatsapp.net";
    "facebook.com";
    "www.facebook.com";
    "m.facebook.com";
    "static.xx.fbcdn.net";
    "scontent.xx.fbcdn.net";
    "instagram.com";
    "www.instagram.com";
    "static.cdninstagram.com";
    "scontent.cdninstagram.com";
    "tiktok.com";
    "www.tiktok.com";
    "m.tiktok.com";
    "lf16-tiktok-web.tiktokcdn-us.com";
    "sf16-website-login.neutral.ttwstatic.com";
    "lf16-cdn-tos.tiktokcdn-us.com"
}

# HTTPS (all of these sites) needs the IP walled garden: the router resolves each name and
# lets its addresses through. The plain walled garden covers HTTP, wildcards included.
:foreach h in=$hosts do={
    /ip hotspot walled-garden ip add action=accept dst-host=$h comment=($tag . " " . $h)
}

:foreach w in={
    "*.whatsapp.com";
    "*.whatsapp.net";
    "*.facebook.com";
    "*.fbcdn.net";
    "*.instagram.com";
    "*.cdninstagram.com";
    "*.tiktok.com";
    "*.tiktokcdn.com";
    "*.tiktokcdn-us.com";
    "*.ttwstatic.com"
} do={
    /ip hotspot walled-garden add action=allow dst-host=$w comment=($tag . " " . $w)
}

:put ("WaziPOS social walled garden: " . [:len [/ip hotspot walled-garden ip find comment~$tag]] . " IP entries, " . [:len [/ip hotspot walled-garden find comment~$tag]] . " host entries")
}
