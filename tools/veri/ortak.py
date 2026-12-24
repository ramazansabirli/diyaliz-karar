"""Ortak kohort mantığı: eICU ve MIMIC-IV bağdaştırıcılarının ürettiği uyumlu tablolardan
karar anı (ilk KDIGO evre >=2 kreatinin), 72 saat içinde RRT hedefi, özellikler ve
karar motoru (docs/engine.js) için olgu kayıtları.

Uyumlu tablolar (zaman t: yoğun bakıma kabulden itibaren dakika):
  stays : stay_id, patient_id, group_id, age, female, weight_kg, los_min,
          chronic_dialysis (bool), ckd (bool), died_icu (bool, yoksa NaN)
  labs  : stay_id, t, name, value      name: cr, k, ph, hco3, bun, na, lactate, pao2, fio2
          birimler: kreatinin ve BUN mg/dL; K, HCO3, Na, laktat mmol/L; PaO2 mmHg; FiO2 0,21–1
  uo    : stay_id, t, ml               (idrar çıkışı kayıtları)
  sbp   : stay_id, t, value            (sistolik TA, mmHg)
  rrt   : stay_id, t                   (RRT kaydı zamanları; en erkeni başlangıç sayılır)
"""
from __future__ import annotations

import json
import math

import numpy as np
import pandas as pd

DAY = 24 * 60
HOUR = 60
RANGES = {  # makul aralık dışı değerler atılır
    "cr": (0.1, 30),
    "k": (1.5, 10),
    "ph": (6.5, 8.0),
    "hco3": (2, 60),
    "bun": (1, 300),
    "na": (90, 200),
    "lactate": (0.1, 40),
    "pao2": (20, 700),
    "fio2": (0.21, 1.0),
}


def clean_labs(labs: pd.DataFrame) -> pd.DataFrame:
    labs = labs.dropna(subset=["value"]).copy()
    fio = labs.name == "fio2"
    labs.loc[fio & (labs.value > 1.0), "value"] = labs.loc[fio & (labs.value > 1.0), "value"] / 100.0
    keep = np.zeros(len(labs), bool)
    for n, (lo, hi) in RANGES.items():
        m = (labs.name == n).to_numpy()
        keep |= m & labs.value.between(lo, hi).to_numpy()
    return labs[keep]


def baseline_ckdepi2021(age, female, egfr: float = 75.0):
    """Bazal kreatinin bilinmiyorsa eGFR 75 mL/dk/1,73 m² varsayımıyla ırk içermeyen
    CKD-EPI 2021 denkleminden geri hesap (mg/dL). KBH öyküsü olanlarda kullanılmaz."""
    age = np.asarray(age, float)
    female = np.asarray(female, bool)
    kappa = np.where(female, 0.7, 0.9)
    alpha = np.where(female, -0.241, -0.302)
    a = egfr / (142.0 * 0.9938 ** age * np.where(female, 1.012, 1.0))
    with np.errstate(divide="ignore", invalid="ignore"):
        high = kappa * a ** (-1 / 1.200)  # Scr > kappa dalı
        low = kappa * a ** (1 / alpha)  # Scr <= kappa dalı
    return np.where(a <= 1.0, high, low)


def kdigo_cr_stage(cr, base, cr_48h_min=None):
    """KDIGO kreatinin evresi. base: önceki 7 günün en düşük değeri (ya da tahmini bazal).
    Evre 3: >=3 kat ya da >=4,0 mg/dL (akut artışla); evre 2: >=2 kat; evre 1: >=1,5 kat ya da 48 sa içinde >=0,3 artış."""
    cr = np.asarray(cr, float)
    base = np.asarray(base, float)
    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = cr / base
    rise48 = np.zeros_like(cr, bool) if cr_48h_min is None else (cr - np.asarray(cr_48h_min, float) >= 0.3)
    s3 = (ratio >= 3) | ((cr >= 4.0) & ((cr - base >= 0.3) | (ratio >= 1.5)))
    s2 = ratio >= 2
    s1 = (ratio >= 1.5) | rise48
    out = np.select([s3, s2, s1], [3, 2, 1], 0)
    return np.where(np.isfinite(ratio), out, -1)  # -1: bazal yok, evrelenemez


