#!/usr/bin/env python3
"""Regenerate the news-labeling figures (fig1/fig2/fig3) as PNGs in this directory.

    python docs/news-labeling/figures/make_figures.py

All numbers are inlined below (from run 2026-07-05-c + the held-out transfer eval) so this file
is self-contained and hand-editable — tweak a value or a style constant and re-run. Style:
light theme, Okabe-Ito CVD-safe palette + DeepSeek brand blue (#4e6afe) for the optimized arm.
"""
import os
import itertools
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter
from matplotlib.patches import Patch

HERE = os.path.dirname(os.path.abspath(__file__))

# ---- palette ---------------------------------------------------------------
INK, MUTED, FAINT = "#1a1d21", "#5f6b76", "#aeb4ba"
DEEPSEEK = "#4e6afe"          # optimized prompt (θ*) — DeepSeek brand blue
BASEGRAY = "#c9ccd1"          # base prompt (θ₀)
TRAIN, DEV, SEL = "#0072B2", "#E69F00", "#009E73"   # fig2 (Okabe-Ito)
STUDENT, HAIKU, SONNET, OPUS = "#009E73", "#9ecae1", "#4292c6", "#084594"  # fig3 tiers


def _style():
    plt.rcParams.update({
        "figure.dpi": 200, "savefig.dpi": 200, "savefig.bbox": "tight", "savefig.pad_inches": 0.3,
        "font.size": 11, "font.family": "sans-serif",
        "figure.facecolor": "white", "axes.facecolor": "white",
        "axes.edgecolor": "#d0d5da", "axes.linewidth": 1.0,
        "axes.spines.top": False, "axes.spines.right": False,
        "axes.grid": True, "axes.axisbelow": True, "grid.color": "#eef0f2", "grid.linewidth": 1.0,
        "text.color": INK, "axes.labelcolor": MUTED, "axes.titlecolor": INK,
        "xtick.color": MUTED, "ytick.color": MUTED, "xtick.labelsize": 9.5, "ytick.labelsize": 9.5,
        "axes.titlesize": 12, "axes.labelsize": 10.5, "legend.frameon": False, "legend.fontsize": 9.5,
    })


# ============================================================================
# fig1 — the benchmark result (held-out transfer, 2x2: model x prompt)
# ============================================================================
def fig1():
    # held-out J-Score (blind set, n=15) and notional cost (USD, 15 items)
    J = {"f0": 0.875, "fs": 0.9095, "p0": 0.9577, "ps": 0.9816}
    C = {"f0": 70699*9e-8 + 13776*1.8e-7, "fs": 118313*9e-8 + 19805*1.8e-7,        # deepseek-flash rates
         "p0": 70834*4.35e-7 + 22464*8.7e-7, "ps": 118396*4.35e-7 + 26123*8.7e-7}  # deepseek-pro rates
    xf, xp = [0, 0.82], [2.1, 2.92]
    xall = xf + xp
    cols = [BASEGRAY, DEEPSEEK, BASEGRAY, DEEPSEEK]
    # '///' hatch marks θ* on Pro = TRANSFER (θ* was trained on Flash)
    hatch = [None, None, None, "///"]

    fig, (a1, a2) = plt.subplots(1, 2, figsize=(9.0, 5.4))
    for ax in (a1, a2):
        ax.set_xticks([0.41, 2.51])
        ax.set_xticklabels(["DeepSeek V4 Flash", "DeepSeek V4 Pro"], fontsize=10, color=INK)
        ax.set_xlim(-0.62, 3.54); ax.tick_params(length=0)

    # (a) Quality — y starts at 0.6 to make the comparison legible (values live in 0.87–0.98)
    bars = a1.bar(xall, [J[k] for k in ("f0", "fs", "p0", "ps")], width=0.74, color=cols, zorder=3,
                  edgecolor="white", linewidth=0.8)
    for b, h in zip(bars, hatch):
        if h:
            b.set_hatch(h); b.set_edgecolor("white")
    for x, k in zip(xall, ("f0", "fs", "p0", "ps")):
        a1.text(x, J[k] + 0.006, f"{J[k]:.3f}", ha="center", fontsize=9.5, color=INK)
    a1.set_ylim(0.7, 1.02); a1.set_ylabel("J-Score (agreement vs. gold)")
    a1.set_title("(a) Quality", loc="left", pad=6)

    # (b) Cost
    ymax = max(C.values()) * 1.18
    a2.bar(xall, [C[k] for k in ("f0", "fs", "p0", "ps")], width=0.74, color=cols, zorder=3,
           edgecolor="white", linewidth=0.8)
    for x, k in zip(xall, ("f0", "fs", "p0", "ps")):
        a2.text(x, C[k] + ymax*0.02, f"${C[k]:.3f}", ha="center", fontsize=9.5, color=INK)
    a2.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"${v:.2f}"))
    a2.set_ylim(0, ymax); a2.set_ylabel("Cost — USD (15 held-out items)")
    a2.set_title("(b) Cost", loc="left", pad=6)

    # legend (outside the bars, top-right) + title/subtitle
    fig.legend(handles=[Patch(color=BASEGRAY, label="Base prompt (θ₀)"),
                        Patch(color=DEEPSEEK, label="Optimized prompt (θ*)"),
                        Patch(facecolor=DEEPSEEK, hatch="///", edgecolor="white",
                              label="/// θ* transferred (trained on Flash)")],
               loc="upper right", bbox_to_anchor=(0.99, 0.99), ncol=1, fontsize=9)
    fig.text(0.015, 0.965, "Benchmark: News Labeling Evaluation", fontsize=14, fontweight="medium", color=INK)
    fig.text(0.015, 0.918, "Held-out transfer of the optimized prompt across two models (n = 15 blind items).",
             fontsize=9.5, color=MUTED)
    # footnotes
    fig.text(0.015, 0.045,
             "*  Task: SEC 8-K / EX-99 filings → {title, abstract, summary, events (19), topics (43)}. "
             "Held-out = 15 cross-sector filings (5 non-MAG7 tickers), unseen in training.",
             fontsize=7.6, color=MUTED)
    fig.text(0.015, 0.012,
             "** J-Score = weighted agreement vs. frozen gold: 0.35·events + 0.30·topics + "
             "0.25·summary + 0.10·abstract. Gold: Sonnet-5 @ max-effort (2 passes + reconcile); judge: fixed Sonnet.",
             fontsize=7.6, color=MUTED)
    fig.subplots_adjust(top=0.80, wspace=0.24, left=0.085, right=0.985, bottom=0.14)
    fig.savefig(os.path.join(HERE, "fig1_heldout_bar.png")); plt.close(fig)


