# Phase 1 — Audit report

Date: 30 October 2026 · Prepared for: Shujaat Karim

## 1. What was inspected

| Source | Status |
|---|---|
| CV (`Shujaat_Karim_CV.pdf`, 2 pages) | Read in full, including the hidden hyperlinks inside the PDF (certificate and evidence links were extracted from it). |
| Master development brief | Read in full. |
| Existing website RAR archive | **Not received.** Only the CV and the brief were attached. The audit of the existing site below is based on your public GitHub repository `shujaakarim/portfolio`, which appears to be that site. If the RAR contains a different or newer version (for example with a backend or database), send it and I will audit it separately. |
| Public GitHub repositories | 7 public repositories cloned and read (source, READMEs, data folders, output images). |

**Repository discovery limitation.** In the build environment the account-wide GitHub listing endpoint was blocked, so repositories were discovered by cloning the six names you listed and probing likely names. Seven public repositories were found. The private `FYP_ACRC` repository was **not** accessed (as required). When the platform runs on your server, the GitHub sync lists every public repository on the account automatically; anything new appears in *Admin → GitHub* as hidden until you feature it.

## 2. Inconsistencies you should resolve

1. **Email in the CV hyperlink.** The CV shows `shujaatkarim.hunzai@gmail.com`, but clicking it opens `mailto:codewithshujaat@gmail.com`. The site uses `shujaatkarim.hunzai@gmail.com` (editable in *Admin → Site content*). Fix the CV hyperlink.
2. **LinkedIn URL.** CV hyperlink: `/in/codewithshujaat`; brief: `/in/codewithshujaat/`; your latest message: `/in/shujaatkarim/`. Your LinkedIn post URL in the CV is published under `shujaatkarim`, so the site uses `https://www.linkedin.com/in/shujaatkarim/`. Please confirm which is live and update the CV.
3. **ACRC name.** The brief says "Adaptive Contextualized Noise Retrieval Augmented Generation". Your FYP and the Research Square preprint use **"ACRC: Adaptive Context Reliance Control in Noisy Retrieval-Augmented Generation"**. The site uses the preprint title.
4. **Preprint author list.** The exact author order of the preprint (DOI 10.21203/rs.3.rs-11035514/v1) could not be verified from here, so the publication entry says "Shujaat Karim and co-authors". Edit it in *Admin → Publications*.
5. **Dates not stated anywhere.** Financial Time-Series Anomaly Detection and Multi-label Emotion Recognition have no dates in the CV, so no period is shown for them.

## 3. Existing website (`shujaakarim/portfolio`) — findings

Static site: `index.html`, `styles.css`, `script.js`, no backend, no database, no API. Last commit 18 June 2026.

### Critical: content that is not supported by your CV
These items would damage your credibility with supervisors, admissions committees or employers who check:

| On the old site | CV says |
|---|---|
| "Machine Learning Research Assistant — FUUAST Research Lab, Jan–Mar 2025" | Not in CV |
| "Data Analysis Intern — Tech Analytics Solutions, Jun–Aug 2024 … 40% performance improvement" | Not in CV |
| Certificates: TensorFlow Developer, AWS Cloud Practitioner, Udacity Deep Learning, DataCamp NLP, Coursera ML Specialization, Computer Vision Specialization… ("13+ certifications") | 6 entries (7 certificates) |
| Skill bars: TensorFlow 92%, PyTorch 88%, Docker 82%, AWS/GCP/Azure 80%, SQL 90% | Python intermediate; data libraries and SQL basic |
| "Senior-level AI/ML Engineering Professional", "Published research", "production-level experience" | Final-year student; one preprint |
| "3 Internships" | Four roles (three internships plus the NAVTTC traineeship) |

None of this content was carried over. **Recommendation:** take the old site offline or redirect it to the new one as soon as the new one is deployed.

