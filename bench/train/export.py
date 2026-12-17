"""Convert a trained model to the files firefly loads: ONNX, with 8-bit weights, in the layout transformers.js reads.
   python bench/train/export.py <model folder or name> <output folder>"""
import shutil, sys
from pathlib import Path
from optimum.onnxruntime import ORTModelForFeatureExtraction
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoTokenizer

src, out = sys.argv[1], Path(sys.argv[2])
shutil.rmtree(out, ignore_errors=True)
(out / "onnx").mkdir(parents=True)
model = ORTModelForFeatureExtraction.from_pretrained(src, export=True)
model.save_pretrained(out)
AutoTokenizer.from_pretrained(src).save_pretrained(out)
shutil.move(out / "model.onnx", out / "onnx" / "model.onnx")
quantize_dynamic(out / "onnx" / "model.onnx", out / "onnx" / "model_quantized.onnx", weight_type=QuantType.QUInt8)
for f in sorted(out.rglob("*")):
    if f.is_file():
        print(f"{f.relative_to(out)}  {f.stat().st_size / 1e6:.1f} MB")