# ============================================================================
# fig2 — training trajectory (train / dev J-Score over rounds)
# ============================================================================
def fig2():
    r = [1, 2, 3, 4, 5]
    tr = [0.9570, 0.9330, 0.9380, 0.9783, 0.9825]
    dv = [0.891925, 0.8660, 0.90625, 0.9242, 0.9264]
    fig, ax = plt.subplots(figsize=(6.6, 4.2))
    ax.plot(r, tr, "-o", color=TRAIN, lw=2.2, ms=6.5, mfc=TRAIN, mec="white", mew=1.2, label="train (n=30)", zorder=3)
    ax.plot(r, dv, "-o", color=DEV, lw=2.2, ms=6.5, mfc=DEV, mec="white", mew=1.2, label="dev (n=16)", zorder=3)
    ax.scatter([5], [dv[-1]], s=230, facecolors="none", edgecolors=SEL, lw=2.2, zorder=4)
    ax.annotate("selected", (5, dv[-1]), xytext=(-8, -20), textcoords="offset points",
                color=SEL, fontsize=9.5, ha="right", fontweight="medium")
    ax.annotate(f"{tr[-1]:.3f}", (5, tr[-1]), xytext=(10, -1), textcoords="offset points", color=TRAIN, fontsize=10, fontweight="medium")
    ax.annotate(f"{dv[-1]:.3f}", (5, dv[-1]), xytext=(10, 7), textcoords="offset points", color=DEV, fontsize=10, fontweight="medium")
    ax.set_xticks(r); ax.set_xlabel("round"); ax.set_ylabel("J-Score (agreement vs. gold)")
    ax.set_ylim(0.84, 1.0); ax.set_xlim(0.8, 5.5)
    ax.text(0, 1.015, "run 2026-07-05-c · deepseek-v4-flash · head_num=0",
            transform=ax.transAxes, fontsize=9.5, color=MUTED, va="bottom")
    ax.set_title("Training trajectory — news-labeling", loc="left", pad=26)
    ax.legend(loc="lower right")
    fig.savefig(os.path.join(HERE, "fig2_train_dev.png")); plt.close(fig)