### Broken functionality
- "Download CV" links to `sample-paper.pdf`, which is not in the repository (404).
- "Enter Research Hub" is a button with no action; there is no hub.
- Contact form only opens the visitor's mail client (`mailto:`); nothing is stored or delivered server-side.
- LinkedIn link points to `/in/shujaat-karim` (a different profile); "Twitter" links to twitter.com's home page.
- Hero image is hot-linked from a third-party CloudFront URL (can disappear at any time).

### Security
Low risk because there is no backend: no forms are processed, no data is stored. Minor: no Content-Security-Policy; `innerHTML` used with static data only (safe as written).

### Migration decision
Nothing technical was worth preserving (no database, no server code). Accurate text (education, the four real roles, real certificates) was re-derived from the CV, not copied. The new platform is a separate project; your old repository was not modified.

## 4. Public GitHub repositories

| Repository | What the code actually does | Shown on site |
|---|---|---|
| `check_real-fake_articles` | Fake/real news classifier: NLTK cleaning + lemmatisation, TF-IDF (5k), compares Logistic Regression / Random Forest / Naive Bayes, Flask app, Render + Gunicorn config. | Yes — "Fake News Detection" |
| `fake_news_detection` | Earlier copy of the above with folders committed as zip files. | Repo hidden (not featured) |
| `Movie-Review-Sentiment-Analysis` | IMDb reviews → clean CSVs → TF-IDF (5k) + Logistic Regression; Flask JSON `/predict` endpoint rejecting < 3 words. | Yes |
| `Customer-Segmentation-Using-Clustering` | Mall Customers (200 rows): EDA, StandardScaler, elbow k = 1–10, K-Means k = 5, 2D/3D plots; 7 output images. | Yes, with 4 real output images |
| `Financial-Time-Series-Anomaly-Detection` | AAPL/GOOG/MSFT: SMA/EMA/Bollinger/RSI, Isolation Forest, Prophet 30-day forecast, Streamlit CSV dashboard; 2 output plots. | Yes, with 2 real output images |
| `Multilabel-Emotion-Recognition` | GoEmotions 28 labels, TF-IDF (10k), MultiOutputClassifier(LogisticRegression), threshold 0.3, Streamlit app. | Yes |
| `portfolio` | The old static site (see §3). | Repo hidden |

No repository reports accuracy or other metrics in a verifiable way, so **no metrics are claimed** anywhere on the site. No live demo URL was found (Render config exists but no deployed URL), so no demo links are shown.

CV projects without public code (Face Recognition Attendance System, Cheating Detection System) are listed and clearly marked "no public repository". "Intelligent Systems for Processing Noisy and Unreliable Information" is your FYP; it is presented as the ACRC research page, not as a portfolio project, and its private repository is not linked.

### Code issues found while reading your repositories (worth fixing before people look closely)
1. **Fake news:** training cleans with `[^a-zA-Z]` but the Flask app cleans with `[^a-zA-Z0-9\s]` — training/serving preprocessing mismatch. `model.py` contains a hard-coded Windows path.
2. **Movie review:** `requirements.txt` is saved as UTF-16, so `pip install -r` fails on most systems. `train_model.py` saves to `model/` but `app.py` loads from `models/`.
3. **Multi-label emotion:** README promises a "text preprocessing and cleaning pipeline", but `preprocessing.py` only loads labels; `check.py` has a hard-coded Windows path.
4. **Financial:** `fillna(method='ffill')` is deprecated in pandas 2.x; two different anomaly modules (`anomaly_detection.py`, `isolation_forest.py`) with different features/contamination.
5. **All repos:** large datasets committed (up to 60 MB CSVs), `.idea/` and `__pycache__/` folders committed. Add a `.gitignore` and use Git LFS or download scripts.

## 5. ACRC — what is public and what is not
Per your standing rule, unpublished methods and results stay off public pages until the paper is published. The ACRC page contains only: motivation, problem statement, research questions, objectives, the high-level framework already described in your public preprint (frozen generator; entropy shift, parametric confidence and noise profile combined by a controller), and a status line. **No experimental numbers, model names, datasets or splits are shown.** No student names are shown; collaborators are described as "Final Year Project, FUUAST, under faculty supervision". All of this is editable in *Admin → Site content → acrc*.
