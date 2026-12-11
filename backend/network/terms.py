# network/terms.py — the agent network terms each person accepts before they start.
#
# Plain-language DRAFT (2026-12-11; personal data and next of kin added 2026-12-12): have it reviewed by a lawyer. Changing the wording means a new
# TERMS_VERSION (and TERMS_PUBLISHED); people on an older version are asked to accept again (My network)
# and their role pauses if they haven't within network.terms_grace_days.

TERMS_VERSION = "2026-12-12"
# The day this version took effect: people on an older version have network.terms_grace_days from
# here to accept it (network.services.enforce_grace). Change both together.
TERMS_PUBLISHED = "2026-12-12"

_COMMON = [
    ("Who we are", "WaziPOS (Wazipos Commercial Technologies) runs the agent network. You are an independent "
                   "partner, not an employee of WaziPOS or of the super agent, unless a separate written contract says so."),
    ("One role, one network", "You hold one role only (super agent owner or administrator, agent, or field assistant), "
                              "under one super agent only."),
    ("Your identity", "Your national ID is checked with IPRS, and your phone and email are confirmed. Keep them current. "
                      "Earnings are paid only into a WaziPOS wallet in your own name."),
    ("Honest work", "Never register a business without its owner's consent, invent a business, register your own business "
                    "for a bounty, register the same business twice, or check in from somewhere other than the premises. "
                    "Earnings from such businesses are cancelled or clawed back, and your role may be suspended or ended."),
    ("Customer data", "Use the information of the people and businesses you sign up only to serve them on WaziPOS, as the "
                      "Data Protection Act, 2019 requires. Never share or sell it, and never ask anyone for their PIN or "
                      "password."),
    ("Earnings", "Earnings follow the rates WaziPOS publishes in the app, which can change from the next payout cycle. "
                 "They are added up and paid once per cycle, less withholding tax where the law requires it. Earnings "
                 "are held while you, or anyone above you in the network, is suspended, or while a business is under review."),
    ("Clawbacks", "If a business you were paid for turns out to be fake, a duplicate or your own, what was paid for it is "
                  "taken back from your next earnings."),
    ("Your personal data", "To run the network WaziPOS keeps your name, national ID number and ID photos (checked with IPRS), phone, "
                           "email, KRA PIN, next of kin (if you add one), the businesses you bring in, and your earnings and "
                           "payouts. It uses them to confirm who you are, pay you, withhold and report tax to KRA, prevent fraud and "
                           "answer disputes, and shares them only with KRA, IPRS, the payment provider and your super agent (who sees "
                           "your name, phone, status and earnings). Payout and tax records are kept as long as tax law requires; ID "
                           "photos are deleted some years after you leave, unless you still use WaziPOS. You may ask WaziPOS "
                           "(info@wazipos.co.ke) to see or correct your data, or object to its use, under the Data Protection Act, 2019. "
                           "Accepting these terms is your consent."),
    ("Next of kin", "You may name a next of kin in My network. If you die or can no longer work, WaziPOS may pay what you "
                    "earned to them or to your estate's administrator, after checking the documents."),
    ("Suspension and leaving", "Your super agent (or your agent, for field assistants) or WaziPOS may suspend or end your "
                               "role. You may leave at any time from My network. What you earned before leaving is still "
                               "paid; nothing new is earned after."),
]

TERMS = {
    "SUPER_AGENT": {
        "title": "Super agent terms",
        "sections": [
            ("Your business", "The super agent is a registered business. Its certificate, KRA PIN and (for companies) CR12 are "
                              "true and current, and its owner holds its collection wallet."),
            ("Your agents", "You add and approve your own agents and are responsible for how they work. Suspend anyone who "
                            "breaks these terms. If an agent leaves, move their businesses to another agent so the "
                            "businesses keep their support."),
        ] + _COMMON,
    },
    "AGENT": {
        "title": "Agent terms",
        "sections": [
            ("What you do", "You sign up businesses, help them start trading on WaziPOS, support them, and may hire field "
                            "assistants to help you."),
            ("Your field assistants", "You are responsible for the field assistants you hire. Suspend anyone who breaks "
                                      "these terms."),
            ("Your businesses", "Businesses you bring in stay yours while you are active. If you leave or are ended, your "
                                "super agent may move them to another agent, who then earns their usage share. Bounties "
                                "not yet earned are not paid on businesses that have been moved."),
        ] + _COMMON,
    },
    "FIELD_ASSISTANT": {
        "title": "Field assistant terms",
        "sections": [
            ("What you do", "You help your agent: setting up businesses, adding stock and counting stock. You work while your "
                            "agent and your super agent are active."),
            ("Stock takes", "Count exactly what you see, never change counts after the business has approved them, and "
                            "keep what you learn about a business's stock private."),
        ] + _COMMON,
    },
}


def terms_for(role):
    t = TERMS.get(str(role or "").upper())
    if t is None:
        return None
    return {"role": role, "version": TERMS_VERSION, "title": t["title"],
            "sections": [{"heading": h, "text": x} for h, x in t["sections"]]}
