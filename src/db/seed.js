'use strict';
// Idempotent content seed. Only inserts rows that do not exist yet, so admin edits
// are never overwritten on restart.
const profile = require('../content/profile');

const GH = 'https://github.com/shujaakarim';

const PORTFOLIO = [
  {
    slug: 'fake-news-detection', title: 'Fake News Detection', featured: 1, sort_order: 1,
    tagline: 'A Flask web app that classifies news text as real or fake using TF-IDF features and a logistic regression model.',
    category: 'NLP · Text classification', period: 'Apr 2025 – May 2025', context: 'DevelopersHub AI/ML internship',
    problem: 'Misleading articles spread faster than readers can verify them. The project explores whether a classical NLP pipeline can separate real and fabricated news articles from their text alone.',
    contribution: 'Built the full pipeline: data loading and labelling, text cleaning, feature extraction, comparison of three classifiers, model persistence and a Flask interface with server-side input validation.',
    implementation: 'Two CSV corpora (fake and true articles) are labelled, merged and shuffled. Text is lower-cased, stripped of non-letters, stop-word filtered and lemmatised with WordNet. TF-IDF (5,000 features) feeds Logistic Regression, Random Forest and Multinomial Naive Bayes, compared on an 80/20 split with accuracy, classification reports and confusion matrices. The logistic regression model and the vectoriser are pickled and loaded by a Flask app. A render.yaml and Procfile prepare the app for deployment with Gunicorn.',
    pipeline: ['Fake.csv + True.csv', 'Label & shuffle', 'Clean · stop-words · lemmatise', 'TF-IDF (5k)', 'LR · RF · NB comparison', 'Flask prediction UI'],
    languages: 'Python, HTML/CSS', libraries: 'pandas, NumPy, NLTK, scikit-learn, Flask, Gunicorn, Matplotlib, Seaborn',
    dataset: 'Fake.csv and True.csv news-article corpora (included in the repository).',
    features: ['Real/fake prediction from pasted article text', 'Comparison of three classical classifiers', 'Server-side validation of empty input', 'Deployment configuration for Render (Gunicorn)'],
    status: 'Completed', repo_name: 'check_real-fake_articles',
    limitations: 'Educational project. Accuracy figures are not published in the repository, so none are claimed here.',
  },
  {
    slug: 'movie-review-sentiment-analysis', title: 'Movie Review Sentiment Analysis', featured: 1, sort_order: 2,
    tagline: 'An end-to-end sentiment classifier for IMDb reviews, served through a Flask JSON endpoint.',
    category: 'NLP · Sentiment analysis', period: 'Mar 2025 – May 2025', context: 'Academic / internship project',
    problem: 'Classify free-text movie reviews as positive or negative, and expose the model through a small web interface.',
    contribution: 'Prepared the IMDb review data, trained the TF-IDF + logistic regression model and built the Flask app with input checks.',
    implementation: 'IMDb reviews are preprocessed into clean train/test CSV files. A TF-IDF vectoriser (5,000 features) and a logistic regression classifier are trained and saved with pickle. The Flask app exposes a /predict JSON endpoint that cleans input text and rejects reviews with fewer than three real words before predicting.',
    pipeline: ['IMDb reviews', 'Preprocess to CSV', 'TF-IDF (5k)', 'Logistic regression', 'Flask /predict API'],
    languages: 'Python, HTML', libraries: 'pandas, NumPy, scikit-learn, NLTK, Flask',
    dataset: 'IMDb Large Movie Review dataset (included in the repository).',
    features: ['JSON prediction endpoint', 'Input validation (minimum three words)', 'Reusable trained model and vectoriser'],
    status: 'Completed', repo_name: 'Movie-Review-Sentiment-Analysis',
  },
  {
    slug: 'customer-segmentation', title: 'Customer Segmentation Using Clustering', featured: 1, sort_order: 3,
    tagline: 'K-Means segmentation of mall customers by age, income and spending score, with EDA and the elbow method.',
    category: 'Machine learning · Clustering', period: 'Mar 2025 – May 2025', context: 'DevelopersHub AI/ML internship',
    problem: 'Group customers into segments with similar behaviour so that marketing can be targeted instead of uniform.',
    contribution: 'Carried out the exploratory analysis, feature scaling, selection of k with the elbow method, clustering and all visualisations.',
    implementation: 'The Mall Customers dataset is explored (gender, age distribution, income vs spending, correlation heatmap). Age, annual income and spending score are standardised. Within-cluster sum of squares is computed for k = 1–10 to choose k by the elbow method; K-Means with k = 5 assigns segments, shown in 2D and 3D plots.',
    pipeline: ['Mall_Customers.csv', 'EDA', 'StandardScaler', 'Elbow method (k = 1–10)', 'K-Means (k = 5)', '2D / 3D segment plots'],
    languages: 'Python', libraries: 'pandas, NumPy, scikit-learn, Seaborn, Matplotlib',
    dataset: 'Mall Customers dataset (200 rows; included in the repository).',
    features: ['Exploratory data analysis', 'Elbow-method model selection', '2D and 3D cluster visualisation'],
    status: 'Completed', repo_name: 'Customer-Segmentation-Using-Clustering',
    screenshots: [
      { src: '/img/projects/customer-segmentation/elbow.png', alt: 'Elbow method plot of WCSS against number of clusters' },
      { src: '/img/projects/customer-segmentation/segments.png', alt: 'Customer segments: annual income against spending score coloured by cluster' },
      { src: '/img/projects/customer-segmentation/segments-3d.png', alt: '3D view of customer segments by age, income and spending score' },
      { src: '/img/projects/customer-segmentation/correlation.png', alt: 'Feature correlation heatmap' },
    ],
  },
  {
    slug: 'financial-time-series-anomaly-detection', title: 'Financial Time-Series Anomaly Detection', featured: 1, sort_order: 4,
    tagline: 'Technical indicators, Isolation Forest anomaly detection and Prophet forecasting on AAPL, GOOG and MSFT price data.',
    category: 'Time series · Anomaly detection', period: null, context: null,
    problem: 'Spot unusual price behaviour in stock time series and compare it with a simple forecast, as a learning exercise in time-series ML.',
    contribution: 'Implemented data loading, indicator engineering, anomaly detection, forecasting and a Streamlit dashboard for exploring uploaded CSV data.',
    implementation: 'Daily price data for three stocks is loaded and sorted by date. Indicators are engineered: 20-day SMA and EMA, Bollinger bands and 14-day RSI. An Isolation Forest flags anomalous days from price and indicator features; Prophet produces a 30-day forecast. A Streamlit app lets a user upload a CSV, plot columns and run anomaly detection.',
    pipeline: ['AAPL · GOOG · MSFT CSV', 'SMA · EMA · Bollinger · RSI', 'Isolation Forest', 'Prophet 30-day forecast', 'Streamlit dashboard'],
    languages: 'Python', libraries: 'pandas, NumPy, scikit-learn, Prophet, Streamlit, Matplotlib, Seaborn',
    dataset: 'Historical daily price CSVs for AAPL, GOOG and MSFT (included in the repository).',
    features: ['Technical indicator engineering', 'Unsupervised anomaly detection', 'Time-series forecasting', 'CSV upload and charting dashboard'],
    status: 'Completed (educational)', repo_name: 'Financial-Time-Series-Anomaly-Detection',
    limitations: 'For learning only. It does not provide financial predictions or investment advice.',
    screenshots: [
      { src: '/img/projects/financial-anomaly/anomalies.png', alt: 'Stock closing price with detected anomalies highlighted' },
      { src: '/img/projects/financial-anomaly/forecast.png', alt: 'Prophet forecast of closing price with confidence interval' },
    ],
  },
  {
    slug: 'multilabel-emotion-recognition', title: 'Multi-label Emotion Recognition', featured: 1, sort_order: 5,
    tagline: 'Predicts several emotions at once from text using GoEmotions, TF-IDF and per-label logistic regression.',
    category: 'NLP · Multi-label classification', period: null, context: 'DevelopersHub internship (second-round project)',
    problem: 'A sentence can express more than one emotion. The task is to predict every applicable label rather than a single class.',
    contribution: 'Implemented loading of the 28-label dataset, model training, threshold-based evaluation, inference utilities and a Streamlit interface.',
    implementation: 'The GoEmotions CSV is converted into a 28-column label matrix. TF-IDF (10,000 features) feeds a MultiOutputClassifier wrapping logistic regression, trained on an 80/20 split. Predictions use a probability threshold of 0.3 per label instead of 0.5, evaluated with a per-label classification report. A Streamlit app returns the predicted set of emotions for user text.',
    pipeline: ['GoEmotions (28 labels)', 'Label matrix', 'TF-IDF (10k)', 'MultiOutput logistic regression', 'Threshold 0.3', 'Streamlit app'],
    languages: 'Python', libraries: 'pandas, NumPy, scikit-learn, Joblib, Streamlit',
    dataset: 'GoEmotions dataset, 28 emotion labels (included in the repository).',
    features: ['Multiple emotions per input', 'Tunable decision threshold', 'Saved model, vectoriser and label binariser'],
    status: 'Completed', repo_name: 'Multilabel-Emotion-Recognition',
  },
  {
    slug: 'face-recognition-attendance', title: 'Face Recognition Attendance System', featured: 0, sort_order: 6,
    tagline: 'An AI-based attendance system using deep-learning face detection (YOLOv5), presented at the PM Youth AI Initiative.',
    category: 'Computer vision', period: 'Dec 2024 – Jan 2025', context: 'PM Youth AI Initiative (NAVTTC) – Corvit',
    problem: 'Automate classroom or office attendance by detecting and recognising faces in camera frames.',
    contribution: 'Developed the attendance system and presented it during the training programme.',
    implementation: 'Deep-learning models are used for face detection (YOLOv5), with the system optimised for real-time performance. Source code is not public.',
    pipeline: ['Camera frames', 'YOLOv5 face detection', 'Recognition', 'Attendance record'],
    languages: 'Python', libraries: 'YOLOv5', features: ['Face detection with YOLOv5', 'Real-time optimisation'],
    status: 'Completed · no public repository', repo_name: null,
  },
  {
    slug: 'cheating-detection-system', title: 'Cheating Detection System', featured: 0, sort_order: 7,
    tagline: 'Activity classification from a custom dataset built from 30 days of classroom video.',
    category: 'Computer vision · Dataset creation', period: 'Jan 2025 – Feb 2025', context: 'PM Youth AI Initiative (NAVTTC) – Corvit',
    problem: 'Detect behaviours associated with cheating in examination settings from classroom video.',
    contribution: 'Created a custom dataset from 30 days of classroom recordings and prepared the video data for training.',
    implementation: 'Video recordings were processed and labelled for activities such as mobile phone usage, head movement and gestures, then prepared for model training. Source code is not public.',
    pipeline: ['30 days of classroom video', 'Frame extraction & labelling', 'Activity classes', 'Model training'],
    languages: 'Python', features: ['Custom video dataset', 'Mobile usage, head movement and gesture classes'],
    status: 'Completed · no public repository', repo_name: null,
  },
];

