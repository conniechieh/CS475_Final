// CS475 Final Project: Student Study Habits & AI Impact on Grades

const DATA_PATH = "data/student_study_habits_ai_impact.csv";

const PURPOSE_COLORS = {
  "Concept Understanding": "#0072B2",
  "Summarization": "#009E73",
  "Not Used": "#6B7280",
  "Direct Assignment Solving": "#D55E00"
};

const FALLBACK_COLORS = ["#0072B2", "#009E73", "#6B7280", "#D55E00", "#CC79A7", "#E69F00"];

const state = {
  data: [],
  purposes: [],
  metric: "raw",          // "raw" | "residual"
  filter: "all",          // "all" | "highSleep" | "lowSleep" | "highAttend"
  brushedPurpose: null,   // string | null
  brushedIds: null,       // Set<number> | null
  cohortMeanRaw: 0,
  gpaModel: { slope: 0, intercept: 0 },
  xExtent: [0, 1],
  yExtents: { raw: [0, 100], residual: [-30, 30] }
};

// Flexible column-name resolver so the script works even if Kaggle header casing varies
function findColumn(columns, patterns) {
  for (const pattern of patterns) {
    const match = columns.find(c => pattern.test(c.trim()));
    if (match) return match;
  }
  return null;
}

// Simple Ordinary Least Squares (OLS) linear regression
function computeOLS(points, xAcc, yAcc) {
  const n = points.length;
  if (n < 2) return { slope: 0, intercept: 0 };
  const xMean = d3.mean(points, xAcc);
  const yMean = d3.mean(points, yAcc);
  let num = 0;
  let den = 0;
  for (const d of points) {
    const dx = xAcc(d) - xMean;
    num += dx * (yAcc(d) - yMean);
    den += dx * dx;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;
  return { slope, intercept };
}

function showError(message) {
  const banner = document.getElementById("status-banner");
  banner.hidden = false;
  banner.innerHTML = message;
}

function getPurposeColor(purpose, index = 0) {
  return PURPOSE_COLORS[purpose] || FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

function passesHabitFilter(d) {
  if (state.filter === "highSleep") return d.sleep >= 7;
  if (state.filter === "lowSleep") return d.sleep < 6;
  if (state.filter === "highAttend") return d.attendance >= 85;
  return true;
}

function getActiveSelection() {
  return state.data.filter(d => {
    const inFilter = passesHabitFilter(d);
    const inBrush = state.brushedIds ? state.brushedIds.has(d.id) : true;
    return inFilter && inBrush;
  });
}

function getYValue(d) {
  return state.metric === "raw" ? d.score : d.residual;
}

function formatSigned(val, decimals = 1) {
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(decimals)}`;
}

// ---------- Data Loading & Cleaning ----------

d3.csv(DATA_PATH).then(raw => {
  if (!raw || raw.length === 0) {
    showError("The CSV loaded, but it contains no rows.");
    return;
  }

  const cols = raw.columns;
  const colMap = {
    score: findColumn(cols, [/^final_exam_score$/i, /exam.*score/i, /final.*score/i]),
    study: findColumn(cols, [/study.*hour/i, /study/i]),
    attendance: findColumn(cols, [/attend/i]),
    sleep: findColumn(cols, [/sleep/i]),
    gpa: findColumn(cols, [/previous.*gpa/i, /prev.*gpa/i, /gpa/i]),
    aiHours: findColumn(cols, [/ai.*hour/i, /ai.*usage.*time/i, /ai.*time/i]),
    aiPurpose: findColumn(cols, [/ai.*purpose/i, /purpose/i, /ai.*category/i])
  };

  const missingCols = Object.entries(colMap)
    .filter(([, v]) => !v)
    .map(([k]) => k);

  if (missingCols.length > 0) {
    showError(
      `Could not match required columns: <strong>${missingCols.join(", ")}</strong>. ` +
      `Detected CSV headers: <code>${cols.join(", ")}</code>.`
    );
    return;
  }

  console.info("Detected CSV column mapping:", colMap);

  // Clean records: drop rows with missing/NaN numeric fields or empty AI purpose (~1.5% intentional nulls)
  const cleaned = [];
  let dropped = 0;

  raw.forEach((row, i) => {
    const score = +row[colMap.score];
    const study = +row[colMap.study];
    const attendance = +row[colMap.attendance];
    const sleep = +row[colMap.sleep];
    const gpa = +row[colMap.gpa];
    const aiHours = +row[colMap.aiHours];
    const aiPurpose = (row[colMap.aiPurpose] || "").trim();

    const valid =
      Number.isFinite(score) &&
      Number.isFinite(study) &&
      Number.isFinite(attendance) &&
      Number.isFinite(sleep) &&
      Number.isFinite(gpa) &&
      Number.isFinite(aiHours) &&
      row[colMap.score] !== "" &&
      row[colMap.study] !== "" &&
      row[colMap.attendance] !== "" &&
      row[colMap.sleep] !== "" &&
      row[colMap.gpa] !== "" &&
      row[colMap.aiHours] !== "" &&
      aiPurpose.length > 0;

    if (!valid) {
      dropped++;
      return;
    }

    cleaned.push({
      id: i,
      score,
      study,
      attendance,
      sleep,
      gpa,
      aiHours,
      aiPurpose
    });
  });

  state.data = cleaned;
  state.cohortMeanRaw = d3.mean(cleaned, d => d.score);

  // Fit Previous GPA -> Final Exam Score baseline model
  state.gpaModel = computeOLS(cleaned, d => d.gpa, d => d.score);
  cleaned.forEach(d => {
    d.expectedScore = state.gpaModel.intercept + state.gpaModel.slope * d.gpa;
    d.residual = d.score - d.expectedScore;
  });

  // Order facets by descending mean Final Exam Score to encourage comparison
  const grouped = d3.rollups(
    cleaned,
    v => d3.mean(v, d => d.score),
    d => d.aiPurpose
  ).sort((a, b) => d3.descending(a[1], b[1]));

  state.purposes = grouped.map(d => d[0]);

  // Shared scales across all small multiples (Graphical Integrity)
  const xMin = Math.floor(d3.min(cleaned, d => d.study));
  const xMax = Math.ceil(d3.max(cleaned, d => d.study));
  state.xExtent = [Math.max(0, xMin), xMax];

  const rawExtent = d3.extent(cleaned, d => d.score);
  state.yExtents.raw = [Math.max(0, Math.floor(rawExtent[0] / 5) * 5), Math.min(100, Math.ceil(rawExtent[1] / 5) * 5)];

  const maxAbsRes = Math.ceil(d3.max(cleaned, d => Math.abs(d.residual)) / 5) * 5;
  state.yExtents.residual = [-maxAbsRes, maxAbsRes];

  document.getElementById("record-count").textContent =
    `n = ${cleaned.length.toLocaleString()} complete records; ${dropped.toLocaleString()} incomplete rows excluded`;

  initControls();
  renderSmallMultiples();
  renderHabitProfile();
}).catch(err => {
  console.error(err);
  showError(
    `Unable to load <code>${DATA_PATH}</code>. Make sure you placed the Kaggle CSV at <code>data/students.csv</code> ` +
    `and are viewing this page through a local web server (e.g., <code>python -m http.server</code> or VS Code Live Server), not <code>file://</code>.`
  );
});

