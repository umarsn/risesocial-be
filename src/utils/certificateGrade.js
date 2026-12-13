export function roundCertificateScore(value) {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export function normalizeCertificateGrades(grades = {}) {
  return Object.fromEntries(Object.entries(grades).map(([key, value]) => [key, roundCertificateScore(value)]));
}

export function gradeForFinalScore(score) {
  if (score === null || score === undefined) return null;
  const rounded = roundCertificateScore(score);
  return rounded < 60 ? 'D' : rounded < 70 ? 'C' : rounded < 90 ? 'B' : 'A';
}