// Seeded from direct inspection of the public repositories (Oct 2026). Live data replaces
// these rows on the first successful GitHub sync; stars/forks are left unknown until then.
const REPOS = [
  { name: 'check_real-fake_articles', description: 'Fake news detection web app (Flask, TF-IDF, logistic regression).', language: 'Python', featured: 1, sort_order: 1 },
  { name: 'Movie-Review-Sentiment-Analysis', description: 'IMDb review sentiment classifier with a Flask API.', language: 'Python', featured: 1, sort_order: 2 },
  { name: 'Customer-Segmentation-Using-Clustering', description: 'K-Means customer segmentation with EDA and the elbow method.', language: 'Python', featured: 1, sort_order: 3 },
  { name: 'Financial-Time-Series-Anomaly-Detection', description: 'Indicators, Isolation Forest and Prophet on stock data, with a Streamlit app.', language: 'Python', featured: 1, sort_order: 4 },
  { name: 'Multilabel-Emotion-Recognition', description: 'Multi-label emotion classification on GoEmotions.', language: 'Python', featured: 1, sort_order: 5 },
  { name: 'fake_news_detection', description: 'Earlier version of the fake news detection app.', language: 'Python', featured: 0, sort_order: 6 },
  { name: 'portfolio', description: 'Previous static portfolio website.', language: 'HTML', featured: 0, sort_order: 7 },
];

