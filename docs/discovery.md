# Discovery note: NDR rescue pilot at Dellivery

*Sources: client brief, kick-off call, 2,000 sample NDR events, 300 sample chats, and our own tests of the TMS sandbox.*

## The problem
About 18% of cash-on-delivery parcels fail on the first attempt. Each return (RTO) costs the brand ₹150 to ₹200, and brands are leaving over it. The desk reaches about 35% of these customers, usually after the parcel is already marked for return. **The gap is speed and reach, not persuasion.**

## Users
- **Customer:** a quick fix in their own language, and no spam.
- **NDR desk (40 people):** see every chat, step in, and handle only the hard cases.
- **Ops head:** rescue numbers and cost per rescue.
- **TMS team and couriers:** no duplicate bookings, and calls within the rate limit.

## Today's process
Courier marks a failure → TMS → spreadsheet → someone calls → the result is typed back. The delay comes before the call, and nothing records why a decision was made.

## What the data says
- **Why deliveries fail:** 38% unreachable, 23% address, 14% wants it later, 13% refused, 12% no cash. Each gets its own opening message.
- **Language:** 31% have none on file and none are marked Hinglish, so we open in English and Hindi, then follow the customer.
- **Restraint matters:** 91 of 300 sample chats should not end in a booking, address change, prepaid switch or return.
- **The TMS can mislead:** if an idempotency key is reused for another action, it answers 200 and does nothing. It also accepts slots that have already started. We check both.

## Success metrics
| Metric | Today | 4-week target | Measured as |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | Returned ÷ shipped, against a comparison group |
| Re-attempt success | Unknown | above 70% | Delivered ÷ booked by the agent |
| Median time to resolve | Unknown | under 2 hours | First message → outcome in the TMS |
| First message within 30 minutes | Unknown | every reachable customer | NDR received → first message |
| Cost per rescued parcel | Unknown | under ₹10 | Model and message cost ÷ rescued |
| Double bookings, messages after STOP, money promises | Unknown | 0 | Automated checks |

The sandbox doesn't report delivery results, so our console counts deliveries **booked**. RTO rate and re-attempt success need real courier outcomes.

## Scope
**In:** chat for all five failure reasons in four languages; new slot, corrected address, prepaid switch, confirmed return; TMS write-back; one reminder; opt-out; ops console with takeover.

**Out:** real WhatsApp account (approval outlasts the pilot; the channel is replaceable), discounts and refunds (forbidden), courier routing (other teams), taking payment (the TMS sends the link).

## Risks
| Risk | Response |
|---|---|
| Double booking | One saved write per decision, the same key on every retry, one open decision per shipment |
| Misread message | Repeat the details, wait for a clear yes, and keep the reason on the timeline |
| Personal data in AI logs | Mask names, numbers and pincodes; never send a possible address. An unfamiliar name or place could still slip through |
| Messaging after STOP | Blocked by phone number on our side first, then in the TMS |
| TMS outage | Tell the customer it isn't confirmed, keep retrying, alert ops |

## Questions for the client
1. Should messages wait overnight? "Within 30 minutes" means some would go out at 11pm.
2. What hours are morning, afternoon and evening? We assumed 9 to 12, 12 to 4 and 4 to 8.
3. Does an opt-out cover one brand or all of Dellivery? We assumed all.
4. Can we get delivery outcomes?

## Week 1 of a real rollout
Start with two brands and keep a random 10 to 20% of NDRs on today's process, or we can't tell what the agent changed. Each day, read 50 chats for wrong write-backs and check opt-outs, complaints and handovers. **Pause** on any double booking, any message after STOP, or wrong write-backs above 2%.
