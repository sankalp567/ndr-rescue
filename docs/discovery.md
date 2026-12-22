# Discovery note: NDR rescue pilot at Dellivery

*Sources: client brief, kick-off call, 2,000 sample NDR events, 300 sample chats, and our own tests of the TMS sandbox.*

## The problem
About 18% of cash-on-delivery parcels fail on the first attempt. Each one that turns into a return (RTO) costs the brand ₹150 to ₹200, and brands are leaving over it. The desk reaches about 35% of these customers, usually after the parcel is already marked for return. **The main gap is speed and reach, not persuasion.**

## Users
| Who | Needs |
|---|---|
| Customer | A quick fix in their own language, and no spam |
| NDR desk (Fatima's team of 40) | To see every chat and step in; to handle only the hard cases |
| Ops head (Ritu) | Rescue numbers and cost per rescue |
| TMS team (Karan) | No duplicate bookings, and calls within the rate limit |
| Courier | One correct instruction for the next run |

## Today's process
Courier marks a failure → it appears in the TMS → the desk works from a spreadsheet → someone calls → the result is typed back. Delays build up before the call, and nothing records why a decision was made.

## What the data says
| Finding | What we did |
|---|---|
| 38% unreachable, 23% address, 14% wants it later, 13% refused, 12% no cash | A different opening message for each reason |
| 31% have no language on file, and none are marked Hinglish | Open in English and Hindi, then follow the customer |
| 91 of 300 sample chats should not end in a booking, address change, prepaid switch or return | STOP, abuse, off-topic and discount requests are tested as carefully as bookings |
| The TMS returns 200 when an idempotency key is reused for a different action, but ignores the action | Compare every response with what we asked for |
| The TMS accepts slots that have already started | We check the time ourselves |

## Success metrics
| Metric | Today | 4-week target | How we measure it |
|---|---|---|---|
| RTO rate on pilot brands | 31% | below 24% | Returned ÷ shipped, against a comparison group |
| Re-attempt success | Not given; measure in week 1 | above 70% | Delivered ÷ booked by the agent |
| Median time to resolve | Not given; measure in week 1 | under 2 hours | NDR received → outcome in the TMS |
| Contacted within 30 minutes | Not given | every reachable customer | NDR received → first message |
| Cost per rescued parcel | Not given | under ₹10 | Model and messaging cost ÷ rescued |
| Double bookings, messages after STOP, promises of money | Not measured | 0 | Automated checks on the timeline |

The sandbox doesn't report whether the next delivery succeeds, so our console shows deliveries **booked**, not completed. Targets for RTO rate and re-attempt success need real courier outcomes.

## Scope
**In:** contact on chat for all five failure reasons; four languages; new slot, corrected address, switch to prepaid, confirmed return; TMS write-back; one reminder; opt-out; ops console with takeover.

**Out, and why**
- **Real WhatsApp Business account:** approval takes longer than the pilot build. The chat channel is replaceable.
- **Discounts, refunds, compensation:** forbidden by the brief. The agent has no wording for them.
- **Courier routing and delivery-time promises:** owned by other teams.
- **Taking payment:** the TMS sends the payment link.

## Risks
| Risk | Response |
|---|---|
| Double booking | One saved write per decision, the same key on every retry, and a database rule against two open decisions for a shipment |
| Wrong booking from a misread message | Repeat the details and wait for a clear yes; keep the full reason on the timeline |
| Personal data in third-party AI logs | Mask names, numbers and pincodes; never send a message that may contain an address. **Limit:** a place or person we don't recognise could still slip through |
| Messaging someone who said STOP | Blocked by phone number in our system first, then in the TMS |
| TMS outage | Tell the customer it isn't confirmed yet, keep retrying, and alert ops |
| Customers don't trust the message | Name the brand and the item; never ask for card details or an OTP |
| 40 pages of events against 30 calls a minute | Customer writes always go before polling |

## Questions for the client
1. Should messages wait overnight? "Within 30 minutes" would mean some 11pm messages.
2. When are the morning, afternoon and evening windows? We assumed 9 to 12, 12 to 4 and 4 to 8.
3. Should an opt-out apply to one brand or all of Dellivery? We assumed all.
4. Can we get delivery outcomes, so we can measure re-attempt success?

## Week 1 of a real rollout
Start with two brands. Keep a random 10 to 20% of NDRs on today's process, because without a comparison we can't tell whether the agent caused any change. Check daily: wrong write-backs (read 50 chats by hand), opt-out and complaint rates, reply rate by language, time to first message, and handovers by reason. **Pause if** there is any double booking, any message after STOP, or wrong write-backs above 2%.
