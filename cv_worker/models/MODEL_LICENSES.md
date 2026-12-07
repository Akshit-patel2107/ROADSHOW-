# ROADSHOW Model Inventory & Licensing Disclosures

1. **Traffic / Vehicle Detector (`cv_worker/yolov8n.pt`)**
   - Source: Ultralytics YOLOv8n COCO pretrained (`80` COCO classes)
   - License: AGPL-3.0 (Ultralytics)
   - Active Traffic Classes: `person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`
   - Not Natively Supported: `auto_rickshaw`, `e_rickshaw`, `scooter` (subclass), `pothole`, `debris`

2. **Road Damage Detector (`cv_worker/models/rdd2022_yolov8n.pt`)**
   - Source: `https://huggingface.co/dronefreak/rdd2022-yolov8n` (DetectionBench recipe on RDD2022)
   - License: Model weights under AGPL-3.0; trained on RDD2022 (research/academic non-commercial benchmark terms per Arya et al., arXiv:2209.08518)
   - Supported Road Damage Classes:
     - `0`: `longitudinal_crack` (RDD2022 `D00`)
     - `1`: `transverse_crack` (RDD2022 `D10`)
     - `2`: `alligator_crack` (RDD2022 `D20`)
     - `3`: `pothole` (RDD2022 `D40`)
   - Reported Upstream Benchmark (DetectionBench RDD2022 test split): mAP@50 = `58.8%`, Precision = `62.03%`, Recall = `56.08%`
   - Not Supported Without Separate Weights: `waterlogging`, `road_debris`, `broken_road_edges`, `damaged_road_markings`

3. **Tracker**
   - Ultralytics `bytetrack.yaml` (default, empirically benchmarked above `botsort.yaml` and `ocsort.yaml` on CPU)
   - Note: ByteTrack IDs (`TRK-XXXX`) are temporary within-video tracking identifiers, not permanent real-world vehicle license/identity records.
