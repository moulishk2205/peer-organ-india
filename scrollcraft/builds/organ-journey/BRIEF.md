# Peer Organ India: organ journey opening

Interviewed in part: placement, chapter content and asset handling were answered by the user.
The remaining topics are authored decisions, labelled as such, within the user's request:
"as it scrolls organs should rotate and then change to another organ ... a smooth transition ...
the best scroll animation people have ever seen".

## The eight topics

1. **Vibe** (authored): clinical night, reverent, precise, alive. References: a specimen held
   under a single theatre lamp; an ECG trace in a dark ward; the hush of an anatomy museum.
2. **Journey** (user): the organ sequence is the opening. Heart, then kidney, then liver,
   then lungs, then the rest of the page.
3. **Energy curve** (authored): quiet open, rising through the four organs, the loudest
   moment at the end of the sequence, calm again for the practical page that follows.
4. **Feeling and the one moment** (authored, below).
5. **What no other site does** (user, seed): an organ that turns under the visitor's own
   scroll and then becomes the next organ, smoothly.
6. **Distance from premium-minimal** (authored): premium-minimal with one maximal act (the peak).
7. **One world or distinct scenes** (authored): one stage, one lamp, the organ is the only
   subject; scenes change by the organ, not by the camera.
8. **Assets** (user): four photographs supplied (heart on black, kidney and lungs on white,
   liver on a fake transparency checkerboard with a visible "pngtree" watermark). Use as sent;
   the user will replace the liver with a licensed image before publishing. No generation.

Chapter content (user): each organ's own facts. Viability hours come from the platform's
allocation policy (heart 6, kidney 36, liver 12, lungs 8). Waiting and transplanted counts come
live from `/api/public/stats`. No invented numbers.

## Journey

1. Recognition: a real heart in the dark, and the promise beside it.
2. Urgency: the heart's six hours.
3. Wonder: the heart comes apart and becomes a kidney.
4. Scale: the longest waiting line.
5. Generosity: one liver can help two people.
6. Breath: lungs, matched to the chest they go into.
7. Realisation (peak): one donor, up to eight lives.
8. Commitment: the page settles into what a hospital does next.

## Feeling curve

| Act | Feeling | Caused by |
|---|---|---|
| Open | Awe, stillness | A photographed heart turning slowly under a warm lamp, a quiet heartbeat, the headline beside it |
| Heart | Urgency | "Six hours." set large, the lamp tightening, live waiting count |
| Morph 1 | Wonder | The heart breaks into thousands of its own cells that stream across the stage and become a kidney |
| Kidney | Weight, then hope | The longest waiting list, living donation and paired exchange |
| Morph 2 | Delight | Cells swirl the other way and settle as a liver |
| Liver | Generosity | "Sometimes two lives": a liver can be split |
| Morph 3 | Lift | The liver rises and opens into lungs |
| Lungs | Breath, calm before the peak | Slow rotation, the quietest copy on the page |
| Peak | Realisation | The lungs split into four streams that build all four organs side by side: "One donor. Up to eight lives." |
| Release | Resolve | The organs rest, the call to action holds, the practical page begins |

**The peak** (act: Peak): "The lungs broke apart and rebuilt into every organ at once, and it
said one donor can save eight lives." It gets the largest scroll span and the quietest act
(lungs) directly before it.

**Tell-someone sentence:** It's the site where a real heart turns in your hands and becomes a
kidney, a liver and lungs, then all of them at once.

**Authored silence:** the half-viewport after the peak, where the four organs rest with no new
copy, is deliberate.

## Grammar and signature move

- **Grammar:** pinned specimen theatre. One sticky stage, one subject, chapters advance by scroll,
  copy anchors alternate (lead, trail, lead, trail, centre). Not filmic one-shot: there is no
  camera flight, the world never moves, only the specimen does.
- **Signature move: the handover.** The organ turns in the lamp light (pseudo-3D rotation with
  directional shading and a contact shadow); at each chapter's end it dissolves into particles
  that carry its own pixel colours, travels across the stage on a swirl, and reassembles as the
  next organ. Everything is a pure function of scroll position, so scrolling back reverses it.
- **Planes:** background lamp glow tinted per organ; an outlined organ name between background and
  subject that slides on its own parallax; the organ; drifting foreground motes; real text above.

## Score

| Beat | Device | Why |
|---|---|---|
| Open | pinned stage + slow scrub rotation | The visitor's own hand turns the heart |
| Heart | kinetic type (large hours numeral) | Urgency is a number |
| Morph 1 | particle dissolve and rebuild (signature) | A change of state, made physical |
| Kidney | parallax type plane | The name slides behind the organ, giving depth |
| Liver | split lamp (two light pools) | "Two lives" made visible |
| Lungs | breathing scale | The quietest act before the peak |
| Peak | particle fan-out into four organs | One becomes many |
| Release | unpin, CTA | The page returns to the reader |
