import { describe, it, expect } from 'vitest';
import { gradeForFinalScore, normalizeCertificateGrades } from '../../../src/utils/certificateGrade.js';

describe('certificate grade validation', () => {
  it.each([[null, null], [0, 'D'], [59.94, 'D'], [59.95, 'C'], [69.94, 'C'], [69.95, 'B'], [89.94, 'B'], [89.95, 'A'], [100, 'A']])('validates %s as %s', (score, grade) => {
    expect(gradeForFinalScore(score)).toBe(grade);
  });
  it('rounds each supplied score while keeping zero', () => {
    expect(normalizeCertificateGrades({ assignments: 85.56, final_score: 0 })).toEqual({ assignments: 85.6, final_score: 0 });
  });
});