def find_index(stays: pd.DataFrame, labs: pd.DataFrame, lookback_min: int = DAY):
    """Her yatış için ilk KDIGO evre >=2 kreatinin anını bulur.
    Aday anlar yoğun bakıma kabulden en çok 24 sa önce ile taburculuk arasındadır;
    kabul öncesine düşen an, kabul anına (t=0) çekilir. Bazal: önceki 7 günün ölçülmüş en düşük
    kreatinini; yoksa (KBH yoksa) CKD-EPI 2021 geri hesabı."""
    cr = labs[labs.name == "cr"].sort_values(["stay_id", "t"])
    st = stays.set_index("stay_id")
    rows = []
    for sid, g in cr.groupby("stay_id", sort=False):
        s = st.loc[sid]
        t = g.t.to_numpy(float)
        v = g.value.to_numpy(float)
        est = float(baseline_ckdepi2021(s.age, bool(s.female))) if not bool(s.ckd) else np.nan
        found = None
        any_cand = False
        any_base = False
        for i in range(len(t)):
            if t[i] < -lookback_min or t[i] > s.los_min:
                continue
            any_cand = True
            prior = v[(t >= t[i] - 7 * DAY) & (t < t[i])]
            prior48 = v[(t >= t[i] - 2 * DAY) & (t < t[i])]
            if len(prior):
                base, btype = float(prior.min()), "olculen"
            elif np.isfinite(est):
                base, btype = est, "tahmini"
            else:
                continue
            any_base = True
            stage = int(kdigo_cr_stage(v[i], base, prior48.min() if len(prior48) else None))
            if stage >= 2:
                found = dict(t_index=max(float(t[i]), 0.0), t_cr=float(t[i]), cr_index=float(v[i]),
                             base_cr=base, base_type=btype, stage=stage)
                break
        rows.append(dict(stay_id=sid, has_cr=any_cand, has_base=any_base, **({} if found is None else found)))
    out = pd.DataFrame(rows)
    for c in ["t_index", "t_cr", "cr_index", "base_cr", "base_type", "stage"]:
        if c not in out:
            out[c] = np.nan
    return out


def _window(df, sid_t, lo, hi, name=None):
    """sid_t: stay_id -> index zamanı. (t_index+lo, t_index+hi] penceresindeki satırlar."""
    d = df if name is None else df[df.name == name]
    d = d[d.stay_id.isin(sid_t.index)]
    tt = d.stay_id.map(sid_t)
    return d[(d.t > tt + lo) & (d.t <= tt + hi)]


def features(cohort: pd.DataFrame, stays: pd.DataFrame, labs, uo, sbp):
    """Karar anı özellikleri (yalnız karar anına kadarki veri; pencere 24 sa)."""
    sid_t = cohort.set_index("stay_id").t_index
    f = pd.DataFrame(index=sid_t.index)
    for n in ["k", "ph", "hco3", "bun", "na", "lactate", "pao2", "fio2"]:
        w = _window(labs, sid_t, -DAY, 0, n).sort_values(["stay_id", "t"])
        g = w.groupby("stay_id").value
        f[n + "_last"] = g.last()
        if n == "k":
            f["k_max"] = g.max()
        if n in ("ph", "hco3"):
            f[n + "_min"] = g.min()
    f["pf_last"] = f.pao2_last / f.fio2_last
    sb = _window(sbp, sid_t, -DAY, 0)
    f["sbp_min_24h"] = sb.groupby("stay_id").value.min()
    sb6 = _window(sbp, sid_t, -6 * HOUR, 0)
    f["sbp_min_6h"] = sb6.groupby("stay_id").value.min()
    f["sbp_last"] = sb.sort_values(["stay_id", "t"]).groupby("stay_id").value.last()
    # idrar hızı: penceredeki toplam / (kilo x kapsanan saat); kapsanan süre, yatıştaki ilk idrar kaydından sonrasıdır
    w = stays.set_index("stay_id").weight_kg.reindex(sid_t.index)
    first_uo = uo.groupby("stay_id").t.min().reindex(sid_t.index)
    for hrs in (6, 12, 24):
        u = _window(uo, sid_t, -hrs * HOUR, 0)
        tot = u.groupby("stay_id").ml.sum().reindex(sid_t.index)
        start = np.maximum(sid_t - hrs * HOUR, first_uo)
        covered = (sid_t - start) / HOUR
        ok = (covered >= min(4, hrs)) & first_uo.notna() & w.notna()
        rate = (tot.fillna(0) / (w * covered)).where(ok)
        f[f"uo_rate_{hrs}h"] = rate
        f[f"uo_ml_{hrs}h"] = tot.fillna(0).where(ok)
        f[f"uo_hours_{hrs}h"] = covered.where(ok)
    return f.reset_index()


def outcomes(cohort: pd.DataFrame, stays: pd.DataFrame, rrt: pd.DataFrame, horizon_h: int = 72):
    first = rrt.groupby("stay_id").t.min()
    t0 = cohort.set_index("stay_id").t_index
    trrt = first.reindex(t0.index)
    st = stays.set_index("stay_id").reindex(t0.index)
    out = pd.DataFrame(index=t0.index)
    out["t_rrt"] = trrt
    out["rrt_before_index"] = trrt <= t0
    out[f"y_rrt_{horizon_h}h"] = ((trrt > t0) & (trrt <= t0 + horizon_h * HOUR)).astype(int)
    out["rrt_any_after"] = (trrt > t0).astype(int)
    out["hours_to_rrt"] = (trrt - t0) / HOUR
    out["icu_hours_after_index"] = (st.los_min - t0) / HOUR
    if "died_icu" in st:
        out["died_icu"] = st.died_icu
    return out.reset_index()


