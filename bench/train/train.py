"""Fine-tune firefly's search model on the made-up worlds.
   python bench/train/train.py --out <folder> [--epochs 3] [--lr 2e-5] [--batch 32] [--kinds thing,question,...]
   Each batch comes from one world, so the wrong answers a search is trained against are that user's other memories."""
import argparse, json, random
from collections import defaultdict
from pathlib import Path
from datasets import Dataset
from sentence_transformers import SentenceTransformer, SentenceTransformerTrainer, SentenceTransformerTrainingArguments
from sentence_transformers.evaluation import InformationRetrievalEvaluator, SequentialEvaluator
from sentence_transformers.losses import MultipleNegativesRankingLoss
from sentence_transformers.training_args import BatchSamplers, MultiDatasetBatchSamplers

p = argparse.ArgumentParser()
p.add_argument("--work", default=str(Path(__file__).resolve().parents[1] / "work" / "train"))
p.add_argument("--base", default="sentence-transformers/all-MiniLM-L6-v2")
p.add_argument("--out", required=True)
p.add_argument("--epochs", type=float, default=3)
p.add_argument("--lr", type=float, default=2e-5)
p.add_argument("--batch", type=int, default=32)
p.add_argument("--scale", type=float, default=20.0)
p.add_argument("--kinds", default="thing,question,paraphrase,forget,forget-memory")
p.add_argument("--eval-only", action="store_true")
a = p.parse_args()
random.seed(7)
work = Path(a.work)
kinds = set(a.kinds.split(","))
pairs = [json.loads(l) for l in (work / "pairs.jsonl").read_text().splitlines() if l.strip()]
corpus = [json.loads(l) for l in (work / "corpus.jsonl").read_text().splitlines() if l.strip()]

def evaluator():
    """For each held-back world: does a search rank its own piece first among all that world's pieces?"""
    evals = []
    for world in sorted({x["world"] for x in pairs if x["split"] == "val"}):
        docs = {c["id"]: c["text"] for c in corpus if c["world"] == world}
        mine = [x for x in pairs if x["world"] == world]
        for x in mine:
            if x["kind"] == "forget":
                docs[x["id"]] = x["positive"]
        queries = {f"q{i}": x["anchor"] for i, x in enumerate(mine)}
        relevant = {f"q{i}": {x["id"]} for i, x in enumerate(mine)}
        evals.append(InformationRetrievalEvaluator(queries, docs, relevant, name=world, accuracy_at_k=[1, 3], precision_recall_at_k=[1], mrr_at_k=[10], ndcg_at_k=[10], map_at_k=[10], show_progress_bar=False))
    return SequentialEvaluator(evals, main_score_function=lambda scores: sum(scores) / len(scores))

model = SentenceTransformer(a.base)
model.max_seq_length = 256
ev = evaluator()
def report(tag):
    r = ev(model)
    top1 = [v for k, v in r.items() if k.endswith("cosine_accuracy@1")]
    print(f"{tag}: right first {sum(top1) / len(top1):.3f} over {len(top1)} held-back worlds ({', '.join(f'{v:.3f}' for v in top1)})", flush=True)
report("before")
if a.eval_only:
    raise SystemExit

by_world = defaultdict(list)
for x in pairs:
    if x["split"] == "train" and x["kind"] in kinds:
        by_world[x["world"]].append({"anchor": x["anchor"], "positive": x["positive"]})
train = {w: Dataset.from_list(random.sample(rows, len(rows))) for w, rows in by_world.items()}
print(f"training on {sum(len(d) for d in train.values())} pairs from {len(train)} worlds", flush=True)
loss = MultipleNegativesRankingLoss(model, scale=a.scale)
args = SentenceTransformerTrainingArguments(
    output_dir=str(Path(a.out) / "checkpoints"),
    num_train_epochs=a.epochs,
    per_device_train_batch_size=a.batch,
    learning_rate=a.lr,
    warmup_ratio=0.1,
    batch_sampler=BatchSamplers.NO_DUPLICATES,
    multi_dataset_batch_sampler=MultiDatasetBatchSamplers.PROPORTIONAL,
    save_strategy="no",
    logging_steps=50,
    report_to="none",
    seed=7,
)
SentenceTransformerTrainer(model=model, args=args, train_dataset=train, loss=loss).train()
report("after")
model.save(str(Path(a.out) / "st"))