# ============================================================================
# fig3 — where the run's tokens and cost go (harness vs student, by model tier)
# ============================================================================
def fig3():
    # Per-step (38 harness agents, in execution order) model tier + tokens + notional cost
    # (Claude list prices). The deepseek student (infer) forward tokens+cost land at the forward
    # steps. run 2026-07-05-c. Left panel = cumulative tokens, right = cumulative cost; both
    # stack the four sources (infer / haiku / sonnet / opus) over the run.
    TIER = ['haiku','haiku','sonnet','sonnet','opus','haiku','sonnet','sonnet','sonnet','sonnet','opus',
            'haiku','sonnet','sonnet','sonnet','sonnet','opus','haiku','sonnet','sonnet','sonnet','sonnet',
            'opus','haiku','sonnet','sonnet','sonnet','sonnet','opus','haiku','sonnet','sonnet','haiku',
            'sonnet','sonnet','sonnet','haiku','sonnet']
    HTOK = [754240,105175,446375,3256520,143059,191832,563072,1059908,618187,2052443,311820,221371,757583,
            1869361,852949,2146952,181048,249289,638423,3966067,653081,2241432,213115,223367,653092,2017381,
            448573,1995763,341292,253394,485781,1618049,218248,758472,1949518,1601985,157523,1990704]
    HCOST = [0.2294,0.0645,0.4285,3.127,2.505,0.0764,0.4507,1.8506,0.4589,5.0966,3.8433,0.0645,0.6068,2.4219,
             0.5999,4.2122,2.2996,0.0828,0.6422,3.2189,0.5053,3.6845,3.8314,0.0806,0.5016,3.244,0.4174,3.6928,
             3.807,0.0695,0.4204,2.2697,0.0437,0.5418,3.7572,3.0998,0.067,1.4215]
    STUD = {3:(163467,0.01713),7:(107036,0.01113),9:(182756,0.01826),13:(112041,0.01113),15:(212794,0.02198),
            19:(121944,0.0122),21:(218769,0.02171),25:(129770,0.01272),27:(248238,0.02534),31:(138279,0.01344),
            34:(139737,0.01475)}
    N = len(TIER); order = ["infer", "haiku", "sonnet", "opus"]
    COL = {"infer": STUDENT, "haiku": HAIKU, "sonnet": SONNET, "opus": OPUS}
    LAB = {"infer": "infer (deepseek)", "haiku": "haiku", "sonnet": "sonnet", "opus": "opus"}
    tok = {t: [0.0]*N for t in order}; cost = {t: [0.0]*N for t in order}
    for i in range(N):
        tok[TIER[i]][i] += HTOK[i]; cost[TIER[i]][i] += HCOST[i]
    for step, (st, sc) in STUD.items():
        tok["infer"][step-1] += st; cost["infer"][step-1] += sc
    cum = lambda a: list(itertools.accumulate(a))
    tcum = {t: cum(tok[t]) for t in order}; ccum = {t: cum(cost[t]) for t in order}
    x = list(range(1, N+1))
    phases = [(1,2,"Setup"),(3,8,"R1"),(9,14,"R2"),(15,20,"R3"),(21,26,"R4"),(27,32,"R5"),
              (33,33,"Sel"),(34,37,"Base"),(38,38,"Rpt")]

    fig, (a1, a2) = plt.subplots(1, 2, figsize=(9.6, 4.7))

    def stacked(ax, series):
        floor = [0.0]*N
        for t in order:                       # bottom -> top: infer, haiku, sonnet, opus
            top = [b+v for b, v in zip(floor, series[t])]
            ax.fill_between(x, floor, top, color=COL[t], lw=0, zorder=2)
            floor = top
        return floor

    tot_t = stacked(a1, tcum)
    a1.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v/1e6:.0f}M"))
    a1.set_ylabel("cumulative tokens"); a1.set_title("(a) Tokens", loc="left", pad=6)
    tot_c = stacked(a2, ccum)
    a2.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"${v:.0f}"))
    a2.set_ylabel("cumulative cost — USD (notional)"); a2.set_title("(b) Cost", loc="left", pad=6)
    for ax, tot in ((a1, tot_t), (a2, tot_c)):
        ax.set_xlim(1, N); ax.set_ylim(0, tot[-1]*1.08); ax.set_xticks([]); ax.tick_params(length=0)
        for a, b, name in phases:
            if a > 1: ax.axvline(a-0.5, color="#e4e7ea", lw=0.8, zorder=1)
            ax.text((a+b)/2, -0.055, name, transform=ax.get_xaxis_transform(),
                    ha="center", va="top", fontsize=7.5, color=FAINT)

    fig.legend(handles=[Patch(color=COL[t], label=LAB[t]) for t in order],
               loc="upper right", bbox_to_anchor=(0.99, 0.99), ncol=4, fontsize=8.5)
    fig.text(0.015, 0.965, "Cumulative tokens and cost over the run", fontsize=13.5, fontweight="medium", color=INK)
    fig.text(0.015, 0.915, "Stacked by source over the 38 harness steps. Harness (Claude) dominates; "
                           "infer (deepseek student) is the thin bottom band.", fontsize=9, color=MUTED)
    fig.text(0.015, 0.02, "Harness cost is NOTIONAL (subscription; API list rates for scale). token 21.5:1, "
                          "cost ~350:1. Sonnet = judge + forward-runner (cache-heavy); Opus = optimizer (5 steps).",
             fontsize=7.4, color=MUTED)
    fig.subplots_adjust(top=0.80, wspace=0.22, left=0.08, right=0.985, bottom=0.12)
    fig.savefig(os.path.join(HERE, "fig3_tokens_cumsum.png")); plt.close(fig)


if __name__ == "__main__":
    _style()
    fig1(); fig2(); fig3()
    print("wrote fig1_heldout_bar.png, fig2_train_dev.png, fig3_tokens_cumsum.png ->", HERE)