def build_cohort(stays, labs, uo, sbp, rrt, horizon_h: int = 72, log=print):
    """Akış: tüm yatışlar -> ilk yatış -> erişkin -> kronik diyaliz yok -> kreatinin var ->
    bazal var -> evre >=2 -> karar anından önce RRT yok."""
    flow = []
    labs = clean_labs(labs)
    s = stays.copy()
    flow.append(("Tüm yoğun bakım yatışları", len(s)))
    s = s.sort_values(["patient_id", "order"]).drop_duplicates("patient_id") if "order" in s else s.drop_duplicates("patient_id")
    flow.append(("Hastanın ilk yoğun bakım yatışı", len(s)))
    s = s[s.age >= 18]
    flow.append(("Yaş >=18", len(s)))
    s = s[~s.chronic_dialysis.astype(bool)]
    flow.append(("Kronik diyaliz yok", len(s)))
    idx = find_index(s, labs[labs.stay_id.isin(s.stay_id)])
    idx = s[["stay_id"]].merge(idx, how="left", on="stay_id")
    flow.append(("Karar penceresinde kreatinin ölçümü var", int(idx.has_cr.fillna(False).sum())))
    flow.append(("Bazal kreatinin var (ölçülmüş ya da tahmini)", int(idx.has_base.fillna(False).sum())))
    coh = idx[idx.stage.ge(2)].copy()
    flow.append(("Kreatininle KDIGO evre >=2 (karar anı)", len(coh)))
    oc = outcomes(coh, s, rrt, horizon_h)
    coh = coh.merge(oc, on="stay_id")
    n_before = int(coh.rrt_before_index.sum())
    coh = coh[~coh.rrt_before_index]
    flow.append(("Karar anında ya da öncesinde RRT yok", len(coh)))
    ft = features(coh, s, labs, uo, sbp)
    coh = coh.merge(ft, on="stay_id").merge(
        s[["stay_id", "patient_id", "group_id", "age", "female", "weight_kg", "ckd"]], on="stay_id")
    for a, b in flow:
        log(f"  {a}: {b}")
    log(f"  (karar anından önce RRT nedeniyle çıkarılan: {n_before})")
    return coh.reset_index(drop=True), pd.DataFrame(flow, columns=["adim", "n"])


def _num(x):
    return None if x is None or (isinstance(x, float) and not math.isfinite(x)) or pd.isna(x) else float(x)


def engine_case(r: pd.Series) -> dict:
    """Karar motoru olgusu. Klinik bulgular (EKG, ödem, üremi, tedavi yanıtı) yapılandırılmış veride
    yok: belirtilmez (bilinmiyor). Yalnız idrar (oligüri) ve SKB <90 (instabilite) veriden türetilir."""
    labs = []
    for key, col, unit in [("potassium", "k_last", "mmol/L"), ("pH", "ph_last", "—"), ("bicarbonate", "hco3_last", "mmol/L"),
                           ("BUN", "bun_last", "mg/dL"), ("creatinine", "cr_index", "mg/dL"), ("sodium", "na_last", "mmol/L"),
                           ("lactate", "lactate_last", "mmol/L")]:
        v = _num(r.get(col))
        if v is not None:
            labs.append(dict(key=key, value=round(v, 3), unit=unit, raw=str(round(v, 2))))
    F = {}
    u6 = _num(r.get("uo_rate_6h"))
    if u6 is not None:
        F["oliguria_anuria"] = "present" if u6 < 0.5 else "absent"
    s6 = _num(r.get("sbp_min_6h"))
    if s6 is not None and s6 < 90:
        F["instability"] = "present"
    vit = {}
    if _num(r.get("sbp_last")) is not None:
        vit["SBP"] = _num(r.get("sbp_last"))
    if _num(r.get("pao2_last")) is not None and _num(r.get("fio2_last")) is not None:
        vit["PaO2"], vit["FiO2"] = _num(r.get("pao2_last")), _num(r.get("fio2_last"))
    case = dict(age=int(r.age), group="AKI_on_CKD" if bool(r.ckd) else "AKI", confirmed=True, labs=labs, F=F,
                suspected={}, vitals=vit, baselineCr=_num(r.get("base_cr")))
    if _num(r.get("uo_ml_12h")) is not None and _num(r.get("weight_kg")) is not None:
        case.update(urineMl=_num(r.uo_ml_12h), urineHours=_num(r.uo_hours_12h), weightKg=_num(r.weight_kg))
    return case


def write_cases(coh: pd.DataFrame, path):
    with open(path, "w", encoding="utf-8") as f:
        for _, r in coh.iterrows():
            f.write(json.dumps({"id": str(r.stay_id), "case": engine_case(r)}, ensure_ascii=False) + "\n")


def wilson(k, n, z=1.959964):
    if n == 0:
        return (np.nan, np.nan, np.nan)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (p, max(0.0, c - h), min(1.0, c + h))
