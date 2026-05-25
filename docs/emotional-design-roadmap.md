# Riko Emotional Design Roadmap

_Owner: Riko Design · Effective May 2026 · Living document._

---

## Why now — the Phantom signal

> "Polish builds trust. Treat visual details, motion, and transitions as
> core product features. Keep the design approachable with friendly
> visuals to make heavy topics feel lighter, and build flows that make
> sense to everyday people, not just pros."
> — Brandon Millman, Phantom CEO (paraphrased from the article that
> prompted this roadmap)

Riko's space is books, GST, TDS, reconciliation. That's the same
intimidation tax crypto wallets paid before Phantom. The user is a
founder who wakes up worried about cash, an accountant who has to
get the number right, an owner who doesn't speak finance.

Useful isn't enough anymore — APIs and AI mean every competitor can
ship the same features within months. The long-term edge is **how the
product makes you feel when you close the tab**. For Riko specifically:
the moment the founder sees ₹12.6L land, the moment GSTR-3B files
clean, the moment a reminder turns into a receipt — those need to
feel like wins, not log lines.

## The three reference apps

| App | Edge | Riko translation |
|---|---|---|
| **Duolingo** | Character animation + celebrate small wins | Animated brand mark + bloom on every "money landed" event |
| **Phantom** | Playful mascot in intimidating space | Riko orbital mark as friendly presence over a serious data layer |
| **Revolut** | Tactile data + polished onboarding | KPI cards that lift on hover, charts that glow under finger, 3D voucher card moments |

## The mascot system — RikoMark as living presence

