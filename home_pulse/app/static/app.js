/**
 * Home Pulse — Kiosk Experience Frontend Controller
 * White & Blue Theme, Image-Accurate Notched Inputs, Circular Action Buttons & Image 3 Graphic
 */

(function () {
  "use strict";

  // Screens & Navigation
  const screen1 = document.getElementById("screen1");
  const screen2 = document.getElementById("screen2");
  const screen3 = document.getElementById("screen3");
  const configBtn = document.getElementById("configBtn");

  // Screen 1: Input 1 (SMASH IP)
  const ipNotchedBox = document.getElementById("ipNotchedBox");
  const hubIpInput = document.getElementById("hubIpInput");
  const fetchDocksBtn = document.getElementById("fetchDocksBtn");
  const btnArrow = fetchDocksBtn.querySelector(".btn-arrow");
  const btnSpinner = fetchDocksBtn.querySelector(".btn-spinner");

  // Screen 1: Input 2 (Device Selection & Dropdown)
  const deviceRow = document.getElementById("deviceRow");
  const deviceNotchedBox = document.getElementById("deviceNotchedBox");
  const deviceNotchedLabel = document.getElementById("deviceNotchedLabel");
  const deviceDisplayInput = document.getElementById("deviceDisplayInput");
  const deviceDropdownBtn = document.getElementById("deviceDropdownBtn");
  const deviceListDropdown = document.getElementById("deviceListDropdown");
  const deviceListItems = document.getElementById("deviceListItems");

  // Screen 1: Input 3 (Metric Selection & Dropdown)
  const metricRow = document.getElementById("metricRow");
  const metricNotchedBox = document.getElementById("metricNotchedBox");
  const metricNotchedLabel = document.getElementById("metricNotchedLabel");
  const metricDisplayInput = document.getElementById("metricDisplayInput");
  const metricDropdownBtn = document.getElementById("metricDropdownBtn");
  const metricListDropdown = document.getElementById("metricListDropdown");
  const checkSpeed = document.getElementById("checkSpeed");
  const checkReliability = document.getElementById("checkReliability");

  // Screen 1: Done Button
  const saveConfigBtn = document.getElementById("saveConfigBtn");

  // Screen 2 Elements (Attract Screen)
  const activeDockName = document.getElementById("activeDockName");
  const activeStationModeText = document.getElementById("activeStationModeText");

  // Screen 3 Elements (Metrics Display Screen — Split Tachometer & 3-Column Bauhaus)
  const page3DockName = document.getElementById("page3DockName");
  const page3StationMode = document.getElementById("page3StationMode");
  const returnProgressBar = document.getElementById("returnProgressBar");
  const speedTachometerWrapper = document.getElementById("speedTachometerWrapper");
  const meterTrackBg = document.getElementById("meterTrackBg");
  const meterArcActive = document.getElementById("meterArcActive");
  const meterTicksGroup = document.getElementById("meterTicksGroup");

  // Speed Readout & Category Elements (Screen 3)
  const speedValue = document.getElementById("speedValue");
  const categoryBadge = document.getElementById("categoryBadge");
  const categoryText = document.getElementById("categoryText");

  // Screen 3 Containers & Switchers
  const speedContainer = document.getElementById("speedContainer");
  const reliabilityContainer = document.getElementById("reliabilityContainer");
  const speedSectionTitle = document.getElementById("speedSectionTitle");
  const reliabilitySectionTitle = document.getElementById("reliabilitySectionTitle");

  // Reliability Donut Circle & 3 Cards Elements (Screen 3)
  const relCircleWrapper = document.getElementById("relCircleWrapper");
  const relSuccessArc = document.getElementById("relSuccessArc");
  const relFailureArc = document.getElementById("relFailureArc");
  const reliabilityPercentValue = document.getElementById("reliabilityPercentValue");
  const rollTotalEvents = document.getElementById("rollTotalEvents");
  const rollSuccessEvents = document.getElementById("rollSuccessEvents");
  const rollFailures = document.getElementById("rollFailures");

  // Premium experience layer elements (presentation only)
  const speedHeroCard = document.getElementById("speedHeroCard");
  const heroTierText = document.getElementById("heroTierText");
  const heroHeadline = document.getElementById("heroHeadline");
  const heroSub = document.getElementById("heroSub");
  const heroStatusHeadline = document.getElementById("heroStatusHeadline");
  const heroStatusSub = document.getElementById("heroStatusSub");
  const heroResult = document.getElementById("heroResult");
  const heroValueNum = document.getElementById("heroValueNum");
  const heroScaleFill = document.getElementById("heroScaleFill");
  const heroScaleMarker = document.getElementById("heroScaleMarker");
  const heroScaleLabels = document.querySelectorAll(".pd-scale-labels span");
  const HERO_REVEAL_DELAY_MS = 1900; // animation plays alone, then the value is revealed
  let heroRevealTimer = null;
  let heroValueAnimFrame = null;
  const heroLottieEls = {
    rocket: document.getElementById("heroLottieRocket"),
    flight: document.getElementById("heroLottieFlight"),
    car: document.getElementById("heroLottieCar"),
  };
  const heroLottieAnims = {};
  const relCardTotal = document.getElementById("relCardTotal");
  const relCardSuccess = document.getElementById("relCardSuccess");
  const relOrbBadge = document.getElementById("relOrbBadge");
  const relOrbBadgeText = document.getElementById("relOrbBadgeText");
  const relPromise = document.getElementById("relPromise");
  let relPctShown = null;
  let relPctAnimFrame = null;

  const R_REL_CIRCLE = 168;
  const C_REL_CIRCLE = 2 * Math.PI * R_REL_CIRCLE; // ~1055.575

  // Reliability Mini-Strip Elements (Screen 3 legacy fallback)
  const reliabilityMiniStrip = document.getElementById("reliabilityMiniStrip");
  const reliabilityValue = document.getElementById("reliabilityValue");
  const totalEventsValue = document.getElementById("totalEventsValue");
  const successEventsValue = document.getElementById("successEventsValue");
  const failuresValue = document.getElementById("failuresValue");

  // Tachometer Geometry Constants & Scale (Expanded 390x390 for 4-digit ms breathing room)
  const CX = 195;
  const CY = 195;
  const R_ARC = 155;
  const START_ANGLE = -140; // degrees (bottom-left, 7 o'clock)
  const END_ANGLE = 140;    // degrees (bottom-right, 5 o'clock)
  const TOTAL_SWEEP = 280;  // 280-degree arch mounted over the number, bottom open
  const NUM_TICKS = 28;
  const R_TICK_INNER = 144;
  const R_TICK_OUTER = 172;
  let arcTotalLength = 0;
  let meterAnimFrame = null;

  // Configurable Max Latency Scale (5 seconds total range: 5s -> 3s -> 1s -> 0s)
  let speedMeterMaxMs = 5000;

  // Internal State (strictly isolated per browser tab / tablet)
  let currentScreen = 1;
  let discoveredDocks = [];
  let selectedDock = null;
  let activeHubIp = "";
  let activeNodeId = "";
  let activeDockLabel = "";
  let selectedMetrics = []; // Fresh initial state
  let returnTimer = null;
  let progressAnimFrame = null;
  let returnDurationMs = 10000;
  // Speed result stays on screen this long after all three cars have crossed the finish line,
  // so visitors can take it in. A new press during the hold interrupts it at once (touch_start).
  const RESULT_HOLD_MS = 15000;
  // How long the server waits for the dock to confirm a press (unack_timeout_sec, sent in init_state)
  let unackTimeoutMs = 10000;
  let ws = null;
  let reconnectInterval = 2000;
  let touchStartFallbackTimer = null;
  // True between a press (touch_start) and its result; a touch_timeout only counts while measuring
  let awaitingSpeedResult = false;

  // ------------------------------------------------------------------ //
  // Screen Navigation
  // ------------------------------------------------------------------ //

  // Cinematic scenes (scenes.js): Photo Finish for speed, Scoreboard for reliability.
  // Every call is guarded so the legacy screens keep working if scenes.js fails to load.
  const screenScene = document.getElementById("screenScene");
  const sceneStage = document.getElementById("sceneStage");
  function scenesReady() {
    const S = window.HomePulseScenes;
    return Boolean(screenScene && sceneStage && S && typeof S.isReady === "function" && S.isReady());
  }
  function scenesCall(name, ...args) {
    if (!scenesReady()) return undefined;
    try {
      const fn = window.HomePulseScenes[name];
      return typeof fn === "function" ? fn.apply(window.HomePulseScenes, args) : undefined;
    } catch (e) {
      console.warn("[Scenes] " + name + " failed:", e);
      return undefined;
    }
  }

  function showScreen(num) {
    const prevScreen = currentScreen;
    currentScreen = num;
    screen1.classList.toggle("active", num === 1);
    if (scenesReady()) {
      // Screens 2 (standby) and 3 (result) are both rendered by the scene stage
      screen2.classList.remove("active");
      screen3.classList.remove("active");
      screenScene.classList.toggle("active", num !== 1);
      document.body.classList.toggle("scene-on", num !== 1);
      scenesCall("setActive", num !== 1);
      if (num === 2 && prevScreen !== 2) scenesCall("attract");
    } else {
      screen2.classList.toggle("active", num === 2);
      screen3.classList.toggle("active", num === 3);
    }

    // Hide gear button when on Screen 1
    configBtn.style.display = num === 1 ? "none" : "flex";

    if (num === 3 && meterArcActive) {
      if (!arcTotalLength || arcTotalLength === 0) {
        arcTotalLength = meterArcActive.getTotalLength() || (2 * Math.PI * R_ARC * (TOTAL_SWEEP / 360));
        meterArcActive.style.strokeDasharray = arcTotalLength;
      }
    }

    if (num !== 3) {
      clearReturnTimer();
      awaitingSpeedResult = false;
    }

    scheduleFitStage();
  }

  // ------------------------------------------------------------------ //
  // Persistence (localStorage)
  // ------------------------------------------------------------------ //

  function loadStoredConfig() {
    try {
      const savedIp = localStorage.getItem("home_pulse_hub_ip");
      if (savedIp) {
        hubIpInput.value = savedIp;
        ipNotchedBox.classList.add("has-value");
      }
      const savedDock = localStorage.getItem("home_pulse_dock_name");
      if (savedDock) {
        updateDockNameDisplays(savedDock);
      }
      const savedMetrics = localStorage.getItem("home_pulse_metrics");
      if (savedMetrics) {
        try {
          const parsed = JSON.parse(savedMetrics);
          if (Array.isArray(parsed) && parsed.length > 0) {
            selectedMetrics = parsed;
          }
        } catch (_) { }
      }
    } catch (e) {
      console.warn("Storage access failed:", e);
    }

    // Fresh initial metric selection; user must explicitly choose on Screen 1
    selectedMetrics = [];

    // Always start on Screen 1 (Configure page) with fresh input controls
    selectedDock = null;
    deviceDisplayInput.value = "";
    deviceNotchedBox.classList.remove("has-value");
    checkSpeed.checked = false;
    checkReliability.checked = false;

    showScreen(1);
  }

  function updateDockNameDisplays(name) {
    if (activeDockName) activeDockName.textContent = name;
    if (page3DockName) page3DockName.textContent = name;
  }

  function checkDoneButtonState() {
    // Button always maintains configure text color; click validates inputs
  }

  // ------------------------------------------------------------------ //
  // Input 1 Interactions (Floating text appears ONLY when typing begins)
  // ------------------------------------------------------------------ //

  hubIpInput.addEventListener("input", () => {
    // Only display floating text when user starts typing
    if (hubIpInput.value.trim().length > 0) {
      ipNotchedBox.classList.add("has-value");
    } else {
      ipNotchedBox.classList.remove("has-value");
    }
  });

  hubIpInput.addEventListener("blur", () => {
    if (!hubIpInput.value.trim()) {
      ipNotchedBox.classList.remove("has-value");
    }
  });

  // When clicking the circular -> button
  fetchDocksBtn.addEventListener("click", async () => {
    const hubIp = hubIpInput.value.trim() || window.location.hostname || "homeassistant";
    hubIpInput.value = hubIp;
    ipNotchedBox.classList.add("has-value");

    // Re-clicking -> clears any previous selection and leaves device input fresh
    selectedDock = null;
    deviceDisplayInput.value = "";
    deviceNotchedBox.classList.remove("has-value");
    try {
      localStorage.removeItem("home_pulse_dock_name");
      localStorage.removeItem("home_pulse_node_id");
    } catch (_) { }

    // Change -> to loading spinner
    btnArrow.classList.add("hidden");
    btnSpinner.classList.remove("hidden");

    try {
      const resp = await fetch(`api/fetch_docks?ip=${encodeURIComponent(hubIp)}`);
      const data = await resp.json();

      if (data.success && Array.isArray(data.docks) && data.docks.length > 0) {
        discoveredDocks = data.docks;
        const count = discoveredDocks.length;

        // Enable Input 2 (Remove greyed out state)
        deviceRow.classList.remove("disabled-row");
        deviceDropdownBtn.disabled = false;

        // Update notched label on Input 2: "Found X Device(s)"
        deviceNotchedLabel.textContent = `Found ${count} Device(s)`;

        // Build list with custom checkboxes (all unchecked, fresh input)
        buildDeviceCheckboxList(discoveredDocks);

        // Open dropdown automatically
        openDeviceDropdown();
      } else {
        discoveredDocks = [];
        deviceRow.classList.add("disabled-row");
        deviceDropdownBtn.disabled = true;
        closeDeviceDropdown();
      }
    } catch (err) {
      console.error("Fetch docks error:", err);
    } finally {
      // Revert loading spinner back to ->
      btnArrow.classList.remove("hidden");
      btnSpinner.classList.add("hidden");
    }
  });

  // ------------------------------------------------------------------ //
  // Input 2: Device Selection & Custom Checkboxes (List stays open on select)
  // ------------------------------------------------------------------ //

  function buildDeviceCheckboxList(docks) {
    deviceListItems.innerHTML = "";

    docks.forEach((dock, idx) => {
      const item = document.createElement("div");
      item.className = "dropdown-item";

      const checkLabel = document.createElement("label");
      checkLabel.className = "custom-check-item";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "real-check";
      cb.id = `dock_cb_${idx}`;
      cb.dataset.dockId = dock.dock_id;
      cb.dataset.nodeId = dock.matter_node_id || "";
      cb.dataset.dockName = dock.name;
      cb.checked = false; // Always start unchecked, fresh

      const box = document.createElement("span");
      box.className = "custom-check-box";
      box.innerHTML = `
        <svg class="check-tick-svg" viewBox="0 0 12 10" fill="none">
          <path d="M1 5L4.5 8.5L11 1.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      `;

      const labelText = document.createElement("span");
      labelText.className = "item-label";
      labelText.textContent = `${dock.name} ${dock.room ? `(${dock.room})` : ""} [Node ${dock.matter_node_id || "N/A"}]`;

      // Single-select click handler
      const selectHandler = (e) => {
        e.preventDefault();
        e.stopPropagation();

        // Uncheck all other checkboxes in the device list
        const allCbs = deviceListItems.querySelectorAll(".real-check");
        allCbs.forEach((c) => (c.checked = false));

        cb.checked = true;
        selectedDock = {
          dock_id: dock.dock_id,
          node_id: dock.matter_node_id || "",
          name: dock.name,
        };

        // Populate input with chosen device name
        deviceDisplayInput.value = dock.name;
        deviceNotchedBox.classList.add("has-value");

        checkDoneButtonState();
      };

      item.addEventListener("click", selectHandler);

      checkLabel.appendChild(cb);
      checkLabel.appendChild(box);
      checkLabel.appendChild(labelText);
      item.appendChild(checkLabel);
      deviceListItems.appendChild(item);
    });
  }

  function openDeviceDropdown() {
    closeMetricDropdown(); // Close other dropdown
    deviceListDropdown.classList.remove("hidden");
    deviceDropdownBtn.classList.add("open"); // Chevron rotates 180deg upward
    deviceNotchedBox.classList.add("has-value");
  }

  function closeDeviceDropdown() {
    deviceListDropdown.classList.add("hidden");
    deviceDropdownBtn.classList.remove("open"); // Chevron rotates back downward
    if (!deviceDisplayInput.value.trim()) {
      deviceNotchedBox.classList.remove("has-value");
    }
  }

  deviceDropdownBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (deviceListDropdown.classList.contains("hidden")) {
      openDeviceDropdown();
    } else {
      closeDeviceDropdown();
    }
  });

  deviceDisplayInput.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!deviceRow.classList.contains("disabled-row")) {
      if (deviceListDropdown.classList.contains("hidden")) {
        openDeviceDropdown();
      } else {
        closeDeviceDropdown();
      }
    }
  });

  // ------------------------------------------------------------------ //
  // Input 3: Metric Selection (Single-Select: Speed OR Reliability)
  // ------------------------------------------------------------------ //

  function updateMetricsSelection(triggerCheck = true) {
    const hasSpeed = checkSpeed.checked;
    const hasReliability = checkReliability.checked;

    selectedMetrics = [];
    if (hasSpeed) {
      selectedMetrics = ["Speed"];
      metricDisplayInput.value = "Speed";
      metricNotchedBox.classList.add("has-value");
    } else if (hasReliability) {
      selectedMetrics = ["Reliability"];
      metricDisplayInput.value = "Reliability";
      metricNotchedBox.classList.add("has-value");
    } else {
      metricDisplayInput.value = "";
      metricNotchedBox.classList.remove("has-value");
    }

    applyMetricsDisplay();

    if (triggerCheck) {
      checkDoneButtonState();
    }
  }

  function applyMetricsDisplay() {
    const hasSpeed = selectedMetrics.includes("Speed");
    const hasReliability = selectedMetrics.includes("Reliability");

    if (hasReliability) {
      if (speedContainer) speedContainer.classList.add("hidden");
      if (reliabilityContainer) reliabilityContainer.classList.remove("hidden");
      if (activeStationModeText) activeStationModeText.textContent = "Reliability";
      if (page3StationMode) page3StationMode.textContent = "RELIABILITY";
    } else {
      if (speedContainer) speedContainer.classList.remove("hidden");
      if (reliabilityContainer) reliabilityContainer.classList.add("hidden");
      if (activeStationModeText) activeStationModeText.textContent = "Speed";
      if (page3StationMode) page3StationMode.textContent = "ACTION SPEED";
    }

    scheduleFitStage();
  }

  // Single-select click handlers: only one metric can be chosen
  document.getElementById("metricItemSpeed").addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    checkSpeed.checked = true;
    checkReliability.checked = false;
    updateMetricsSelection(true);
    closeMetricDropdown();
  });

  document.getElementById("metricItemReliability").addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    checkReliability.checked = true;
    checkSpeed.checked = false;
    updateMetricsSelection(true);
    closeMetricDropdown();
  });

  function openMetricDropdown() {
    closeDeviceDropdown(); // Close device dropdown
    metricListDropdown.classList.remove("hidden");
    metricDropdownBtn.classList.add("open"); // Chevron rotates 180deg upward
  }

  function closeMetricDropdown() {
    metricListDropdown.classList.add("hidden");
    metricDropdownBtn.classList.remove("open"); // Chevron rotates back downward
  }

  metricDropdownBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (metricListDropdown.classList.contains("hidden")) {
      openMetricDropdown();
    } else {
      closeMetricDropdown();
    }
  });

  metricDisplayInput.addEventListener("click", (e) => {
    e.stopPropagation();
    if (metricListDropdown.classList.contains("hidden")) {
      openMetricDropdown();
    } else {
      closeMetricDropdown();
    }
  });

  // Close dropdowns if clicking outside
  document.addEventListener("click", (e) => {
    if (!deviceRow.contains(e.target)) {
      closeDeviceDropdown();
    }
    if (!metricRow.contains(e.target)) {
      closeMetricDropdown();
    }
  });

  // ------------------------------------------------------------------ //
  // DONE Button Handler
  // ------------------------------------------------------------------ //

  saveConfigBtn.addEventListener("click", async () => {
    if (!selectedDock && !deviceDisplayInput.value.trim()) {
      if (deviceRow.classList.contains("disabled-row")) {
        fetchDocksBtn.click();
      } else {
        openDeviceDropdown();
      }
      return;
    }
    if (selectedMetrics.length === 0) {
      openMetricDropdown();
      return;
    }

    const hubIp = hubIpInput.value.trim();
    const nodeId = String(selectedDock ? selectedDock.node_id : (activeNodeId || "")).trim();
    const dockName = selectedDock ? selectedDock.name : (activeDockLabel || deviceDisplayInput.value.trim());

    // Bind this tab's active configuration in memory (isolated from other tablets/tabs)
    activeHubIp = hubIp;
    activeNodeId = nodeId;
    activeDockLabel = dockName;

    try {
      localStorage.setItem("home_pulse_hub_ip", hubIp);
    } catch (e) {
      console.warn("Storage write failed:", e);
    }

    updateDockNameDisplays(dockName);
    applyMetricsDisplay();

    // Determine backend station mode (single-select: speed or reliability)
    const modeParam = selectedMetrics.includes("Reliability") ? "reliability" : "speed";

    // Subscribe this tablet's WebSocket strictly to its chosen (hubIp, nodeId)
    sendWsSubscription();

    // Notify backend to register this node on the hub tracker
    let selectRespData = null;
    try {
      const resp = await fetch("api/select_dock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hub_ip: hubIp,
          node_id: nodeId,
          dock_name: dockName,
          station_mode: modeParam,
        }),
      });
      if (resp.ok) {
        selectRespData = await resp.json();
      }
    } catch (e) {
      console.warn("Backend notification failed:", e);
    }

    // Point the scene stage at this station (resets the scoreboard baseline)
    scenesCall("setStation", modeParam, dockName);

    // Smoothly transition: If Reliability is selected, show Reliability page directly and stay
    if (selectedMetrics.includes("Reliability")) {
      showScreen(3);
      applyMetricsDisplay();
      if (selectRespData && selectRespData.reliability) {
        displayReliabilityUpdate(selectRespData.reliability);
      }
    } else {
      // Speed selected: transition to Screen 2 standby attract screen
      showScreen(2);
    }
  });

  configBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showScreen(1);
  });

  // Screen 2 is strictly a standby/front screen when no action is in progress.
  // Hardware docklet actions received over Matter WebSocket drive the transition to Screen 3.

  // ------------------------------------------------------------------ //
  // Tachometer Geometry & Animation Logic
  // ------------------------------------------------------------------ //

  function polarToCartesian(cx, cy, r, angleDeg) {
    const rad = (angleDeg * Math.PI) / 180.0;
    return {
      x: cx + r * Math.sin(rad),
      y: cy - r * Math.cos(rad),
    };
  }

  function describeBottomOpenArc(cx, cy, r, startAngleDeg, endAngleDeg) {
    const start = polarToCartesian(cx, cy, r, startAngleDeg);
    const end = polarToCartesian(cx, cy, r, endAngleDeg);
    // 280deg arch > 180deg, clockwise
    return `M ${start.x} ${start.y} A ${r} ${r} 0 1 1 ${end.x} ${end.y}`;
  }

  function initTachometer() {
    if (!meterTrackBg || !meterArcActive || !meterTicksGroup) return;

    // Build background and active bottom-open arcs (280 degrees mounted on number)
    const arcPath = describeBottomOpenArc(CX, CY, R_ARC, START_ANGLE, END_ANGLE);
    meterTrackBg.setAttribute("d", arcPath);
    meterArcActive.setAttribute("d", arcPath);

    arcTotalLength = meterArcActive.getTotalLength() || (2 * Math.PI * R_ARC * (TOTAL_SWEEP / 360));
    meterArcActive.style.strokeDasharray = arcTotalLength;
    meterArcActive.style.strokeDashoffset = arcTotalLength; // start at 0%

    // Build 28 radial capsule pill ticks (Image 2 style)
    meterTicksGroup.innerHTML = "";
    for (let i = 0; i < NUM_TICKS; i++) {
      const angle = START_ANGLE + (i / (NUM_TICKS - 1)) * TOTAL_SWEEP;
      const p1 = polarToCartesian(CX, CY, R_TICK_INNER, angle);
      const p2 = polarToCartesian(CX, CY, R_TICK_OUTER, angle);

      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", p1.x);
      line.setAttribute("y1", p1.y);
      line.setAttribute("x2", p2.x);
      line.setAttribute("y2", p2.y);
      line.setAttribute("class", "tach-tick");
      line.setAttribute("data-index", i);
      meterTicksGroup.appendChild(line);
    }
  }

  function getSpeedFraction(targetMs) {
    // 3-Zone Speed Mapping:
    // Start zone (0-1 sec): Instantaneous -> maps to [0.08, 0.33] (Green, ~2 to 9 ticks)
    // Mid zone (1-3 sec): Optimal -> maps to [0.33, 0.67] (Yellow, ~10 to 19 ticks)
    // Stop zone (3-5 sec): Responsive -> maps to [0.67, 1.0] (Red, ~20 to 28 ticks)
    if (targetMs <= 0) {
      return 0.08;
    } else if (targetMs <= 1000) {
      const ratio = targetMs / 1000;
      return 0.08 + ratio * 0.25;
    } else if (targetMs <= 3000) {
      const ratio = (targetMs - 1000) / 2000;
      return 0.33 + ratio * 0.34;
    } else if (targetMs <= 5000) {
      const ratio = (targetMs - 3000) / 2000;
      return 0.67 + ratio * 0.33;
    } else {
      return 1.0;
    }
  }

  // Multi-color zone tick coloring along the run:
  // - Start (0-1s, indices 0 to 8): Mild gradient green
  // - Mid (1-3s, indices 9 to 18): Mild gradient yellow
  // - Stop (3-5s, indices 19 to 27): Mild gradient red
  function getTickColorAndGlow(idx) {
    if (idx < 9) {
      return {
        grad: "url(#meterGradGreen)",
        glow: "drop-shadow(0 0 6px rgba(16, 185, 129, 0.55))",
      };
    } else if (idx < 19) {
      return {
        grad: "url(#meterGradYellow)",
        glow: "drop-shadow(0 0 6px rgba(234, 179, 8, 0.55))",
      };
    } else {
      return {
        grad: "url(#meterGradRed)",
        glow: "drop-shadow(0 0 6px rgba(239, 68, 68, 0.55))",
      };
    }
  }

  let measuringAnimFrame = null;

  function startSpeedMeasuringAnimation() {
    stopSpeedMeasuringAnimation();

    if (!meterArcActive) return;

    if (categoryBadge) categoryBadge.className = "category-pill cat-optimal";
    if (categoryText) categoryText.textContent = "MEASURING...";
    setHeroState("measuring");

    // Tactile pop bounce to indicate new hardware event
    if (speedTachometerWrapper) {
      speedTachometerWrapper.classList.remove("meter-pop");
      void speedTachometerWrapper.offsetWidth;
      speedTachometerWrapper.classList.add("meter-pop");
    }

    const allTicks = meterTicksGroup ? meterTicksGroup.querySelectorAll(".tach-tick") : [];
    const startTime = performance.now();

    function stepMeasuring(now) {
      const elapsed = now - startTime;
      // Rapid rolling counter from 0 to 99 ms while measuring physical speed
      const displayNum = Math.floor((elapsed * 0.22) % 100);
      if (speedValue) speedValue.textContent = displayNum;

      // Animate needle arc and ticks proportional to measuring 0-99
      const fraction = Math.min(1, displayNum / 100);
      const targetOffset = arcTotalLength * (1 - fraction * 0.35);
      meterArcActive.style.strokeDashoffset = targetOffset;

      const numActiveTicks = Math.round(fraction * (NUM_TICKS * 0.35));
      allTicks.forEach((t, idx) => {
        if (idx < numActiveTicks) {
          const style = getTickColorAndGlow(idx);
          t.classList.add("active");
          t.style.stroke = style.grad;
          t.style.filter = style.glow;
        } else {
          t.classList.remove("active");
          t.style.stroke = "";
          t.style.filter = "";
        }
      });

      measuringAnimFrame = requestAnimationFrame(stepMeasuring);
    }

    measuringAnimFrame = requestAnimationFrame(stepMeasuring);
  }

  function stopSpeedMeasuringAnimation() {
    if (measuringAnimFrame) {
      cancelAnimationFrame(measuringAnimFrame);
      measuringAnimFrame = null;
    }
  }

  function animateTachometer(speedMs, category, animate = true) {
    stopSpeedMeasuringAnimation();
    if (!meterArcActive) return;

    if (meterAnimFrame) {
      cancelAnimationFrame(meterAnimFrame);
      meterAnimFrame = null;
    }

    // Trigger tactile pop bounce on the meter arc and number inside it
    if (speedTachometerWrapper) {
      speedTachometerWrapper.classList.remove("meter-pop");
      void speedTachometerWrapper.offsetWidth; // trigger reflow for clean re-trigger
      speedTachometerWrapper.classList.add("meter-pop");
    }

    const targetMs = Math.max(0, Number(speedMs) || 0);
    const fraction = getSpeedFraction(targetMs);
    const targetOffset = arcTotalLength * (1 - fraction);

    // Speed meter category styling for readout:
    // 1-0 sec: Instantaneous
    // 1-3 sec: Optimal
    // 3-5 sec: Responsive
    let catWord = "Instantaneous";
    let catClass = "cat-instantaneous";

    const catLower = (category || "").toLowerCase();

    if (catLower === "instantaneous" || targetMs <= 1000) {
      catWord = "Instantaneous";
      catClass = "cat-instantaneous";
    } else if (catLower === "optimal" || targetMs <= 3000) {
      catWord = "Optimal";
      catClass = "cat-optimal";
    } else {
      catWord = "Responsive";
      catClass = "cat-responsive";
    }

    if (categoryBadge) {
      categoryBadge.className = `category-pill ${catClass}`;
    }
    if (categoryText) {
      categoryText.textContent = catWord.toUpperCase();
    }

    const numActiveTicks = Math.round(fraction * NUM_TICKS);
    const allTicks = meterTicksGroup ? meterTicksGroup.querySelectorAll(".tach-tick") : [];

    if (!animate) {
      meterArcActive.style.strokeDashoffset = targetOffset;
      if (speedValue) speedValue.textContent = Math.round(targetMs);
      allTicks.forEach((t, idx) => {
        if (idx < numActiveTicks) {
          const style = getTickColorAndGlow(idx);
          t.classList.add("active");
          t.style.stroke = style.grad;
          t.style.filter = style.glow;
        } else {
          t.classList.remove("active");
          t.style.stroke = "";
          t.style.filter = "";
        }
      });
      return;
    }

    // Motorcycle revving tachometer animation (smooth ease-out rise from start to computed point)
    const duration = 750; // ms
    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(1, Math.max(0, elapsed / duration));
      // easeOutCubic curve
      const ease = 1 - Math.pow(1 - progress, 3);

      const currentOffset = arcTotalLength - (arcTotalLength - targetOffset) * ease;
      meterArcActive.style.strokeDashoffset = currentOffset;

      const currentVal = Math.round(targetMs * ease);
      if (speedValue) speedValue.textContent = currentVal;

      const currentActiveTickCount = Math.round(numActiveTicks * ease);
      allTicks.forEach((t, idx) => {
        if (idx < currentActiveTickCount) {
          const style = getTickColorAndGlow(idx);
          t.classList.add("active");
          t.style.stroke = style.grad;
          t.style.filter = style.glow;
        } else {
          t.classList.remove("active");
          t.style.stroke = "";
          t.style.filter = "";
        }
      });

      if (progress < 1) {
        meterAnimFrame = requestAnimationFrame(step);
      }
    }

    meterAnimFrame = requestAnimationFrame(step);
  }

  // ------------------------------------------------------------------ //
  // Screen 3 Logic: Speed & Reliability Updates + 10s Auto-Return
  // ------------------------------------------------------------------ //

  function displaySpeedResult(speedMs, category) {
    // Show Screen 3
    showScreen(3);

    // Ensure Speed container is visible
    if (speedContainer) speedContainer.classList.remove("hidden");
    if (reliabilityContainer) reliabilityContainer.classList.add("hidden");

    // Animate tachometer with pop bounce animation
    animateTachometer(speedMs, category);

    // Premium hero: rocket (<5 ms) / flight (<100 ms) / race car (>=100 ms)
    setHeroState("result", speedMs);

    // Photo Finish replays the race in slow motion; hold the screen for RESULT_HOLD_MS
    // after the last of the three cars crosses the finish line.
    const allFinishedMs = Number(scenesCall("speedResult", speedMs)) || 0;

    // Arm/Reset return timer to go back to Screen 2
    startReturnTimer(allFinishedMs + RESULT_HOLD_MS);
  }

  function updateRollingNumber(containerElem, newNumber) {
    if (!containerElem) return;
    const numStr = String(newNumber !== undefined && newNumber !== null ? newNumber : 0);
    const oldStr = containerElem.dataset.currentVal !== undefined ? containerElem.dataset.currentVal : "";
    containerElem.dataset.currentVal = numStr;

    // First time initializing
    if (oldStr === "") {
      containerElem.innerHTML = "";
      for (const char of numStr) {
        const col = document.createElement("span");
        col.className = "digit-col";
        col.innerHTML = `<span class="digit-track"><span class="digit-item current">${char}</span></span>`;
        containerElem.appendChild(col);
      }
      return;
    }

    if (oldStr === numStr) return;

    // Build digit columns aligning from the right so changing digits slide up
    const maxLen = Math.max(oldStr.length, numStr.length);
    const paddedOld = oldStr.padStart(maxLen, " ");
    const paddedNew = numStr.padStart(maxLen, " ");

    containerElem.innerHTML = "";
    for (let i = 0; i < maxLen; i++) {
      const oldChar = paddedOld[i];
      const newChar = paddedNew[i];

      const col = document.createElement("span");
      col.className = "digit-col";

      if (oldChar !== newChar) {
        const track = document.createElement("span");
        track.className = "digit-track";
        track.innerHTML = `
          <span class="digit-item old">${oldChar === " " ? "&nbsp;" : oldChar}</span>
          <span class="digit-item next">${newChar === " " ? "&nbsp;" : newChar}</span>
        `;
        col.appendChild(track);
        containerElem.appendChild(col);

        // Slide up animation: old digit slides up, new digit rolls in
        requestAnimationFrame(() => {
          track.classList.add("slide-up");
          track.addEventListener(
            "transitionend",
            () => {
              track.innerHTML = `<span class="digit-item current">${newChar === " " ? "&nbsp;" : newChar}</span>`;
              track.classList.remove("slide-up");
            },
            { once: true }
          );
        });
      } else {
        col.innerHTML = `<span class="digit-track"><span class="digit-item current">${newChar === " " ? "&nbsp;" : newChar}</span></span>`;
        containerElem.appendChild(col);
      }
    }
  }

  function updateReliabilityCircle(total, success, failures, pct) {

    // Tactile pop bounce animation on circle diagram and percentage number
    if (relCircleWrapper) {
      relCircleWrapper.classList.remove("meter-pop");
      void relCircleWrapper.offsetWidth; // trigger reflow
      relCircleWrapper.classList.add("meter-pop");
    }

    const totalNum = Number(total) || 0;
    const successNum = Number(success) || 0;
    const failuresNum = Math.max(0, Number(failures) || 0);

    let pctNum;
    if (pct !== undefined && pct !== null) {
      pctNum = Number(pct);
    } else if (totalNum > 0) {
      pctNum = (successNum / totalNum) * 100;
    } else {
      pctNum = 100;
    }

    // Format percentage
    const pctText = (pctNum % 1 === 0) ? String(Math.round(pctNum)) : pctNum.toFixed(1);
    animateReliabilityPercent(pctNum, pctText);
    updateReliabilityStory(totalNum, failuresNum, pctNum);

    // Legacy donut arcs (removed from the premium layout; kept for compatibility)
    if (!relSuccessArc || !relFailureArc) return;

    if (totalNum === 0 || failuresNum === 0) {
      // 100% Success, 0 Failures: full green ring
      relSuccessArc.style.strokeDasharray = `${C_REL_CIRCLE} ${C_REL_CIRCLE}`;
      relSuccessArc.style.strokeDashoffset = "0";
      relSuccessArc.style.opacity = "1";

      relFailureArc.style.strokeDasharray = `0 ${C_REL_CIRCLE}`;
      relFailureArc.style.opacity = "0";
    } else {
      const successFrac = Math.max(0.02, Math.min(0.98, successNum / totalNum));

      // Continuous failure ring underneath, green success arc on top with rounded caps (matching reference image)
      relFailureArc.style.strokeDasharray = `${C_REL_CIRCLE} ${C_REL_CIRCLE}`;
      relFailureArc.style.strokeDashoffset = "0";
      relFailureArc.style.opacity = "1";

      relSuccessArc.style.strokeDasharray = `${C_REL_CIRCLE * successFrac} ${C_REL_CIRCLE}`;
      relSuccessArc.style.strokeDashoffset = "0";
      relSuccessArc.style.opacity = "1";
    }
  }

  function displayReliabilityUpdate(metrics) {
    if (!metrics) return;

    scenesCall("reliability", metrics);

    const total = metrics.total_events !== undefined ? metrics.total_events : 0;
    const success = metrics.success_events !== undefined ? metrics.success_events : 0;
    const failures = metrics.failures !== undefined ? metrics.failures : Math.max(0, total - success);
    const pct = metrics.reliability_pct !== undefined ? metrics.reliability_pct : (total > 0 ? (success / total) * 100 : 100);

    // Update Circle Diagram with gradient green (success) & gradient orange/red (failures)
    updateReliabilityCircle(total, success, failures, pct);

    // Flash the stat cards whose value changed
    flashIfChanged(relCardTotal, rollTotalEvents, total);
    flashIfChanged(relCardSuccess, rollSuccessEvents, success);

    // Update stat cards with last digit slide-up rolling animation
    updateRollingNumber(rollTotalEvents, total);
    updateRollingNumber(rollSuccessEvents, success);
    updateRollingNumber(rollFailures, failures);

    // Legacy mini-strip fallback elements if present
    if (reliabilityValue) reliabilityValue.textContent = Number(pct).toFixed(1) + "%";
    if (totalEventsValue) totalEventsValue.textContent = total;
    if (successEventsValue) successEventsValue.textContent = success;
    if (failuresValue) failuresValue.textContent = failures;

    // If on Screen 2 and Reliability only is active, transition to Screen 3 (stays permanently)
    if (currentScreen === 2 && !selectedMetrics.includes("Speed") && selectedMetrics.includes("Reliability")) {
      showScreen(3);
      if (reliabilityContainer) reliabilityContainer.classList.remove("hidden");
      if (speedContainer) speedContainer.classList.add("hidden");
    }
  }

  // ------------------------------------------------------------------ //
  // Premium Experience Layer (presentation only — no data/flow changes)
  // ------------------------------------------------------------------ //

  const HERO_LOTTIE_FILES = {
    rocket: "./static/lottie/rocket.json",
    flight: "./static/lottie/flight.json",
    car: "./static/lottie/racecar.json",
  };
  const BLINK_MS = 300; // average human blink duration used for the comparison line

  function initHeroAnimations() {
    if (typeof window.lottie === "undefined") {
      console.warn("[HomePulse] Lottie library not loaded; hero animations disabled");
      return;
    }
    Object.keys(HERO_LOTTIE_FILES).forEach((tier) => {
      const el = heroLottieEls[tier];
      if (!el) return;
      try {
        heroLottieAnims[tier] = window.lottie.loadAnimation({
          container: el,
          renderer: "svg",
          loop: true,
          autoplay: false,
          path: HERO_LOTTIE_FILES[tier],
          rendererSettings: { preserveAspectRatio: "xMidYMid meet", progressiveLoad: false },
        });
      } catch (e) {
        console.warn(`[HomePulse] Failed to load ${tier} animation:`, e);
      }
    });
  }

  function getSpeedTier(ms) {
    if (ms < 5) return "rocket";
    if (ms < 100) return "flight";
    return "car";
  }

  function formatMs(ms) {
    if (ms < 1) return "under 1 ms";
    return `${Math.round(ms)} ms`;
  }

  function getHeroCopy(state, ms) {
    if (state === "measuring") {
      return {
        chip: "Listening",
        headline: "Sensing your touch",
        sub: "Timing the journey from thought to action.",
      };
    }
    if (state === "timeout") {
      return {
        chip: "Try again",
        headline: "Press the dock once more",
        sub: "We didn't catch that press. Give it another tap.",
      };
    }
    if (state === "idle") {
      return {
        chip: "Ready",
        headline: "Press any spot on the dock",
        sub: "We'll time how fast your home responds.",
      };
    }

    const tier = getSpeedTier(ms);
    if (tier === "rocket") {
      const times = Math.max(2, Math.round(BLINK_MS / Math.max(ms, 1)));
      return {
        chip: "Rocket speed",
        headline: "Faster than a blink.",
        sub: `About <strong>${times} times quicker</strong> than the blink of an eye. Your thought became action before you knew it.`,
      };
    }
    if (tier === "flight") {
      return {
        chip: "Jet speed",
        headline: "Thought to action, instantly.",
        sub: "From your touch to the light, done before you could even blink.",
      };
    }
    let headline = "Quicker than a heartbeat.";
    if (ms >= 800 && ms < 1000) headline = "Done in under a second.";
    else if (ms >= 1000) headline = "Every command, delivered.";
    return {
      chip: "Race speed",
      headline,
      sub: "Lights, fans, any load. Switched <strong>right on cue</strong>, every single time.",
    };
  }

  function updateSpeedScale(tier, ms) {
    if (!heroScaleFill || !heroScaleMarker) return;
    let pos = 0;
    if (tier === "rocket") pos = Math.min(1, ms / 5) / 3;
    else if (tier === "flight") pos = (1 + Math.min(1, (ms - 5) / 95)) / 3;
    else if (tier === "car") pos = (2 + Math.min(1, (ms - 100) / 900)) / 3;
    const pct = `${Math.max(2, Math.min(98, pos * 100)).toFixed(1)}%`;
    heroScaleFill.style.width = tier ? pct : "0%";
    heroScaleMarker.style.left = tier ? pct : "0%";
    heroScaleLabels.forEach((el) => el.classList.toggle("is-active", el.dataset.tier === tier));
  }

  function formatHeroValue(v, finalMs) {
    return String(Math.round(v));
  }

  function countUpHeroValue(targetMs) {
    if (!heroValueNum) return;
    if (heroValueAnimFrame) cancelAnimationFrame(heroValueAnimFrame);
    heroValueNum.dataset.digits = String(formatHeroValue(targetMs, targetMs).length);
    const duration = targetMs < 10 ? 500 : 900;
    const start = performance.now();
    function tick(now) {
      const p = Math.min(1, Math.max(0, (now - start) / duration));
      const ease = 1 - Math.pow(1 - p, 3);
      heroValueNum.textContent = formatHeroValue(targetMs * ease, targetMs);
      if (p < 1) heroValueAnimFrame = requestAnimationFrame(tick);
      else heroValueAnimFrame = null;
    }
    heroValueAnimFrame = requestAnimationFrame(tick);
  }

  function clearHeroTimers() {
    if (heroRevealTimer) {
      clearTimeout(heroRevealTimer);
      heroRevealTimer = null;
    }
    if (heroValueAnimFrame) {
      cancelAnimationFrame(heroValueAnimFrame);
      heroValueAnimFrame = null;
    }
  }

  function setHeroState(state, speedMs) {
    if (!speedHeroCard) return;
    clearHeroTimers();
    const ms = Math.max(0, Number(speedMs) || 0);
    const tier = state === "result" ? getSpeedTier(ms) : null;
    const visualClass = tier ? `tier-${tier}` : `tier-${state}`;

    speedHeroCard.classList.remove(
      "tier-idle", "tier-measuring", "tier-timeout", "tier-rocket", "tier-flight", "tier-car",
      "phase-anim", "phase-value"
    );
    speedHeroCard.classList.add(visualClass);

    // Swap Lottie: only the active tier plays, others pause to save CPU
    Object.keys(heroLottieEls).forEach((key) => {
      const el = heroLottieEls[key];
      const anim = heroLottieAnims[key];
      const isActive = key === tier;
      if (el) el.classList.toggle("is-active", isActive);
      if (anim) {
        if (isActive) anim.goToAndPlay(0, true);
        else anim.pause();
      }
    });

    const copy = getHeroCopy(state, ms);
    if (heroTierText) heroTierText.textContent = copy.chip;

    if (state !== "result") {
      if (heroStatusHeadline) heroStatusHeadline.textContent = copy.headline;
      if (heroStatusSub) heroStatusSub.textContent = copy.sub;
      return;
    }

    updateSpeedScale(null, 0);

    // Phase 1: animation alone, big and centered
    if (heroHeadline) heroHeadline.textContent = copy.headline;
    if (heroSub) heroSub.innerHTML = copy.sub;
    if (heroValueNum) heroValueNum.textContent = "0";
    speedHeroCard.classList.add("phase-anim");
    speedHeroCard.classList.remove("hero-burst");
    void speedHeroCard.offsetWidth;
    speedHeroCard.classList.add("hero-burst");

    // Phase 2: animation glides aside, the measured value counts up
    heroRevealTimer = setTimeout(() => {
      heroRevealTimer = null;
      speedHeroCard.classList.remove("phase-anim");
      speedHeroCard.classList.add("phase-value");
      updateSpeedScale(tier, ms);
      setTimeout(() => countUpHeroValue(ms), 250);
    }, HERO_REVEAL_DELAY_MS);
  }

  function animateReliabilityPercent(pctNum, pctText) {
    if (!reliabilityPercentValue) return;
    if (relPctAnimFrame) {
      cancelAnimationFrame(relPctAnimFrame);
      relPctAnimFrame = null;
    }
    const from = relPctShown === null ? 0 : relPctShown;
    relPctShown = pctNum;
    if (Math.abs(pctNum - from) < 0.05) {
      reliabilityPercentValue.textContent = pctText;
      return;
    }
    const isInt = pctNum % 1 === 0;
    const duration = 1100;
    const start = performance.now();
    function tick(now) {
      const p = Math.min(1, Math.max(0, (now - start) / duration));
      const ease = 1 - Math.pow(1 - p, 4);
      const v = from + (pctNum - from) * ease;
      reliabilityPercentValue.textContent = p < 1 ? (isInt ? String(Math.round(v)) : v.toFixed(1)) : pctText;
      if (p < 1) relPctAnimFrame = requestAnimationFrame(tick);
    }
    relPctAnimFrame = requestAnimationFrame(tick);
  }

  function updateReliabilityStory(totalNum, failuresNum, pctNum) {
    const flawless = totalNum === 0 || failuresNum === 0 || pctNum >= 100;
    if (relOrbBadge) relOrbBadge.classList.toggle("neutral", !flawless);
    if (relOrbBadgeText) relOrbBadgeText.textContent = flawless ? "Zero misses" : "Rock-solid";
    if (relPromise) {
      relPromise.textContent = flawless
        ? "Think it, and it’s done. Not a single command missed."
        : "Think it, and it’s done — command after command.";
    }
    if (relCircleWrapper) {
      relCircleWrapper.classList.remove("orb-burst");
      void relCircleWrapper.offsetWidth;
      relCircleWrapper.classList.add("orb-burst");
    }
  }

  function flashIfChanged(cardEl, valueEl, newVal) {
    if (!cardEl || !valueEl) return;
    const oldVal = valueEl.dataset.currentVal;
    if (oldVal === undefined || oldVal === "" || String(oldVal) === String(newVal)) return;
    cardEl.classList.remove("flash");
    void cardEl.offsetWidth;
    cardEl.classList.add("flash");
  }

  // Scale the active section so it always fits the expo display without clipping
  let fitFrame = null;
  function scheduleFitStage() {
    if (fitFrame) cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(() => {
      fitFrame = null;
      fitStage();
    });
  }

  function fitStage() {
    const area = screen3 ? screen3.querySelector(".result-left-area") : null;
    if (!area) return;
    const availW = area.clientWidth - 64;
    const availH = area.clientHeight - 150; // room for brand title & gear button
    [speedContainer, reliabilityContainer].forEach((el) => {
      if (!el || el.classList.contains("hidden")) return;
      el.style.zoom = "1";
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w || !h || availW <= 0 || availH <= 0) return;
      const scale = Math.max(0.5, Math.min(1.25, availW / w, availH / h));
      el.style.zoom = String(scale.toFixed(3));
    });
  }

  function startReturnTimer(durationMs = returnDurationMs) {
    clearReturnTimer();

    // If Reliability is selected, DO NOT set return timer; Reliability page stays indefinitely
    if (selectedMetrics.includes("Reliability")) {
      return;
    }

    returnTimer = setTimeout(() => {
      showScreen(2);
    }, durationMs);
  }

  function clearReturnTimer() {
    if (returnTimer) {
      clearTimeout(returnTimer);
      returnTimer = null;
    }
  }

  // ------------------------------------------------------------------ //
  // WebSocket Connection (Per-Tablet Subscription & Isolation)
  // ------------------------------------------------------------------ //

  function sendWsSubscription() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (!activeNodeId) return;

    const modeParam = selectedMetrics.includes("Reliability") ? "reliability" : "speed";
    try {
      ws.send(JSON.stringify({
        type: "subscribe",
        hub_ip: activeHubIp,
        node_id: activeNodeId,
        dock_name: activeDockLabel,
        station_mode: modeParam,
      }));
    } catch (e) {
      console.warn("[WS] Failed to send subscription:", e);
    }
  }

  function initWebSocket() {
    if (window.location.protocol === "file:") {
      console.log("[WS] Running in file:// mode, skipping WebSocket connection");
      return;
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    // Support Home Assistant Ingress path (e.g. /api/hassio_ingress/<token>/) and direct port 8099
    const basePath = window.location.pathname.endsWith(".html")
      ? window.location.pathname.substring(0, window.location.pathname.lastIndexOf("/"))
      : window.location.pathname.replace(/\/$/, "");
    const wsUrl = `${proto}//${window.location.host}${basePath}/ws`;

    try {
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        console.log(`[WS] Connected to Home Pulse backend at ${wsUrl}`);
        // Re-subscribe this tab strictly to its chosen dock & hub
        sendWsSubscription();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          handleWsMessage(msg);
        } catch (e) {
          console.error("[WS] Parse error:", e);
        }
      };

      ws.onclose = () => {
        console.log("[WS] Disconnected, retrying...");
        setTimeout(initWebSocket, reconnectInterval);
      };

      ws.onerror = (err) => {
        console.warn("[WS] Error:", err);
      };
    } catch (e) {
      console.warn("[WS] Init failed, retrying...", e);
      setTimeout(initWebSocket, reconnectInterval);
    }
  }

  function handleWsMessage(msg) {
    if (!msg) return;

    // While user is on Screen 1 (Configuration page), NEVER interrupt setup with screen navigation!
    if (currentScreen === 1) {
      if (msg.type === "init_state" && msg.data) {
        if (msg.data.return_timeout_sec) {
          returnDurationMs = msg.data.return_timeout_sec * 1000;
        }
        if (msg.data.unack_timeout_sec) {
          unackTimeoutMs = msg.data.unack_timeout_sec * 1000;
        }
      }
      return;
    }

    if (msg.type === "init_state") {
      if (msg.data && msg.data.return_timeout_sec) {
        returnDurationMs = msg.data.return_timeout_sec * 1000;
      }
      if (msg.data && msg.data.unack_timeout_sec) {
        unackTimeoutMs = msg.data.unack_timeout_sec * 1000;
      }
      return;
    }

    // Extract node_id and simulated flag for strict per-tablet filtering
    const isSimulated = Boolean(msg.details && msg.details.simulated) || (msg.data && msg.data.node_id === 999);
    const msgNodeId = (msg.details && msg.details.node_id !== undefined)
      ? msg.details.node_id
      : (msg.data && msg.data.node_id !== undefined ? msg.data.node_id : null);

    if (!isSimulated) {
      if (!activeNodeId) return;
      if (msgNodeId !== null && msgNodeId !== undefined && String(msgNodeId) !== String(activeNodeId)) {
        // Ignore events belonging to another tablet's dock node
        return;
      }
    }

    switch (msg.type) {
      case "touch_start":
        // Hardware docklet touched: only transition if Speed was selected on this tablet
        if (!selectedMetrics.includes("Speed")) return;
        showScreen(3);
        applyMetricsDisplay();
        startSpeedMeasuringAnimation();
        scenesCall("touchStart");
        awaitingSpeedResult = true;
        // Keep measuring for the server's whole ack window (plus slack) so a slow dock still gets
        // its speed computed; this only fires if the touch_timeout message itself is lost.
        startReturnTimer(unackTimeoutMs + 2000);
        break;

      case "speed_result":
        // Only display speed metric if Speed was selected on this tablet
        if (!selectedMetrics.includes("Speed")) return;
        awaitingSpeedResult = false;
        stopSpeedMeasuringAnimation();
        showScreen(3);
        applyMetricsDisplay();
        // Result stays on screen (car resting at the finish) for return_timeout_sec after it appears;
        // a new press during that time interrupts it immediately via touch_start
        displaySpeedResult(msg.speed_ms, msg.category);
        break;

      case "touch_timeout":
        if (!selectedMetrics.includes("Speed")) return;
        // Ignore a stale timeout once a result is showing (or nothing is being measured)
        if (!awaitingSpeedResult) return;
        awaitingSpeedResult = false;
        stopSpeedMeasuringAnimation();
        // Silent re-arm: no "press again" prompt, just straight back to standby
        showScreen(2);
        break;

      case "reliability_update":
        // Only display reliability metric if Reliability was selected on this tablet
        if (!selectedMetrics.includes("Reliability")) return;
        if (currentScreen === 2) {
          showScreen(3);
          applyMetricsDisplay();
        }
        displayReliabilityUpdate(msg.data);
        break;

      default:
        break;
    }
  }

  // Expose API for kiosk integration & testing
  window.HomePulse = {
    showScreen,
    displaySpeedResult,
    displayReliabilityUpdate,
    updateReliabilityCircle,
    updateRollingNumber,
    animateTachometer,
    startSpeedMeasuringAnimation,
    stopSpeedMeasuringAnimation,
    setSpeedMeterMax: (maxMs) => { speedMeterMaxMs = maxMs; },
    setHeroState,
    previewSpeed: (ms) => { showScreen(3); applyMetricsDisplay(); displaySpeedResult(ms); }
  };

  // Initialize
  if (window.HomePulseScenes && sceneStage) {
    try { window.HomePulseScenes.init(sceneStage); } catch (e) { console.warn("[Scenes] init failed:", e); }
  }
  initTachometer();
  initHeroAnimations();
  setHeroState("idle");
  window.addEventListener("resize", scheduleFitStage);
  loadStoredConfig();
  initWebSocket();
})();
