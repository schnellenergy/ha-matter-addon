# Home Pulse

**Home Pulse** is the official interactive experience add-on for the 11Degrees Expo stations. It powers real-time speed and reliability benchmarking for Docks in full-screen tablet kiosk mode.

## Features
- **Real-Time Speed Benchmark**: Measures physical touch/encoder latency from dock hardware to bound device acknowledgment with sub-millisecond precision.
- **Kiosk Mode Display**: Beautiful 3-screen tablet interface for expo visitors (*"NEXT DEGREE OF LIVING"*, *"TOUCH TO EXPERIENCE IT"*, and instant Speed popups).
- **Silent Re-Arm (Option A)**: Graceful 3-second timeout that silently resets to attract mode without negative failure prompts.
- **Continuous Touch Handling**: Snappy instant updates with 10-second idle return timer.
- **Station Modes**: Supports both Speed Experience and Reliability Experience stations.

## Ports
- `8099/tcp`: Kiosk web dashboard (open directly on tablet: `http://<hub_ip>:8099/`)
- Ingress: Integrated in Home Assistant sidebar.
