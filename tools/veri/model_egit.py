"""Kohort -> karar motoru kurallarının sınanması ve deneysel risk modelleri.

Kullanım:
  python model_egit.py --kohort <kohort klasörü> --cikti <sonuç klasörü> [--ufuk 72] [--tekrar 2000]

Girdi: eicu_kohort.py ya da mimic_kohort.py çıktısı (kohort.csv, kohort_vakalar.jsonl).
Kurallar için Node.js gerekir (docs/engine.js, tools/run_dataset.mjs); yoksa kural bölümü atlanır.

Yöntem (TRIPOD+AI'ya göre raporlanacak biçimde):
  - Hedef: karar anından sonraki --ufuk saat içinde RRT başlaması.
  - Kurallar: motorun karar anı verisiyle verdiği çıktı; duyarlılık, özgüllük, PPD, NPD (Wilson %95 GA).
  - Modeller: L2 cezalı lojistik regresyon (medyan atama + eksiklik göstergesi + ölçekleme; C iç çapraz doğrulamayla)
    ve gradyan artırma (HistGradientBoosting, sığ ağaçlar). Grup (hastane ya da dönem) bazlı katlamalı çapraz doğrulama;
    katlama dışı tahminlerle AUROC, AUPRC (bootstrap %95 GA), Brier, kalibrasyon kesişimi ve eğimi, karar eğrisi.
  - Hasta düzeyinde tahmin dosyası yazılmaz (kimlik içerebilir).
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ortak  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
FEATS = ["k_last", "ph_last", "hco3_last", "bun_last", "cr_index", "uo_rate_12h", "sbp_min_24h", "age"]
TR = {"k_last": "K (mmol/L)", "ph_last": "pH", "hco3_last": "HCO₃ (mmol/L)", "bun_last": "BUN (mg/dL)",
      "cr_index": "Kreatinin (mg/dL)", "uo_rate_12h": "İdrar (mL/kg/sa, 12 sa)", "sbp_min_24h": "En düşük SKB (mmHg, 24 sa)",
      "age": "Yaş (yıl)"}


# ---------------------------------------------------------------- kurallar
def run_engine(cases: Path, out: Path):
    node = shutil.which("node")
    if node is None:
        print("Node.js bulunamadı: kural sınaması atlandı.")
        return None
    p = subprocess.run([node, str(REPO / "tools" / "run_dataset.mjs"), "engine", str(REPO / "docs"), str(cases), str(out)],
                       capture_output=True, text=True)
    if p.returncode != 0:
        print("Motor çalıştırılamadı:", p.stderr[-2000:])
        return None
    return [json.loads(l) for l in open(out, encoding="utf-8")]


def rule_table(coh, eng, y):
    fl = [set(r["flags"]) for r in eng]
    defs = {
        "Motor: herhangi bir uyarı (acil ya da öncelikli)": [r["urgency"] in ("URGENT", "PRIORITY") for r in eng],
        "Motor: acil klinik değerlendirme": [r["urgency"] == "URGENT" for r in eng],
        "Motor: olası acil RRT kriteri": [r["rrt"] == "POTENTIAL" for r in eng],
        "Bileşen: K ≥6,5 (K1 acil)": ["urgent:K1" in f for f in fl],
        "Bileşen: K 6,0–6,4 (K_MODERATE)": ["priority:K_MODERATE" in f for f in fl],
        "Bileşen: pH ≤7,20 ya da HCO₃ ≤12 (A1)": ["priority:A1" in f for f in fl],
        "Bileşen: BUN >112 mg/dL (B1)": ["priority:B1" in f for f in fl],
        "Bileşen: oligüri (P1)": ["priority:P1" in f for f in fl],
        "Bileşen: SKB <90 (G1, instabilite vekili)": ["urgent:G1" in f for f in fl],
    }
    yv = coh[y].to_numpy().astype(bool)
    rows = []
    for name, pred in defs.items():
        pr = np.asarray(pred, bool)
        tp, fp = int((pr & yv).sum()), int((pr & ~yv).sum())
        fn, tn = int((~pr & yv).sum()), int((~pr & ~yv).sum())
        se, sp = ortak.wilson(tp, tp + fn), ortak.wilson(tn, tn + fp)
        ppv, npv = ortak.wilson(tp, tp + fp), ortak.wilson(tn, tn + fn)
        f = lambda w: f"{w[0]:.2f} ({w[1]:.2f}–{w[2]:.2f})" if np.isfinite(w[0]) else "—"
        rows.append({"kural": name, "pozitif": int(pr.sum()), "DP": tp, "YP": fp, "YN": fn, "DN": tn,
                     "duyarlilik": f(se), "ozgulluk": f(sp), "PPD": f(ppv), "NPD": f(npv),
                     "_se": se[0], "_sp": sp[0], "_pred": pr})
    return rows


# ---------------------------------------------------------------- modeller
def models(n_pos, n):
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import GridSearchCV, StratifiedKFold
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import StandardScaler

    lr = Pipeline([("imp", SimpleImputer(strategy="median", add_indicator=True)), ("sc", StandardScaler()),
                   ("lr", LogisticRegression(C=0.1, max_iter=5000))])
    if n_pos >= 30:
        lr = GridSearchCV(lr, {"lr__C": [0.01, 0.1, 1.0, 10.0]}, scoring="neg_log_loss",
                          cv=StratifiedKFold(3, shuffle=True, random_state=0))
    hgb = HistGradientBoostingClassifier(max_depth=2, learning_rate=0.05, max_iter=100, min_samples_leaf=max(20, n // 25),
                                         l2_regularization=1.0, random_state=0)
    return {"Lojistik regresyon (L2)": lr, "Gradyan artırma": hgb}


def cv_oof(est, X, y, groups, n_splits):
    from sklearn.base import clone
    from sklearn.model_selection import GroupKFold, StratifiedKFold

    oof = np.full(len(y), np.nan)
    ng = pd.Series(groups).nunique() if groups is not None else 0
    if ng >= 3:
        n_splits = min(n_splits, ng)
        split = GroupKFold(n_splits).split(X, y, groups)
        how = f"{n_splits} katlı grup (hastane/dönem) çapraz doğrulama"
    else:
        split = StratifiedKFold(n_splits, shuffle=True, random_state=0).split(X, y)
        how = f"{n_splits} katlı tabakalı çapraz doğrulama (grup sayısı yetersiz)"
    for tr, te in split:
        if y[tr].sum() < 2 or (1 - y[tr]).sum() < 2:
            continue
        m = clone(est)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            m.fit(X.iloc[tr], y[tr])
        oof[te] = m.predict_proba(X.iloc[te])[:, 1]
    return oof, how


def boot_ci(y, p, fn, B, seed=0):
    rng = np.random.default_rng(seed)
    pos, neg = np.where(y == 1)[0], np.where(y == 0)[0]
    vals = []
    for _ in range(B):
        idx = np.concatenate([rng.choice(pos, len(pos)), rng.choice(neg, len(neg))])
        vals.append(fn(y[idx], p[idx]))
    return np.percentile(vals, [2.5, 97.5])


def calibration(y, p):
    """Kalibrasyon kesişimi (logit(p) ofsetli) ve eğimi."""
    from scipy.optimize import minimize

    eps = 1e-6
    lp = np.log(np.clip(p, eps, 1 - eps) / (1 - np.clip(p, eps, 1 - eps)))

    def nll(par, slope_free):
        a = par[0]
        b = par[1] if slope_free else 1.0
        z = a + b * lp
        return np.sum(np.logaddexp(0, z) - y * z)

    a = minimize(nll, [0.0], args=(False,)).x[0]
    ab = minimize(nll, [0.0, 1.0], args=(True,)).x
    return a, ab[1]


def net_benefit(y, p, thr):
    n = len(y)
    out = []
    for t in thr:
        pr = p >= t
        tp, fp = (pr & (y == 1)).sum(), (pr & (y == 0)).sum()
        out.append(tp / n - fp / n * t / (1 - t))
    return np.array(out)


def describe(coh, y):
    rows = []
    for c in FEATS + ["k_max", "ph_min", "hco3_min", "uo_rate_6h", "pf_last", "lactate_last"]:
        if c not in coh:
            continue
        r = {"ozellik": TR.get(c, c), "eksik_%": round(100 * coh[c].isna().mean(), 1)}
        for lab, d in [("tum", coh), ("RRT_var", coh[coh[y] == 1]), ("RRT_yok", coh[coh[y] == 0])]:
            q = d[c].quantile([0.25, 0.5, 0.75])
            r[lab] = f"{q[0.5]:.2f} ({q[0.25]:.2f}–{q[0.75]:.2f})" if d[c].notna().any() else "—"
        rows.append(r)
    return pd.DataFrame(rows)


def plots(out, y, preds, rules, thr):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from sklearn.metrics import roc_curve

    fig, ax = plt.subplots(figsize=(4.2, 4.0))
    for name, p in preds.items():
        m = np.isfinite(p)
        fpr, tpr, _ = roc_curve(y[m], p[m])
        ax.plot(fpr, tpr, lw=1.6, label=name)
    for r, mk in zip(rules[:2], ["o", "s"]):
        ax.plot(1 - r["_sp"], r["_se"], mk, ms=7, mfc="white", mew=1.5, label=r["kural"].replace("Motor: ", "Kural: "))
    ax.plot([0, 1], [0, 1], ls=":", c="0.5", lw=1)
    ax.set(xlabel="1 − özgüllük", ylabel="Duyarlılık", xlim=(0, 1), ylim=(0, 1.01))
    ax.legend(frameon=False, fontsize=7, loc="lower right")
    fig.tight_layout()
    fig.savefig(out / "roc.png", dpi=300)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(4.2, 4.0))
    for name, p in preds.items():
        m = np.isfinite(p)
        q = pd.qcut(p[m], q=min(10, max(3, int(y[m].sum() // 5))), duplicates="drop")
        d = pd.DataFrame({"p": p[m], "y": y[m], "q": q}).groupby("q", observed=True).agg(p=("p", "mean"), y=("y", "mean"), n=("y", "size"), k=("y", "sum"))
        lo_hi = np.array([ortak.wilson(k, n)[1:] for k, n in zip(d.k, d.n)])
        ax.errorbar(d.p, d.y, yerr=[d.y - lo_hi[:, 0], lo_hi[:, 1] - d.y], fmt="o-", ms=4, lw=1.2, capsize=2, label=name)
    lim = max(0.05, float(np.nanmax([np.nanmax(p) for p in preds.values()])))
    ax.plot([0, lim], [0, lim], ls=":", c="0.5", lw=1)
    ax.set(xlabel="Tahmin edilen olasılık", ylabel="Gözlenen RRT oranı")
    ax.legend(frameon=False, fontsize=7, loc="upper left")
    fig.tight_layout()
    fig.savefig(out / "kalibrasyon.png", dpi=300)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(4.6, 3.6))
    prev = y.mean()
    ax.plot(thr, prev - (1 - prev) * thr / (1 - thr), c="0.4", lw=1, label="Herkese RRT")
    ax.axhline(0, c="0.2", lw=0.8, label="Hiç kimseye")
    for name, p in preds.items():
        m = np.isfinite(p)
        ax.plot(thr, net_benefit(y[m], p[m], thr), lw=1.6, label=name)
    r = rules[0]
    ax.plot(thr, net_benefit(y, r["_pred"].astype(float), thr), ls="--", lw=1.2, label="Kural: herhangi bir uyarı")
    ax.set(xlabel="Eşik olasılık", ylabel="Net yarar", ylim=(-0.02, max(0.02, prev * 1.1)))
    ax.legend(frameon=False, fontsize=7)
    fig.tight_layout()
    fig.savefig(out / "karar_egrisi.png", dpi=300)
    plt.close(fig)


def main(argv=None):
    from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--kohort", required=True, type=Path)
    ap.add_argument("--cikti", required=True, type=Path)
    ap.add_argument("--ufuk", type=int, default=72)
    ap.add_argument("--tekrar", type=int, default=2000, help="bootstrap tekrar sayısı")
    ap.add_argument("--kat", type=int, default=5)
    ap.add_argument("--sekil-yok", action="store_true")
    a = ap.parse_args(argv)
    a.cikti.mkdir(parents=True, exist_ok=True)
    y_col = f"y_rrt_{a.ufuk}h"
    coh = pd.read_csv(a.kohort / "kohort.csv")
    y = coh[y_col].to_numpy().astype(int)
    n, k = len(y), int(y.sum())
    print(f"Kohort {n}, olay {k} ({k / max(n, 1):.1%}); olay/değişken (8 değişken) {k / 8:.1f}")
    summary = {"n": n, "olay": k, "olay_orani": k / max(n, 1), "ufuk_saat": a.ufuk, "degiskenler": FEATS}
    describe(coh, y_col).to_csv(a.cikti / "ozellikler.csv", index=False)

    rules = []
    eng = run_engine(a.kohort / "kohort_vakalar.jsonl", a.cikti / "motor_ciktilari.jsonl")
    if eng is not None:
        rules = rule_table(coh, eng, y_col)
        pd.DataFrame([{kk: v for kk, v in r.items() if not kk.startswith("_")} for r in rules]).to_csv(a.cikti / "kural_sonuclari.csv", index=False)
        (a.cikti / "motor_ciktilari.jsonl").unlink(missing_ok=True)  # olgu düzeyinde çıktı saklanmaz
        summary["kurallar"] = {r["kural"]: {"pozitif": r["pozitif"], "duyarlilik": r["duyarlilik"], "ozgulluk": r["ozgulluk"],
                                            "PPD": r["PPD"], "NPD": r["NPD"]} for r in rules}

    if k < 10 or n - k < 10:
        print("Olay sayısı model için çok az (<10): yalnız tanımlayıcı tablolar ve kurallar yazıldı.")
        summary["model"] = "olay sayısı yetersiz"
        (a.cikti / "ozet.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
        return summary

    X = coh[FEATS].astype(float)
    groups = coh.group_id.to_numpy()
    preds, mrows = {}, []
    for name, est in models(k, n).items():
        p, how = cv_oof(est, X, y, groups, a.kat)
        m = np.isfinite(p)
        auc = roc_auc_score(y[m], p[m])
        ap_ = average_precision_score(y[m], p[m])
        auc_ci = boot_ci(y[m], p[m], roc_auc_score, a.tekrar)
        ap_ci = boot_ci(y[m], p[m], average_precision_score, a.tekrar, seed=1)
        ci, cs = calibration(y[m], p[m])
        preds[name] = p
        mrows.append({"model": name, "dogrulama": how, "n_tahmin": int(m.sum()), "AUROC": round(auc, 3),
                      "AUROC_GA": f"{auc_ci[0]:.3f}–{auc_ci[1]:.3f}", "AUPRC": round(ap_, 3), "AUPRC_GA": f"{ap_ci[0]:.3f}–{ap_ci[1]:.3f}",
                      "olay_orani": round(y[m].mean(), 3), "Brier": round(brier_score_loss(y[m], p[m]), 4),
                      "kalibrasyon_kesisimi": round(ci, 3), "kalibrasyon_egimi": round(cs, 3)})
        print(f"  {name}: AUROC {auc:.3f} ({auc_ci[0]:.3f}–{auc_ci[1]:.3f}), AUPRC {ap_:.3f}, eğim {cs:.2f}  [{how}]")
    pd.DataFrame(mrows).to_csv(a.cikti / "model_sonuclari.csv", index=False)
    summary["modeller"] = mrows

    # Son lojistik model (tüm veri) katsayıları: standart sapma başına
    from sklearn.base import clone

    lr = clone(models(k, n)["Lojistik regresyon (L2)"])
    lr.fit(X, y)
    pipe = lr.best_estimator_ if hasattr(lr, "best_estimator_") else lr
    names = list(pipe.named_steps["imp"].get_feature_names_out(FEATS))
    coef = pipe.named_steps["lr"].coef_[0]
    label = lambda c: "Eksik: " + TR.get(c[len("missingindicator_"):], c) if c.startswith("missingindicator_") else TR.get(c, c)
    pd.DataFrame({"degisken": [label(c) for c in names], "katsayi_SD_basina": np.round(coef, 3),
                  "OR_SD_basina": np.round(np.exp(coef), 3)}).to_csv(a.cikti / "lr_katsayilar.csv", index=False)
    summary["lr_C"] = float(pipe.named_steps["lr"].C)

    thr = np.round(np.arange(0.02, 0.51, 0.01), 2)
    nb = pd.DataFrame({"esik": thr, "herkese": y.mean() - (1 - y.mean()) * thr / (1 - thr)})
    for name, p in preds.items():
        m = np.isfinite(p)
        nb[name] = net_benefit(y[m], p[m], thr)
    if rules:
        nb["Kural: herhangi bir uyarı"] = net_benefit(y, rules[0]["_pred"].astype(float), thr)
    nb.round(4).to_csv(a.cikti / "karar_egrisi.csv", index=False)
    if not a.sekil_yok and rules:
        plots(a.cikti, y, preds, rules, thr)
    (a.cikti / "ozet.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2, default=str))
    print("Bitti:", a.cikti)
    return summary


if __name__ == "__main__":
    main()
