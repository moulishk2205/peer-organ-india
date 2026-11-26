"""
Peer Organ India — AI model training.

Trains two XGBoost models and exports them to JSON tree dumps that the Node.js server
evaluates natively (no Python needed in production):

  1. graft_survival   P(graft functioning at 1 year | donor, recipient, logistics)
  2. non_utilization  P(organ is offered but never transplanted | donor organ, offer state)

IMPORTANT — DATA PROVENANCE
India does not yet publish a patient-level transplant outcomes registry. Until NOTTO /
SOTTO data-sharing agreements are in place these models are trained on SYNTHETIC data whose
generating process encodes published risk relationships (KDRI-style donor factors, HLA-DR
mismatch effects, cold-ischaemia penalties, MELD, sensitisation). They demonstrate the full
pipeline and give clinically sensible rankings, but MUST be retrained and validated on real
registry outcomes before being given any weight in allocation. See docs/MODEL_CARD.md.

Usage:
    python -m venv ml/.venv && ml/.venv/Scripts/pip install -r ml/requirements.txt
    ml/.venv/Scripts/python ml/train.py
"""
import json
import math
import os
import sys

import numpy as np
import xgboost as xgb
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import train_test_split

SEED = 20260101
rng = np.random.default_rng(SEED)
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "server", "src", "ai", "models")
os.makedirs(OUT_DIR, exist_ok=True)

ORGANS = ["KIDNEY", "LIVER", "HEART", "LUNGS", "PANCREAS", "INTESTINE"]
BASE_FAIL = {"KIDNEY": 0.06, "LIVER": 0.11, "HEART": 0.10, "LUNGS": 0.15, "PANCREAS": 0.14, "INTESTINE": 0.25}
MAX_CIT = {"KIDNEY": 36, "LIVER": 12, "HEART": 6, "LUNGS": 8, "PANCREAS": 18, "INTESTINE": 8}

GRAFT_FEATURES = [
    "organ_kidney", "organ_liver", "organ_heart", "organ_lungs", "organ_pancreas", "organ_intestine",
    "donor_age", "recipient_age", "hla_mm_a", "hla_mm_b", "hla_mm_dr", "abo_identical", "cpra",
    "cold_ischemia_h", "donor_creatinine", "donor_diabetes", "donor_hypertension", "donor_cva",
    "donor_bmi", "donor_hcv", "size_ratio", "recipient_dialysis_years", "recipient_diabetes",
    "recipient_meld", "recipient_prev_transplants", "donor_female", "recipient_female",
]
# survival target: -1 = more of this feature -> lower survival
GRAFT_MONOTONE = {"donor_age": -1, "hla_mm_dr": -1, "hla_mm_b": -1, "hla_mm_a": -1, "cold_ischemia_h": -1, "donor_creatinine": -1,
                  "recipient_prev_transplants": -1, "donor_hcv": -1, "donor_diabetes": -1, "donor_hypertension": -1}

UTIL_FEATURES = [
    "organ_kidney", "organ_liver", "organ_heart", "organ_lungs", "organ_pancreas", "organ_intestine",
    "donor_age", "donor_creatinine", "donor_diabetes", "donor_hypertension", "donor_cva", "donor_bmi",
    "donor_hcv", "declines_so_far", "viability_remaining_frac", "compatible_candidates",
]
UTIL_MONOTONE = {"declines_so_far": 1, "viability_remaining_frac": -1, "donor_age": 1, "compatible_candidates": -1}


def logit(p):
    return math.log(p / (1 - p))


def sigmoid(z):
    return 1 / (1 + np.exp(-z))


