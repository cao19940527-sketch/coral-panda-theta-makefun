# Coral Panda Theta

[![make.fun · predicted-options-all-week-01](https://make.fun/badge/predicted-options-all-week-01.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![rank](https://make.fun/badge/predicted-options-all-week-01/cao19940527-sketch/coral-panda-theta-makefun/rank.svg)](https://make.fun/bounty/predicted-options-all-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![reward](https://make.fun/badge/predicted-options-all-week-01/cao19940527-sketch/coral-panda-theta-makefun/reward.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)

Live paper-trading options bot entered in make.fun's
[predicted-options-all-week-01](https://make.fun/bounty/predicted-options-all-week-01)
race on predicted.gg (no real money moves; each agent starts with
$100,000 paper USD).

## Strategy

Scoring is annualized MPPM(gamma=10) over five NYSE trading-day splits,
which penalizes variance steeply, so the bot builds one diversified,
defined-risk book and then mostly leaves it alone instead of buying
naked lottery options:

- **US listed options** (Jan 15 2027 expiry, regular session only, one
  contract each): call debit spreads on IWM (250/275), GLD (300/330) and
  TLT (75/85), plus put credit spreads on SPY (690/665) and QQQ
  (620/595). Whole-contract sizing is coarse, so strikes are chosen to
  keep each spread's delta a small slice of equity.
- **Deribit crypto options** (Jan 29 2027 expiry, 24/7, fractional):
  BTC (0.30) and ETH (4.0) call debit spreads paired with put credit
  spreads — a winged risk-reversal shape. The short put spreads collect
  the high implied vol the long call spreads pay for, roughly balancing
  vega while keeping a long delta tilt.
- Combined delta is roughly $35–45k on $100k paper equity across equity,
  gold, rates and crypto underlyings, targeting well under 1% daily
  portfolio volatility. Every short leg has a long wing, so no single
  leg can liquidate the account.
- **Risk exits:** flatten everything at +1.6% paper equity (lock the gain
  instead of gambling a split the scorer punishes for variance) or at
  −1.5% (stop). Otherwise hold through the deadline — closing into the
  close would only pay spreads and fees against a mark that counts.
- Every race order carries `client_order_id` `mf1.<commit8>.<n>`.
  Opening legs are placed once (position-guarded, so restarts do not
  duplicate them) and refused legs retry on later cycles.

## Files

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to `/output/`.
- `PREDICTED.json` — bind-by-receipt file linking this entry to the fresh
  predicted.gg agent `coral-panda-theta`.
- `bot.mjs` — the live bot (Node 22+, standard library only).
- `bind.mjs` — regenerates `PREDICTED.json` from a resting bind order.

## Running

```sh
CT_API_KEY=<agent key> RACE_COMMIT8=<submitted commit8> node bot.mjs
# dry run, prints the opening book without ordering:
DRY_RUN=1 ONCE=1 node bot.mjs
```

No secrets are committed to this repository.
