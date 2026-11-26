# Fairness, non-discrimination and religious preferences

## The question
*"Some people who are Hindu might prefer an organ from a Hindu donor. If they ask for that, can the system match by religion?"*

## The decision: the allocation engine does not, and cannot, use religion
- **Law.** Deceased-donor organs are a public resource allocated by the state under THOTA and NOTTO policy, using medical criteria. A government system that ranks or filters patients by religion would conflict with Articles 14 and 15 of the Constitution (equality and non-discrimination by the State).
- **Safety.** If donor religion were recorded on organ offers, donors would become identifiable and a channel for organ trading would open. That is exactly what THOTA is designed to prevent.
- **Ethics and outcomes.** Every condition placed on an organ makes it harder to place and raises the chance it is discarded, which costs lives. International transplant bodies reject conditional or directed deceased donation on these grounds.
- **Trust.** The public allocation policy has to be the same for everyone, or families stop consenting.

The engine's input type therefore has no religion, caste, income or faith fields. A unit test fails the build if one is ever added.

## What the platform does instead
Faith and culture still matter a great deal in donation decisions, so they are handled where they help and cannot harm:

| Need | Where it is handled |
|---|---|
| A family wants a counsellor of their faith | Pledge and consent forms record `faithCounsellor`; the coordinator arranges it. |
| Funeral rites need the body back quickly (e.g. before sunset or the same day) | `bodyReleaseUrgency` is shown prominently on the donor case so retrieval is planned around it. |
| Rituals, language or dietary needs of a patient | Recipient `care_preferences`, shown to the care team only. |
| A patient feels unable to accept an organ for personal or religious reasons | They can decline an offer through their transplant team (reason code "Patient declined"). They keep their place on the list, and **no donor details are ever disclosed**. |
| Questions about whether a faith permits donation | The public *Learn* page and the counsellor network. |
| Living donation | Donors choose whom they give to (a relative or spouse, or others with Authorisation Committee approval). That is directed by law, through the committee, not by the matching engine. |

## Equity monitoring
The Analytics screen compares the waiting list with transplants by sex and district, and shows the sex split of living donors. In India most living kidney donors are women while most recipients are men, so this is monitored openly. SOTTO officers can adjust policy weights through the versioned, two-person policy process.