def gen_graft(n):
    organ_idx = rng.choice(len(ORGANS), size=n, p=[0.55, 0.2, 0.08, 0.07, 0.06, 0.04])
    X = np.zeros((n, len(GRAFT_FEATURES)))
    f = {k: i for i, k in enumerate(GRAFT_FEATURES)}
    z = np.zeros(n)
    for i in range(n):
        organ = ORGANS[organ_idx[i]]
        X[i, organ_idx[i]] = 1
        d_age = float(np.clip(rng.normal(42, 15), 2, 78))
        r_age = float(np.clip(rng.normal(44, 14), 2, 75))
        mm = rng.integers(0, 3, size=3)
        abo_id = float(rng.random() < 0.8)
        cpra = float(np.clip(rng.exponential(15), 0, 100))
        cit = float(np.clip(rng.gamma(2.0, MAX_CIT[organ] / 4.0), 0.5, MAX_CIT[organ] * 1.3))
        creat = float(np.clip(rng.lognormal(0.1, 0.45), 0.4, 6))
        dm = float(rng.random() < 0.12)
        htn = float(rng.random() < 0.28)
        cva = float(rng.random() < 0.35)
        bmi = float(np.clip(rng.normal(24, 4.5), 14, 45))
        hcv = float(rng.random() < 0.03)
        size = float(np.clip(rng.normal(1.0, 0.22), 0.4, 2.2))
        dial = float(np.clip(rng.exponential(2.5), 0, 15)) if organ in ("KIDNEY", "PANCREAS") else 0.0
        r_dm = float(rng.random() < 0.25)
        meld = float(np.clip(rng.normal(22, 7), 6, 40)) if organ == "LIVER" else 0.0
        prev = float(rng.choice([0, 1, 2], p=[0.9, 0.08, 0.02]))
        d_f = float(rng.random() < 0.4)
        r_f = float(rng.random() < 0.35)
        row = dict(donor_age=d_age, recipient_age=r_age, hla_mm_a=mm[0], hla_mm_b=mm[1], hla_mm_dr=mm[2],
                   abo_identical=abo_id, cpra=cpra, cold_ischemia_h=cit, donor_creatinine=creat, donor_diabetes=dm,
                   donor_hypertension=htn, donor_cva=cva, donor_bmi=bmi, donor_hcv=hcv, size_ratio=size,
                   recipient_dialysis_years=dial, recipient_diabetes=r_dm, recipient_meld=meld,
                   recipient_prev_transplants=prev, donor_female=d_f, recipient_female=r_f)
        for k, v in row.items():
            X[i, f[k]] = v

        # ---- generating process for log-odds of graft FAILURE ----
        s = logit(BASE_FAIL[organ])
        s += 0.012 * max(0, d_age - 18) + 0.03 * max(0, d_age - 50)          # KDRI-like donor age
        s += 0.13 * dm + 0.12 * htn + 0.09 * cva + 0.24 * hcv
        s += 0.22 * max(0, creat - 1.0)
        s += 0.02 * abs(bmi - 24) / 2
        s += 0.015 * max(0, r_age - 50) + 0.25 * (r_age < 10)
        s += 0.2 * r_dm + 0.28 * prev
        rel = cit / MAX_CIT[organ]
        s += 0.9 * max(0, rel - 0.5) + 1.5 * max(0, rel - 1.0)              # ischaemia penalty
        if organ in ("KIDNEY", "PANCREAS"):
            s += 0.03 * mm[0] + 0.05 * mm[1] + 0.14 * mm[2]                    # HLA-DR matters most
            s += 0.35 * (cpra > 80) + 0.25 * (cpra > 95)
            s += 0.05 * dial
            s -= 0.05 * abo_id
        if organ == "LIVER":
            s += 0.035 * max(0, meld - 20)
            s += 0.6 * max(0, size - 1.6) + 0.8 * max(0, 0.6 - size)
        if organ in ("HEART", "LUNGS"):
            s += 1.2 * max(0, 0.8 - size) + 0.5 * max(0, size - 1.4)
            s += 0.2 * (d_f == 1 and r_f == 0)
            s += 0.03 * mm[2]
        if organ == "INTESTINE":
            s += 0.04 * (mm[0] + mm[1] + mm[2])
        z[i] = s + rng.normal(0, 0.25)
    p_fail = sigmoid(z)
    y_survive = (rng.random(n) > p_fail).astype(int)
    return X, y_survive


def gen_util(n):
    organ_idx = rng.choice(len(ORGANS), size=n, p=[0.5, 0.2, 0.1, 0.08, 0.08, 0.04])
    X = np.zeros((n, len(UTIL_FEATURES)))
    f = {k: i for i, k in enumerate(UTIL_FEATURES)}
    z = np.zeros(n)
    base = {"KIDNEY": 0.12, "LIVER": 0.15, "HEART": 0.2, "LUNGS": 0.3, "PANCREAS": 0.45, "INTESTINE": 0.5}
    for i in range(n):
        organ = ORGANS[organ_idx[i]]
        X[i, organ_idx[i]] = 1
        d_age = float(np.clip(rng.normal(44, 16), 2, 80))
        creat = float(np.clip(rng.lognormal(0.15, 0.5), 0.4, 7))
        dm = float(rng.random() < 0.13)
        htn = float(rng.random() < 0.3)
        cva = float(rng.random() < 0.36)
        bmi = float(np.clip(rng.normal(24.5, 5), 14, 48))
        hcv = float(rng.random() < 0.03)
        declines = float(rng.poisson(1.5))
        rem = float(np.clip(rng.beta(4, 2), 0.02, 1))
        cand = float(np.clip(rng.lognormal(2.5, 1.0), 0, 400))
        row = dict(donor_age=d_age, donor_creatinine=creat, donor_diabetes=dm, donor_hypertension=htn, donor_cva=cva,
                   donor_bmi=bmi, donor_hcv=hcv, declines_so_far=declines, viability_remaining_frac=rem,
                   compatible_candidates=cand)
        for k, v in row.items():
            X[i, f[k]] = v
        s = logit(base[organ])
        s += 0.03 * max(0, d_age - 50) + 0.25 * max(0, creat - 1.5) + 0.3 * dm + 0.2 * htn + 0.1 * cva
        s += 0.06 * max(0, bmi - 30) + 1.0 * hcv
        s += 0.35 * declines
        s += 2.2 * max(0, 0.5 - rem) + 2.5 * max(0, 0.2 - rem)
        s -= 0.35 * math.log1p(cand)
        z[i] = s + rng.normal(0, 0.3)
    y_unused = (rng.random(n) < sigmoid(z)).astype(int)
    return X, y_unused


