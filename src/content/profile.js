'use strict';
// Verified profile data. Source: Shujaat Karim CV (PDF, Oct 2026) and the brief.
// Nothing here is invented: every entry maps to a line in the CV. Editable later in
// Admin -> Content -> Profile data (stored in the settings table as JSON).

module.exports = {
  name: 'Shujaat Karim',
  headline: 'AI reliability research for large language models',
  role: 'Final-year BS Computer Science student, FUUAST Islamabad',
  location: 'Hunza, Pakistan',
  email: 'shujaatkarim.hunzai@gmail.com',
  phone: '+92 345 525 5622',
  github: 'https://github.com/shujaakarim',
  linkedin: 'https://www.linkedin.com/in/shujaatkarim/',
  summary:
    'Final-year BS Computer Science student at FUUAST with a focus on Artificial Intelligence, Machine Learning and Data Science. ' +
    'Hands-on experience through internships and academic projects, including a Final Year Project on improving the robustness and reliability of AI systems.',
  interests: [
    'Artificial Intelligence', 'Machine Learning', 'Deep Learning', 'AI Reliability and Robustness',
    'Trustworthy AI', 'Retrieval-Augmented Generation', 'Natural Language Processing', 'Data Science',
    'Explainable AI', 'Intelligent Automation',
  ],
  education: [{
    degree: 'BS Computer Science',
    institution: 'Federal Urdu University of Arts, Science & Technology (FUUAST), Islamabad',
    period: 'Mar 2023 – Jun 2027',
    gpa: '3.17 / 4.00',
    focus: 'Exploring solutions for AI reliability for LLMs',
  }],
  experience: [
    {
      title: 'Artificial Intelligence Intern', org: 'Hex Softwares Pvt. Ltd.', place: 'Remote',
      period: 'Apr 2026 – Present', current: true,
      points: [
        'Working on AI-based projects including chatbots, virtual assistants and fraud detection systems.',
        'Applying NLP and machine learning techniques to real-world problems.',
        'Completing weekly assignments and delivering project-based solutions.',
      ],
      evidence: { label: 'Certificate', url: 'https://drive.google.com/file/d/16EoLMwzVPknz3VjUK-V4wvHbSORctFTO/view?usp=sharing' },
    },
    {
      title: 'Data Science Intern', org: 'Arch Technologies', place: 'Remote · Rawalpindi, Pakistan',
      period: 'Sep 2025 – Oct 2025',
      points: [
        'Applied Python, Pandas and machine learning techniques for data analysis and modelling.',
        'Worked with real-world datasets for predictive analytics tasks.',
        'Performed data preprocessing, analysis and visualisation.',
      ],
      evidence: { label: 'Evidence', url: 'https://drive.google.com/file/d/1KS57Mf3gGfwo7ncerpHXgIUgyhKf_xYP/view?usp=sharing' },
    },
    {
      title: 'AI/ML Intern', org: 'DevelopersHub', place: 'Remote · Rawalpindi, Pakistan',
      period: 'Apr 2025 – May 2025',
      points: [
        'Built machine learning models including Fake News Detection and Sentiment Analysis.',
        'Applied K-Means clustering for customer segmentation.',
        'Performed data preprocessing and feature engineering.',
      ],
      evidence: { label: 'Certificate', url: 'https://drive.google.com/file/d/1Yq1tn48lH-al7c6e0p3ZQAOdahgekeOj/view?usp=sharing' },
    },
    {
      title: 'AI/ML Trainee', org: 'PM Youth AI Initiative (NAVTTC) – Corvit', place: 'Rawalpindi, Pakistan',
      period: 'Dec 2024 – Mar 2025',
      points: [
        'Selected among the top 25 out of 1,000+ candidates.',
        'Hands-on experience in Python, ML algorithms and data preprocessing.',
        'Developed a Face Detection Attendance System using YOLOv5.',
      ],
      evidence: { label: 'Certificate', url: 'https://drive.google.com/file/d/1GVYGgYnteBbSgzV_jRNmpU7Z1pLgHIsR/view?usp=sharing' },
    },
  ],
  skills: [
    { group: 'Programming', items: [{ name: 'Python', level: 'Intermediate' }, { name: 'C / C++ / C#', level: 'Basic' }] },
    { group: 'Data science', items: [{ name: 'NumPy', level: 'Basic' }, { name: 'Pandas', level: 'Basic' }, { name: 'Scikit-learn', level: 'Basic' }, { name: 'Matplotlib', level: 'Basic' }] },
    { group: 'Databases', items: [{ name: 'SQL', level: 'Basic' }] },
    { group: 'Tools', items: [{ name: 'Jupyter Notebook' }, { name: 'PyCharm' }, { name: 'Microsoft Excel' }] },
  ],
  // Libraries observed in public GitHub code (not self-rated): shown separately.
  observedInCode: ['Flask', 'Streamlit', 'NLTK', 'TF-IDF (scikit-learn)', 'Isolation Forest', 'Prophet', 'Seaborn', 'Pickle / Joblib'],
  certifications: [
    { title: 'Google Advanced Data Analytics Professional Certificate', issuer: 'Google · Coursera', url: 'https://www.coursera.org/account/accomplishments/professional-cert/NCQ9LWEH2BPT' },
    { title: 'Python 101 for Data Science', issuer: 'IBM · Cognitive Class', url: 'https://courses.cognitiveclass.ai/certificates/a148574230bc468492d5d486de716bc1' },
    { title: 'Python Essentials 1', issuer: 'Cisco Networking Academy', url: 'https://www.credly.com/badges/acf4d61c-02a6-4761-8eb5-482537d95765' },
    { title: 'Python Essentials 2', issuer: 'Cisco Networking Academy', url: 'https://www.credly.com/badges/420e86f1-ac4e-4343-993c-5e255c83bb16' },
    { title: 'Introduction to Data Science', issuer: 'Cisco Networking Academy', url: 'https://www.credly.com/badges/2a27d29c-73ee-4cb4-8d1c-d9b76706dffa' },
    { title: 'Data Science & Analytics', issuer: 'HP LIFE', url: 'https://www.life-global.org/certificate/9cc7e381-091b-4a8e-a3a0-7be619f07d72' },
    { title: 'Python Intermediate Developer', issuer: 'SoloLearn', url: 'https://www.sololearn.com/certificates/CC-6ISJG03G' },
  ],
  achievements: [
    { title: 'Selected among the top 25 of 1,000+ candidates', detail: 'PM Youth AI Initiative (NAVTTC)', url: 'https://drive.google.com/file/d/1GVYGgYnteBbSgzV_jRNmpU7Z1pLgHIsR/view?usp=sharing' },
    { title: 'Presented a YOLOv5-based attendance system', detail: 'Project presentation, PM Youth AI Initiative', url: 'https://drive.google.com/file/d/1gJyoblr-ha_A6Fhflx5UsrMRd_wyAoSZ/view?usp=sharing' },
  ],
  volunteering: [
    { title: 'Ismaili Boy Scout', period: 'Ongoing', detail: 'Community service and leadership activities; event organisation and emergency response initiatives.' },
    { title: 'Volunteer, National Human Rights Conference 2024', period: '2024', detail: 'Welcomed and guided participants during the conference.' },
  ],
  languages: [
    { name: 'Burushaski', level: 'Native' }, { name: 'English', level: 'B2' }, { name: 'Urdu', level: 'B2' },
  ],
};
