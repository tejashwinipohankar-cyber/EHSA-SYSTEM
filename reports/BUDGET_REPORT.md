# EHSA Budget Report

**Pricing snapshot:** 2026-12-08  
**Currency:** Indian rupees (INR)  
**Basis:** Actual project configuration plus the official MSG91 India-to-India
SMS price page. This is not a vendor quote or an invoice.

## Current configured costs

The checked-in setup runs Node.js, Flask and SQLite locally. No hosting,
domain, managed database, email, monitoring, CDN, or cloud-backup provider is
selected in the project configuration. A root `.env` file is absent. The
project's MSG91 integration is optional and disabled until the institution
sets its own credentials. No live SMS notification rows were present.

| Cost area | Current evidence | Current price/cost |
|---|---|---|
| Application hosting | Local Node and Flask processes | No configured hosting subscription evidenced; machine, electricity and Internet costs are unknown |
| Database | Local SQLite files | No managed database service configured; backup storage/retention cost is not specified |
| Domain / HTTPS | No domain or certificate provider configured | Not estimable until selected |
| Email | No email service configured | Not estimable |
| SMS | MSG91 integration exists but is not configured; no live sends verified | No current usage evidenced; production price depends on message count, segments, route and DLT requirements |
| Monitoring / CDN / cloud storage | No provider configured | Not estimable |

**Observed third-party recurring spend configured by this project:** none
identified. This does **not** verify the owner's invoices or imply that
operating the local computer is cost-free.

## Optional SMS scenario — official MSG91 rate card

The [official MSG91 India-to-India SMS pricing page](https://msg91.com/in/pricing/sms)
showed the following rates when checked on 2026-12-08. It lists prices
exclusive of 18% GST:

| Published quantity tier | Published rate | Pre-tax amount | Amount with 18% GST |
|---:|---:|---:|---:|
| 5,000 SMS | ₹0.25/SMS | ₹1,250.00 | ₹1,475.00 |
| 16,500 SMS | ₹0.20/SMS | ₹3,300.00 | ₹3,894.00 |
| 30,000 SMS | ₹0.18/SMS | ₹5,400.00 | ₹6,372.00 |
| 60,000 SMS | ₹0.17/SMS | ₹10,200.00 | ₹12,036.00 |
| 1,17,648 SMS | ₹0.17/SMS | ₹20,000.16 | ₹23,600.19 |
| 4,50,000 SMS | ₹0.17/SMS | ₹76,500.00 | ₹90,270.00 |
| 9,62,500 SMS | ₹0.16/SMS | ₹1,54,000.00 | ₹1,81,720.00 |

Illustrative usage only:

- **240 students × one SMS each:** 240 message equivalents × ₹0.25 = ₹60.00
  before GST (₹70.80 including 18% GST at that rate). The displayed
  rate-card tier starts at 5,000 SMS, shown as ₹1,250 + GST = **₹1,475**;
  the small-scenario calculation is not a claim that MSG91 sells 240-message
  bundles.
- **1,000 students × one SMS each:** 1,000 message equivalents × ₹0.25 =
  ₹250.00 before GST (₹295.00 including GST at that rate). The same
  5,000-SMS tier may be the minimum listed purchase; confirm account terms
  before budgeting.

Actual billing can differ if a message spans multiple SMS segments or if
route, DLT registration/template, sender, taxes, or negotiated rates add
charges. SMS delivery is not currently enabled or tested against MSG91.
Rates are a dated public snapshot and should be confirmed with MSG91 before
purchase.

## Deployment and scale budget

No production host or database provider is selected, and the project currently
uses two separate data stores. Therefore a reliable monthly/annual production
total cannot be calculated from the inspected configuration. Hosting, domain,
backup retention, monitoring, email and managed database prices are **NOT
ESTIMABLE** until the institution selects a provider, availability target,
traffic/storage estimate, retention policy and deployment region. No cloud
pricing estimate has been invented.
