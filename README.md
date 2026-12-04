# CS475_Final
# Does AI Boost Exam Scores, or Does *How* You Use It Matter?

**CS 475: Data Visualization — Final Project**  
**Live Visualization:** [https://conniechieh.github.io/CS475_Final/](https://conniechieh.github.io/CS475_Final/)

An interactive D3.js (v7) data visualization exploring whether AI tool usage improves university students' final exam scores—or whether its impact depends on *how* students use AI alongside traditional study habits like study hours, attendance, sleep, and prior GPA.

---

## Features & Interactions

- **Small Multiples (View A):** Four shared-scale scatterplots faceted by `AI_Usage_Purpose` (`Concept Understanding`, `Summarization`, `Not Used`, and `Direct Assignment Solving`), overlaid with per-group OLS trend lines and a dashed cohort-mean reference line.
- **Y-Axis Baseline Toggle:** Switch between raw **Final Exam Score** and **Score vs. Previous GPA Baseline** (OLS residuals) to separate genuine over-performance from higher starting GPAs.
- **2D Brushing + Linked Habit Profile (View B):** Drag across any panel to isolate a student cluster and immediately compare its median and interquartile range (IQR) against the full cohort across five metrics using Tufte-style minimalist quartile plots.
- **Subgroup Filter Pills:** Highlight well-rested (`≥ 7h` sleep), sleep-deprived (`< 6h`), or high-attendance (`≥ 85%`) students while keeping the full cohort ghosted in light gray for context.
- **Details-on-Demand Tooltips:** Powered by `d3.Delaunay` nearest-point lookup so hovering reveals individual student metrics and cohort deltas without interfering with brushing.

---

## Dataset

- **Source:** [Student Study Habits & AI Impact on Grades](https://www.kaggle.com/datasets/engammaratef/student-study-habits-and-ai-impact-on-grades) (Ammar Atef, Kaggle, 2026)
- **Records:** 5,000 synthetic university student records across 8 columns (`Final_Exam_Score`, study hours, attendance, sleep duration, previous GPA, AI usage hours, and AI usage purpose).
- **Preprocessing:** Performed client-side in `main.js`—rows with missing numeric or categorical values are filtered out, and each student's GPA-baseline residual is computed via ordinary least squares regression.
- **Note:** Because this dataset is synthetic, observed relationships reflect simulated data rather than causal evidence of real-world student behavior.

---

## Project Structure

```text
CS475_Final/
├── index.html          # Page layout, accessible controls, and containers
├── style.css           # Tufte-inspired minimal styling and responsive grid
├── main.js             # D3.js data loading, OLS regression, small multiples, brush, and linked view
├── README.md           # Project documentation and local setup instructions
└── data/
    └── students.csv    # Kaggle dataset