The brand manual section 02 already defines the mark (circle crossed
by an orbital arc terminating in a dot — *"a globe with a satellite ...
sits above the books"*). The orbit reads top-right to bottom-left.

Until this roadmap, the mark shipped as a static gradient square with
an "R" letter. We now ship it as `<RikoMark>` with four modes:

| Mode | Trigger | Motion |
|---|---|---|
| **idle** | Default — Riko is here | 8s gentle orbit |
| **thinking** | Async work, queued state, sync running | 1.2s fast orbit + pulsing halo |
| **celebrating** | Money landed, GST filed, reminder worked | 1 fast sweep + 6-particle green bloom + outer radial glow |
| **worried** | Runway <3mo, P1 overdue >90d, GST late | 12s tight slow orbit + orange tint |

Sizes per manual: 16 (favicon), 28 (chrome), 56–96 (featured),
watermark (35–50% opacity).

## Restraint rules

Emotional design backfires the moment it feels like a slot machine.
Calibration matters more than the animation itself.

1. **Celebrate state transitions, not renders.** The bloom fires when
   approved → executed, not every time the row re-renders.
2. **Celebrations are short.** 1.1s max for bloom, 1.4s max for mode.
3. **One celebration per moment.** If a payment lands while a reminder
   is also celebrating, debounce — don't stack.
4. **Worried mode is rare.** If everything is worried, nothing is.
   Reserved for genuine urgency (<3mo runway, statutory deadlines <7d).
5. **Reduced-motion respect.** Honor `prefers-reduced-motion` —
   celebrations collapse to a single 200ms color flash, idle orbit
   stops, thinking pulse stops.
6. **Sound is opt-in.** Audio only if user enables in Settings, default off.

---

## Phase 0 — Foundation **[DONE · May 23]**

- ✅ `<RikoMark>` component with 4 modes + `RikoMarkBadge` + `useCelebratingPulse` hook
- ✅ Sidebar chrome — replaced gradient `R` square
- ✅ Agent proposal cards — small (12px) mark in meta line, mode tracks proposal lifecycle
- ✅ Money-landed celebration when proposal `approved → executed`:
  - Mark goes to celebrating for 1.4s
  - Expected-value chip pulses scale + color
  - Radial green glow blooms for 1.1s

## Phase 1 — Mascot Ubiquity **[DONE · May 25]**

Every remaining static "R" or gradient-square brand placement gets
replaced with `<RikoMark>` so the brand has one signature, not five.

**Shipped:**
- ✅ Mobile top-of-screen header — gradient-R square in `src/app/page.tsx`
      swapped for `<RikoMark size={28} mode="idle" />` (the only real
      legacy placement still in the tree at close-out)
- ✅ Sidebar chrome — already shipped in Phase 0 (`<RikoMark size={36} />`)
- ✅ Chat avatar in `chat.tsx` — shipped during Phase 0 sweep
- ✅ Agent proposal cards — shipped during Phase 0 sweep

**De-scoped from Phase 1 (no existing static placement to swap):**

These surfaces from the original Phase 1 plan turned out to have no
brand mark at all — they're plain-text headers today. Adding a
`<RikoMark>` to them is a brand-presence *addition*, not a Phase 1
swap. Moved to a future "Brand Presence Polish" pass so we don't
conflate de-duplication work with new design surface area:

- More drawer brand header
- WhatsApp modal Riko-from line
- Set-auto-reminder modal headline avatar
- Auto-reminder catch-up modal header
- Bulk import modal "from Riko" footer
- Settings → user profile area
- Empty-state placeholders that reference Riko

**Acceptance:** ✅ zero `>R</span>` letter-as-logo grep matches outside
test fixtures.

## Phase 2 — Mode Activation **[next, ~3 days]**

Mount the four modes against real triggers across the product so the
mascot isn't decorative — it tracks the system's actual state.

**Worried (orange tight orbit) — only when genuinely urgent:**
- Dashboard alert strip when runway < 3 months
- Outstanding hero when P1 >90d overdue exists
- GST Header when statutory deadline within 7 days
- Reminders when WABA credits < 200

**Thinking (fast orbit + halo) — async / sync activity:**
- Chat loading state (replace current spinner)
- "Synced from Tally · 2h ago" indicator goes thinking during a live sync
- Bank Recon "matching..." during live match
- Bulk-import upload step

**Celebrating (one sweep + bloom) — real wins:**
- GST filing success (current Demo: tap "File GSTR-3B")
- Payment received (Outstanding row when receipt voucher comes in)
- Reminder converted to payment (Reminder monitor row attribution moment)
- Bank reconciliation match found
- Approval flow: voucher posted to Tally
- Streak milestone (e.g., "10th reconciliation this month")

**Idle (default):** everywhere else.

## Phase 3 — Tactile Data **[Revolut polish, ~4 days]**

Make data feel touchable. Charts should respond to fingers. Numbers
should respond to your cursor. Cards should respond to the lift.

- [ ] KPI cards: 2px lift + soft shadow on hover (Dashboard, Outstanding, GST)
- [ ] Charts: glow under cursor on hover, tooltip with vertical line
- [ ] Chart drag: soft accent fill follows the gesture
- [ ] Receipt voucher card flip animation when approved (Revolut card moment)
- [ ] Bank statement entry → "match found" reveal animation
- [ ] Numbers that change (live updates): brief flash green for ↑ red for ↓
- [ ] Sparklines: small dot at hover position with tooltip
- [ ] Aging bars: tint pulse on the bucket being hovered

## Phase 4 — First Impressions **[~3 days]**

The first 10 seconds set whether the founder trusts the product. Two
moments matter most: empty chat, and onboarding (Tally connect).

- [ ] Empty chat hero: 96px RikoMark idle, *"Ask anything · every number cites its ledger"* in Instrument Serif italic, persona-aware prompts below
- [ ] Onboarding step transitions: 200ms slide + fade, mark goes thinking during the connect step then celebrating when first sync completes
- [ ] First proposal ever received: small "Riko has its first answer for you" intro modal with celebrating mark
- [ ] Empty-state for any list (Reports, Outstanding when nothing overdue): idle mark + friendly copy in brand voice
- [ ] Page route transitions: 150ms opacity + 4px y-translate (subtle, never jarring)

## Phase 5 — Sound & Haptics **[~2 days, mobile-first]**

- [ ] Soft "money landed" chime on celebrating state (mobile only, off by default)
- [ ] iOS haptic feedback on celebrating state (impact medium)
- [ ] iOS haptic feedback on worried state (impact heavy, one tap)
- [ ] Settings toggle: "Sound & haptics on key events" (default off — opt-in)
- [ ] Voice notes from Riko on key WhatsApp moments (further out — Phase 6)

## Phase 6 — Personality Expansion **[~1 week, post-MVP]**

Once the foundation is dependable, Riko can develop a voice.

- [ ] Persona-aware mascot reactions: bigger celebration for Owner role
  ("Yogesh, you saved ₹14L this week"), tighter celebration for CA
  (numbers-first, less party)
- [ ] Streak system: filing streak (months), reconciliation streak (days), reminder-to-payment streak
- [ ] Riko voice notes on WhatsApp (10s audio summary of weekly recap, in Hinglish, in Yogesh's preferred language)
- [ ] Seasonal moments: Diwali, FY closing, GST filing month
- [ ] Personality drift: mascot reacts to user behaviour over time (dismissive of repeat-dismissed proposal types, more confident with high-engagement users)

---

## Motion timing standard

| Event | Duration | Easing |
|---|---|---|
| Hover lift | 150ms | ease-out |
| Page route enter | 220ms | spring(280, 28) |
| Mode change (mark) | 350ms cross-fade | ease-out |
| Celebration bloom | 1.1s | ease-out |
| Celebrating mode total | 1.4s | (returns to idle) |
| Tooltip appearance | 120ms | ease-out |
| Modal open | 180ms | ease-out + scale 0.98→1 |
| Reduced-motion collapse | 200ms color flash only | linear |

## Accessibility commitments

- All motion respects `prefers-reduced-motion: reduce`
- All celebration moments have a text equivalent ("Receipt posted · ₹5.24L credited")
- Focus rings stay Riko Green at 2px + 2px offset (per brand manual)
- Mark has `role="img"` and a sensible `aria-label` everywhere it appears
- Worried mode never relies on color alone — pairs with text + icon

## Measurement & calibration

We need to know if this is working before we ship Phase 4+.

- **Activation:** first-week DAU of new tenants before/after
- **Engagement:** average proposals approved per session before/after
- **Retention:** D7 / D30 of free-tier tenants before/after
- **Qualitative:** NPS open-text mentions of "feels", "polished", "alive", "trustworthy"
- **Anti-metric:** rage-click rate on celebrating mark (>2/session = dial back)

If celebration moments increase approval rate without increasing
rage-click rate, the calibration is right. If approval rate is flat
but rage-clicks go up, the bloom is too long or too frequent — pull
it back.

---

## What's NOT in this roadmap (deliberate skips)

- **Gamification beyond streaks.** No XP, no badges, no leaderboards.
  Riko is a finance product; turning AR collections into a video game
  would erode trust.
- **Confetti / fireworks.** Bloom + glow only. Confetti reads juvenile
  in a B2B finance context.
- **Character speech bubbles.** The mark expresses through motion, not
  dialogue. Voice belongs to the LLM-rendered text.
- **Skins / themes.** Brand colour is brand colour. One identity.

---

## Risks

1. **Performance.** Framer Motion path animations and bloom particles
   need to run at 60fps on mid-range Android. Test on Pixel 6a baseline.
2. **Battery.** Persistent idle orbit on mobile drains battery. Mitigate:
   pause orbit when tab is not visible (Page Visibility API), reduce
   orbit FPS when on low-power mode.
3. **Calibration drift.** Once teams start adding celebrations
   liberally, the budget for "this is special" erodes. Need design
   review gate before any new celebration ships.

---

## Phase 0 commit references

- `27d48d0` — `feat(brand): animated RikoMark mascot + money-landed celebration`
- Brand Manual v1.0 — `e90d6f9` — `feat(brand): apply Riko Brand Manual v1.0 across the board`

## Phase 1 commit references

- `b60dc22` — `docs+feat(brand): emotional design roadmap + Phase 1/2 mascot sweep`
- `522c59c` — `feat(brand): use production Riko logo from rikoai.in for idle state`
- `a55fc60` — `fix(brand): use exact production SVG for RikoMark — kill the JPEG bug`
- (this PR) — `feat(brand): swap mobile header gradient-R for RikoMark · close Phase 1`