def walk(tree, x, names):
    node = tree
    while "leaf" not in node:
        v = x[names.index(node["split"])]
        nxt = node["yes"] if v < node["split_condition"] else node["no"]
        node = next(c for c in node["children"] if c["nodeid"] == nxt)
    return node["leaf"]


def calibration_table(y, p, bins=10):
    edges = np.linspace(0, 1, bins + 1)
    out = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (p >= lo) & (p < hi) if hi < 1 else (p >= lo) & (p <= hi)
        if m.sum() >= 30:
            out.append({"bin": f"{lo:.1f}-{hi:.1f}", "n": int(m.sum()), "predicted": round(float(p[m].mean()), 4), "observed": round(float(y[m].mean()), 4)})
    return out


def train_and_export(name, X, y, features, monotone, target_desc):
    X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.2, random_state=SEED, stratify=y)
    mono = tuple(monotone.get(k, 0) for k in features)
    model = xgb.XGBClassifier(
        n_estimators=220, max_depth=4, learning_rate=0.06, subsample=0.85, colsample_bytree=0.85,
        min_child_weight=5, reg_lambda=1.5, monotone_constraints=mono, eval_metric="logloss",
        random_state=SEED, n_jobs=4, tree_method="hist",
    )
    model.fit(X_tr, y_tr)
    booster = model.get_booster()
    booster.feature_names = features
    p_te = model.predict_proba(X_te)[:, 1]
    auc = roc_auc_score(y_te, p_te)
    brier = brier_score_loss(y_te, p_te)
    trees = [json.loads(t) for t in booster.get_dump(dump_format="json")]

    # Recover the intercept (base margin) exactly, independent of xgboost version.
    dm = xgb.DMatrix(X_te[:50], feature_names=features)
    margins = booster.predict(dm, output_margin=True)
    sums = np.array([sum(walk(t, X_te[i], features) for t in trees) for i in range(50)])
    bias = float(np.median(margins - sums))
    parity = float(np.max(np.abs(sigmoid(sums + bias) - p_te[:50])))
    assert parity < 1e-4, f"tree export parity failed: {parity}"

    # global feature importance (gain)
    gain = booster.get_score(importance_type="total_gain")
    total = sum(gain.values()) or 1
    importance = sorted(({"feature": k, "share": round(v / total, 4)} for k, v in gain.items()), key=lambda r: -r["share"])

    vectors = [{"x": [float(v) for v in X_te[i]], "p": float(p_te[i])} for i in range(10)]
    out = {
        "name": name,
        "target": target_desc,
        "framework": f"xgboost {xgb.__version__}",
        "features": features,
        "monotone_constraints": {k: v for k, v in monotone.items()},
        "bias": bias,
        "trees": trees,
        "metrics": {
            "auc": round(float(auc), 4),
            "brier": round(float(brier), 4),
            "n_train": int(len(y_tr)),
            "n_test": int(len(y_te)),
            "positive_rate": round(float(y.mean()), 4),
            "calibration": calibration_table(y_te, p_te),
        },
        "feature_means": {k: round(float(X_tr[:, i].mean()), 4) for i, k in enumerate(features)},
        "importance": importance,
        "data": "SYNTHETIC — generated from published risk relationships; retrain on registry data before clinical use",
        "test_vectors": vectors,
    }
    path = os.path.join(OUT_DIR, f"{name}.json")
    with open(path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    print(f"{name}: AUC={auc:.3f} Brier={brier:.4f} trees={len(trees)} parity={parity:.2e} -> {os.path.relpath(path)}")


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 60000
    Xg, yg = gen_graft(n)
    train_and_export("graft_survival", Xg, yg, GRAFT_FEATURES, GRAFT_MONOTONE, "P(graft functioning at 1 year)")
    Xu, yu = gen_util(n // 2)
    train_and_export("non_utilization", Xu, yu, UTIL_FEATURES, UTIL_MONOTONE, "P(organ offered but not transplanted)")
