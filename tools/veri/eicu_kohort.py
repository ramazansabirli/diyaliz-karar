"""eICU-CRD (demo ya da tam sürüm) -> diyaliz karar kohortu.

Kullanım:
  python eicu_kohort.py --veri <eICU CSV klasörü> --cikti <çıktı klasörü> [--ufuk 72] [--tum-vitaller]

Çıktılar: kohort.csv (yatış başına bir satır), kohort_vakalar.jsonl (karar motoru olguları),
akis.csv (dışlama akışı), denetim_idrar.csv ve denetim_rrt.csv (eşleşen kayıt türleri; gözle kontrol için).
Ham veriyi değiştirmez; kimlik içeren dosyaları paylaşmayın (PhysioNet veri kullanım sözleşmesi).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ortak  # noqa: E402

LABMAP = {"creatinine": "cr", "potassium": "k", "pH": "ph", "bicarbonate": "hco3", "HCO3": "hco3", "BUN": "bun",
          "sodium": "na", "lactate": "lactate", "paO2": "pao2", "FiO2": "fio2"}
URINE = re.compile(r"urin|foley|void|nephrostomy|ureter|suprapubic|condom|straight cath|ileal conduit|\bu/o\b|\buop\b", re.I)
NOT_URINE = re.compile(r"irrig|blood|stool|emesis|chest tube|gastric|\bng\b|dialysis|crrt|ultrafiltrat|ostomy(?!.*(?:urin|nephro|ileal))", re.I)
RRT_TX = re.compile(r"dialysis|c ?v ?v ?h|crrt|\bsled\b|\bscuf\b|ultrafiltration|hemofiltration", re.I)
NOT_RRT_TX = re.compile(r"shunt|fistula|graft|access", re.I)
RRT_IO = re.compile(r"dialysis|crrt|cvvh|ultrafiltrat|hemofiltration|\bsled\b", re.I)
CHRONIC_PH = re.compile(r"hemodialysis|peritoneal dialysis|dialysis", re.I)
CHRONIC_DX = re.compile(r"esrd|end stage renal|end-stage renal", re.I)
CKD_PH = re.compile(r"renal insufficiency|renal failure|chronic kidney", re.I)
CKD_DX = re.compile(r"chronic kidney disease|chronic renal", re.I)


def find(dirpath: Path, name: str):
    for cand in (f"{name}.csv.gz", f"{name}.csv"):
        p = dirpath / cand
        if p.exists():
            return p
    return None


def read(dirpath, name, usecols, filt=None, chunksize=2_000_000, required=True):
    p = find(dirpath, name)
    if p is None:
        if required:
            sys.exit(f"Eksik tablo: {name}.csv(.gz) — {dirpath}")
        print(f"  ({name} yok, atlandı)")
        return pd.DataFrame(columns=usecols)
    parts = []
    for ch in pd.read_csv(p, usecols=lambda c: c in usecols, chunksize=chunksize, low_memory=False):
        parts.append(filt(ch) if filt else ch)
    df = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame(columns=usecols)
    print(f"  {name}: {len(df):,} satır")
    return df


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--veri", required=True, type=Path)
    ap.add_argument("--cikti", required=True, type=Path)
    ap.add_argument("--ufuk", type=int, default=72, help="RRT hedef penceresi (saat)")
    ap.add_argument("--tum-vitaller", action="store_true", help="vitalPeriodic (invaziv arter basıncı) tablosunu da oku (tam veride büyük)")
    a = ap.parse_args(argv)
    a.cikti.mkdir(parents=True, exist_ok=True)
    D = a.veri

    print("Tablolar okunuyor…")
    pt = read(D, "patient", ["patientunitstayid", "patienthealthsystemstayid", "uniquepid", "gender", "age", "hospitalid",
                             "unitvisitnumber", "hospitaldischargeyear", "unitdischargeoffset", "unitdischargestatus", "admissionweight"])
    age = pt.age.astype(str).str.strip().replace({"> 89": "90", "": np.nan, "nan": np.nan})
    pt = pt.assign(
        age=pd.to_numeric(age, errors="coerce"),
        female=pt.gender.eq("Female"),
        weight_kg=pd.to_numeric(pt.admissionweight, errors="coerce").where(lambda w: w.between(30, 300)),
    )
    pt["order"] = (pt.sort_values(["hospitaldischargeyear", "patienthealthsystemstayid", "unitvisitnumber"])
                   .groupby("uniquepid").cumcount().reindex(pt.index))

    ph = read(D, "pastHistory", ["patientunitstayid", "pasthistorypath"], required=False)
    dx = read(D, "diagnosis", ["patientunitstayid", "diagnosisstring"], required=False)
    tx = read(D, "treatment", ["patientunitstayid", "treatmentoffset", "treatmentstring"], required=False)
    tx["treatmentstring"] = tx.treatmentstring.astype(str)

    chronic_ids = set(ph.loc[ph.pasthistorypath.astype(str).str.contains(CHRONIC_PH), "patientunitstayid"])
    chronic_ids |= set(dx.loc[dx.diagnosisstring.astype(str).str.contains(CHRONIC_DX), "patientunitstayid"])
    chronic_ids |= set(tx.loc[tx.treatmentstring.str.contains("chronic renal failure", case=False), "patientunitstayid"])
    ckd_ids = set(ph.loc[ph.pasthistorypath.astype(str).str.contains(CKD_PH), "patientunitstayid"])
    ckd_ids |= set(dx.loc[dx.diagnosisstring.astype(str).str.contains(CKD_DX), "patientunitstayid"])

    stays = pd.DataFrame({
        "stay_id": pt.patientunitstayid, "patient_id": pt.uniquepid, "group_id": pt.hospitalid, "order": pt.order,
        "age": pt.age, "female": pt.female, "weight_kg": pt.weight_kg,
        "los_min": pd.to_numeric(pt.unitdischargeoffset, errors="coerce"),
        "chronic_dialysis": pt.patientunitstayid.isin(chronic_ids),
        "ckd": pt.patientunitstayid.isin(ckd_ids) & ~pt.patientunitstayid.isin(chronic_ids),
        "died_icu": pt.unitdischargestatus.eq("Expired"),
    })

    lab = read(D, "lab", ["patientunitstayid", "labresultoffset", "labname", "labresult"],
               filt=lambda c: c[c.labname.isin(LABMAP)])
    labs = pd.DataFrame({"stay_id": lab.patientunitstayid, "t": lab.labresultoffset.astype(float),
                         "name": lab.labname.map(LABMAP), "value": pd.to_numeric(lab.labresult, errors="coerce")})

    io = read(D, "intakeOutput", ["patientunitstayid", "intakeoutputoffset", "cellpath", "celllabel", "cellvaluenumeric",
                                  "dialysistotal"], required=False)
    io["cellpath"] = io.cellpath.astype(str)
    io["celllabel"] = io.celllabel.astype(str)
    txt = io.cellpath + " | " + io.celllabel
    is_out = io.cellpath.str.contains(r"output", case=False)
    urine = is_out & txt.str.contains(URINE) & ~txt.str.contains(NOT_URINE)
    uo = pd.DataFrame({"stay_id": io.patientunitstayid[urine], "t": io.intakeoutputoffset[urine].astype(float),
                       "ml": pd.to_numeric(io.cellvaluenumeric[urine], errors="coerce")})
    uo = uo[uo.ml.between(0, 5000)]
    aud = (io[is_out].assign(eslesti=urine[is_out]).groupby(["eslesti", "celllabel"]).size()
           .rename("n").reset_index().sort_values(["eslesti", "n"], ascending=[False, False]))
    aud.to_csv(a.cikti / "denetim_idrar.csv", index=False)

    rrt_tx = tx[tx.treatmentstring.str.contains(RRT_TX) & ~tx.treatmentstring.str.contains(NOT_RRT_TX)]
    rrt_io = io[(pd.to_numeric(io.dialysistotal, errors="coerce").fillna(0) != 0) | txt.str.contains(RRT_IO)]
    rrt = pd.concat([
        pd.DataFrame({"stay_id": rrt_tx.patientunitstayid, "t": rrt_tx.treatmentoffset.astype(float), "kaynak": "treatment"}),
        pd.DataFrame({"stay_id": rrt_io.patientunitstayid, "t": rrt_io.intakeoutputoffset.astype(float), "kaynak": "intakeOutput"}),
    ], ignore_index=True)
    pd.concat([
        rrt_tx.treatmentstring.value_counts().rename_axis("kayit").reset_index(name="n").assign(tablo="treatment"),
        (rrt_io.cellpath + " | " + rrt_io.celllabel).value_counts().rename_axis("kayit").reset_index(name="n").assign(tablo="intakeOutput"),
    ]).to_csv(a.cikti / "denetim_rrt.csv", index=False)

    va = read(D, "vitalAperiodic", ["patientunitstayid", "observationoffset", "noninvasivesystolic"], required=False)
    sbp = [pd.DataFrame({"stay_id": va.patientunitstayid, "t": va.observationoffset.astype(float),
                         "value": pd.to_numeric(va.noninvasivesystolic, errors="coerce")})]
    vp_path = find(D, "vitalPeriodic")
    if vp_path is not None and (a.tum_vitaller or os.path.getsize(vp_path) < 300e6):
        vp = read(D, "vitalPeriodic", ["patientunitstayid", "observationoffset", "systemicsystolic"],
                  filt=lambda c: c[c.systemicsystolic.notna()])
        sbp.append(pd.DataFrame({"stay_id": vp.patientunitstayid, "t": vp.observationoffset.astype(float),
                                 "value": pd.to_numeric(vp.systemicsystolic, errors="coerce")}))
    sbp = pd.concat(sbp, ignore_index=True)
    sbp = sbp[sbp.value.between(40, 300)]

    print("Kohort kuruluyor…")
    coh, flow = ortak.build_cohort(stays, labs, uo, sbp, rrt[["stay_id", "t"]], horizon_h=a.ufuk)
    y = f"y_rrt_{a.ufuk}h"
    print(f"Kohort: {len(coh)} yatış, {coh[y].sum()} olay ({coh[y].mean():.1%}), {coh.group_id.nunique()} hastane")
    coh.to_csv(a.cikti / "kohort.csv", index=False)
    flow.to_csv(a.cikti / "akis.csv", index=False)
    ortak.write_cases(coh, a.cikti / "kohort_vakalar.jsonl")
    meta = dict(kaynak="eICU-CRD", klasor=str(D), ufuk_saat=a.ufuk, n=len(coh), olay=int(coh[y].sum()),
                hastane=int(coh.group_id.nunique()), bazal_tahmini=int((coh.base_type == "tahmini").sum()),
                idrar_kayit=len(uo), rrt_kayit=len(rrt))
    (a.cikti / "kohort_bilgi.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    print(json.dumps(meta, ensure_ascii=False))


if __name__ == "__main__":
    main()