const PAGES = {
  'about-bio': { title: 'Biography', body: `I am a final-year BS Computer Science student at the Federal Urdu University of Arts, Science & Technology (FUUAST) in Islamabad. I grew up in Hunza, in the mountains of northern Pakistan, and my path into computing has run through practical work: a selective national AI training programme, three remote internships in AI, machine learning and data science, and a series of applied projects in natural language processing, clustering, time series and computer vision.

My current focus is the reliability of large language models, in particular how retrieval-augmented generation behaves when the retrieved context is noisy or misleading. My Final Year Project studies this problem directly.` },
  'research-philosophy': { title: 'Research philosophy', body: `**Verify before claiming.** A result is only reported after it has been reproduced from recorded outputs. Unfinished work is labelled as unfinished.

**Simple methods, done carefully.** I prefer methods that can be explained, tested and reproduced over complexity that cannot be checked.

**Reliability is a property to measure.** AI systems should be evaluated under the messy conditions they meet in practice, not only on clean benchmarks.` },
  'acrc': { title: 'ACRC: Adaptive Context Reliance Control in Noisy Retrieval-Augmented Generation', body: `## Motivation
Retrieval-augmented generation (RAG) lets a language model answer using passages fetched from an external source. In practice, retrieved passages are often irrelevant, partially relevant or misleading. A model that trusts every passage can be led to a wrong answer it would otherwise have got right; a model that ignores context loses the benefit of retrieval.

## Problem statement
Current RAG pipelines typically pass retrieved context to the generator with a fixed level of trust. ACRC studies how a system can **adapt how much it relies on retrieved context** according to signals about that context and about the model itself.

## Research questions
1. Which observable signals indicate that retrieved context should be trusted less, or more?
2. Can a lightweight controller use these signals to adjust context reliance without retraining the generator?
3. How does adaptive reliance compare with standard RAG and with answering without retrieval under controlled noise conditions?

## Objectives
- Implement the ACRC framework as defined in our published systematic review.
- Build a controlled evaluation with clean and noisy retrieved contexts.
- Compare ACRC with No-RAG and Standard RAG baselines under a strict dev/test protocol.

## Approach (high level)
The generator LLM stays frozen. ACRC combines three signals defined in our review: the **entropy shift** caused by the retrieved passages, the model's **parametric confidence**, and the **noise profile** of the passages. A controller combines them to set how strongly the model relies on context. Detailed methods and results will be published with the paper.

## Current progress
Data preparation, controlled context construction and signal computation are complete. Controller fitting and the final, one-time test evaluation are planned. **No results are reported here until they are verified and published.**

## Collaborators
Final Year Project, Department of Computer Science, FUUAST Islamabad, under faculty supervision.

## Relevant literature
See the Publications page for the systematic review (Research Square preprint) that defines ACRC.

## Future directions
Extending the evaluation to further model families and noise conditions, and releasing code once the paper is published.` },
  'research-reliability': { title: 'AI reliability & robustness', body: `How do AI systems behave when inputs are noisy, incomplete or adversarial? This area covers robustness evaluation, failure analysis and methods that keep model behaviour stable under realistic conditions. It is the umbrella for my Final Year Project (ACRC).` },
  'research-trustworthy': { title: 'Trustworthy & explainable AI', body: `Trust requires that systems are accurate, honest about uncertainty and understandable. Interests here include calibration, faithfulness of generated answers to their evidence, and explanations that help people decide when to rely on a model.` },
  'research-rag': { title: 'Retrieval-augmented generation', body: `RAG grounds language models in external knowledge, but only works as well as its retrieved context. I study how generators should treat context of varying quality, from clean evidence to irrelevant or counterfactual passages.` },
  'research-nlp': { title: 'Natural language processing', body: `Applied NLP work includes fake news detection, sentiment analysis and multi-label emotion recognition. These projects use classical pipelines (cleaning, TF-IDF, linear models) as dependable baselines.` },
  'research-ml': { title: 'Machine learning & data science', body: `Supervised and unsupervised learning on real datasets: clustering for customer segmentation, anomaly detection and forecasting on financial time series, and predictive analytics from internships.` },
  'collaborate': { title: 'Collaborate', body: `SHUJORA Labs is starting as a small, volunteer-based research community. Students, researchers and professionals with shared interests in AI reliability, NLP and data science are welcome.

**How it works**
1. Create an account and verify your email.
2. Your application is reviewed by an administrator. Verification alone does not grant access.
3. Approved members can complete their profile, browse open research opportunities, apply to projects and take part in project workspaces.

**What we expect**
Honest reporting, respect for co-authors and contributors, and care with data and unpublished work. Authorship is never automatic: it is proposed, reviewed and documented.` },
  'privacy': { draft: true, title: 'Privacy policy (draft)', body: `> **Draft for review.** This text has not been reviewed by a lawyer. Have it reviewed before relying on it.

## What we collect
Account details you provide (name, email, country, organisation, role, interests, skills, biography, links), optional uploads (profile photo, CV, research documents), contact-form messages, and technical logs (IP address, browser, times of sign-in).

## Why
To operate member accounts, review applications, run research projects, respond to enquiries and keep the platform secure.

## Who can see it
Profile details are visible to approved members if you keep "show me in the directory" on. CVs and private documents are visible only to you, administrators and, where you share them, members of your projects. We do not sell personal data.

## Retention and your rights
You can edit your profile, download your data on request, and deactivate your account. Contact the platform owner to request deletion.

## Contact
See the Contact page.` },
  'terms': { draft: true, title: 'Terms of use (draft)', body: `> **Draft for review.** This text has not been reviewed by a lawyer.

By creating an account you agree to provide accurate information, to respect the confidentiality of unpublished research shared in project workspaces, to respect copyright and licences of shared materials, and to follow the Community guidelines. Accounts may be suspended for breaches. SHUJORA is a proposed name for an independent research initiative and is not a registered company.` },
  'guidelines': { draft: true, title: 'Community guidelines (draft)', body: `> **Draft for review.**

- Be respectful and constructive.
- Report results honestly; never fabricate or misrepresent data.
- Treat unpublished work and shared documents as confidential to the project.
- Credit contributions accurately. Authorship is decided through the documented review process.
- Do not upload material you do not have the right to share.
- Use the report function for content that breaks these guidelines.` },
};

