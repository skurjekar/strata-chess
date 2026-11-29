"""Draw the Elo learning curve (assets/elo-curve.png) from train/out/*.json."""
import json, glob, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
ASSETS = os.path.join(HERE, "..", "assets")
os.makedirs(ASSETS, exist_ok=True)

gens = sorted((json.load(open(f)) for f in glob.glob(os.path.join(OUT, "gen*.json"))), key=lambda g: g["gen"])
R = json.load(open(os.path.join(OUT, "ratings.json")))
elo, se = R["elo"], R["se"]
games = sum(r["n"] for r in R["results"])

best = R.get("bestGen", gens[-1]["gen"])
parent = lambda g: g.get("parent", g["gen"] - 1)
lin, g = [], best
while g >= 0:
    lin.append(g); g = parent(gens[g])
lin = sorted(lin)
xs = [gens[i]["minutes"] for i in lin]
ys = [elo["g%d" % i] for i in lin]
off = [g for g in gens if g["gen"] not in lin]
top = elo.get("top1m")

def tier(e):
    return ("Newborn" if e < 150 else "Toddler" if e < 500 else "Schoolkid" if e < 900 else "Club player" if e < 1300
            else "Tournament player" if e < 1700 else "Expert" if e < 2100 else "Master" if e < 2400 else "Grandmaster")

BG, PANEL, LINE, BONE, MUTED, SAND = "#11161c", "#1a222b", "#2b3641", "#ece5d6", "#8f9ba6", "#e0b26a"
plt.rcParams.update({"font.family": ["Avenir Next", "Helvetica Neue", "DejaVu Sans"], "text.color": BONE,
                     "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": MUTED})
fig, ax = plt.subplots(figsize=(12, 7.5), dpi=150)
fig.patch.set_facecolor(BG); ax.set_facecolor(BG)
for s in ax.spines.values(): s.set_visible(False)
ax.grid(axis="y", color=LINE, lw=1); ax.set_axisbelow(True)

ax.fill_between(xs, ys, 0, color=SAND, alpha=0.12)
ax.plot(xs, ys, color=SAND, lw=3, zorder=3)
ax.scatter(xs, ys, s=60, color=BG, edgecolor=SAND, lw=2.2, zorder=4)
ax.scatter([g["minutes"] for g in off], [elo["g%d" % g["gen"]] for g in off], s=36, color=BG, edgecolor=MUTED, lw=1.5, alpha=0.7, zorder=3)
if top is not None:
    lx = [xs[-1], xs[-1] + 1.4, xs[-1] + 2.7, xs[-1] + 4]
    ly = [ys[-1], elo["top30k"], elo["top300k"], top]
    ax.plot(lx, ly, color=SAND, lw=2, ls=(0, (3, 3)), zorder=3)
    ax.scatter(lx[1:3], ly[1:3], s=50, color=SAND, zorder=5)
    for x, y, t in [(lx[1], ly[1], "30k"), (lx[2], ly[2], "300k")]:
        ax.annotate(f"{t}  {y:,}", (x, y), xytext=(-10, 0), textcoords="offset points", ha="right", va="center", fontsize=10, color=MUTED)
    ax.annotate("same brain,\nmore thinking\ntime per move", (xs[-1] + 2, (ys[-1] + top) / 2 - 250), ha="left", fontsize=10, color=MUTED, style="italic")
    ax.scatter([xs[-1] + 4], [top], s=120, color=SAND, zorder=5)
    ax.annotate(f"{top:,} Elo\nfull strength\n(1M positions/move)", (xs[-1] + 4, top), xytext=(-14, 8),
                textcoords="offset points", ha="right", va="bottom", fontsize=12, color=BONE, fontweight="bold")

shown = set()
for x, y, g in zip(xs, ys, [gens[i] for i in lin]):
    t = tier(y)
    if t in shown: continue
    shown.add(t)
    ax.annotate(f"{t}\nGen {g['gen']} · {y:,}", (x, y), xytext=(8, -26) if g["gen"] else (14, 4), textcoords="offset points",
                fontsize=10, color=MUTED, ha="left")

ax.set_xlabel("minutes of self-play training (one afternoon, one laptop)", fontsize=12, labelpad=10)
ax.set_ylabel("Elo  (Gen 0 = 0)", fontsize=12, labelpad=10)
ax.set_xlim(-2, max(xs[-1], max([g["minutes"] for g in off] or [0])) + 9)
ymax = max(ys + ([top] if top else []))
ax.set_ylim(-150, ymax * 1.18)
fig.text(0.065, 0.93, "STRATA", fontsize=30, fontweight="heavy", color=BONE)
fig.text(0.065, 0.885, "A new 3D chess variant. The AI started knowing only the rules and taught itself by self-play.",
         fontsize=13, color=MUTED)
fig.text(0.065, 0.03, f"Elo fitted from {games:,} head-to-head games between generations (Gen 0, rules only, = 0). Grey: generations that did not beat their parent.",
         fontsize=9.5, color=MUTED)
plt.subplots_adjust(left=0.08, right=0.97, top=0.84, bottom=0.12)
p = os.path.join(ASSETS, "elo-curve.png")
plt.savefig(p, facecolor=BG)
print("wrote", p)