// ---------- Controls ----------

function initControls() {
  document.querySelectorAll("[data-metric]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.metric = btn.dataset.metric;
      document.querySelectorAll("[data-metric]").forEach(b => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });

      const note = document.getElementById("multiples-note");
      note.textContent =
        state.metric === "raw"
          ? "Solid line = group trend (OLS); dashed line = overall cohort mean. Drag inside any panel to brush."
          : "Y-axis shows points above or below what Previous GPA alone predicts (0 = expected). Drag to brush.";

      clearBrushState();
      updateSmallMultiples();
      renderHabitProfile();
    });
  });

  document.querySelectorAll("[data-filter]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach(b => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      updatePointHighlights();
      renderHabitProfile();
    });
  });

  document.getElementById("reset-btn").addEventListener("click", () => {
    state.filter = "all";
    document.querySelectorAll("[data-filter]").forEach(b => {
      const active = b.dataset.filter === "all";
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    clearBrushState();
    clearAllVisualBrushes();
    updatePointHighlights();
    renderHabitProfile();
  });
}

function clearBrushState() {
  state.brushedPurpose = null;
  state.brushedIds = null;
}

// Store facet references for smooth transitions & brush clearing
const facetRefs = new Map();

function clearAllVisualBrushes(exceptPurpose = null) {
  facetRefs.forEach((ref, purpose) => {
    if (purpose !== exceptPurpose) {
      ref.brushG.call(ref.brush.move, null);
    }
  });
}

// ---------- View A: Small Multiples ----------

function renderSmallMultiples() {
  const container = d3.select("#small-multiples");
  container.selectAll("*").remove();
  facetRefs.clear();

  const width = 370;
  const height = 225;
  const margin = { top: 14, right: 16, bottom: 34, left: 42 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const xScale = d3.scaleLinear().domain(state.xExtent).range([0, innerW]);

  state.purposes.forEach((purpose, idx) => {
    const subset = state.data.filter(d => d.aiPurpose === purpose);
    const color = getPurposeColor(purpose, idx);

    const card = container.append("div")
      .attr("class", "facet")
      .style("border-top-color", color);

    const header = card.append("div").attr("class", "facet-header");
    header.append("span")
      .attr("class", "facet-title")
      .style("color", color)
      .text(purpose);

    const statsEl = header.append("span").attr("class", "facet-stats");

    const svg = card.append("svg")
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", "100%")
      .attr("role", "img")
      .attr("aria-label", `Scatterplot of Study Hours vs Exam Score for ${purpose}`);

    const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

    const xAxisG = g.append("g")
      .attr("class", "axis axis-x")
      .attr("transform", `translate(0,${innerH})`)
      .call(d3.axisBottom(xScale).ticks(5).tickSizeOuter(0));

    g.append("text")
      .attr("class", "axis-label")
      .attr("x", innerW / 2)
      .attr("y", innerH + 29)
      .attr("text-anchor", "middle")
      .text("Study Hours");

    const yAxisG = g.append("g").attr("class", "axis axis-y");

    const yAxisLabel = g.append("text")
      .attr("class", "axis-label")
      .attr("transform", "rotate(-90)")
      .attr("x", -innerH / 2)
      .attr("y", -32)
      .attr("text-anchor", "middle");

    const refLine = g.append("line")
      .attr("class", "ref-line")
      .attr("x1", 0)
      .attr("x2", innerW);

    const refLabel = g.append("text")
      .attr("class", "ref-label")
      .attr("x", innerW - 2)
      .attr("text-anchor", "end");

    const dotsG = g.append("g").attr("class", "dots");
    const circles = dotsG.selectAll("circle")
      .data(subset, d => d.id)
      .join("circle")
      .attr("cx", d => xScale(d.study))
      .attr("r", 2.2)
      .attr("fill", color);

    const trendLine = g.append("line")
      .attr("class", "trend-line")
      .attr("stroke", color);

    const slopeLabel = g.append("text")
      .attr("class", "slope-label")
      .attr("fill", color)
      .attr("x", 6)
      .attr("y", 12);

    // Highlight ring for hovered point
    const hoverRing = g.append("circle")
      .attr("r", 5)
      .attr("fill", "none")
      .attr("stroke", "#1f2429")
      .attr("stroke-width", 1.8)
      .style("display", "none")
      .style("pointer-events", "none");

    // 2D Brush
    const brush = d3.brush()
      .extent([[0, 0], [innerW, innerH]])
      .on("start", event => {
        if (event.sourceEvent) {
          clearAllVisualBrushes(purpose);
        }
      })
      .on("brush end", event => {
        if (!event.sourceEvent) return;
        const sel = event.selection;
        if (!sel) {
          if (state.brushedPurpose === purpose) {
            clearBrushState();
            updatePointHighlights();
            renderHabitProfile();
          }
          return;
        }
        const [[x0, y0], [x1, y1]] = sel;
        const yScale = facetRefs.get(purpose).yScale;
        const ids = new Set();
        subset.forEach(d => {
          const px = xScale(d.study);
          const py = yScale(getYValue(d));
          if (px >= x0 && px <= x1 && py >= y0 && py <= y1) {
            ids.add(d.id);
          }
        });
        state.brushedPurpose = purpose;
        state.brushedIds = ids;
        updatePointHighlights();
        renderHabitProfile();
      });

    const brushG = g.append("g").attr("class", "brush").call(brush);

    facetRefs.set(purpose, {
      purpose,
      subset,
      color,
      innerW,
      innerH,
      xScale,
      yScale: d3.scaleLinear().range([innerH, 0]),
      yAxisG,
      yAxisLabel,
      refLine,
      refLabel,
      circles,
      trendLine,
      slopeLabel,
      statsEl,
      hoverRing,
      brush,
      brushG,
      delaunay: null
    });

    // Attach Delaunay nearest-point hover on the brush overlay so both brush & tooltips work
    brushG.select(".overlay")
      .on("mousemove", event => handleHover(event, purpose))
      .on("mouseleave", () => hideTooltip(purpose));
  });

  updateSmallMultiples(false);
}

function updateSmallMultiples(animate = true) {
  const dur = animate ? 320 : 0;
  const isRaw = state.metric === "raw";
  const yDomain = isRaw ? state.yExtents.raw : state.yExtents.residual;
  const refVal = isRaw ? state.cohortMeanRaw : 0;

  facetRefs.forEach(ref => {
    ref.yScale.domain(yDomain);

    ref.yAxisG
      .transition().duration(dur)
      .call(d3.axisLeft(ref.yScale).ticks(5).tickSizeOuter(0));

    ref.yAxisLabel.text(isRaw ? "Exam Score" : "Pts vs. GPA");

    const refY = ref.yScale(refVal);
    ref.refLine.transition().duration(dur).attr("y1", refY).attr("y2", refY);
    ref.refLabel
      .transition().duration(dur)
      .attr("y", refY - 4)
      .text(isRaw ? `Avg ${refVal.toFixed(1)}` : "Expected (0)");

    ref.circles
      .transition().duration(dur)
      .attr("cy", d => ref.yScale(getYValue(d)));

    // Per-facet OLS trend line
    const ols = computeOLS(ref.subset, d => d.study, getYValue);
    const [x0, x1] = state.xExtent;
    const y0 = Math.max(yDomain[0], Math.min(yDomain[1], ols.intercept + ols.slope * x0));
    const y1 = Math.max(yDomain[0], Math.min(yDomain[1], ols.intercept + ols.slope * x1));

    ref.trendLine
      .transition().duration(dur)
      .attr("x1", ref.xScale(x0))
      .attr("y1", ref.yScale(y0))
      .attr("x2", ref.xScale(x1))
      .attr("y2", ref.yScale(y1));

    ref.slopeLabel.text(`Slope: ${formatSigned(ols.slope, 2)} pts/hr`);

    const groupMean = d3.mean(ref.subset, getYValue);
    const delta = isRaw ? groupMean - state.cohortMeanRaw : groupMean;
    ref.statsEl.text(
      `n=${ref.subset.length.toLocaleString()} · mean ${isRaw ? groupMean.toFixed(1) : formatSigned(groupMean, 1)} (${formatSigned(delta, 1)})`
    );

    // Rebuild Delaunay index for current yScale
    ref.delaunay = d3.Delaunay.from(
      ref.subset,
      d => ref.xScale(d.study),
      d => ref.yScale(getYValue(d))
    );
  });

  updatePointHighlights();
}

function updatePointHighlights() {
  const hasSelection = state.filter !== "all" || state.brushedIds !== null;

  facetRefs.forEach(ref => {
    ref.circles
      .attr("fill", d => {
        const active =
          passesHabitFilter(d) &&
          (state.brushedIds ? state.brushedIds.has(d.id) : true);
        return active ? ref.color : "#c9cfd6";
      })
      .attr("fill-opacity", d => {
        if (!hasSelection) return 0.26;
        const active =
          passesHabitFilter(d) &&
          (state.brushedIds ? state.brushedIds.has(d.id) : true);
        return active ? 0.65 : 0.08;
      });
  });
}

// ---------- Tooltip (Details on Demand) ----------

const tooltipEl = document.getElementById("tooltip");

function handleHover(event, purpose) {
  const ref = facetRefs.get(purpose);
  if (!ref || !ref.delaunay) return;

  const [mx, my] = d3.pointer(event);
  const idx = ref.delaunay.find(mx, my);
  const d = ref.subset[idx];
  if (!d) return;

  const px = ref.xScale(d.study);
  const py = ref.yScale(getYValue(d));
  const dist = Math.hypot(px - mx, py - my);

  if (dist > 18) {
    hideTooltip(purpose);
    return;
  }

  ref.hoverRing
    .attr("cx", px)
    .attr("cy", py)
    .style("display", null);

  const deltaCohort = d.score - state.cohortMeanRaw;
  tooltipEl.hidden = false;
  tooltipEl.innerHTML = `
    <div class="tooltip-title">${d.aiPurpose}</div>
    <div class="tooltip-row"><span class="tooltip-key">Final Exam Score</span><strong>${d.score.toFixed(1)} (${formatSigned(deltaCohort, 1)} vs avg)</strong></div>
    <div class="tooltip-row"><span class="tooltip-key">Vs. GPA Baseline</span><span>${formatSigned(d.residual, 1)} pts</span></div>
    <div class="tooltip-row"><span class="tooltip-key">Study Hours</span><span>${d.study.toFixed(1)} hrs</span></div>
    <div class="tooltip-row"><span class="tooltip-key">AI Usage</span><span>${d.aiHours.toFixed(1)} hrs</span></div>
    <div class="tooltip-row"><span class="tooltip-key">Attendance</span><span>${d.attendance.toFixed(1)}%</span></div>
    <div class="tooltip-row"><span class="tooltip-key">Sleep</span><span>${d.sleep.toFixed(1)} hrs</span></div>
    <div class="tooltip-row"><span class="tooltip-key">Previous GPA</span><span>${d.gpa.toFixed(2)}</span></div>
  `;

  const pad = 14;
  const xPos = Math.min(window.innerWidth - 250, event.clientX + pad);
  const yPos = Math.min(window.innerHeight - 170, event.clientY + pad);
  tooltipEl.style.left = `${xPos}px`;
  tooltipEl.style.top = `${yPos}px`;
}

function hideTooltip(purpose) {
  const ref = facetRefs.get(purpose);
  if (ref) ref.hoverRing.style("display", "none");
  tooltipEl.hidden = true;
}

// ---------- View B: Linked Habit Profile (Tufte Minimalist Quartile Plot) ----------

function renderHabitProfile() {
  const container = d3.select("#habit-profile");
  container.selectAll("*").remove();

  const active = getActiveSelection();
  const isSubgroup = state.filter !== "all" || state.brushedIds !== null;

  const summaryEl = document.getElementById("selection-summary");
  if (!isSubgroup) {
    summaryEl.textContent = `Full cohort (n = ${state.data.length.toLocaleString()}). Brush any panel or click a filter to compare.`;
  } else if (active.length === 0) {
    summaryEl.textContent = "No students match the current brush + filter combination.";
  } else {
    const pct = ((active.length / state.data.length) * 100).toFixed(1);
    const scope = state.brushedPurpose ? `in ${state.brushedPurpose}` : "across all groups";
    summaryEl.textContent = `Selected: n = ${active.length.toLocaleString()} (${pct}% of cohort) ${scope}.`;
  }

  const metrics = [
    { key: "score", label: "Final Exam Score", fmt: v => v.toFixed(1), unit: "pts" },
    { key: "gpa", label: "Previous GPA", fmt: v => v.toFixed(2), unit: "" },
    { key: "attendance", label: "Attendance", fmt: v => `${v.toFixed(0)}%`, unit: "%" },
    { key: "sleep", label: "Sleep Duration", fmt: v => `${v.toFixed(1)}h`, unit: "h" },
    { key: "aiHours", label: "AI Usage Hours", fmt: v => `${v.toFixed(1)}h`, unit: "h" }
  ];

  const width = 340;
  const rowH = 74;
  const height = metrics.length * rowH + 10;
  const margin = { left: 10, right: 16 };
  const innerW = width - margin.left - margin.right;

  const svg = container.append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%")
    .attr("role", "img")
    .attr("aria-label", "Tufte quartile comparison of selected students vs full cohort across five academic habits");

  metrics.forEach((m, i) => {
    const g = svg.append("g").attr("transform", `translate(${margin.left}, ${i * rowH + 8})`);

    const allVals = state.data.map(d => d[m.key]).sort(d3.ascending);
    const domain = d3.extent(allVals);
    const x = d3.scaleLinear().domain(domain).range([0, innerW]);

    const cQ1 = d3.quantileSorted(allVals, 0.25);
    const cMed = d3.quantileSorted(allVals, 0.5);
    const cQ3 = d3.quantileSorted(allVals, 0.75);

    g.append("text")
      .attr("class", "profile-metric-title")
      .attr("x", 0)
      .attr("y", 12)
      .text(m.label);

    // Subtle range track (Tufte range frame)
    g.append("line")
      .attr("x1", 0)
      .attr("x2", innerW)
      .attr("y1", 44)
      .attr("y2", 44)
      .attr("stroke", "#eceff3")
      .attr("stroke-width", 1);

    // Min / Max endpoint ticks
    g.append("text")
      .attr("x", 0)
      .attr("y", 58)
      .attr("fill", "#8c96a4")
      .attr("font-size", 9.5)
      .text(m.fmt(domain[0]));

    g.append("text")
      .attr("x", innerW)
      .attr("y", 58)
      .attr("text-anchor", "end")
      .attr("fill", "#8c96a4")
      .attr("font-size", 9.5)
      .text(m.fmt(domain[1]));

    // Full cohort IQR + Median (bottom track)
    g.append("line")
      .attr("x1", x(cQ1))
      .attr("x2", x(cQ3))
      .attr("y1", 44)
      .attr("y2", 44)
      .attr("stroke", "#9aa4b2")
      .attr("stroke-width", 2.5)
      .attr("stroke-linecap", "round");

    g.append("circle")
      .attr("cx", x(cMed))
      .attr("cy", 44)
      .attr("r", 3.5)
      .attr("fill", "#6b7280");

    // Active selection IQR + Median (upper track)
    if (isSubgroup && active.length > 0) {
      const selVals = active.map(d => d[m.key]).sort(d3.ascending);
      const sQ1 = d3.quantileSorted(selVals, 0.25);
      const sMed = d3.quantileSorted(selVals, 0.5);
      const sQ3 = d3.quantileSorted(selVals, 0.75);
      const diff = sMed - cMed;
      const accentColor = state.brushedPurpose
        ? getPurposeColor(state.brushedPurpose)
        : "#1f2429";

      g.append("text")
        .attr("class", "profile-delta")
        .attr("x", innerW)
        .attr("y", 12)
        .attr("text-anchor", "end")
        .text(`med ${m.fmt(sMed)} (${formatSigned(diff, m.key === "gpa" ? 2 : 1)} vs cohort)`);

      g.append("line")
        .attr("x1", x(sQ1))
        .attr("x2", x(sQ3))
        .attr("y1", 31)
        .attr("y2", 31)
        .attr("stroke", accentColor)
        .attr("stroke-width", 3)
        .attr("stroke-linecap", "round");

      g.append("circle")
        .attr("cx", x(sMed))
        .attr("cy", 31)
        .attr("r", 4.2)
        .attr("fill", accentColor);
    } else {
      g.append("text")
        .attr("class", "profile-delta")
        .attr("x", innerW)
        .attr("y", 12)
        .attr("text-anchor", "end")
        .text(`median ${m.fmt(cMed)} (IQR ${m.fmt(cQ1)}–${m.fmt(cQ3)})`);
    }
  });
}