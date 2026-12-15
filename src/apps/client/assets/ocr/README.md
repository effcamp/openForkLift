# Text recognition models

Used by `lib/ocr.worker.ts` to read nutrition labels on the device. PaddleOCR's PP-OCRv5 mobile
models, © PaddlePaddle Authors, Apache License 2.0 (see `apps/gym/NOTICE.md`), unchanged:

| File | From | Revision | SHA-256 |
|---|---|---|---|
| `find.onnx` | [PP-OCRv5_mobile_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx) `inference.onnx` | `e6f4fa85` | `a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d` |
| `read.onnx` | [latin_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx) `inference.onnx` | `89d3a50e` | `7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498` |
| `chars.json` | the same model's `inference.yml`, `character_dict` | `89d3a50e` | |