const SETTINGS = {
  'site.org_name': 'SHUJORA Research & Technologies',
  'site.lab_name': 'SHUJORA Labs',
  'site.tagline': 'Connecting Minds. Advancing Research. Engineering the Future.',
  'site.brand_notice': 'SHUJORA is a proposed name for an independent research initiative led by Shujaat Karim. It is not a registered company.',
  'site.registration_open': '1',
  'site.contact_email': profile.email,
};

function seed(db) {
  const tx = db.transaction(() => {
    const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(SETTINGS)) insSetting.run(k, v);
    insSetting.run('profile.json', JSON.stringify(profile));

    const insPage = db.prepare('INSERT OR IGNORE INTO pages (slug, title, body_md, is_draft_notice) VALUES (?, ?, ?, ?)');
    for (const [slug, p] of Object.entries(PAGES)) insPage.run(slug, p.title, p.body, p.draft ? 1 : 0);

    const insProj = db.prepare(`INSERT OR IGNORE INTO portfolio_projects (slug, title, tagline, category, period, context, problem,
      contribution, implementation, pipeline_json, languages, libraries, dataset, features_json, status, repo_name, demo_url,
      screenshots_json, limitations, published, featured, sort_order)
      VALUES (@slug, @title, @tagline, @category, @period, @context, @problem, @contribution, @implementation, @pipeline_json,
      @languages, @libraries, @dataset, @features_json, @status, @repo_name, NULL, @screenshots_json, @limitations, 1, @featured, @sort_order)`);
    for (const p of PORTFOLIO) {
      insProj.run({
        dataset: null, libraries: null, limitations: null, period: null, context: null, ...p,
        pipeline_json: JSON.stringify(p.pipeline || []), features_json: JSON.stringify(p.features || []),
        screenshots_json: JSON.stringify(p.screenshots || []),
      });
    }

    const insRepo = db.prepare(`INSERT OR IGNORE INTO github_repos (name, full_name, description, html_url, language, featured, sort_order, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'seed')`);
    for (const r of REPOS) insRepo.run(r.name, `shujaakarim/${r.name}`, r.description, `${GH}/${r.name}`, r.language, r.featured, r.sort_order);

    const pubCount = db.prepare('SELECT COUNT(*) c FROM publications').get().c;
    if (pubCount === 0) {
      db.prepare(`INSERT INTO publications (title, authors, venue, year, status, doi, url, abstract, review_status, is_public, sort_order)
        VALUES (?, ?, ?, ?, 'preprint', ?, ?, ?, 'approved', 1, 1)`).run(
        'Adaptive Context Reliance Control in Noisy Retrieval-Augmented Generation (systematic literature review)',
        'Shujaat Karim and co-authors (full author list: edit in Admin → Publications)',
        'Research Square (preprint, not peer reviewed)', 2026,
        '10.21203/rs.3.rs-11035514/v1', 'https://doi.org/10.21203/rs.3.rs-11035514/v1',
        'A systematic literature review of noise robustness and context reliance in retrieval-augmented generation that defines the ACRC framework.',
      );
    }
  });
  tx();
}

module.exports = { seed, PORTFOLIO, REPOS, PAGES };
