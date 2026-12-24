"""MIMIC-IV (demo ya da tam sürüm, v2.x/v3.x) -> diyaliz karar kohortu.

Kullanım:
  python mimic_kohort.py --veri <MIMIC-IV klasörü: içinde hosp/ ve icu/> --cikti <çıktı klasörü> [--ufuk 72] [--kateteri-say]

Öğe numaraları sabit yazılmaz; d_labitems ve d_items sözlüklerinden etiketle seçilir ve seçilenler
denetim_ogeler.csv dosyasına yazılır. İlk çalıştırmada bu dosyayı gözden geçirin.
Tam sürümde labevents ve chartevents çok büyüktür; parça parça okunur (uzun sürebilir).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ortak  # noqa: E402

LAB_RULES = {  # (etiket, kategori deseni ya da None); yalnız fluid == Blood
    "cr": [("Creatinine", None)],
    "k": [("Potassium", None), ("Potassium, Whole Blood", None)],
    "ph": [("pH", r"blood gas")],
    "hco3": [("Bicarbonate", None)],
    "bun": [("Urea Nitrogen", None)],
    "na": [("Sodium", None), ("Sodium, Whole Blood", None)],
    "lactate": [("Lactate", None)],
    "pao2": [("pO2", r"blood gas")],
}
CHART_RULES = {
    "sbp": re.compile(r"^(?:arterial blood pressure systolic|non invasive blood pressure systolic)$", re.I),
    "weight": re.compile(r"^(?:admission weight \(kg\)|daily weight)$", re.I),
    "fio2": re.compile(r"^inspired o2 fraction$", re.I),
}
URINE_OUT = re.compile(r"foley|void|condom|suprapubic|nephrostomy|straight cath|ureteral stent|ileoconduit|urine|gu irrigant/urine volume out", re.I)
URINE_IN_NEG = re.compile(r"^gu irrigant volume in$", re.I)
RRT_PROC = re.compile(r"dialysis|crrt|cvvh|scuf|hemofiltration", re.I)
NOT_RRT_PROC = re.compile(r"filter change|catheter", re.I)


def path(D: Path, mod: str, name: str):
    for c in (D / mod / f"{name}.csv.gz", D / mod / f"{name}.csv"):
        if c.exists():
            return c
    sys.exit(f"Eksik tablo: {mod}/{name}.csv(.gz) — {D}")


def read(D, mod, name, usecols, filt=None, chunksize=3_000_000, parse=()):
    parts = []
    for ch in pd.read_csv(path(D, mod, name), usecols=lambda c: c in usecols, chunksize=chunksize, low_memory=False):
        for c in parse:
            if c in ch:
                ch[c] = pd.to_datetime(ch[c], errors="coerce")
        parts.append(filt(ch) if filt else ch)
    df = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame(columns=usecols)
    print(f"  {mod}/{name}: {len(df):,} satır")
    return df


def icd_flags(dx: pd.DataFrame):
    code = dx.icd_code.astype(str).str.replace(".", "", regex=False).str.upper()
    v = dx.icd_version.astype(int)
    chronic = ((v == 9) & (code.str.startswith("5856") | code.str.startswith("V4511") | code.str.startswith("V56"))) | (
        (v == 10) & (code.str.startswith("N186") | code.str.startswith("Z992") | code.str.startswith("Z49")))
    ckd = ((v == 9) & code.str.startswith("585")) | ((v == 10) & code.str.startswith("N18"))
    return set(dx.hadm_id[chronic]), set(dx.hadm_id[ckd])


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--veri", required=True, type=Path)
    ap.add_argument("--cikti", required=True, type=Path)
    ap.add_argument("--ufuk", type=int, default=72)
    ap.add_argument("--kateteri-say", action="store_true", help="Diyaliz kateteri işlemini de RRT başlangıcı say")
    a = ap.parse_args(argv)
    a.cikti.mkdir(parents=True, exist_ok=True)
    D = a.veri

    print("Sözlükler ve yatışlar okunuyor…")
    dl = read(D, "hosp", "d_labitems", ["itemid", "label", "fluid", "category"])
    di = read(D, "icu", "d_items", ["itemid", "label", "linksto", "category"])
    lab_items = {}
    audit = []
    blood = dl[dl.fluid.astype(str).str.lower().eq("blood")]
    for name, rules in LAB_RULES.items():
        for label, cat in rules:
            m = blood.label.astype(str).str.fullmatch(re.escape(label), case=False)
            if cat:
                m &= blood.category.astype(str).str.contains(cat, case=False, regex=True)
            for _, r in blood[m].iterrows():
                lab_items[int(r.itemid)] = name
                audit.append(dict(tablo="labevents", ad=name, itemid=int(r.itemid), etiket=r.label, kategori=r.category))
    chart_items = {}
    for name, rx in CHART_RULES.items():
        for _, r in di[di.label.astype(str).str.contains(rx) & di.linksto.eq("chartevents")].iterrows():
            chart_items[int(r.itemid)] = name
            audit.append(dict(tablo="chartevents", ad=name, itemid=int(r.itemid), etiket=r.label, kategori=r.category))
    out_items = {}
    for _, r in di[di.linksto.eq("outputevents")].iterrows():
        lab = str(r.label)
        if URINE_IN_NEG.search(lab):
            out_items[int(r.itemid)] = -1
        elif URINE_OUT.search(lab):
            out_items[int(r.itemid)] = 1
        else:
            continue
        audit.append(dict(tablo="outputevents", ad="idrar" if out_items[int(r.itemid)] > 0 else "idrar(-)", itemid=int(r.itemid), etiket=lab, kategori=r.category))
    proc_items = {}
    for _, r in di[di.linksto.eq("procedureevents")].iterrows():
        lab = str(r.label)
        if RRT_PROC.search(lab) and (a.kateteri_say or not NOT_RRT_PROC.search(lab)):
            proc_items[int(r.itemid)] = lab
            audit.append(dict(tablo="procedureevents", ad="rrt", itemid=int(r.itemid), etiket=lab, kategori=r.category))
    pd.DataFrame(audit).to_csv(a.cikti / "denetim_ogeler.csv", index=False)
    print(f"  Seçilen öğeler: lab {len(lab_items)}, chart {len(chart_items)}, idrar {len(out_items)}, RRT {len(proc_items)} (denetim_ogeler.csv)")

    icu = read(D, "icu", "icustays", ["subject_id", "hadm_id", "stay_id", "intime", "outtime"], parse=("intime", "outtime"))
    pat = read(D, "hosp", "patients", ["subject_id", "gender", "anchor_age", "anchor_year", "anchor_year_group"])
    adm = read(D, "hosp", "admissions", ["subject_id", "hadm_id", "deathtime"], parse=("deathtime",))
    dx = read(D, "hosp", "diagnoses_icd", ["subject_id", "hadm_id", "icd_code", "icd_version"])
    chronic_h, ckd_h = icd_flags(dx)
    s = icu.merge(pat, on="subject_id", how="left").merge(adm, on=["subject_id", "hadm_id"], how="left")
    s["age"] = s.anchor_age + (s.intime.dt.year - s.anchor_year)
    s["order"] = s.groupby("subject_id").intime.rank(method="first")
    stays = pd.DataFrame({
        "stay_id": s.stay_id, "patient_id": s.subject_id, "group_id": s.anchor_year_group, "order": s.order,
        "age": s.age, "female": s.gender.eq("F"),
        "los_min": (s.outtime - s.intime).dt.total_seconds() / 60,
        "chronic_dialysis": s.hadm_id.isin(chronic_h), "ckd": s.hadm_id.isin(ckd_h) & ~s.hadm_id.isin(chronic_h),
        "died_icu": s.deathtime.notna() & (s.deathtime >= s.intime) & (s.deathtime <= s.outtime + pd.Timedelta(hours=6)),
    })
    # Yalnız erişkin, kronik diyaliz dışı, hastanın ilk yoğun bakım yatışları için büyük tabloları süz
    keep = stays[(stays.order == 1) & (stays.age >= 18) & ~stays.chronic_dialysis]
    win = s[s.stay_id.isin(keep.stay_id)][["subject_id", "stay_id", "intime", "outtime"]]
    print(f"Büyük tablolar süzülüyor ({len(win):,} aday yatış)…")

    def rel(ch, tcol, by="subject_id"):
        ch = ch.merge(win, on=by)
        dt = (ch[tcol] - ch.intime).dt.total_seconds() / 60
        ch = ch.assign(t=dt)
        return ch[(ch.t >= -8 * ortak.DAY) & (ch[tcol] <= ch.outtime)]

    le = read(D, "hosp", "labevents", ["subject_id", "itemid", "charttime", "valuenum"], parse=("charttime",),
              filt=lambda c: rel(c[c.itemid.isin(lab_items)], "charttime"))
    labs = pd.DataFrame({"stay_id": le.stay_id, "t": le.t, "name": le.itemid.map(lab_items), "value": le.valuenum})

    ce = read(D, "icu", "chartevents", ["stay_id", "itemid", "charttime", "valuenum"], parse=("charttime",),
              filt=lambda c: rel(c[c.itemid.isin(chart_items)], "charttime", by="stay_id"))
    ce["name"] = ce.itemid.map(chart_items)
    sbp = ce[ce.name == "sbp"].rename(columns={"valuenum": "value"})[["stay_id", "t", "value"]]
    sbp = sbp[sbp.value.between(40, 300)]
    fio = ce[ce.name == "fio2"]
    labs = pd.concat([labs, pd.DataFrame({"stay_id": fio.stay_id, "t": fio.t, "name": "fio2", "value": fio.valuenum})], ignore_index=True)
    wt = ce[(ce.name == "weight") & ce.valuenum.between(30, 300)].sort_values("t").groupby("stay_id").valuenum.first()
    stays["weight_kg"] = stays.stay_id.map(wt)

    oe = read(D, "icu", "outputevents", ["stay_id", "itemid", "charttime", "value"], parse=("charttime",),
              filt=lambda c: rel(c[c.itemid.isin(out_items)], "charttime", by="stay_id"))
    uo = pd.DataFrame({"stay_id": oe.stay_id, "t": oe.t, "ml": pd.to_numeric(oe.value, errors="coerce") * oe.itemid.map(out_items)})
    uo = uo[uo.ml.between(-5000, 5000)]

    pe = read(D, "icu", "procedureevents", ["stay_id", "itemid", "starttime"], parse=("starttime",),
              filt=lambda c: rel(c[c.itemid.isin(proc_items)], "starttime", by="stay_id"))
    rrt = pd.DataFrame({"stay_id": pe.stay_id, "t": pe.t})
    pe.itemid.map(proc_items).value_counts().rename_axis("kayit").reset_index(name="n").to_csv(a.cikti / "denetim_rrt.csv", index=False)

    print("Kohort kuruluyor…")
    coh, flow = ortak.build_cohort(stays, labs, uo, sbp, rrt, horizon_h=a.ufuk)
    y = f"y_rrt_{a.ufuk}h"
    print(f"Kohort: {len(coh)} yatış, {coh[y].sum()} olay ({coh[y].mean():.1%}), {coh.group_id.nunique()} dönem grubu")
    coh.to_csv(a.cikti / "kohort.csv", index=False)
    flow.to_csv(a.cikti / "akis.csv", index=False)
    ortak.write_cases(coh, a.cikti / "kohort_vakalar.jsonl")
    meta = dict(kaynak="MIMIC-IV", klasor=str(D), ufuk_saat=a.ufuk, n=len(coh), olay=int(coh[y].sum()),
                grup=int(coh.group_id.nunique()), bazal_tahmini=int((coh.base_type == "tahmini").sum()),
                idrar_kayit=len(uo), rrt_kayit=len(rrt))
    (a.cikti / "kohort_bilgi.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    print(json.dumps(meta, ensure_ascii=False))


if __name__ == "__main__":
    main()
